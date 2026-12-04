import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {notificationArtwork,createNotificationArtwork} from '../../src/core/runtime/notification-artwork.mjs';
import {largeNotificationAvatar} from '../notification-avatar-fixture.mjs';
const image = await readFile(new URL('../fixtures/emoji.png', import.meta.url));
const encoded = image.toString('base64');

test('animated profile pictures above 2 MiB load completely without losing animation', async () => {
  const avatar = await largeNotificationAvatar();
  let reads = 0;
  const value = {data: {sender: {profilePicture: {imageMediaID: 'avatar'}}}, target: {direct: true}};
  const options = {signal: new AbortController().signal, open: async () => ({request: async (_, {offset, limit}) => {
    reads++;
    const bytes = avatar.subarray(offset, offset + limit);
    return {media_type:'image/apng', content_base64:bytes.toString('base64'), offset, total_bytes:avatar.length,
      complete:offset + bytes.length === avatar.length};
  }})};
  const [result] = await Array.fromAsync(notificationArtwork(value, options));
  assert.ok(result?.avatarArtwork, 'Large APNG avatar must not become initials');
  assert.deepEqual(Buffer.from(result.avatarArtwork.split(',')[1], 'base64'), avatar);
  assert.equal(reads, Math.ceil(avatar.length / 65536));
});

test('community header artwork survives a missing channel icon and is bound to its session', async () => {
  const read = [];
  const session = {communityId: 'community', signal: new AbortController().signal, client: {channel:{settings:async () => {
    read.push('channel_icon'); throw new Error('unavailable');
  }}, asset: {get: async value => {
    read.push(value.asset.kind);
    if (value.asset.kind === 'channel_icon') throw new Error('unavailable');
    return {media_type: 'image/png', content_base64: encoded};
  }}}};
  const value = {data: {}, target: {direct: false, communityID: 'community', channelID: 'channel05_abc'}};
  const options = {community: async () => session, signal: new AbortController().signal};
  assert.deepEqual(await Array.fromAsync(notificationArtwork(value, options)), [{communityArtwork: 'data:image/png;base64,' + encoded}]);
  assert.deepEqual(read, ['channel_icon', 'community_icon']);
  session.communityId = 'different'; read.length = 0;
  assert.deepEqual(await Array.fromAsync(notificationArtwork(value, options)), []);
  assert.deepEqual(read, []);
});

test('channel icons read the original animated attachment in bounded authorized chunks', async () => {
  const animated = await readFile(new URL('../fixtures/animated.png', import.meta.url));
  const icon = 'attachment05_' + 'a'.repeat(64), channelID = 'channel05_' + 'b'.repeat(64);
  let invalid = false, reads = 0;
  const session = {communityId:'community', signal:new AbortController().signal, client:{
    channel:{settings:async request => {
      assert.deepEqual(request, {kind:'read',channel_ids:[channelID]});
      return {kind:'settings',rows:[{channel_id:channelID,icon,icon_still:'attachment05_'+'c'.repeat(64)}]};
    }},
    message:{query:async request => {
      assert.deepEqual(request.message.args.value.query, {kind:'media_presentation',args:{channel_id:channelID,attachment_id:icon}});
      return {message:{kind:'query_result',args:{value:{kind:'media_presentation',args:{value:{
        media_type:'image/apng',byte_length:String(animated.length),presentation_handle:'authorized-icon',
      }}}}}};
    }},
    asset:{get:async request => {assert.equal(request.asset.kind,'community_icon');return {media_type:'image/png',content_base64:encoded};}},
  }};
  const options = {signal:new AbortController().signal, community:async()=>session, open:async()=>({request:async (operation, request) => {
    assert.equal(operation,'media.read'); assert.equal(request.presentation_handle,'authorized-icon'); assert.equal(request.limit,65536); reads++;
    const bytes=animated.subarray(request.offset,request.offset+20);
    return {content_base64:bytes.toString('base64'),offset:invalid ? request.offset+1 : request.offset,total_bytes:animated.length,complete:request.offset+bytes.length===animated.length};
  }})};
  const value={data:{},target:{communityID:'community',channelID}};
  const patches=await Array.fromAsync(notificationArtwork(value,options));
  assert.deepEqual(Buffer.from(Object.assign({},...patches).artwork.split(',')[1],'base64'),animated);
  assert.equal(reads,Math.ceil(animated.length/20));
  invalid=true;
  assert.deepEqual(await Array.fromAsync(notificationArtwork(value,options)),[{communityArtwork:'data:image/png;base64,'+encoded}]);
});

