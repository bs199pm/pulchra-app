import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
const exec=promisify(execFile);
test('encrypted emoji catalog through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-community-rules-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/community-emojis/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.28.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 const secret='private_'+randomUUID().replaceAll('-','').slice(0,16);let plaintextSeen=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{if(body?.includes(Buffer.from(secret)))plaintextSeen=true;if(direction==='response'&&status>=400)report.lastDenial={path,status,body:body?.toString().slice(0,160)};}});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-community-emojis.json',JSON.stringify(report,null,2)+'\n'));
 });
 await writeFile(path.join(dir,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:dir,windowsHide:true,timeout:30000});
 const installed=createRequire(path.join(dir,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 const {newRequestId}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library')));
 for(let i=0;i<3;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Capabilities!9-'+randomUUID();
  const a={session,password,launch,created:false};actors.push(a);await session.client.account.create({username:'capability_'+i,passphrase:password});a.created=true;
  a.identity=await session.client.server.enroll();await session.client.identity.publish({username:'capability_'+i,displayName:'Capability '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);
 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Capabilities',visibility:'private'});
 report.stage='verified unpublished state';
 assert.deepEqual(await a.emojis.read(scopeId),{scopeId,items:[],next:null,canManage:true,communityRevision:'1'});
 await assert.rejects(c.emojis.read(scopeId),e=>e.status===403);
 const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});
 report.stage='encrypted image upload and catalog publication';
 const contentBase64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7NsAAAAASUVORK5CYII=';
 const file=await a.file.create({requestId:newRequestId(),scopeId,filename:'emoji.png',mimeType:'image/png',contentBase64});
 for(let step=0;step<4;step++){if((await a.file.upload(file.fileId)).availableRemotely)break;assert.ok(step<3,'upload did not commit within its bounded steps');}
 const emoji={id:'ce_0123456789abcdef0123456789ab',name:secret,aliases:[],imageId:file.fileId,stillId:null};
 const publish={requestId:newRequestId(),scopeId,revision:2,change:{kind:'put',emoji}};
 await assert.rejects(b.emojis.change({...publish,requestId:newRequestId()}),e=>e.status===403);
 delete report.lastDenial;const receipt=await a.emojis.change(publish);assert.equal(receipt.revision,'3');assert.deepEqual(await a.emojis.change(publish),receipt);
 await assert.rejects(a.emojis.change({...publish,change:{kind:'put',emoji:{...emoji,name:'collision'}}}),e=>e.status===403);
 const member=await b.emojis.read(scopeId);assert.deepEqual(member.items,[emoji]);assert.equal(member.canManage,false);assert.equal(member.communityRevision,'3');
 await b.file.download(file.fileId);assert.equal((await b.file.content(file.fileId)).contentBase64,contentBase64);
 report.stage='rename, stale revision, restart and removal';
 const renamed={...emoji,name:'renamed',aliases:[secret]};
 await assert.rejects(a.emojis.change({...publish,requestId:newRequestId()}),e=>e.status===403);
 await a.emojis.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'put',emoji:renamed}});
 await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
 assert.deepEqual((await b.emojis.read(scopeId)).items,[renamed]);
 const remove={requestId:newRequestId(),scopeId,revision:4,change:{kind:'remove',emojiId:emoji.id}};
 const removed=await a.emojis.change(remove);assert.deepEqual(await a.emojis.change(remove),removed);assert.deepEqual((await b.emojis.read(scopeId)).items,[]);
 await assert.rejects(b.emojis.read(scopeId,'invalid'),e=>e.status===403);
 assert.equal(plaintextSeen,false);
 report.status='PASS';report.checks=['Authoritative empty catalog','Outsider and member-write denial','Host-encrypted image and catalog roundtrip','Immutable exact retry and changed retry rejection','Stale community revision rejected','Rename preserves image and aliases','Server and recipient restart','Removal and exact removal retry','Malformed cursor rejected','No plaintext name observed at public server'];
});
