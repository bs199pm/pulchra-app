import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';

import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {startAccountHost} from '@pulchra/standard-library';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';

test('cached community media stays quiet across reloads while missing peer content is counted', {timeout: 180000}, async t => {
  const dataRoot = await testDirectory(t, 'download-cache-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let bridge, peer, browser, peerBridge, displayedBridge, proxy;
  let downloadReads = 0;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => proxy?.closeAllConnections());
    if (proxy?.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => peerBridge?.stop());
    await attempt(() => peerBridge?.server.closeAllConnections());
    if(peerBridge?.server.listening) await attempt(() => new Promise(resolve=>peerBridge.server.close(resolve)));
    await attempt(() => peer?.stop());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
    await attempt(() => cleanupCredentials(credentialService+'-peer'));
  });
  const open = async () => {
    bridge = createBridge({dataRoot,credentialService,listenerPort:58917,binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal});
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
  const bytes = randomBytes(32768);
  const upload = await invoke('media.begin',{display_name:'cached.bin',media_type:'application/octet-stream',byte_length:bytes.length});
  const selected = await invoke('media.chunk',{upload_id:upload.upload_id,offset:0,content_base64:bytes.toString('base64'),complete:true});
  const attachment = `attachment05_${randomBytes(32).toString('hex')}`;
  await message('command','command_request',{command:{kind:'register_media',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    attachment_id:attachment,channel_id:channelID,source_handle:selected.source_handle,display_name:selected.display_name,
    media_type:selected.media_type,declared_byte_length:selected.declared_size}}},'command_outcome');
  await message('command','command_request',{command:{kind:'create_post',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    post_id:`post05_${randomBytes(32).toString('hex')}`,channel_id:channelID,reply_to_post_id:null,body:'Saved attachment',
    content_warning:null,attachments:[attachment],mention_profile_ids:[]}}},'command_outcome');
  await invoke('network.start');
  const invites=await invoke('community.invites',{kind:'create',use_limit:1,expires_at_unix_ms:null,approval_mode:'approval_required'}, {communityId:community.community_id});
  peer=await startAccountHost({consent:true},{dataRoot:path.join(dataRoot,'peer'),credentialService:credentialService+'-peer',listenerPort:58918,binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log:()=>{}});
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
  const waitFor = async (read, predicate, description) => {
    for(let attempt=0;attempt<150;attempt++) {
      const value=await read();
      if(predicate(value)) return value;
      await delay(200);
    }
    assert.fail(description);
  };
  await waitFor(()=>peer.request('network.downloads'),rows=>rows.some(row=>row.media.completed>0),'Peer receives missing media');
  // The uploader already has these bytes. Let the connected retention scanner finish.
  await delay(6000);
  let rows=await invoke('network.downloads');
  assert.equal(rows.find(row=>row.community_id===community.community_id).media.completed,0,
    'Checking an already saved file must not count as a download');
  await bridge.stop(); bridge.server.closeAllConnections();
  await new Promise(resolve=>bridge.server.close(resolve));
  await open();
  await invoke('account.authenticate',{username,passphrase,mfa_code:null});
  await invoke('core.handshake',SDK_BINDING);
  await invoke('core.command',{correlation_id:'correlation_cache-unlock',idempotency_key:'idempotency_cache-unlock',command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  await invoke('network.start');
  await waitFor(()=>invoke('network.downloads'),rows=>rows.some(row=>row.connected),'Community reconnects after restart');
  await delay(6000);
  rows=await invoke('network.downloads');
  assert.equal(rows.find(row=>row.community_id===community.community_id).media.completed,0,'Reloading saved media must stay quiet');
  const presentation=await query({kind:'media_presentation',args:{channel_id:channelID,attachment_id:attachment}});
  const chunk=await invoke('media.read',{presentation_handle:presentation.args.value.presentation_handle,offset:0,limit:65536});
  assert.deepEqual(Buffer.from(chunk.content_base64,'base64'),bytes,'Saved bytes survive restart');
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const browserPage=await browser.newPage();
  displayedBridge=bridge;
  // Forward the event stream incrementally; buffering /api/events would hide every hint.
  proxy=createServer((incoming,outgoing)=>{
    const api=incoming.url.startsWith('/api/');
    const upstream=request({hostname:'127.0.0.1',port:api?displayedBridge.server.address().port:4200,
      path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},response=>{
      outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);
    });
    upstream.on('error',error=>outgoing.destroy(error));
    outgoing.on('close',()=>upstream.destroy());
    if(incoming.url==='/api/invoke') {
      const chunks=[];
      incoming.on('data',chunk=>chunks.push(chunk));
      incoming.on('end',()=>{if(JSON.parse(Buffer.concat(chunks)).command==='network.downloads')downloadReads++;});
    }
    incoming.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  await browserPage.goto(`http://127.0.0.1:${proxy.address().port}`);
  await browserPage.getByRole('region',{name:'Selected message board'}).waitFor({timeout:20000});
  for(let sample=0;sample<6;sample++) {
    await delay(1000);
    assert.equal(await browserPage.locator('community-downloads button').count(),0,'Saved community has no download indicator');
  }
  await browserPage.reload();
  await browserPage.getByRole('region',{name:'Selected message board'}).waitFor({timeout:20000});
  for(let sample=0;sample<6;sample++) {
    await delay(1000);
    assert.equal(await browserPage.locator('community-downloads button').count(),0,'Reloading an unchanged community stays quiet');
  }
  const idleReads=downloadReads;
  await delay(3500);
  assert.equal(downloadReads,idleReads,'Idle download state must not be polled');
  peerBridge=createBridge({launch:async()=>peer,signal:t.signal});
  await new Promise(resolve=>peerBridge.server.listen(0,'127.0.0.1',resolve));
  displayedBridge=peerBridge;
  await browserPage.reload();
  await browserPage.getByRole('region',{name:'Selected message board'}).waitFor({timeout:20000});
  const peerSession=await peer.connectCommunity();
  const social=async(method,path,body=null)=>peer.request('social.request',{
    contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query:{},body});
  const storage=await social('GET','/users/me/storage');
  const allocation=storage.body.communities.find(group=>group.id===peerSession.communityId);
  assert.ok(allocation,`Community allocation is available for ${peerSession.communityId}: ${JSON.stringify(storage.body.communities)}`);
  const saved=await social('PUT','/users/me/storage/community',{communityId:peerSession.communityId,
    operationId:randomBytes(32).toString('hex'),expectedRevision:allocation.offerRevision,bytes:0});
  assert.equal(saved.body.bytes,0,`No durable capacity is available for new peer content: ${JSON.stringify(saved)}`);
  const remoteBytes=randomBytes(32768),remoteAttachment=`attachment05_${randomBytes(32).toString('hex')}`;
  const remoteUpload=await invoke('media.begin',{display_name:'remote.bin',media_type:'application/octet-stream',byte_length:remoteBytes.length});
  const remoteSelected=await invoke('media.chunk',{upload_id:remoteUpload.upload_id,offset:0,content_base64:remoteBytes.toString('base64'),complete:true});
  await message('command','command_request',{command:{kind:'register_media',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    attachment_id:remoteAttachment,channel_id:channelID,source_handle:remoteSelected.source_handle,display_name:remoteSelected.display_name,
    media_type:remoteSelected.media_type,declared_byte_length:remoteSelected.declared_size}}},'command_outcome');
  await message('command','command_request',{command:{kind:'create_post',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    post_id:`post05_${randomBytes(32).toString('hex')}`,channel_id:channelID,reply_to_post_id:null,body:'Peer content without local capacity',
    content_warning:null,attachments:[remoteAttachment],mention_profile_ids:[]}}},'command_outcome');
  const remotePresentation=await waitFor(async()=>{
    try {
      const reply=await peerSession.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'media_presentation',args:{channel_id:channelID,attachment_id:remoteAttachment}}}}}});
      return reply.message.args.value;
    }
    catch {return null;}
  },value=>value?.kind==='media_presentation','Peer attachment metadata arrives');
  const remoteChunk=await peer.request('media.read',{presentation_handle:remotePresentation.args.value.presentation_handle,offset:0,limit:65536});
  assert.deepEqual(Buffer.from(remoteChunk.content_base64,'base64'),remoteBytes,'Requested peer bytes are readable without durable capacity');
  await waitFor(()=>peer.request('network.downloads'),rows=>rows.some(row=>row.media.completed===2),'The session-only peer fetch counts as a download');
  await browserPage.locator('community-downloads button').waitFor({timeout:5000});
  await browserPage.waitForFunction(()=>document.querySelector('.download-panel')?.textContent.includes('2 of 2 files downloaded'));
  await browserPage.locator('community-downloads button').waitFor({state:'detached',timeout:10000});
  t.diagnostic('Idle UI performs no download reads; real streamed progress wakes the indicator.');
  t.diagnostic('With zero allocated capacity, requested peer bytes remain readable and the real UI reports their transfer.');
  t.diagnostic('Peer download counted; saved media checks stay quiet before and after restart.');
});
