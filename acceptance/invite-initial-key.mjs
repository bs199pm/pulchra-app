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
test('initial invitation keys with unpublished profiles through actual hosts',{timeout:600000},async t=>{
 const transfers=process.env.PULCHRA_FE_FILE_TRANSFERS==='1';
 const roleIcon=process.env.PULCHRA_FE_ROLE_ICON_API==='1';
 const roleMember=process.env.PULCHRA_FE_ROLE_ORDER_MEMBER==='1';
 const roleReorder=process.env.PULCHRA_FE_ROLE_ORDER_API==='1';
 const roleMetadata=process.env.PULCHRA_FE_ROLE_METADATA==='1';
 const soloRole=process.env.PULCHRA_FE_SOLO_ROLE==='1'||roleMetadata||roleReorder;
 const lostGrant=process.env.PULCHRA_FE_LOST_INITIAL_GRANT==='1';
 const issuerAutomatic=process.env.PULCHRA_FE_AUTO_ISSUER==='1';
 const expiry=process.env.PULCHRA_FE_INITIAL_KEY_EXPIRY==='1';
 const automatic=process.env.PULCHRA_FE_AUTO_INITIAL_KEY==='1';
 const reportName=roleIcon?'fe-role-icon-api':roleMember?'fe-role-order-member':roleReorder?'fe-role-order-api':roleMetadata?'fe-role-metadata':soloRole?'fe-solo-role':transfers?'fe-file-transfers':lostGrant?'fe-invite-auto-issuer-retry':issuerAutomatic?'fe-invite-auto-issuer':expiry?'fe-invite-auto-key-expiry':automatic?'fe-invite-auto-initial-key':'fe-invite-initial-key';
 const dir=await testDirectory(t,'fe-invite-initial-key-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/invite-decision/artifacts.json','utf8'));
 const archive=path.resolve(process.env.PULCHRA_FE_SDK_ARCHIVE??'../pulchra-standard-library/dist/pulchra-standard-library-0.2.43.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),stage:'setup',limits:'SDK-driven initial key path; automatic host/UI orchestration remains pending.'};
 let corruptPackage=false,dropGrant=lostGrant,grantResponse=false,grantRequests=0;const packageStatuses=[];
 let transferFault,roleRecords=0,dropReorder=false,reorderResponse=false;const reorderStatuses=[];
 const remote=await centralServer(t,artifacts.server,{fault:frame=>{
  if((roleReorder||roleMember)&&frame.path==='/v1/operations'){if(frame.direction==='request')reorderResponse=Buffer.from(JSON.parse(frame.body).record,'base64').includes(Buffer.from('role.reorder'));else if(reorderResponse){reorderStatuses.push(frame.status);if(dropReorder&&frame.status===201){dropReorder=false;return null;}}}
  if(transferFault&&frame.direction==='response'&&frame.method==='GET'&&frame.path.includes('/chunks/'))return transferFault(frame);
  if(roleMetadata&&frame.path==='/v1/operations'&&frame.direction==='request'){const record=Buffer.from(JSON.parse(frame.body).record,'base64');if(record.includes(Buffer.from('role.put'))||record.includes(Buffer.from('role.protected'))){roleRecords++;for(const text of ['First role','Encrypted role appearance','Updated private appearance'])assert.equal(record.includes(Buffer.from(text)),false);}}
  if(frame.path==='/v1/operations'&&frame.direction==='request'){grantResponse=Buffer.from(JSON.parse(frame.body).record,'base64').includes(Buffer.from('key.provision'));if(grantResponse)grantRequests++;}
  if(frame.path==='/v1/operations'&&frame.direction==='response'&&grantResponse&&dropGrant&&frame.status===201){dropGrant=false;grantResponse=false;return null;}
  if(frame.direction==='response'&&frame.path.endsWith('/key-package'))packageStatuses.push(frame.status);
  if(corruptPackage&&frame.direction==='response'&&frame.path.endsWith('/key-package')&&frame.status===200){const v=JSON.parse(frame.body);v.mlDsa65=(v.mlDsa65[0]==='A'?'B':'A')+v.mlDsa65.slice(1);return Buffer.from(JSON.stringify(v));}
 }}),actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/'+reportName+'.json',JSON.stringify(report,null,2)+'\n'));
 });
 await writeFile(path.join(dir,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:dir,windowsHide:true,timeout:30000});
 const installed=createRequire(path.join(dir,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 const {newRequestId}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library')));
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,...(roleIcon?{media_tools_dir:path.resolve('../pulchra-host-v2/media-tools')}:{}),allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='InitialKey!9-'+randomUUID();
  const a={session,password,launch,created:false};actors.push(a);await session.client.account.create({username:'private_invitee_'+i,passphrase:password});a.created=true;a.identity=await session.client.server.enroll();
 }
 let [a,b]=actors.map(v=>v.session.client);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Initial private key',description:'Encrypted membership metadata',visibility:'private'});
 if(roleIcon){
  report.stage='existing device image decoder through authenticated SDK';
  const ffmpeg=path.resolve('../pulchra-host-v2/media-tools/ffmpeg.exe');
  const generated=await exec(ffmpeg,['-v','error','-f','lavfi','-i','testsrc=size=32x32:rate=2:duration=1','-frames:v','2','-f','gif','pipe:1'],{encoding:'buffer',windowsHide:true,timeout:10000});
  const input={contentBase64:generated.stdout.toString('base64'),crop:{x:0.5,y:0.5,zoom:1}};
  const cache=await a.file.cache();const animated=await a.asset.roleIcon(input);assert.equal(animated.status,'ready');
  const packed=Buffer.from(animated.iconImage,'base64');assert.ok(packed.length<=6144);const length=packed.readUInt32BE();
  const main=packed.subarray(4,4+length),still=packed.subarray(4+length);assert.equal(main.subarray(1,4).toString(),'PNG');assert.equal(still.subarray(8,12).toString(),'WEBP');
  const probe=async bytes=>{const file=path.join(dir,'normalized-icon');await writeFile(file,bytes);const r=await exec(path.resolve('../pulchra-host-v2/media-tools/ffprobe.exe'),['-v','error','-count_frames','-show_entries','stream=width,height,nb_read_frames','-of','json',file],{windowsHide:true,timeout:10000});return JSON.parse(r.stdout).streams[0];};
  assert.deepEqual(await probe(main),{width:16,height:16,nb_read_frames:'2'});assert.deepEqual(await probe(still),{width:16,height:16,nb_read_frames:'1'});
  assert.deepEqual(await a.file.cache(),cache,'Normalization must not allocate file/cache records');
  const large=await exec(ffmpeg,['-v','error','-f','lavfi','-i','testsrc=size=32x32:rate=20:duration=5','-frames:v','100','-f','gif','pipe:1'],{encoding:'buffer',windowsHide:true,timeout:10000});
  assert.deepEqual(await a.asset.roleIcon({...input,contentBase64:large.stdout.toString('base64')}),{status:'too_large'});
  await assert.rejects(a.asset.roleIcon({contentBase64:Buffer.from('invalid image').toString('base64'),crop:null}),e=>e.status===403);
  await assert.rejects(a.asset.roleIcon({...input,crop:{x:2,y:0.5,zoom:1}}),e=>e.status===403);
  await a.account.lock();await assert.rejects(a.asset.roleIcon(input),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:1,change:{kind:'put',roleId:'role_'+'b'.repeat(51)+'a',roleRevision:0,position:1,permissions:1,name:'Animated icon',appearance:{description:'',color:null,iconImage:animated.iconImage,mentionable:false,displaySeparately:false}}});
  await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  assert.equal((await a.roles.list(scopeId)).roles['role_'+'b'.repeat(51)+'a'].appearance.iconImage,animated.iconImage);
  report.iconChecks=['Actual pinned host decoder emits16px animated PNG plus static WebP','Malformed input and invalid crop rejected','Locked account denied','No file cache allocation','Encrypted role icon survives host restart'];report.status='PASS';report.limits='Actual SDK/host icon path; rendered crop/preview and oversized-animation presentation pending.';return;
 }
 if(soloRole){
  report.stage='first role in a fresh solo community';
  const input={requestId:newRequestId(),scopeId,revision:1,change:{kind:'put',roleId:'role_'+'b'.repeat(51)+'a',roleRevision:0,position:1,permissions:1,name:'First role'}};
  const appearance={description:'Encrypted role appearance',color:'#123ABC',iconImage:null,mentionable:true,displaySeparately:true};
  if(roleMetadata)input.change.appearance=appearance;
  const receipt=await a.roles.change(input);assert.equal(receipt.revision,'2');assert.equal(receipt.sequence,'2');assert.deepEqual(await a.roles.change(input),receipt);
  assert.equal((await a.roles.list(scopeId)).roles[input.change.roleId].name,'First role');
  await assert.rejects(a.roles.change({...input,change:{...input.change,name:'Changed replay'}}),e=>e.status===403);
  await assert.rejects(b.roles.change({...input,requestId:newRequestId()}),e=>e.status===403);
  await assert.rejects(a.roles.change({...input,requestId:newRequestId(),change:{...input.change,roleRevision:1,name:'Stale revision'}}),e=>e.status===403);
  await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  assert.equal((await a.roles.list(scopeId)).roles[input.change.roleId].name,'First role');assert.deepEqual(await a.roles.change(input),receipt);
  if(roleReorder){
   report.stage='atomic rank permutation with lost acknowledgement';
   const first=input.change.roleId,second='role_'+'c'.repeat(51)+'a';
   await a.roles.change({requestId:newRequestId(),scopeId,revision:2,change:{kind:'put',roleId:second,roleRevision:0,position:2,permissions:1,name:'Second role'}});
   const order={requestId:newRequestId(),scopeId,revision:3,change:{kind:'reorder',roles:[{roleId:second,roleRevision:1},{roleId:first,roleRevision:1}]}};
   await assert.rejects(a.roles.change({...order,requestId:newRequestId(),change:{kind:'reorder',roles:[order.change.roles[0],order.change.roles[0]]}}),e=>e.status===403);
   await assert.rejects(b.roles.change(order),e=>e.status===403);
   dropReorder=true;await assert.rejects(a.roles.change(order),e=>e.status===503||e.uncertain);assert.equal(dropReorder,false);
   const reordered=await a.roles.change(order);assert.equal(reordered.revision,'4');assert.deepEqual(await a.roles.change(order),reordered);
   await assert.rejects(a.roles.change({...order,change:{...order.change,roles:[...order.change.roles].reverse()}}),e=>e.status===403);
   await assert.rejects(a.roles.change({...order,requestId:newRequestId()}),e=>e.status===403);
   const before=await a.roles.list(scopeId);assert.equal(before.roles[first].position,2);assert.equal(before.roles[second].position,1);assert.equal(before.roles[first].revision,2);assert.equal(before.roles[first].name,'First role');
   await actors[0].session.stop();await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
   assert.deepEqual(await a.roles.change(order),reordered);assert.deepEqual(await a.roles.list(scopeId),before);
   // A fresh post-restart operation also exercises the persisted server ranks.
   await a.roles.change({requestId:newRequestId(),scopeId,revision:4,change:{kind:'reorder',roles:[{roleId:first,roleRevision:2},{roleId:second,roleRevision:2}]}});
   const after=await a.roles.list(scopeId);assert.equal(after.revision,'5');assert.equal(after.roles[first].position,1);assert.equal(after.roles[second].position,2);
   report.reorderChecks=['Atomic two-role rank permutation','Accepted response loss and exact retry','Duplicate IDs, altered retry, stale revision and outsider rejected','Host/server restart preserves ranks and exact receipt','Fresh reverse permutation after restart'];
   report.limits='Actual installed SDK and host/server API; rendered Move control and admitted lower-rank actor denial remain pending.';report.status='PASS';return;
  }
  if(roleMetadata){
   const catalog=await a.roles.list(scopeId);assert.equal(catalog.revision,'2');assert.equal(catalog.through,'2');assert.equal(catalog.roles['protected:5'].position,4294967295);assert.deepEqual(catalog.roles[input.change.roleId].appearance,appearance);
   const update={requestId:newRequestId(),scopeId,revision:2,change:{...input.change,roleRevision:1,appearance:{...appearance,description:'Updated private appearance',color:null,mentionable:false}}};
   await assert.rejects(a.roles.change({...update,requestId:newRequestId(),change:{...update.change,appearance:{...appearance,description:'x'.repeat(2049)}}}),e=>e.status===403);
   await assert.rejects(a.roles.change({...update,requestId:newRequestId(),change:{...update.change,appearance:{...appearance,iconImage:btoa('invalid')}}}),e=>e.status===403);
   const updated=await a.roles.change(update);assert.equal(updated.revision,'3');assert.deepEqual(await a.roles.change(update),updated);
   assert.deepEqual((await a.roles.list(scopeId)).roles[input.change.roleId].appearance,update.change.appearance);
   await a.roles.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'protected',roleKind:5,roleRevision:0,position:4294967295,permissions:Number(((1n<<50n)-1n)&~(1n<<23n)&~(1n<<40n)),name:'Private owner',appearance}});
   assert.deepEqual((await a.roles.list(scopeId)).roles['protected:5'].appearance,appearance);
   await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
   assert.deepEqual((await a.roles.list(scopeId)).roles[input.change.roleId].appearance,update.change.appearance);
   assert.deepEqual((await a.roles.list(scopeId)).roles['protected:5'].appearance,appearance);
   await a.roles.change({requestId:newRequestId(),scopeId,revision:4,change:{kind:'delete',roleId:input.change.roleId,roleRevision:2}});
   assert.equal((await a.roles.list(scopeId)).roles[input.change.roleId],undefined);assert.ok(roleRecords>=3);
   report.appearanceChecks=['Encrypted name/description absent from signed public records','Description/color/flags and protected role appearance survive restart','Malformed icon and oversized description rejected','Update exact replay and deletion verified'];
  }
  report.checks=['First solo role uses actual revision1/sequence2','Exact retry before/after restart','Changed retry and stale revision reject','Non-member mutation denied'];report.limits='Producer role API only; rendered role administration and richer metadata remain pending.';
  report.status='PASS';return;
 }
 await a.invite.change({requestId:newRequestId(),scopeId,revision:1,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
 const token=(await a.invite.change({requestId:newRequestId(),scopeId,revision:2,change:{kind:'create',duration:null,maxUses:null,automatic:false}})).invite;
 const inspectionInput={scopeId,inviteId:token.inviteId,serverUrl:token.serverUrl,networkId:token.networkId,token:token.token,previewCapability:token.previewCapability};
 const {previewCapability,...withoutCapability}=inspectionInput;
 const limited=await b.invite.inspect(withoutCapability);assert.equal(limited.preview,null);
 const prekey={requestId:newRequestId(),scopeId,senderIdentity:limited.issuerIdentity,senderDevice:limited.issuerDevice};
 await assert.rejects(b.prekey.publish(prekey),e=>e.status===403);
 await assert.rejects(b.invite.inspect({...inspectionInput,previewCapability:Buffer.alloc(32,7).toString('base64')}),e=>e.status===403);
 await assert.rejects(b.prekey.publish(prekey),e=>e.status===403);
 const inspection=await b.invite.inspect(inspectionInput);
 assert.equal(inspection.preview.name,'Initial private key');
 await assert.rejects(b.community.get(scopeId),e=>e.status===403);
 const redeem={requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:token.serverUrl,networkId:token.networkId,token:token.token,previewCapability:token.previewCapability}};
 await b.invite.change(redeem);
 if(automatic){await assert.rejects(b.keys.accept({scopeId,prekeyRequestId:prekey.requestId}),e=>e.status===403);assert.equal(packageStatuses.at(-1),403);}
 report.stage='prepare initial prekey using verified invitation issuer without public profile';
 let offer;if(!automatic)offer=await b.prekey.publish(prekey);else await b.invite.refresh(redeem.requestId);
 const review=(await a.invite.pending({scopeId,after:0})).requests[0];
 await a.invite.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true}});
 assert.equal((await b.invite.refresh(redeem.requestId)).keyStatus,'pending_client_grant');
 if(automatic)assert.equal(packageStatuses.at(-1),202);
 report.stage='existing host provisioning and acceptance';
 if(automatic){await b.invite.refresh(redeem.requestId);const discovered=await a.prekey.discover({scopeId,ownerDevice:review.deviceId,after:''});assert.equal(discovered.offers.length,1,'Recipient refresh publishes its own initial prekey');offer=discovered.offers[0];await actors[1].session.stop();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});await remote.restart();await b.invite.refresh(redeem.requestId);assert.deepEqual((await a.prekey.discover({scopeId,ownerDevice:review.deviceId,after:''})).offers,discovered.offers);}
 if(expiry){report.stage='real prekey expiry';for(let i=0;i<11;i++){await new Promise(resolve=>setTimeout(resolve,30000));console.info('Prekey expiry wait '+(i+1)+'/11');}await b.invite.refresh(redeem.requestId);const renewed=await a.prekey.discover({scopeId,ownerDevice:review.deviceId,after:''});assert.equal(renewed.offers.length,1);assert.notEqual(renewed.offers[0].prekeyId,offer.prekeyId);offer=renewed.offers[0];report.expiry='PASS: expired offer replaced through real refresh and authorized discovery';}
 const grant={requestId:newRequestId(),scopeId,recipientIdentity:review.identityId,recipientDevice:review.deviceId,prekeyId:offer.prekeyId};
 if(issuerAutomatic){report.stage='host-owned initial key producer';if(lostGrant){await assert.rejects(a.history.refresh({scopeId,produce:true}));assert.equal(dropGrant,false);}else assert.equal((await a.history.refresh({scopeId,produce:true})).status,'initial_key_granted');await a.history.refresh({scopeId,produce:true});}else{await a.keys.provision(grant);await a.keys.provision(grant);}
 if(automatic){corruptPackage=true;await assert.rejects(b.invite.refresh(redeem.requestId),e=>e.status===403);corruptPackage=false;assert.equal((await b.invite.status(redeem.requestId)).keyStatus,'pending_client_grant');}
 if(automatic){assert.equal((await b.invite.refresh(redeem.requestId)).keyStatus,'ready');}else await b.keys.accept({scopeId,prekeyRequestId:prekey.requestId});
 assert.equal((await b.community.get(scopeId)).name,'Initial private key');
 for(const actor of actors){await actor.session.stop();actor.session=await startCentralHost(actor.launch);await actor.session.client.account.unlock({passphrase:actor.password});}
 [a,b]=actors.map(v=>v.session.client);await remote.restart();
 if(automatic){assert.equal((await b.invite.refresh(redeem.requestId)).keyStatus,'ready');}else await b.keys.accept({scopeId,prekeyRequestId:prekey.requestId});
 assert.equal((await b.community.get(scopeId)).description,'Encrypted membership metadata');
 if(roleMember){
  report.stage='admitted-member authorization and received role projection';
  const sync=async client=>{for(let i=0;i<8;i++){if(!(await client.message.sync(scopeId)).hasMore)return;}assert.fail('Role synchronization did not finish');};
  await sync(a);const ids=['d','e','f','g'].map(c=>'role_'+c.repeat(51)+'a');
  const change=async(client,mutation)=>client.roles.change({requestId:newRequestId(),scopeId,revision:Number((await client.roles.list(scopeId)).revision),change:mutation});
  for(let i=0;i<4;i++)await change(a,{kind:'put',roleId:ids[i],roleRevision:0,position:i+1,permissions:i===2?1+(1<<19):1,name:'Ordered role '+i});
  await sync(b);
  const rolePair=(catalog,indices)=>({kind:'reorder',roles:indices.map(i=>({roleId:ids[i],roleRevision:catalog.roles[ids[i]].revision}))});
  await assert.rejects(change(b,rolePair(await b.roles.list(scopeId),[1,0])),e=>e.status===403);
  assert.equal(reorderStatuses.at(-1),403,'Admitted denial must reach the real server');
  await change(a,{kind:'assign',roleId:ids[2],roleRevision:1,identityId:actors[1].identity.identityId});await sync(b);
  const caps=await b.channel.capabilities(scopeId);assert.equal(caps.highestRolePosition,3);
  await assert.rejects(change(b,rolePair(await b.roles.list(scopeId),[0,3])),e=>e.status===403);assert.equal(reorderStatuses.at(-1),403);
  const before=await b.roles.list(scopeId);await change(b,rolePair(before,[1,0]));await sync(a);
  let owner=await a.roles.list(scopeId),member=await b.roles.list(scopeId);assert.deepEqual(owner,member);assert.equal(owner.roles[ids[0]].position,2);assert.equal(owner.roles[ids[1]].position,1);
  assert.deepEqual(owner.roles[ids[2]].members,[actors[1].identity.identityId]);assert.equal(owner.roles[ids[3]].position,4);
  for(const actor of actors){await actor.session.stop();}await remote.restart();for(const actor of actors){actor.session=await startCentralHost(actor.launch);await actor.session.client.account.unlock({passphrase:actor.password});}[a,b]=actors.map(v=>v.session.client);
  assert.deepEqual(await a.roles.list(scopeId),owner);assert.deepEqual(await b.roles.list(scopeId),member);
  report.roleMemberChecks=['Legitimate invitation, approval, key provision and acceptance','Admitted unprivileged reorder reaches server and is denied','Manage-roles delegation cannot reorder a higher role','Authorized lower-role permutation received by independent host','Assignments, untouched rank and both projections survive restart'];
 }
 if(transfers){
  report.stage='actual download progress';
  assert.deepEqual(await b.file.transfers({limit:32}),{items:[],next:null});
  await assert.rejects(b.file.transfers({limit:33}),e=>e.status===403);
  const contentBase64=Buffer.alloc(180000,37).toString('base64');
  const file=(await a.file.create({requestId:newRequestId(),scopeId,filename:'progress.bin',mimeType:'application/octet-stream',contentBase64})).fileId;
  for(let i=0;i<8;i++){if((await a.file.upload(file)).availableRemotely)break;assert.ok(i<7);}
  await a.message.send({requestId:newRequestId(),scopeId,text:'Transfer evidence',attachments:[file]});
  for(let i=0;i<8;i++){if(!(await b.message.sync(scopeId)).hasMore)break;assert.ok(i<7);}
  assert.deepEqual((await a.file.transfers({limit:32})).items,[],'Local authoring is not a download');
  assert.deepEqual((await b.file.transfers({limit:32})).items,[],'Unrequested attachments are not queued downloads');
  let arrived,release;
  const waiting=new Promise(resolve=>{arrived=resolve;});
  const held=new Promise(resolve=>{release=resolve;});
  transferFault=frame=>{if(frame.path.endsWith('/chunks/1')){arrived();return held;}};
  const download=b.file.download(file).then(()=>assert.fail('Interrupted download must reject'),error=>assert.ok(error.status===503||error.uncertain));
  try{
   await Promise.race([waiting,new Promise((_,reject)=>setTimeout(()=>reject(Error('Chunk barrier timeout')),10000))]);
   const row=(await b.file.transfers({limit:32})).items.find(row=>row.fileId===file);
   assert.equal(row.state,'downloading');assert.equal(row.receivedCiphertextBytes,65536);assert.ok(row.totalCiphertextBytes>65536);
   if(b.file.watchTransfers){const cancellation=new AbortController(),watch=b.file.watchTransfers({signal:cancellation.signal});assert.deepEqual((await watch.next()).value,[row]);cancellation.abort();await assert.rejects(watch.next());}
  }finally{release(null);}
  await download;transferFault=undefined;
  assert.equal((await b.file.transfers({limit:32})).items[0].state,'interrupted');
  await actors[1].session.stop();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
  assert.equal((await b.file.transfers({limit:32})).items[0].state,'interrupted');
  transferFault=frame=>{const bytes=Buffer.from(frame.body);bytes[0]^=1;return bytes;};
  await assert.rejects(b.file.download(file),e=>e.status===403);transferFault=undefined;
  assert.deepEqual((await b.file.transfers({limit:32})).items,[],'Corrupt transfer is not complete');
  await b.file.download(file);assert.equal((await b.file.content(file)).contentBase64,contentBase64);
  const complete=(await b.file.transfers({limit:32})).items[0];assert.equal(complete.state,'complete');assert.equal(complete.receivedCiphertextBytes,complete.totalCiphertextBytes);
  await b.account.lock();await assert.rejects(b.file.transfers({limit:32}),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});
  await b.file.evict(file);assert.deepEqual((await b.file.transfers({limit:32})).items,[]);
  report.transferChecks=['Actual active bytes behind chunk barrier','Interrupted transfer survives restart','Corrupt ciphertext never complete','Validated decrypted content only after completion','Locked read denied','Eviction removes completion','Local authoring and unrequested files excluded'];
 }
 if(automatic){
  for(let i=0;i<8;i++){const page=await a.message.sync(scopeId);if(!page.hasMore)break;}
  const revision=Number((await a.invite.policy(scopeId)).revision);
  await a.member.remove({requestId:newRequestId(),scopeId,revision,identityId:actors[1].identity.identityId});
  await assert.rejects(b.invite.refresh(redeem.requestId),e=>e.status===403);assert.equal(packageStatuses.at(-1),403);
  await assert.rejects(b.community.get(scopeId),e=>e.status===403);
  report.automaticChecks=['Host generates and republishes one stable prekey','Pending restart preserves offer','Tampered package is rejected before readiness','Refresh accepts/decrypts without caller prekey IDs','Unauthorized package read stays403; authorized missing package202','Revocation remains403 after key possession'];
 }
 if(issuerAutomatic){assert.equal(grantRequests,1);report.issuer='PASS: bounded host producer sends one initial key grant'+(lostGrant?' despite lost accepted response':'');}
 report.status='PASS';report.stage='complete';report.checks=['Missing/wrong preview capability does not create trusted contact','Unpublished issuer and applicant','Verified invitation credentials only','No content access before admission','Existing signed approval and host-owned prekeys','Existing encrypted key provisioning and acceptance','Exact grant retry and restart'];
});
