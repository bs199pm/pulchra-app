import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {readFile} from 'node:fs/promises';

import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {startAccountHost} from '@pulchra/standard-library';
import {setTimeout as delay} from 'node:timers/promises';

test('production bridge enrolls and reopens an account before choosing a community', {timeout: 120000}, async t => {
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
    bridge = createBridge({dataRoot,credentialService,listenerPort:58700,signal:t.signal});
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
  const social = await invoke('social.request', {contract:'pulchra-social/1',
    operation_id:randomUUID(),method:'GET',path:'/users/me',query:{},body:null});
  assert.equal(social.status,200);
  assert.deepEqual(await invoke('account.lock'), {kind:'locked'});
  await bridge.stop(); bridge.server.closeAllConnections();
  await new Promise(resolve => bridge.server.close(resolve));
  await open();
  assert.deepEqual(await invoke('account.status'), {kind:'ready'});
  assert.deepEqual(await invoke('account.authenticate', {username,passphrase,mfa_code:null}), {kind:'authenticated'});
  assert.deepEqual(await invoke('community.list'), []);
  const profile = await invoke('community.create', {display_name:'Acceptance', description:'',visibility:'private'});
  assert.equal(profile.state, 'ready');
  const binding = await invoke('core.binding');
  assert.deepEqual(binding, SDK_BINDING);
  assert.equal((await invoke('core.handshake', SDK_BINDING)).lock_status.phase, 'unlocked');
  const [createdCommunity] = await invoke('community.list');
  const imageBytes=(await readFile('acceptance/fixtures/emoji.png')).toString('base64');
  const branding={kind:'update',expected_revision:createdCommunity.branding_revision,
    name:'Acceptance',description:'Images saved through the SDK',icon:{kind:'replace',content_base64:imageBytes},banner:{kind:'replace',content_base64:imageBytes}};
  await invoke('community.branding',branding,{communityId:createdCommunity.community_id});
  const [branded]=await invoke('community.list');
  assert.equal(branded.has_avatar,true); assert.equal(branded.has_banner,true);
  for (const kind of ['avatar','banner']) {
    const image=await invoke('asset.get',{kind:'read',asset:{kind:kind==='avatar'?'community_icon':'community_banner'}},{communityId:createdCommunity.community_id});
    assert.equal(image.media_type,'image/webp'); assert.ok(image.content_base64);
  }
  await assert.rejects(invoke('community.branding',{...branding,name:'Stale overwrite'},{communityId:createdCommunity.community_id}),/409/);
  t.diagnostic('Verified avatar/banner upload and readback, with stale branding revision rejected.');
  const rules = await invoke('permission.administration',{contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:createdCommunity.community_id,operation:{kind:'read_rules'}}}});
  assert.equal(rules.contract,'app-api/0.5');
  assert.equal(rules.message.value.kind,'rules');
  assert.equal(rules.message.value.accepted,true);
  const emojis = await invoke('asset.get',{kind:'emojis',after:''});
  assert.deepEqual(emojis.rows,[]);
  const emoji = await invoke('asset.communityEmojis',{crop:{x:0.5,y:0.5,zoom:1},name:'frontend_test',
    operation_id:randomBytes(32).toString('hex'),content_base64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64')});
  assert.match(emoji.id,/^ce_[a-f0-9]{28}$/);
  const emojiImage = await invoke('asset.get',{kind:'emoji_image',emoji_id:emoji.id,offset:0});
  assert.equal(emojiImage.media_type,'image/png');
  assert.ok(emojiImage.total > 0);
  const message = async (method, kind, value, expected) => {
    const reply = await invoke(`message.${method}`, {contract:'app-api/0.5', message:{kind, args:{value}}});
    assert.equal(reply.message.kind, expected, JSON.stringify(reply));
    return reply.message.args.value;
  };
  assert.deepEqual((await message('handshake','handshake_request',SDK_BINDING,'handshake_response')).binding,SDK_BINDING);
  const page = {cursor:null,limit:100};
  const query = query => message('query','query_request',{query},'query_result');
  const channels = await query({kind:'channels',args:{page}});
  const channelID = channels.args.value.rows.find(row => !row.internal)?.channel_id;
  assert.ok(channelID, 'new community has a visible channel');
  const icon=await invoke('asset.channelIconImages',{channel_id:channelID.replace(/^channel05_/,''),
    operation_id:randomBytes(32).toString('hex'),content_base64:imageBytes});
  assert.equal(icon.media_type,'image/webp'); assert.equal(icon.still,null);
  const channel=channels.args.value.rows.find(row=>row.channel_id===channelID);
  const settings=await invoke('channel.settings',{kind:'save',operation_id:`op05_${randomBytes(32).toString('hex')}`,
    channel_id:channelID,expected_revision:channel.revision,name:channel.name,description:channel.description,
    nsfw:channel.nsfw,minimum_role:channel.minimum_role,icon:`attachment05_${icon.attachment_id}`,icon_still:null,
    calling_enabled:true,nsfw_message:'',mention_color:null});
  assert.equal(settings.kind,'saved');
  const settingsRead=await invoke('channel.settings',{kind:'read',channel_ids:[channelID]});
  assert.equal(settingsRead.rows[0].icon,`attachment05_${icon.attachment_id}`);
  t.diagnostic('Verified normalized channel icon upload and settings application.');
  const realtime = () => invoke('community.realtimeSnapshot');
  assert.equal((await invoke('community.updatePresence',{presence:'busy',channel_id:channelID.replace(/^channel05_/,'')})).accepted,true);
  const [present] = await realtime();
  assert.ok(present, 'native snapshot includes the local member');
  assert.equal(present.presence,'busy');
  assert.equal(present.viewing_channel_id,channelID.replace(/^channel05_/,''));
  await invoke('community.updatePresence',{presence:'away'});
  const [away] = await realtime();
  assert.equal(away.presence,'away');
  assert.equal(away.viewing_channel_id,null);
  await invoke('community.updatePresence',{presence:'offline',channel_id:channelID.replace(/^channel05_/,'')});
  const [offline] = await realtime();
  assert.equal(offline.presence,'offline');
  assert.equal(offline.viewing_channel_id,null);
  await invoke('community.updatePresence',{presence:'online'});
  t.diagnostic('Verified native busy/away/offline presence, channel viewing, and clearing omitted viewing state.');
  const subscriptionID = `subscription_${randomBytes(32).toString('hex')}`;
  const before = await message('events','subscribe_request',{subscription_id:subscriptionID,after_revision:'0',maximum_events:64},'event_batch');
  const revision = before.events.at(-1)?.revision ?? '0';
  const body = 'Frontend SDK acceptance message';
  const postID = `post05_${randomBytes(32).toString('hex')}`;
  await message('command','command_request',{command:{kind:'create_post',args:{
    operation_id:'op05_'+randomBytes(32).toString('hex'),post_id:postID,channel_id:channelID,
    reply_to_post_id:null,body,content_warning:null,attachments:[],mention_profile_ids:[],
  }}},'command_outcome');
  const posts = await query({kind:'posts',args:{channel_id:channelID,page}});
  assert.ok(posts.args.value.rows.some(post => post.post_id === postID && post.body === body));
  const after = await message('events','subscribe_request',{subscription_id:subscriptionID,after_revision:revision,maximum_events:64},'event_batch');
  assert.ok(after.events.some(event => event.event.kind === 'projection_changed'));
  t.diagnostic('Verified channel/history reads, post creation, and projection updates through exact messaging envelopes.');
  const bytes = randomBytes(70001);
  const upload = await invoke('media.begin',{display_name:'acceptance.bin',media_type:'application/octet-stream',byte_length:bytes.length});
  await invoke('media.chunk',{upload_id:upload.upload_id,offset:0,content_base64:bytes.subarray(0,65536).toString('base64'),complete:false});
  const selected = await invoke('media.chunk',{upload_id:upload.upload_id,offset:65536,content_base64:bytes.subarray(65536).toString('base64'),complete:true});
  const attachment = `attachment05_${randomBytes(32).toString('hex')}`;
  await message('command','command_request',{command:{kind:'register_media',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    attachment_id:attachment,channel_id:channelID,source_handle:selected.source_handle,display_name:selected.display_name,
    media_type:selected.media_type,declared_byte_length:selected.declared_size}}},'command_outcome');
  await message('command','command_request',{command:{kind:'create_post',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    post_id:`post05_${randomBytes(32).toString('hex')}`,channel_id:channelID,reply_to_post_id:null,body:'Attachment',
    content_warning:null,attachments:[attachment],mention_profile_ids:[]}}},'command_outcome');
  const presentation = await query({kind:'media_presentation',args:{channel_id:channelID,attachment_id:attachment}});
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 65536) {
    const chunk = await invoke('media.read',{presentation_handle:presentation.args.value.presentation_handle,offset,limit:65536});
    assert.equal(chunk.offset,offset);
    chunks.push(Buffer.from(chunk.content_base64,'base64'));
  }
  assert.deepEqual(Buffer.concat(chunks),bytes);
  const activeEvents = await invoke('account.events');
  assert.equal(activeEvents.authenticated,true);
  assert.deepEqual(await invoke('account.lock'), {kind:'locked'});
  const lockedEvents = await invoke('account.events');
  assert.equal(lockedEvents.authenticated,false);
  assert.notEqual(lockedEvents.generation,activeEvents.generation);
  await bridge.stop(); bridge.server.closeAllConnections();
  await new Promise(resolve => bridge.server.close(resolve));
  await open();
  assert.deepEqual(await invoke('account.authenticate', {username,passphrase,mfa_code:null}), {kind:'authenticated'});
  await invoke('core.handshake', SDK_BINDING);
  await invoke('core.command', {correlation_id:'correlation_acceptance-unlock',idempotency_key:'idempotency_acceptance-unlock',
    command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  const [community] = await invoke('community.list');
  await invoke('community.select',{community_id:community.community_id});
  const persisted = await query({kind:'posts',args:{channel_id:channelID,page}});
  assert.ok(persisted.args.value.rows.some(post => post.post_id === postID && post.body === body));
  t.diagnostic('Verified chunked attachment bytes, account invalidation, and saved message history after host restart.');
  await invoke('network.start');
  const invites=await invoke('community.invites',{kind:'create',use_limit:1,expires_at_unix_ms:null,approval_mode:'approval_required'}, {communityId:community.community_id});
  peer=await startAccountHost({consent:true},{dataRoot:path.join(dataRoot,'peer'),credentialService:credentialService+'-peer',listenerPort:58701,signal:t.signal,log:()=>{}});
  await peer.request('account.enroll',{username:'NativePeer',passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  const preview=await peer.request('setup.inspect',{invite_uri:invites.items[0].invite_uri});
  assert.equal(preview.phase,'invite_preview');
  assert.equal(preview.preview.community_name,'Acceptance');
  t.diagnostic('Native invitation preview fields: '+Object.keys(preview.preview).join(', '));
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
  await invoke('community.realtimeSnapshot');
  let joined;
  for(let attempt=0;attempt<50;attempt++) {
    joined=await peer.request('setup.poll');
    if(joined.phase==='complete') break;
    await delay(200);
  }
  assert.equal(joined.phase,'complete');
  assert.equal((await peer.request('core.handshake',SDK_BINDING)).lock_status.phase,'unlocked');
  await peer.request('network.start');
  let ownerRows, peerSession, lastFailure;
  for(let attempt=0;attempt<30 && (!ownerRows || !peerSession);attempt++) {
    try {ownerRows=(await query({kind:'channels',args:{page}})).args.value.rows;} catch(error) {lastFailure=error;}
    try {peerSession ??= await peer.connectCommunity();} catch(error) {lastFailure=error;}
    if(!ownerRows || !peerSession) await delay(500);
  }
  assert.ok(ownerRows?.length && peerSession,lastFailure?.message);
  const peerChannels=await peerSession.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page}}}}}});
  assert.equal(peerChannels.message.kind,'query_result');
  assert.ok(peerChannels.message.args.value.args.value.rows.some(row=>row.name==='general'));
  t.diagnostic('Both admitted accounts obtained current SDK credentials and loaded channels after policy synchronization.');
  await assert.rejects(peer.request('setup.import_relay',{content_base64:Buffer.from('invalid signed artifact').toString('base64')}));
  assert.deepEqual(await invoke('account.lock'), {kind:'locked'});
});

