import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {testDirectory} from '../acceptance/test-workspace.mjs';
import {checkRoute,checkRoutes,dailyHistory,mirrorOrigins,validateNewMirrors,serverHistory,serverList,storeServers,syncMirrors,syncMonitor} from './servers.mjs';

test('daily history uses local days and preserves any observed issue',()=>{
  const today=new Date(2026,11,18,23,59);
  const sample=(days,hour,outcome)=>[new Date(2026,11,18-days,hour).getTime()/1000,outcome];
  const day=days=>new Date(2026,11,18-days).toDateString();
  assert.deepEqual(dailyHistory([
    sample(60,23,'primary'),sample(59,0,'primary'),
    sample(5,10,'failed'),sample(5,11,'failed'),
    sample(4,10,'mirror'),sample(3,10,'failed'),sample(3,11,'primary'),
    sample(2,10,'primary'),sample(2,11,'failed'),sample(2,12,'primary'),
    sample(0,0,'primary'),sample(0,23,'primary'),
  ],today),{
    [day(59)]:'Operational',[day(5)]:'Unreachable',[day(4)]:'Connection issues',
    [day(3)]:'Connection issues',[day(2)]:'Connection issues',[day(0)]:'Operational',
  });
});

const primary='https://primary.example';
const backup='https://backup.example';
const other='https://other.example';

test('server release comes only from a valid release header on a compatible response',async t=>{
  const root=await testDirectory(t,'server-version-');
  const list={servers:[primary]};
  for(const version of ['2.0.31','1','2.0.31, 2.0.32','unknown']){
    const result=await checkRoutes(root,list,primary,async()=>Response.json(
      {origin:primary,operations:['session.create'],version:1},
      {headers:{'Pulchra-Server-Version':version}}
    ));
    assert.equal(result.status,'Reachable');
    assert.equal(result.serverVersion,version==='2.0.31'?version:undefined);
  }
});

test('mirrors preserve order and reject duplicate or unsafe origins',()=>{
  assert.deepEqual(mirrorOrigins(primary,[other+'/',backup]),[other,backup]);
  for(const urls of [[primary+'/'],[backup,backup+'/'],['http://backup.example'],
    ['https://user@backup.example'],[backup+'/path'],[backup+'?secret'],['']]){
    assert.throws(()=>mirrorOrigins(primary,urls));
  }
});

test('only verified mirrors can carry the primary account while offline',async t=>{
  const root=await testDirectory(t,'mirror-verification-');
  const list={active:primary,legacy:primary,servers:[primary],mirrors:{[primary]:[other,backup]}};
  await storeServers(root,list);
  assert.deepEqual((await serverList(root)).mirrors,list.mirrors);
  let online=true,matched=false;
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const fetcher=async address=>{
    const url=new URL(address);
    now+=url.origin===backup ? 80 : 500;
    if(url.origin===primary && !online)throw Error('offline');
    if(url.pathname.startsWith('/v1/route-proof/')){
      return new Response(Buffer.alloc(32,url.origin===backup && !matched ? 1 : 0).toString('base64'));
    }
    return Response.json({origin:url.origin===other?other:primary,operations:['session.create'],version:1});
  };
  const check=async()=>{
    const result=await checkRoutes(root,list,primary,fetcher);
    await syncMirrors(root,list,primary);
    return result;
  };
  assert.deepEqual(await check(),{status:'Reachable',latencyMs:500});
  online=false;
  assert.deepEqual(await check(),{status:'Disconnected'});
  online=true;matched=true;
  await check();
  online=false;
  assert.deepEqual(await check(),{status:'Reachable',latencyMs:80,mirror:2});
  assert.deepEqual(await checkRoute(root,list,primary,primary,fetcher),{status:'Unreachable'});
  assert.deepEqual(await checkRoute(root,list,primary,backup,fetcher),{status:'Reachable',latencyMs:80,mirror:2});
  assert.deepEqual(await checkRoute(root,list,primary,other,fetcher),{status:'Incompatible'});
  await assert.rejects(checkRoute(root,list,primary,'https://unsaved.example',fetcher),/Unknown server route/);
  const saved=async()=>JSON.parse(await readFile(path.join(root,'host.mirrors.json'),'utf8'));
  assert.deepEqual((await saved()).mirrors,[{url:backup}]);
  online=true;
  const host={config:path.join(root,'host.json'),pid:123};
  await syncMonitor(root,list);
  const [[server,target]]=Object.entries(JSON.parse(await readFile(path.join(root,'monitor.json'))));
  const mirror=target.routes[1];
  assert.equal(mirror.url,backup);
  const timestamp=Math.floor(Date.now()/1000);
  await writeFile(path.join(root,'server-history.json'),JSON.stringify({
    [server]:[[timestamp,'mirror']],[server+':'+mirror.id]:[[timestamp,'primary']],
  }));
  const reordered={...list,mirrors:{[primary]:[backup,other]}};
  const {overall,routes}=(await serverHistory(root,reordered))[primary];
  const today=new Date(timestamp*1000).toDateString();
  assert.equal(overall[today],'Connection issues');
  assert.equal(routes[primary][today],'Unreachable');
  assert.equal(routes[backup][today],'Operational');
  assert.deepEqual(routes[other],{});
  await writeFile(path.join(root,'host.mirrors.active'),'123\n'+backup);
  assert.deepEqual(await checkRoutes(root,list,primary,fetcher,host),{status:'Reachable',latencyMs:80,mirror:2});
  assert.deepEqual(await checkRoutes(root,list,primary,fetcher,{...host,pid:456}),{status:'Reachable',latencyMs:500});
  list.mirrors[primary]=[];
  await syncMirrors(root,list,primary);
  assert.deepEqual((await saved()).mirrors,[]);
});

test('reject a different process even when it copies the primary origin',async t=>{
  const root=await testDirectory(t,'mirror-save-');
  const list={active:primary,legacy:primary,servers:[primary]};
  let different=true;
  const fetcher=async address=>{
    const url=new URL(address);
    if(url.origin===other)throw Error('offline');
    if(url.pathname==='/v1/capabilities')return Response.json({origin:primary,version:1,operations:['session.create']});
    return new Response(Buffer.alloc(32,url.origin===backup && different ? 1 : 0).toString('base64'));
  };
  const save=()=>validateNewMirrors(root,list,primary,[other,backup],fetcher);
  await assert.rejects(save(),/Mirror 2/);
  different=false;
  await save();
  different=true;
  await assert.rejects(save(),/Mirror 2/);
});
