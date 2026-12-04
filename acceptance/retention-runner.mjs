import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('host retention runs without an SDK executor and persists across restart',{timeout:150000},async t=>{
 const dir=await testDirectory(t,'fe-retention-runner-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/retention-runner/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,clock:'Only authenticated serverTime response is advanced; no elapsed-day soak claim',checks:[]};
 let offset=0,commits=0,session,created=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(direction==='response'&&status===200&&path==='/v1/signals/session'&&offset){const value=JSON.parse(body);value.serverTime=String(Number(value.serverTime)+offset);return Buffer.from(JSON.stringify(value));}
  if(direction==='response'&&status>=200&&status<300&&path.endsWith('/operations'))commits++;
 }});
 const password='Retention!9-'+randomUUID();
 onCleanup(t,async attempt=>{if(session){if(created)await attempt(()=>session.client.account.remove());await attempt(()=>session.stop());}await attempt(()=>writeFile('test-results/fe-retention-runner.json',JSON.stringify(report,null,2)+'\n'));});
 const config=path.join(dir,'host.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault'),allow_loopback_server_http:true,default_server_url:remote.origin}));
 const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};
 session=await startCentralHost(launch);let client=session.client;
 await client.account.create({username:'retention_runner',passphrase:password});created=true;await client.server.enroll();
 const root=await client.community.create({requestId:newRequestId(),name:'Retention',visibility:'private'});
 const channel=await client.channel.create({requestId:newRequestId(),parentScopeId:root.scopeId,parentRevision:Number((await client.roles.list(root.scopeId)).revision),name:'Automatic',private:false});
 const scope=channel.scopeId;
 await client.message.send({requestId:newRequestId(),scopeId:scope,text:'Expires automatically'});
 await client.channel.retention(scope);
 const initial=await client.channel.retention(scope);
 report.stage='enable and disconnect';offset=2*86400;
 await client.channel.setRetention({requestId:newRequestId(),scopeId:scope,revision:Number(initial.scopeRevision),days:1});
 const before=commits;await client.disconnect();
 for(let i=0;i<100&&commits===before;i++)await new Promise(r=>setTimeout(r,100));
 assert.ok(commits>before,'Host must commit deletion while SDK disconnected');
 await session.stop();await remote.restart();session=await startCentralHost(launch);client=session.client;await client.account.unlock({passphrase:password});
 await client.channel.retention(scope);assert.equal((await client.message.read(scope)).messages.length,0);
 report.checks.push('Enabled policy deletes expired message with SDK disconnected; server/host restart preserves deletion');
 report.stage='disable and preserve';
 const enabled=await client.channel.retention(scope);await client.channel.setRetention({requestId:newRequestId(),scopeId:scope,revision:Number(enabled.scopeRevision),days:null});await client.channel.retention(scope);
 await client.message.send({requestId:newRequestId(),scopeId:scope,text:'Disabled policy preserves this'});await client.channel.retention(scope);
 offset+=2*86400;await session.stop();session=await startCentralHost(launch);client=session.client;await client.account.unlock({passphrase:password});
 await client.channel.retention(scope);assert.equal((await client.message.read(scope)).messages[0]?.text,'Disabled policy preserves this');
 report.checks.push('Disabled policy retains content after restart with advanced observation time');report.status='PASS';
});