test('notification custom emojis resolve paginated names and aliases and preserve image bytes', async () => {
  const requests = [];
  const session = {communityId:'community',signal:new AbortController().signal,client:{asset:{get:async request => {
    requests.push(request);
    if (request.kind === 'read') return {};
    if (request.kind === 'emojis') return request.after === ''
      ? {rows:[{id:'a',name:'renamed',aliases:['old','current']}],next:'page2'}
      : {rows:[{id:'b',name:'current',aliases:[]},{id:'a',name:'renamed',aliases:['older']}],next:null};
    assert.equal(request.kind,'emoji_image');
    const bytes=image.subarray(request.offset,request.offset+20);
    return {media_type:'image/png',offset:request.offset,total:image.length,chunk:bytes.toString('base64')};
  }}}};
  const value={data:{markdown:':renamed::old::older::current: :unknown: `:literal:` \\:escaped: https://example.com/:url:'},target:{communityID:'community',channelID:'channel05_a'}};
  const patches=await Array.fromAsync(notificationArtwork(value,{community:async()=>session,signal:new AbortController().signal}));
  assert.deepEqual(patches.at(-1).emojiArtwork,Object.fromEntries(['renamed','old','older','current'].map(name=>[name,'data:image/png;base64,'+encoded])));
  assert.deepEqual(requests.filter(r=>r.kind==='emoji_image'&&r.offset===0).map(r=>r.emoji_id),['a','b']);
  assert.equal(requests.filter(r=>r.kind==='emojis').length,2);
});

test('DM artwork reads bounded SDK media and never reads an anonymous sender avatar', async () => {
  let calls = 0;
  const value = {data: {sender: {profilePicture: {imageMediaID: 'avatar'}}}, target: {direct: true}};
  const options = {signal: new AbortController().signal, open: async () => ({request: async (method, request) => {
    calls++; assert.equal(method, 'social.read_media'); assert.equal(request.media_id, 'avatar');
    return {media_type: 'image/png', content_base64: encoded, offset: 0, total_bytes: image.length, complete: true};
  }})};
  assert.deepEqual(await Array.fromAsync(notificationArtwork(value, options)), [{avatarArtwork: 'data:image/png;base64,' + encoded}]);
  value.data.anonymous = true;
  assert.deepEqual(await Array.fromAsync(notificationArtwork(value, options)), []); assert.equal(calls, 1);
  value.data.anonymous = false;
  options.open = async () => ({request: async () => ({media_type: 'image/png', content_base64: 'aW1hZ2U=', offset: 0, total_bytes: 99999999})});
  assert.deepEqual(await Array.fromAsync(notificationArtwork(value, options)), []);
});

test('shared image reads survive one dismissed card, reset with the account, and never cache failures', async () => {
  let release, reads=0, denied=false;
  const gate=new Promise(resolve=>{release=resolve;});
  const host={request:async()=>{
    reads++;await gate;
    if(denied)throw Object.assign(new Error('Forbidden'),{status:403});
    return {media_type:'image/png',content_base64:encoded,offset:0,total_bytes:image.length,complete:true};
  }};
  const artwork=createNotificationArtwork({open:async()=>host});
  const value={data:{sender:{profilePicture:{imageMediaID:'avatar'}}},target:{direct:true}};
  const first=new AbortController(),second=new AbortController();
  const pending=Array.fromAsync(artwork.load(value,first.signal));pending.catch(()=>{});
  const remaining=Array.fromAsync(artwork.load(value,second.signal));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,1,'Concurrent notifications share one media read');
  first.abort();release();
  await assert.rejects(pending);
  assert.deepEqual(await remaining,[{avatarArtwork:'data:image/png;base64,'+encoded}]);
  await Array.fromAsync(artwork.load(value,second.signal));assert.equal(reads,1);
  artwork.reset();denied=true;
  assert.deepEqual(await Array.fromAsync(artwork.load(value,second.signal)),[]);assert.equal(reads,2,'Permission failures are not retried');
  denied=false;
  assert.deepEqual(await Array.fromAsync(artwork.load(value,second.signal)),[{avatarArtwork:'data:image/png;base64,'+encoded}]);
  assert.equal(reads,3,'Failed read was not cached');
});
