import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
test('central event acceptance time for bounded cleanup',{timeout:120000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-metadata-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/departure-cleanup-normal/artifacts.json','utf8'));
 if(process.env.PULCHRA_CLEANUP_HOST)artifacts.host=JSON.parse(await readFile(process.env.PULCHRA_CLEANUP_HOST,'utf8')).artifacts.host;
 const replacement=process.env.PULCHRA_CLEANUP_SERVER?JSON.parse(await readFile(process.env.PULCHRA_CLEANUP_SERVER,'utf8')).artifacts.server:null;
 const report={status:'FAIL',artifacts,replacement,checks:[]};let host,denyNext=false,denyAgeNext=false;const pages=[];
 onCleanup(t,async attempt=>{
  await attempt(async()=>{if(host)await host.client.account.remove();});await attempt(()=>host?.stop());
  await attempt(()=>writeFile('test-results/fe-cleanup-metadata.json',JSON.stringify(report,null,2)+'\n'));
 });
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path:route,status,body})=>{
  if(direction==='response'&&status===200&&/\/v1\/scopes\/[^/]+\/events\?/.test(route)){
   const page=JSON.parse(body);pages.push(page);
   if(denyAgeNext&&page.events.length){denyAgeNext=false;const changed=structuredClone(page);changed.events[0].acceptedAtMs='01';return Buffer.from(JSON.stringify(changed));}
   if(denyNext&&page.events.length){denyNext=false;const changed=structuredClone(page),signature=Buffer.from(changed.events[0].ed25519,'base64');signature[0]^=1;changed.events[0].ed25519=signature.toString('base64');return Buffer.from(JSON.stringify(changed));}
  }
 }});
 const config=path.join(dir,'host.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault'),allow_loopback_server_http:true,default_server_url:remote.origin}));
 const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},password='Cleanup!9-'+randomUUID();
 host=await startCentralHost(launch);let client=host.client;
 await client.account.create({username:'cleanup_metadata',passphrase:password});await client.server.enroll();
 const {scopeId}=await client.community.create({requestId:newRequestId(),name:'Cleanup timestamps',visibility:'private'});
 await client.message.sync(scopeId);
 await client.message.send({requestId:newRequestId(),scopeId,text:'Before schema upgrade'});
 if(replacement)await remote.upgrade(replacement);pages.length=0;
 const lower=Date.now()-2000;const request={requestId:newRequestId(),scopeId,text:'After schema upgrade'};
 const sent=await client.message.send(request);denyNext=true;await assert.rejects(client.message.sync(scopeId),error=>error.status===403);
 assert.ok(pages.length);const events=pages.flatMap(page=>page.events);
 assert.ok(events.every(event=>Object.hasOwn(event,'acceptedAtMs')),'Authenticated event API must expose explicit known or unknown acceptance time');
 const known=events.filter(event=>event.acceptedAtMs!==null);
 assert.ok(known.length);for(const event of known){assert.match(event.acceptedAtMs,/^[1-9][0-9]*$/);assert.ok(Number(event.acceptedAtMs)>=lower&&Number(event.acceptedAtMs)<=Date.now()+2000);}
 if(replacement){assert.ok(events.some(event=>event.acceptedAtMs===null));report.checks.push('Pre-upgrade events remain explicitly unknown; no fabricated migration age');}
 const snapshot=known.map(({sequence,acceptedAtMs})=>({sequence,acceptedAtMs}));
 await remote.restart();
 if(process.env.PULCHRA_CLEANUP_HOST){denyAgeNext=true;await assert.rejects(client.message.sync(scopeId),error=>error.status===403);}
 await client.message.sync(scopeId);
 assert.deepEqual(pages.at(-1).events.map(({sequence,acceptedAtMs})=>({sequence,acceptedAtMs})),events.map(({sequence,acceptedAtMs})=>({sequence,acceptedAtMs})));
 assert.deepEqual(await client.message.send(request),sent);
 assert.equal((await client.message.read(scopeId)).messages.filter(message=>message.text==='After schema upgrade').length,1);
 if(process.env.PULCHRA_CLEANUP_ITEMS==='1'){
  const file=await client.file.create({requestId:newRequestId(),scopeId,filename:'cleanup-age.txt',mimeType:'text/plain',contentBase64:Buffer.from('Retain file metadata').toString('base64')});
  for(let step=0;step<4;step++){if((await client.file.upload(file.fileId)).availableRemotely)break;assert.ok(step<3,'upload did not commit within its bounded steps');}denyAgeNext=true;
  await assert.rejects(client.message.sync(scopeId),error=>error.status===403);await client.message.sync(scopeId);
  assert.equal((await client.file.remote(file.fileId)).state,'committed');
  const operationId=(await client.message.read(scopeId)).messages.find(message=>message.text==='After schema upgrade').operationId;
  const reaction={requestId:newRequestId(),scopeId,operationId,revision:0,active:true,reaction:'age-test'};
  await client.message.react(reaction);denyAgeNext=true;
  await assert.rejects(client.message.sync(scopeId),error=>error.status===403);await client.message.sync(scopeId);
  assert.equal((await client.message.reactions({scopeId,operationId})).counts['age-test'],1);
  report.checks.push('Independent blob-reserve and reaction event ages reject malformed metadata atomically; valid retries preserve file and reaction APIs');
 }
 if(process.env.PULCHRA_CLEANUP_DELETE==='1'){
  const target=(await client.message.read(scopeId)).messages.find(message=>message.text==='After schema upgrade');
  const cleanupRevision=Number((await client.roles.list(scopeId)).revision);
  await assert.rejects(client.message.remove({requestId:newRequestId(),scopeId,operationId:target.operationId,objectRevision:Number(target.objectRevision),cleanupRevision:cleanupRevision+1}),error=>error.status===403);
  assert.equal((await client.message.read(scopeId)).messages.filter(message=>message.operationId===target.operationId).length,1);
  const deletion={requestId:newRequestId(),scopeId,operationId:target.operationId,objectRevision:Number(target.objectRevision),cleanupRevision};
  const receipt=await client.message.remove(deletion);assert.equal(receipt.deleted,true);
  await remote.restart();assert.deepEqual(await client.message.remove(deletion),receipt);
  await assert.rejects(client.message.remove({...deletion,cleanupRevision:cleanupRevision+1}),error=>error.status===403);
  await client.message.sync(scopeId);
  assert.equal((await client.message.read(scopeId)).messages.filter(message=>message.operationId===target.operationId).length,0);
  report.checks.push('Host signs cleanup-marked deletion; stale community revision denied without deletion; current owner deletion and exact retry across server restart succeed; altered retry denied; normal host sync consumes tombstone');
 }
 if(process.env.PULCHRA_CLEANUP_HOST){
  const before=await client.message.read(scopeId);await client.account.lock();await host.stop();host=await startCentralHost(launch);client=host.client;
  await client.account.unlock({passphrase:password});assert.deepEqual(await client.message.read(scopeId),before);
  report.checks.push('Malformed age rejects the entire sync page; authentic retry succeeds; protected records remain readable through unchanged SDK after locked host restart');
 }
 report.status='PASS';report.timestamps=snapshot;report.checks.push('Legitimate SDK creates signed encrypted records; authenticated public server event metadata is bounded current time','Tampered signature rejected without cursor advancement; server restart returns identical event times; exact retry retains one decrypted message');
 report.sdkSha256=createHash('sha256').update(await readFile(process.env.PULCHRA_CLEANUP_SDK??'vendor/pulchra-standard-library-0.2.56.tgz')).digest('hex');
});
