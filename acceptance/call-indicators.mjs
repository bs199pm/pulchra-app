import test from 'node:test';
import {createServer, request as httpRequest} from 'node:http';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {chromium} from 'playwright-core';
import {startAccountHost, startHost, newOperationId} from '@pulchra/standard-library';
import {setTimeout as delay} from 'node:timers/promises';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run while Angular is served on 4200; all host traffic uses an isolated bridge.
test('channel-list media indicators update while an observer stays on message boards', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'call-indicators-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const peerRoot=await testDirectory(t,'call-indicators-peer-');
  let host,bridge,browser,peer,proxy;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>proxy?.closeAllConnections());
    if(proxy?.listening)await attempt(()=>new Promise(resolve=>proxy.close(resolve)));
    await attempt(()=>peer?.stop());
    await attempt(()=>bridge?.stop());
    await attempt(()=>host?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
    await attempt(()=>cleanupCredentials(credentialService+'-peer'));
  });
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58861,signal:t.signal,...(process.env.PULCHRA_TEST_HOST?{binary:process.env.PULCHRA_TEST_HOST}:{})});
  const username='CallLockAcceptance',passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:'2468'});
  await host.request('community.create',{display_name:'Lock acceptance',description:'',visibility:'private'});
  await host.request('core.handshake',SDK_BINDING);
  const owner=await host.connectCommunity();
  const invites=await owner.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
  const pending=Promise.withResolvers();
  const joining=startHost({authentication:{kind:'user',username:'CallPeer',passphrase:`Test!9${randomBytes(24).toString('hex')}`},
    consent:true,community_access:true,invite_uri:invites.items[0].invite_uri,profile:{displayName:'Call peer'}},
    {dataRoot:peerRoot,credentialService:credentialService+'-peer',listenerPort:58862,signal:t.signal,onPending:pending.resolve,...(process.env.PULCHRA_TEST_HOST?{binary:process.env.PULCHRA_TEST_HOST}:{})});
  joining.catch(pending.reject);
  await pending.promise;
  let admission;const deadline=Date.now()+20000;
  while(!admission){
    admission=(await owner.client.community.joins({kind:'list'})).rows.find(row=>row.username==='CallPeer');
    if(!admission){assert.ok(Date.now()<deadline,'Peer admission');await delay(100);}
  }
  await owner.client.community.joins({kind:'review',host_device:admission.host_device,request_id:admission.request_id,
    identity_id:admission.identity_id,device_id:admission.device_id,approve:true});
  peer=await joining;
  await owner.renewCredential();
  const roles=await owner.client.permission.admin({kind:'list_roles'});
  const roleId=newOperationId();
  await owner.client.permission.admin({kind:'create_role',operation_id:newOperationId(),expected_policy_revision:roles.policy_revision,
    placement:null,role:{id:roleId,kind:'custom',name:'Call test member',description:'',color:null,icon_image:null,
      position:0,permissions:roles.delegable_permissions,mentionable:false,display_separately:false,revision:'1'}});
  const current=await owner.client.permission.admin({kind:'list_roles'});
  await owner.client.permission.admin({kind:'assign_role',operation_id:newOperationId(),expected_policy_revision:current.policy_revision,
    role_id:roleId,member_id:peer.client.authorId,expected_role_revision:'1'});
  // Admission completion precedes authorization synchronization. Establish
  // call readiness before opening the UI; do not replay a call-start mutation.
  const negotiationDeadline=Date.now()+30000;
  for(;;){
    try{
      await owner.client.call.request({contract:'calls_v1',message:{kind:'handshake_request',args:{value:{extension:'pulchra.calls.v1'}}}});
      break;
    }catch(error){if(Date.now()>=negotiationDeadline)throw error;await delay(500);}
  }
  await owner.client.message.handshake({contract:'app-api/0.5',message:{kind:'handshake_request',args:{value:SDK_BINDING}}});
  const channels=await owner.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
  const channel=channels.message.args.value.args.value.rows.find(row=>!row.internal);
  assert.ok(channel);
  const request=async(client,kind,value)=>(await client.call.request({contract:'calls_v1',message:{kind,args:{value}}})).message.args.value;
  await request(peer.client,'handshake_request',{extension:'pulchra.calls.v1'});
  await peer.client.message.handshake({contract:'app-api/0.5',message:{kind:'handshake_request',args:{value:SDK_BINDING}}});
  const readyDeadline=Date.now()+30000;
  for(;;){
    await peer.renewCredential();
    const result=await peer.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
    const ready=result.message.args.value.args.value.rows.find(row=>row.channel_id===channel.channel_id);
    if(ready && (Number(ready.permissions)&64))break;
    assert.ok(Date.now()<readyDeadline,JSON.stringify({ready}));await delay(500);
  }
  let session;
  const media=async(enabled)=>request(peer.client,'local_media_request',{call_id:session.call_id,generation:session.generation,microphone:enabled,camera:enabled,screen:enabled});
  bridge=createBridge({launch:async()=>host});
  await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(0,'127.0.0.1',resolve);});
  proxy=createServer((req,res)=>{
    const upstream=httpRequest({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{
      res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
    });
    upstream.on('error',()=>res.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  await page.locator('focus-lock-screen').waitFor({timeout:20000});
  await page.getByLabel('Pulchra PIN',{exact:true}).fill('2468');
  await page.getByRole('button',{name:'Unlock',exact:true}).click();
  await page.waitForURL('**/message-boards');
  session=await request(peer.client,'start_request',{channel_id:channel.channel_id});
  await media(false);
  const row=page.locator('channel-list .voice-participant').first();
  try { await row.getByRole('img',{name:'Muted',exact:true}).waitFor({timeout:20000}); }
  catch(error){t.diagnostic(JSON.stringify({body:await page.locator('body').innerText(),details:await request((await host.connectCommunity()).client,'details_request',{channel_id:channel.channel_id})}));throw error;}
  await row.getByRole('img',{name:'Camera off',exact:true}).waitFor();
  const started=Date.now();
  await media(true);
  try {
    await row.getByRole('img',{name:'Microphone on',exact:true}).waitFor({timeout:10000});
    await row.getByRole('img',{name:'Sharing screen',exact:true}).waitFor();
    assert.equal(await row.getByRole('img',{name:/^Camera /}).count(),0,'Screen sharing replaces camera status');
  } catch(error) {
    t.diagnostic(JSON.stringify({sidebar:await row.innerText(),details:await request((await host.connectCommunity()).client,'details_request',{channel_id:channel.channel_id})}));
    throw error;
  }
  t.diagnostic(`Remote media on reached the observer sidebar in ${Date.now()-started}ms without navigating.`);
  await request(peer.client,'local_media_request',{call_id:session.call_id,generation:session.generation,microphone:true,camera:true,screen:false});
  await row.getByRole('img',{name:'Camera on',exact:true}).waitFor({timeout:10000});
  assert.equal(await row.getByRole('img',{name:'Sharing screen',exact:true}).count(),0);
  await media(false);
  await row.getByRole('img',{name:'Muted',exact:true}).waitFor({timeout:10000});
  await row.getByRole('img',{name:'Camera off',exact:true}).waitFor();
  await row.getByRole('img',{name:'Sharing screen',exact:true}).waitFor({state:'detached'});
});
