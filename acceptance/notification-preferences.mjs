import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {testDirectory,onCleanup} from './test-workspace.mjs';
const exec=promisify(execFile);
test('protected notification preferences through packed SDK and actual host',{timeout:90000},async t=>{
 const order=process.env.PULCHRA_FE_ORDER==='1';
 const dir=await testDirectory(t,'fe-notification-preferences-');
 const {artifacts:{host}}=JSON.parse(await readFile(order?'../pulchra-host-v2/test-results/community-order/artifacts.json':'../pulchra-host-v2/test-results/notification-preferences/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-'+(order?'0.2.32':'0.2.29')+'.tgz');
 const report={status:'FAIL',hostSha256:host.sha256,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[]};
 let session,created=false;const password='Notification-Preferences!9-'+randomUUID();
 onCleanup(t,async attempt=>{
  await attempt(async()=>{if(created){if((await session.client.account.session()).phase!=='authenticated')await session.client.account.unlock({passphrase:password});await session.client.account.remove();}});
  await attempt(()=>session?.stop());
  await attempt(()=>writeFile('test-results/'+(order?'fe-community-order':'fe-notification-preferences')+'.json',JSON.stringify({...report,cleanup:'Owned account removal, host stop and disposable storage cleanup'},null,2)+'\n'));
 });
 await writeFile(path.join(dir,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:dir,windowsHide:true,timeout:30000});
 const installed=createRequire(path.join(dir,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 const {connectCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library')));
 const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(r=>reservation.close(r));
 const endpoint='http://127.0.0.1:'+port,config=path.join(dir,'host.json');
 await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+port,data_dir:path.join(dir,'vault'),local_token_stdin:true}));
 const start=()=>startCentralHost({binary:host.path,sha256:host.sha256,config});session=await start();let client=session.client;
 const scope='scope_'+'a'.repeat(52),defaults=order?{communityIDs:[]}:{mutes:{}},value=order?{communityIDs:[scope]}:{mutes:{[scope]:0}};
 const read=client=>order?client.preferences.communityOrder():client.preferences.notifications();
 const write=(client,value)=>order?client.preferences.setCommunityOrder(value):client.preferences.setNotifications(value);
 try{
  await assert.rejects(read(client),e=>e.status===403);
  await client.account.create({username:'warnings_first',passphrase:password,pin:'2468'});created=true;
  assert.deepEqual(await read(client),defaults);
  const alphabet='abcdefghijklmnopqrstuvwxyz234567';
  const scopeAt=n=>'scope_'+'a'.repeat(48)+alphabet[(n>>10)&31]+alphabet[(n>>5)&31]+alphabet[n&31]+'a';
  const maximum=order?{communityIDs:Array.from({length:1024},(_,n)=>scopeAt(n))}:{mutes:Object.fromEntries(Array.from({length:1024},(_,n)=>[scopeAt(n),8_640_000_000_000_000]))};
  assert.deepEqual(await write(client,maximum),maximum);
  assert.deepEqual(await read(client),maximum);
  assert.deepEqual(await write(client,value),value);
  assert.deepEqual(await write(client,value),value);
  if(order){
    await assert.rejects(write(client,{communityIDs:[scope,scope]}),e=>e.status===403);
    await assert.rejects(write(client,{communityIDs:['community_'+'a'.repeat(32)]}),e=>e.status===403);
    await assert.rejects(write(client,{communityIDs:[...maximum.communityIDs,scopeAt(1024)]}),e=>e.status===403);
  }else{
  await assert.rejects(write(client,{mutes:{[scope]:8_640_000_000_000_001}}),e=>e.status===403);
  await assert.rejects(write(client,{mutes:{[scope]:-1}}),e=>e.code==='invalid_request');
  await assert.rejects(write(client,{mutes:{['channel05_'+'a'.repeat(64)]:0}}),e=>e.status===403);
  await assert.rejects(write(client,{mutes:{...maximum.mutes,[scopeAt(1024)]:0}}),e=>e.status===403);
  const expired={mutes:{[scope]:1}};assert.deepEqual(await write(client,expired),expired);
  }
  await write(client,value);
  assert.deepEqual(await read(client),value);
  const denied=connectCentralHost({endpoint,token:'ab'.repeat(32)});
  try{await assert.rejects(read(denied),e=>e.status===403);await assert.rejects(write(denied,defaults),e=>e.status===403);}finally{denied.disconnect();}
  await client.account.focusLock();await assert.rejects(read(client),e=>e.status===403);await client.account.focusPin({code:'2468'});
  await client.account.lock();await assert.rejects(write(client,defaults),e=>e.status===403);
  await session.stop();session=await start();client=session.client;
  await assert.rejects(read(client),e=>e.status===403);await client.account.unlock({passphrase:password});
  assert.deepEqual(await read(client),value);
  await client.account.remove();created=false;
  await client.account.create({username:'warnings_second',passphrase:password});created=true;
  assert.deepEqual(await read(client),defaults);
  report.checks.push('Actual packed SDK defaults, max1024 entries, exact retry, restart persistence, invalid/noncanonical/over-limit denial, wrong bearer, focus/full lock denial and fresh-account isolation');report.status='PASS';
 }catch(e){report.failure={name:e.name,code:e.code,status:e.status,message:e.message};throw e;}
});
