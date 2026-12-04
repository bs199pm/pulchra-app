import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {request} from 'node:http';

import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {startAccountHost} from '@pulchra/standard-library';
import {setTimeout as delay} from 'node:timers/promises';

test('community creator can reopen after an admitted peer goes offline', {timeout: 120000}, async t => {
  const dataRoot = await testDirectory(t, 'account-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let bridge, peer;
  onCleanup(t, async attempt => {
    await attempt(() => peer?.stop());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
    await attempt(() => cleanupCredentials(credentialService+'-peer'));
  });
  const open = async () => {
    bridge = createBridge({dataRoot,credentialService,listenerPort:58807,binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal});
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  };
  const invoke = (command, body = {}, context) => new Promise((resolve,reject) => {
    const req = request(`http://127.0.0.1:${bridge.server.address().port}/api/invoke`, {
      method:'POST',headers:{Host:'127.0.0.1:4200',Origin:'http://127.0.0.1:4200',
        'Content-Type':'application/json','X-Pulchra-UI':'1'},
    }, res => {
      let text = '';
      res.on('data', chunk => {text += chunk;});
      res.on('end', () => {
        const value = JSON.parse(text);
        if (res.statusCode !== 200) reject(new Error(`${command}: HTTP ${res.statusCode} ${JSON.stringify(value)}`));
        else resolve(value.value);
      });
    });
    req.on('error',reject);
    req.end(JSON.stringify({command,request:body,context}));
  });
  await open();
  assert.deepEqual(await invoke('account.prepare'), {kind:'locked'});
  assert.deepEqual(await invoke('account.status'), {kind:'enrollment_required'});
  assert.deepEqual(await invoke('account.hello'), {kind:'unavailable'});
  const username = 'FrontendAcceptance';
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  assert.deepEqual(await invoke('account.enroll', {
    username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null,
  }), {kind:'configured'});
  assert.deepEqual(await invoke('community.list'), []);
  const profile = await invoke('community.create', {display_name:'Acceptance', description:'',visibility:'private'});
  assert.equal(profile.state, 'ready');
  const [community] = await invoke('community.list');
  const message = async (method,kind,value,expected) => {
    const reply=await invoke(`message.${method}`,{contract:'app-api/0.5',message:{kind,args:{value}}});
    assert.equal(reply.message.kind,expected,JSON.stringify(reply));
    return reply.message.args.value;
  };
  const query=query=>message('query','query_request',{query},'query_result');
  const page={cursor:null,limit:100};
  const channels=await query({kind:'channels',args:{page}});
  const channelID=channels.args.value.rows.find(row=>!row.internal)?.channel_id;
  assert.ok(channelID);
  const postID=`post05_${randomBytes(32).toString('hex')}`;
  const body='History remains available when the other member is offline';
  await message('command','command_request',{command:{kind:'create_post',args:{
    operation_id:`op05_${randomBytes(32).toString('hex')}`,post_id:postID,channel_id:channelID,
    reply_to_post_id:null,body,content_warning:null,attachments:[],mention_profile_ids:[],
  }}},'command_outcome');
  await invoke('network.start');
  const invites=await invoke('community.invites',{kind:'create',use_limit:1,expires_at_unix_ms:null,approval_mode:'approval_required'}, {communityId:community.community_id});
  peer=await startAccountHost({consent:true},{dataRoot:path.join(dataRoot,'peer'),credentialService:credentialService+'-peer',listenerPort:58808,binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log:()=>{}});
  await peer.request('account.enroll',{username:'NativePeer',passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  const preview=await peer.request('setup.inspect',{invite_uri:invites.items[0].invite_uri});
  assert.equal(preview.phase,'invite_preview');
  assert.equal(preview.preview.community_name,'Acceptance');
  await peer.request('setup.confirm');
  let pending;
  for(let attempt=0;attempt<25 && !pending;attempt++) {
    const joins=await invoke('community.joins',{kind:'list',cursor:null},{communityId:community.community_id});
    pending=joins.rows.find(row=>row.username==='NativePeer');
    if(!pending) await delay(200);
  }
  assert.ok(pending);
  const decision=await invoke('community.joins',{kind:'review',
    host_device:pending.host_device,request_id:pending.request_id,identity_id:pending.identity_id,device_id:pending.device_id,approve:true},{communityId:community.community_id});
  assert.deepEqual(decision,{reviewed:true});
  let joined;
  for(let attempt=0;attempt<50;attempt++) {
    joined=await peer.request('setup.poll');
    if(joined.phase==='complete') break;
    await delay(200);
  }
  assert.equal(joined.phase,'complete');
  assert.equal((await peer.request('core.handshake',SDK_BINDING)).lock_status.phase,'unlocked');
  await peer.request('network.start');
  // Stop every peer, then cold-start the creator's existing community.
  await peer.stop(); peer=undefined;
  await bridge.stop(); bridge.server.closeAllConnections();
  await new Promise(resolve=>bridge.server.close(resolve));
  await open();
  await invoke('account.authenticate',{username,passphrase,mfa_code:null});
  await invoke('core.handshake',SDK_BINDING);
  await invoke('core.command',{correlation_id:'correlation_offline-unlock',idempotency_key:'idempotency_offline-unlock',command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  const rules=await invoke('permission.administration',{contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:community.community_id,operation:{kind:'read_rules'}}}});
  assert.equal(rules.message.value.kind,'rules');
  assert.equal(rules.message.value.enabled,false);
  assert.equal(rules.message.value.can_manage,true);
  const posts=await query({kind:'posts',args:{channel_id:channelID,page}});
  assert.ok(posts.args.value.rows.some(post=>post.post_id===postID&&post.body===body));
  t.diagnostic('Creator reopened alone after first admission: rules and saved message history loaded.');
  await bridge.stop(); bridge.server.closeAllConnections();
  await new Promise(resolve=>bridge.server.close(resolve));
  peer=await startAccountHost({consent:true},{dataRoot:path.join(dataRoot,'peer'),credentialService:credentialService+'-peer',
    listenerPort:58808,binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log:()=>{}});
  await peer.request('account.authenticate',{username:'NativePeer',passphrase,mfa_code:null});
  await peer.request('core.handshake',SDK_BINDING);
  await peer.request('core.command',{correlation_id:'correlation_member-unlock',idempotency_key:'idempotency_member-unlock',
    command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  await assert.rejects(peer.connectCommunity(),error=>error.error?.display_code==='resource_unavailable');
  t.diagnostic('An ordinary member still requires current policy contact; creator authority is not granted to joined accounts.');
});
