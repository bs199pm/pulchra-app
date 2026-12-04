import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {launchNotificationDesktop} from './desktop-notification-fixture.mjs';
import {readFile} from 'node:fs/promises';
import {largeNotificationAvatar} from './notification-avatar-fixture.mjs';

test('incoming community messages notify with no frontend connected', {timeout: 90000}, async t => {
  const directory = await testDirectory(t, 'background-notifications-');
  const desktop = await launchNotificationDesktop(t);
  const service = 'pulchra-account-acceptance-' + randomUUID();
  const delivered = [], errors = [];
  t.after(() => {for (const error of errors) t.diagnostic(error);});
  let owner, peer, bridge;
  onCleanup(t, async attempt => {
    await attempt(() => bridge?.stop()); await attempt(() => owner?.stop()); await attempt(() => peer?.stop());
    await attempt(() => cleanupCredentials(service)); await attempt(() => cleanupCredentials(service + '-peer'));
  });
  const enroll = async (name, suffix, listenerPort) => {
    const host = await startAccountHost({consent:true}, {dataRoot:path.join(directory,name), credentialService:service+suffix, listenerPort, binary:process.env.PULCHRA_STARTUP_HOST, signal:t.signal});
    await host.request('account.enroll', {username:name, passphrase:'Acceptance!7'+randomBytes(24).toString('hex'), enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  owner = await enroll('NotificationSender','',58924);
  peer = await enroll('NotificationRecipient','-peer',58925);
  const social = async (host, method, path, body = null) => {
    const reply = await host.request('social.request', {contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query:{},body});
    assert.equal(reply.status, 200, JSON.stringify(reply)); return reply.body;
  };
  const avatar = await largeNotificationAvatar();
  const upload = await social(owner, 'POST', '/media', {mimeType:'image/apng',fileSizeBytes:avatar.length,
    checksumSHA256:createHash('sha256').update(avatar).digest('hex'),spoilered:false,width:avatar.readUInt32BE(16),height:avatar.readUInt32BE(20)});
  for (let offset = 0; offset < avatar.length; offset += 96 * 1024) {
    const bytes = avatar.subarray(offset, offset + 96 * 1024);
    await social(owner, 'PUT', `/media/${upload.mediaID}/content`, {offset,data:bytes.toString('base64'),complete:offset+bytes.length===avatar.length});
  }
  await social(owner, 'PATCH', '/users/me', {profilePicture:{imageMediaID:upload.mediaID,backgroundColor:'#111111'}});
  await owner.request('community.create',{display_name:'Notification acceptance'});
  await owner.request('network.start');
  let session = await owner.connectCommunity();
  const community = (await owner.request('community.list')).find(item => item.active);
  await session.client.community.branding({kind:'update',expected_revision:community.branding_revision,
    name:'Notification acceptance',description:'',icon:{kind:'replace',content_base64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64')},banner:{kind:'keep'}});
  const invite = (await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri}); await peer.request('setup.confirm');
  const poll = async (read, ready, label) => {let value;for(let n=0;n<80;n++){value=await read();if(ready(value))return value;await delay(150);}assert.fail(label+': '+JSON.stringify(value));};
  const pending = (await poll(()=>session.client.community.joins({kind:'list'}), value=>value.rows.some(row=>row.username==='NotificationRecipient'),'Admission request')).rows.find(row=>row.username==='NotificationRecipient');
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await poll(()=>peer.request('setup.poll'), value=>value.phase==='complete','Admission completion');
  await peer.request('network.start'); session = await owner.connectCommunity();
  const emoji = await session.client.asset.communityEmojis({crop:{x:0.5,y:0.5,zoom:1},operation_id:randomBytes(32).toString('hex'),name:'NotificationEmoji',
    content_base64:(await readFile('acceptance/fixtures/animated.png')).toString('base64')});
  const query = async (client, query) => (await client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  const channel = (await query(session.client,{kind:'channels',args:{page:{cursor:null,limit:100}}})).rows.find(row=>!row.internal);
  const icon = await session.client.asset.channelIconImages({operation_id: randomBytes(32).toString('hex'),
    channel_id: channel.channel_id.replace(/^channel05_/, ''),
    content_base64: (await readFile('acceptance/fixtures/animated.png')).toString('base64')});
  const saved = await session.client.channel.settings({kind: 'save', operation_id: 'op05_' + randomBytes(32).toString('hex'),
    channel_id: channel.channel_id, expected_revision: channel.revision, name: channel.name, description: channel.description,
    nsfw: channel.nsfw, minimum_role: channel.minimum_role, icon: 'attachment05_' + icon.attachment_id,
    icon_still: 'attachment05_' + icon.still.attachment_id, calling_enabled: true, nsfw_message: ''});
  assert.equal(saved.kind, 'saved', JSON.stringify(saved));
  const recipient = await peer.connectCommunity();
  await poll(()=>recipient.client.asset.get({kind:'emojis',after:''}),value=>value.rows.some(row=>row.id===emoji.id),'Custom emoji replication');
  await poll(()=>query(recipient.client,{kind:'channels',args:{page:{cursor:null,limit:100}}}), value=>value.rows.some(row=>row.channel_id===channel.channel_id),'Channel replication');
  await poll(() => recipient.client.asset.get({kind: 'read', asset: {kind: 'channel_icon', channel_id: channel.channel_id.replace(/^channel05_/, '')}}),
    value => !!value?.content_base64, 'Channel icon replication');
  const expectedCommunityArtwork = await poll(() => recipient.client.asset.get({kind: 'read', asset: {kind: 'community_icon'}}),
    value => !!value?.content_base64, 'Community icon replication');
  const {link} = await social(owner, 'GET', '/users/me/link');
  const connectedProfile = await social(peer, 'POST', '/users/connect', {link});
  assert.equal(connectedProfile.profile.profilePicture.imageMediaID, upload.mediaID, 'Recipient has the sender avatar reference');
  const avatarRead = await peer.request('social.read_media', {media_id:upload.mediaID,offset:0,limit:65536});
  assert.ok(avatarRead.content_base64, 'Recipient can read the sender avatar before notification delivery');
  assert.equal(avatarRead.media_type, 'image/apng');
  assert.ok(avatarRead.total_bytes > 2 * 1024 * 1024, 'Exercise the real large-avatar path');
  let caughtUp = false;
  const batches = [];
  const connectCommunity = peer.connectCommunity;
  peer.connectCommunity = async () => {
    const connection = await connectCommunity();
    const events = connection.client.message.events;
    connection.client.message.events = async request => {
      const result = await events(request);
      const rows = result.message.args?.value?.events;
      batches.push(rows?.map(row => ({revision: row.revision, kind: row.event.kind, resources: row.event.args?.resources})));
      if (Array.isArray(rows) && rows.length < 64 && rows.every(row => row.event.kind !== 'resync_required')) caughtUp = true;
      return result;
    };
    return connection;
  };
  let desktopShown = Promise.resolve();
  let artworkImages;
  bridge = createBridge({origin:null,launch:async()=>peer, signal:t.signal, notifications:{show:(notification, artwork)=>{
    delivered.push(notification);
    desktopShown = desktopShown.then(async () => {
      const images = await Array.fromAsync(artwork(AbortSignal.timeout(5000)));
      artworkImages = Object.assign({}, ...images);
      await desktop.evaluate((_, {value, images}) => {
        globalThis.closeNotification = globalThis.notifications.show(value, async function* () {
          yield* images;
        });
      }, {value: notification, images});
    });
    return ()=>{};
  }},
    log:(message)=>{if(typeof message==='string' && message.includes('notification_'))errors.push(message);}});
  await bridge.open();
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  onCleanup(t, async attempt => {await attempt(async()=>{bridge.server.closeAllConnections();await new Promise(resolve=>bridge.server.close(resolve));});});
  const origin=`http://127.0.0.1:${bridge.server.address().port}`;
  const request=(path, body)=>fetch(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Pulchra-UI':'1'},body:JSON.stringify(body)});
  await desktop.evaluate((_, origin) => {
    globalThis.muteNotification = async request => (await fetch(origin + '/api/notification-mute', {method:'POST',
      headers:{Origin:origin,'Content-Type':'application/json','X-Pulchra-UI':'1'},body:JSON.stringify(request)})).ok;
  }, origin);
  await poll(async()=>caughtUp, Boolean, 'Background subscription ready');
  const post = async (body, content_warning = null) => {
    const post_id = 'post05_'+randomBytes(32).toString('hex');
    const reply = await session.client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{
      operation_id:'op05_'+randomBytes(32).toString('hex'),post_id,channel_id:channel.channel_id,reply_to_post_id:null,body,content_warning,attachments:[],mention_profile_ids:[]}}}}}});
    assert.equal(reply.message.kind,'command_outcome',JSON.stringify(reply));return post_id;
  };
  const id = await post(`**Background** *hello* <@profile05_${session.client.authorId}> <#${channel.channel_id}> ||hidden|| :NotificationEmoji:`);
  await poll(()=>query(recipient.client,{kind:'posts',args:{channel_id:channel.channel_id,page:{cursor:null,limit:100}}}), value=>value.rows.some(row=>row.post_id===id),'Message replication');
  try {await poll(async()=>delivered, value=>value.length>0,'Background notification '+errors.join(';'));}
  catch (error) {t.diagnostic('Subscription batches: ' + JSON.stringify(batches)); throw error;}
  assert.equal(delivered.length,1);
  assert.equal(delivered[0].data.preview,'Background hello @user #channel [Spoiler] :NotificationEmoji:');
  assert.equal(delivered[0].data.communityName, 'Notification acceptance');
  assert.equal(delivered[0].target.channelID,channel.channel_id); assert.equal(delivered[0].target.messageID,id);
  await desktopShown;
  assert.ok(artworkImages.artwork, 'A recipient must fetch the original channel image without opening the channel first: '+errors.join(';'));
  assert.ok(Buffer.from(artworkImages.artwork.split(',')[1], 'base64').includes(Buffer.from('acTL')), 'Notification must receive the animated original, not the static asset preview');
  assert.equal(artworkImages.communityArtwork, 'data:image/webp;base64,' + expectedCommunityArtwork.content_base64);
  await poll(()=>desktop.evaluate(()=>globalThis.events),value=>value.some(event=>event.kind==='notification_shown' && event.id===delivered[0].id),'Custom notification with no frontend');
  const notificationPage = desktop.windows().find(page => page.url().endsWith('/__notifications'));
  assert.ok(notificationPage, 'Background process owns a custom notification window');
  await notificationPage.locator('.channel-artwork[src^="data:image/"]').waitFor();
  await notificationPage.locator('.channel-artwork').evaluate(image => image.decode());
  await notificationPage.locator('app-message-notification-toast').evaluate(async el => {await Promise.all(el.getAnimations().map(animation => animation.finished));});
  const iconFrames = new Set();
  for (let n=0; n<8 && iconFrames.size<2; n++) {
    iconFrames.add(createHash('sha256').update(await notificationPage.locator('.channel-artwork').screenshot({animations:'allow'})).digest('hex'));
    if (iconFrames.size<2) await delay(90);
  }
  assert.equal(iconFrames.size, 2, 'Channel icon visibly changes frames in the actual desktop notification');
  t.diagnostic('Replicated animated channel icon visibly changed frames in the desktop notification.');
  await notificationPage.locator('img.notification-avatar').evaluate(image => image.decode());
  assert.ok(await notificationPage.locator('img.notification-avatar').evaluate(image => image.naturalWidth > 0), 'Real sender avatar is visible');
  const customEmoji = notificationPage.locator('img.markdown-emoji[data-emoji-slug="NotificationEmoji"]');
  await customEmoji.evaluate(image=>image.decode());
  assert.ok(await customEmoji.evaluate(image=>image.naturalWidth>0), 'Replicated custom emoji is visible');
  assert.equal(await notificationPage.locator('.channel-name').textContent(), channel.name);
  await notificationPage.locator('img.community-artwork').evaluate(image => image.decode());
  assert.equal(await notificationPage.locator('img.community-artwork').getAttribute('src'), artworkImages.communityArtwork);
  assert.equal(await notificationPage.locator('.community-name').textContent(), 'Notification acceptance');
  assert.equal(await notificationPage.locator('.context, .open-label').count(), 0);
  assert.equal(await notificationPage.locator('.preview strong').textContent(), 'Background');
  assert.equal(await notificationPage.locator('.preview em').textContent(), 'hello');
  assert.ok((await notificationPage.locator('.preview').textContent()).includes('@NotificationSender'));
  assert.ok((await notificationPage.locator('.preview').textContent()).includes('#' + channel.name));
  assert.equal((await notificationPage.locator('.preview').textContent()).includes('hidden'), false);
  const artworkReply = await request('/api/notification-artwork', {id: delivered[0].id});
  assert.equal(artworkReply.status, 200);
  assert.deepEqual(await artworkReply.json(), artworkImages);
  const activation=await request('/api/notification-activation',{id:delivered[0].id});
  assert.equal(activation.status,200);assert.deepEqual((await activation.json()).target,delivered[0].target);
  assert.equal((await (await request('/api/notification-activation',{id:delivered[0].id})).json()).target,null);
  assert.equal((await request('/api/notification-artwork',{id:delivered[0].id})).status,404);
  assert.equal((await request('/api/notification-presence',{clientID:'missing',generation:'0',focused:true,direct:false,channelID:null})).status,409);
  await post('Silent message','silent:mentions:v1:'); await delay(500);
  assert.equal(delivered.length,1,'Silent mentions must not notify');
  await desktop.evaluate(() => globalThis.closeNotification());
  const otherChannel = 'channel05_' + 'e'.repeat(64);
  await social(peer, 'PUT', '/users/me/preferences/channel-notifications', {mutes:{[otherChannel]:0}});
  const nextCard = async body => {
    const before = delivered.length;
    await post(body); await poll(async()=>delivered.length, count=>count===before+1, 'New notification'); await desktopShown;
    const page = await poll(async()=>desktop.windows().find(page=>page.url().endsWith('/__notifications')),Boolean,'Notification window loaded');
    const card = page.locator('article').filter({hasText:body}); await card.waitFor();
    // Cached artwork makes subsequent cards ready before their native window's
    // entry animation settles. Click only once the rendered card has settled.
    await page.locator('app-message-notification-toast').evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
    });
    return {page,card};
  };
  let {page: mutePage,card} = await nextCard('Mute this channel');
  await card.getByRole('button',{name:'Mute notifications',exact:true}).click();
  await mutePage.waitForFunction(() => {
    const panel=document.querySelector('.mute-options'), card=document.querySelector('article');
    return panel && card && panel.getBoundingClientRect().bottom <= card.getBoundingClientRect().top;
  }, null, {timeout:3000});
  let closed = mutePage.waitForEvent('close');
  await mutePage.getByRole('dialog',{name:'Quick mute'}).getByRole('button',{name:'For 15 minutes',exact:true}).click();
  await mutePage.waitForFunction(() => document.querySelector('[role="alert"]') || document.querySelector('.closing'), null, {timeout:3000})
    .catch(error => {if (!mutePage.isClosed()) throw error;});
  if (!mutePage.isClosed()) assert.equal(await mutePage.getByRole('alert').count(),0,'Quick mute must save successfully');
  await closed;
  let preferences = await social(peer, 'GET', '/users/me/preferences/channel-notifications');
  assert.ok(preferences.mutes[channel.channel_id] > Date.now()+890000 && preferences.mutes[channel.channel_id] <= Date.now()+900000);
  assert.equal(preferences.mutes[otherChannel], 0, 'Existing mutes survive quick mute');
  const suppressed = async body => {
    const before = delivered.length, revision = batches.length;
    const message = await post(body);
    await poll(()=>query(recipient.client,{kind:'posts',args:{channel_id:channel.channel_id,page:{cursor:null,limit:100}}}), value=>value.rows.some(row=>row.post_id===message),'Muted message replication');
    await poll(async()=>batches.length, count=>count>revision, 'Muted message consumed'); await delay(500);
    assert.equal(delivered.length,before,body);
  };
  await suppressed('Channel mute suppresses later messages');
  preferences.mutes[channel.channel_id] = Date.now()-1;
  await social(peer, 'PUT', '/users/me/preferences/channel-notifications', preferences);
  ({page:mutePage,card} = await nextCard('Mute this community after channel expiry'));
  await card.getByRole('button',{name:'Mute notifications',exact:true}).click();
  await mutePage.waitForFunction(() => {
    const panel=document.querySelector('.mute-options'), card=document.querySelector('article');
    return panel && card && panel.getBoundingClientRect().bottom <= card.getBoundingClientRect().top;
  }, null, {timeout:3000});
  await mutePage.getByRole('dialog',{name:'Quick mute'}).getByRole('button',{name:'Community',exact:true}).click();
  closed = mutePage.waitForEvent('close');
  await mutePage.getByRole('dialog',{name:'Quick mute'}).getByRole('button',{name:'For 1 hour',exact:true}).click();
  await closed;
  preferences = await social(peer, 'GET', '/users/me/preferences/channel-notifications');
  assert.ok(preferences.communityMutes[recipient.communityId] > Date.now()+3590000);
  await suppressed('Community mute suppresses later messages');
});
