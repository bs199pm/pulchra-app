// Disposable storage/process infrastructure only. All account and crypto work
// is performed by the installed SDK and real host in each caller.
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes,createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {createServer} from 'node:net';
import {createSocket} from 'node:dgram';
import {createServer as createHttpServer,request as httpRequest} from 'node:http';
import {once} from 'node:events';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
const exec=promisify(execFile);
const image='mirror.gcr.io/library/postgres@sha256:ece55f7868da684e400f82f1030a050718adbdd65c23aa500c486f6e2950dc0f';
export async function centralServer(t,artifact,{fault,blobQuotaBytes,observeRequest,enableMedia=false,lan}={}){
 const dir=await testDirectory(t,'fe-central-server-'),owner=randomBytes(16).toString('hex'),name='pulchra-fe-'+owner,volume=name+'-data';
 let containerCreated=false,volumeCreated=false,child,proxy,entry;
 const stop=async()=>{if(child&&child.exitCode===null){const exited=once(child,'exit');await exec('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000});await exited;}};
 onCleanup(t,async attempt=>{
  await attempt(stop);
  if(entry)await attempt(()=>entry.close());
  await attempt(async()=>{if(proxy){proxy.closeAllConnections();await new Promise((resolve,reject)=>proxy.close(e=>e?reject(e):resolve()));}});
  if(containerCreated)await attempt(()=>exec('docker',['rm','-f',name],{windowsHide:true,timeout:20000}));
  if(volumeCreated)await attempt(()=>exec('docker',['volume','rm',volume],{windowsHide:true,timeout:20000}));
 });
 assert.equal(createHash('sha256').update(await readFile(artifact.path)).digest('hex'),artifact.sha256);
 const password=randomBytes(24).toString('hex'),envfile=path.join(dir,'database.env');
 await writeFile(envfile,'POSTGRES_PASSWORD='+password+'\nPOSTGRES_DB=pulchra_test\n');
 const docker=async(...args)=>(await exec('docker',args,{windowsHide:true,timeout:30000})).stdout.trim();
 const localPostgres=process.env.PULCHRA_TEST_POSTGRES_BIN || (process.env.PULCHRA_CHAT_DELIVERY==='1'&&process.env.PULCHRA_CHAT_POSTGRES_BIN);
 const databaseName=localPostgres?'postgres':'pulchra_test';
 let databasePort;
 if(localPostgres){
  const bin=localPostgres,cluster=path.join(dir,'pgdata'),pwfile=path.join(dir,'pgpassword');
  const run=(tool,args)=>exec(path.join(bin,tool+'.exe'),args,{windowsHide:true,timeout:tool==='initdb'?120000:30000});
  await writeFile(pwfile,password+'\n',{mode:0o600});
  await run('initdb',['-D',cluster,'-U','postgres','--pwfile='+pwfile,'--auth=scram-sha-256','--encoding=UTF8','--locale=C']);
  const port=createServer();port.listen(0,'127.0.0.1');await once(port,'listening');
  databasePort=port.address().port;await new Promise(resolve=>port.close(resolve));
  await run('pg_ctl',['-D',cluster,'-l',path.join(dir,'postgres.log'),'-o','-h 127.0.0.1 -p '+databasePort,'-w','start']);
  onCleanup(t,async attempt=>attempt(()=>run('pg_ctl',['-D',cluster,'-m','fast','-w','stop'])));
 }else{
  await docker('volume','create','--label','pulchra.test.owner='+owner,volume);volumeCreated=true;
  await docker('run','--detach','--name',name,'--label','pulchra.test.owner='+owner,'--memory','512m','--cpus','1','--env-file',envfile,'--publish','127.0.0.1::5432','--mount','type=volume,src='+volume+',dst=/var/lib/postgresql',image);containerCreated=true;
  let ready=false;for(let i=0;i<40;i++){try{await docker('exec',name,'pg_isready','-h','127.0.0.1','-U','postgres','-d','pulchra_test');ready=true;break;}catch{await new Promise(r=>setTimeout(r,250));}}assert.ok(ready,'PostgreSQL readiness');
  databasePort=(await docker('port',name,'5432/tcp')).split(':').at(-1);
 }
 const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(r=>reservation.close(r));
 const upstream='http://127.0.0.1:'+port,config=path.join(dir,'server.json');let origin=upstream;
 if(fault){
  // Test-only fault boundary. Hosts still sign for the real deployment origin;
  // this proxy never authenticates, signs, decrypts or fabricates success.
  proxy=createHttpServer(async(req,res)=>{
   try{
    let body=Buffer.alloc(0);for await(const chunk of req){body=Buffer.concat([body,chunk]);if(body.length>1024*1024)throw Error('Fixture request bound');}
    const changed=await fault({direction:'request',path:req.url,method:req.method,body});
    if(changed===null){res.destroy();return;}if(changed!==undefined)body=changed;
    const headers={...req.headers};delete headers.host;delete headers['content-length'];delete headers.connection;
    const reply=await fetch(upstream+req.url,{method:req.method,headers,body:req.method==='GET'?undefined:body,redirect:'manual',signal:AbortSignal.timeout(10000)});
    let bytes=Buffer.from(await reply.arrayBuffer());if(bytes.length>1024*1024)throw Error('Fixture response bound');
    const altered=await fault({direction:'response',path:req.url,method:req.method,status:reply.status,body:bytes});
    if(altered===null){res.destroy();return;}if(altered!==undefined)bytes=altered;
    res.writeHead(reply.status,{'Content-Type':reply.headers.get('content-type')??'application/json','Content-Length':bytes.length});res.end(bytes);
   }catch{if(!res.headersSent)res.writeHead(502);res.end();}
  });
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');origin='http://127.0.0.1:'+proxy.address().port;
 }
 if(observeRequest){
  assert.ok(!fault);
  // Stream unchanged bytes, including long-lived change feeds. Observe timing only.
  proxy=createHttpServer((req,res)=>{
   const observed=observeRequest(req.method,req.url,req);
   const forward=httpRequest(upstream+req.url,{method:req.method,headers:{...req.headers,host:new URL(upstream).host}},reply=>{
    observed?.(reply.statusCode,reply);
    res.writeHead(reply.statusCode,reply.headers);
    reply.on('error',()=>res.destroy());
    reply.pipe(res);
   });
   forward.on('error',()=>res.destroy());
   res.on('close',()=>forward.destroy());
   req.pipe(forward);
  });
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');origin='http://127.0.0.1:'+proxy.address().port;
 }
 let media;
 if(lan){
  assert.ok(!proxy && enableMedia);
  entry=await lan.listen(dir,upstream);origin=entry.origin;
 }
 if(enableMedia){
  const addressIp=lan?.address??'127.0.0.1';
  const socket=createSocket('udp4');socket.bind(0,addressIp);await once(socket,'listening');
  const address=addressIp+':'+socket.address().port;await new Promise(done=>socket.close(done));
  media={bind:address,advertised_address:address};
 }
 await writeFile(config,JSON.stringify({media,bind:'127.0.0.1:'+port,public_origin:origin,network_id:'01'.repeat(32),blob_dir:path.join(dir,'blobs'),database_url:'postgresql://postgres:'+password+'@127.0.0.1:'+databasePort+'/'+databaseName,allow_loopback_http:!lan,behind_tls_proxy:!!lan,...(blobQuotaBytes===undefined?{}:{blob_account_quota_bytes:blobQuotaBytes})}));
 await exec(artifact.path,['--migrate','--config',config],{windowsHide:true,timeout:30000});
 const start=async()=>{
  child=spawn(artifact.path,['--config',config],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  const lines=createInterface({input:child.stdout});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server readiness deadline')),15000);child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',()=>{clearTimeout(timer);reject(Error('Server exited before readiness'));});lines.on('line',line=>{if(line.startsWith('listening ')){clearTimeout(timer);resolve();}});});
  assert.equal((await fetch((lan?upstream:origin)+'/health/ready')).status,200);
 };
 await start();if(lan)await lan.ready(entry,media,child.pid);return {origin,ca:entry?.ca,stop,restart:async()=>{await stop();await start();},
  // Negative expiry fixture only: age pending hints in this disposable database.
  // This cannot create/approve membership, supply keys or make an invitation valid.
  expirePendingConversationInvitations:async()=>docker('exec',name,'psql','-U','postgres','-d','pulchra_test','-v','ON_ERROR_STOP=1','-Atc',"UPDATE conversation_requests SET expires_at=extract(epoch from now())::bigint-1 WHERE NOT completed"),
  // Exercise completed cohorts using observations already accepted through the
  // public API. Only analytics timestamps move in this disposable database.
  ageInsightsCohorts:async()=>docker('exec',name,'psql','-U','postgres','-d','pulchra_test','-v','ON_ERROR_STOP=1','-Atc',`
    BEGIN;
    UPDATE insights_coverage SET started_at=started_at-interval '17 days';
    UPDATE community_audit SET accepted_ms=accepted_ms-16*86400000::bigint WHERE action='community.create';
    UPDATE insights_membership SET occurred_at=occurred_at-interval '16 days' WHERE joined;
    UPDATE insights_interactions i SET day=day-(CASE WHEN s.private THEN 7 ELSE 14 END)
      FROM scopes s WHERE i.scope_id=s.id;
    COMMIT`),
  upgrade:async replacement=>{
  assert.equal(createHash('sha256').update(await readFile(replacement.path)).digest('hex'),replacement.sha256);
  await stop();artifact=replacement;
  await exec(artifact.path,['--migrate','--config',config],{windowsHide:true,timeout:30000});await start();
 }};
}
