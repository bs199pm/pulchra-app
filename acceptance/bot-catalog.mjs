import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {connectCentralHost,newRequestId} from '@pulchra/standard-library';
import {centralServer} from './central-server-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
const exec=promisify(execFile);
async function port(){const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const result=socket.address().port;await new Promise(resolve=>socket.close(resolve));return result;}

test('retained bot command picker discovers encrypted catalogs',{timeout:300000},async t=>{
 const dir=await testDirectory(t,'fe-bot-catalog-');
 const {artifacts:{host,server}}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/fe-p08-bot-interaction-release/artifacts.json','utf8'));
 assert.equal(createHash('sha256').update(await readFile(host.path)).digest('hex'),host.sha256);
 const report={status:'FAIL',hostSha256:host.sha256,serverSha256:server.sha256,limits:'Real rendered channel command picker/composer, private four-field form display/submission through installed SDK and independent owner denial. Existing bounded central-form renderer helpers verified. No real bot-runtime execution, rich legacy scripted/embed asset support, report review/appeal completion, or deployment claim.'};
 const remote=await centralServer(t,server),browserPort=await port(),actors=[];
 onCleanup(t,async attempt=>{for(const actor of actors){
  if(actor.created)await attempt(async()=>{await actor.client.account.unlock({passphrase:actor.password});await actor.client.account.remove();});
  await attempt(async()=>{actor.client?.disconnect();if(actor.child&&actor.child.exitCode===null){const exited=once(actor.child,'exit');await exec('taskkill.exe',['/PID',String(actor.child.pid),'/T','/F'],{windowsHide:true,timeout:10000});await exited;}});
 }});
 try{
  for(let i=0;i<3;i++){
   const actor={token:randomBytes(32).toString('hex'),password:'Browser-Account!9-'+randomBytes(16).toString('hex'),username:'report_actor_'+i};actors.push(actor);
   actor.endpoint='http://127.0.0.1:'+await port();const config=path.join(dir,'host-'+i+'.json');
   await writeFile(config,JSON.stringify({bind:actor.endpoint.slice(7),data_dir:path.join(dir,'data-'+i),local_token_stdin:true,media_tools_dir:path.resolve('../pulchra-host-v2/media-tools'),browser_origins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],allow_loopback_server_http:true,default_server_url:remote.origin}));
   actor.child=spawn(host.path,['--config',config],{windowsHide:true,stdio:['pipe','pipe','ignore']});actor.child.stdin.end(actor.token);
   const lines=createInterface({input:actor.child.stdout});
   await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Host readiness deadline')),15000);actor.child.once('error',error=>{clearTimeout(timer);reject(error);});actor.child.once('exit',()=>{clearTimeout(timer);reject(Error('Host exited'));});lines.on('line',line=>{if(line.startsWith('listening ')){clearTimeout(timer);resolve();}});});
   actor.client=connectCentralHost({endpoint:actor.endpoint,token:actor.token});
   await actor.client.account.create({username:actor.username,passphrase:actor.password});actor.created=true;
   actor.identity=await actor.client.server.enroll();await actor.client.identity.publish({username:actor.username,displayName:'Report actor '+i,listed:true});
  }
  const [owner,bot,caller]=actors,a=owner.client,b=bot.client,c=caller.client;
  const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Bot acceptance'});
  const sync=async client=>{for(let i=0;i<16;i++)if(!(await client.message.sync(scopeId)).hasMore)return;assert.fail('Sync bound');};
  for(const [client,identity] of [[a,bot.identity],[a,caller.identity],[b,owner.identity],[b,caller.identity],[c,owner.identity],[c,bot.identity]])await client.identity.get(identity.identityId);
  const pre={requestId:newRequestId(),scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId},offered=await b.prekey.publish(pre);
  await a.bot.admit({requestId:newRequestId(),scopeId,recipientIdentity:bot.identity.identityId,recipientDevice:bot.identity.deviceId,prekeyId:offered.prekeyId});
  await a.bot.install({requestId:newRequestId(),scopeId,revision:2,keyEpoch:1,change:{kind:'propose',identityId:bot.identity.identityId,deviceId:bot.identity.deviceId,permissions:3,memberContent:true}});
  const inspected=await b.bot.inspect({scopeId,botIdentity:bot.identity.identityId});assert.equal(inspected.active,false);
  await b.bot.install({requestId:newRequestId(),scopeId,revision:3,keyEpoch:1,change:{kind:'accept',installationId:inspected.installationId,proposalDigest:inspected.proposalDigest,permissions:3,memberContent:true}});
  await b.community.join({scopeId,prekeyRequestId:pre.requestId});await sync(a);await sync(b);
  const memberPre={requestId:newRequestId(),scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId},memberOffer=await c.prekey.publish(memberPre);
  await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:caller.identity.identityId,recipientDevice:caller.identity.deviceId,prekeyId:memberOffer.prekeyId});await c.community.join({scopeId,prekeyRequestId:memberPre.requestId});await sync(a);
  const roleId='role_'+'b'.repeat(51)+'a';let revision=Number((await a.roles.list(scopeId)).revision);
  await a.roles.change({requestId:newRequestId(),scopeId,revision,change:{kind:'put',roleId,roleRevision:0,position:1,permissions:3+2**41,name:'Command caller'}});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:revision+1,change:{kind:'assign',roleId,roleRevision:1,identityId:caller.identity.identityId}});for(const actor of actors)await sync(actor.client);
  const catalogPre={requestId:newRequestId(),scopeId,senderIdentity:bot.identity.identityId,senderDevice:bot.identity.deviceId},catalogOffer=await c.prekey.publish(catalogPre);
  await b.bot.catalog({requestId:newRequestId(),scopeId,revision:revision+2,keyEpoch:1,installationId:inspected.installationId,catalogRevision:0,commands:[{commandId:'command_'+'a'.repeat(52),permissions:0,name:'ping',description:'Encrypted command from the actual bot'}],recipients:[{identityId:caller.identity.identityId,deviceId:caller.identity.deviceId,prekeyId:catalogOffer.prekeyId}]});
  const channel=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await a.community.ownership(scopeId)).revision),name:'Bot commands',description:'Private reply acceptance',private:false,nsfw:false,anonymous:false});
  for(const actor of [bot,caller]){
   const key={requestId:newRequestId(),scopeId:channel.scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId},offer=await actor.client.prekey.publish(key);
   await a.channel.grant({requestId:newRequestId(),scopeId:channel.scopeId,recipientIdentity:actor.identity.identityId,recipientDevice:actor.identity.deviceId,prekeyId:offer.prekeyId});await actor.client.channel.join({scopeId:channel.scopeId,prekeyRequestId:key.requestId});
  }
  await b.prekey.publish({requestId:newRequestId(),scopeId:channel.scopeId,senderIdentity:caller.identity.identityId,senderDevice:caller.identity.deviceId});
  await c.account.lock();
  const fixture=path.join(dir,'browser.json');await writeFile(fixture,JSON.stringify({hostOrigin:caller.endpoint,token:caller.token,password:caller.password,username:caller.username,browserPort,botCatalog:{scopeId,channelId:channel.scopeId,callerIdentity:caller.identity.identityId,callerDevice:caller.identity.deviceId,botIdentity:bot.identity.identityId,ownerIdentity:owner.identity.identityId,owner:{endpoint:owner.endpoint,token:owner.token},bot:{endpoint:bot.endpoint,token:bot.token}}}));
  const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  const output=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/bot-catalog.spec.ts','--include=src/core/services/central-bot-catalog.spec.ts','--include=src/core/interfaces/central-bot-form.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{windowsHide:true,timeout:180000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
  await writeFile('test-results/fe-p08-bot-catalog.log',output.stdout+output.stderr);
  report.status='PASS';report.sdkVersion=JSON.parse(await readFile('node_modules/@pulchra/standard-library/package.json','utf8')).version;
 }catch(error){await writeFile('test-results/fe-p08-bot-catalog.log',(error.stdout??'')+(error.stderr??'')+String(error));throw error;}
 finally{await writeFile('test-results/fe-p08-bot-catalog.json',JSON.stringify(report,null,2));}
});
