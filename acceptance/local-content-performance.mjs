import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes, randomUUID, createHash} from 'node:crypto';
import {readFile, mkdir, writeFile, copyFile, cp} from 'node:fs/promises';
import path from 'node:path';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {largeNotificationAvatar} from './notification-avatar-fixture.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';

test('already local media and messages load within one second and lock revokes reads', {timeout:120000}, async t => {
  const dataRoot = await testDirectory(t, 'local-content-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let binary=process.env.PULCHRA_TEST_HOST;
  if(binary) {
    const runtime=await testDirectory(t,'local-content-runtime-');
    await copyFile(binary,path.join(runtime,'pulchra-host.exe'));
    await cp(new URL('../node_modules/@pulchra/standard-library/bin/media-tools/',import.meta.url),path.join(runtime,'media-tools'),{recursive:true});
    binary=path.join(runtime,'pulchra-host.exe');
  }
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if(bridge?.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58925,
    binary, signal:t.signal, log:line=>{if (/host startup failed/i.test(line)) t.diagnostic(line);}});
  await host.request('account.enroll', {username:'LocalContent',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  const smallImage=await readFile(new URL('./fixtures/emoji.png',import.meta.url));
  const social=async(method,path,body)=>{
    const reply=await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query:{},body});
    assert.equal(reply.status,200);return reply.body;
  };
  const avatar=await social('POST','/media',{mimeType:'image/png',fileSizeBytes:smallImage.length,
    checksumSHA256:createHash('sha256').update(smallImage).digest('hex'),spoilered:false,width:1,height:1});
  await social('PUT',`/media/${avatar.mediaID}/content`,{offset:0,data:smallImage.toString('base64'),complete:true});
  await social('PATCH','/users/me',{profilePicture:{imageMediaID:avatar.mediaID,backgroundColor:'#111111'}});
  await host.request('community.create', {display_name:'Local content',description:'',visibility:'private'});
  let session = await host.connectCommunity();
  const call = async (method, value) => {
    const reply = await session.client.message[method]({contract:'app-api/0.5',message:{kind:`${method}_request`,args:{value}}});
    return reply.message.args.value;
  };
  const query = query => call('query', {query});
  const command = command => call('command', {command});
  const page = {cursor:null,limit:100};
  const channels = await query({kind:'channels',args:{page}});
  const original = channels.args.value.rows.find(row=>!row.internal);
  const channel = original.channel_id;
  await session.client.asset.communityEmojis({crop:{x:0.5,y:0.5,zoom:1},name:'LocalEmoji',operation_id:randomBytes(32).toString('hex'),content_base64:smallImage.toString('base64')});
  const icon=await session.client.asset.channelIconImages({operation_id:randomBytes(32).toString('hex'),channel_id:channel.replace('channel05_',''),content_base64:smallImage.toString('base64')});
  const settings=await session.client.channel.settings({kind:'save',operation_id:`op05_${randomBytes(32).toString('hex')}`,
    channel_id:channel,expected_revision:original.revision,name:original.name,description:original.description,nsfw:false,minimum_role:'member',
    icon:`attachment05_${icon.attachment_id}`,icon_still:icon.still?`attachment05_${icon.still.attachment_id}`:null,
    calling_enabled:true,nsfw_message:'',mention_color:null});
  assert.equal(settings.kind,'saved');
  await command({kind:'create_channel',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    channel_id:`channel05_${randomBytes(32).toString('hex')}`,channel_group_id:null,name:'Other board',
    description:'',nsfw:false,minimum_role:'member'}});
  const bytes = await largeNotificationAvatar();
  const upload = await host.request('media.begin', {display_name:'local.png',media_type:'image/png',byte_length:bytes.length});
  let selected;
  for(let offset=0;offset<bytes.length;offset+=65536) {
    selected = await host.request('media.chunk', {upload_id:upload.upload_id,offset,
      content_base64:bytes.subarray(offset,offset+65536).toString('base64'),complete:offset+65536>=bytes.length});
  }
  const attachment = `attachment05_${randomBytes(32).toString('hex')}`;
  await command({kind:'register_media',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    attachment_id:attachment,channel_id:channel,source_handle:selected.source_handle,display_name:selected.display_name,
    media_type:selected.media_type,declared_byte_length:selected.declared_size}});
  await command({kind:'create_post',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    post_id:`post05_${randomBytes(32).toString('hex')}`,channel_id:channel,reply_to_post_id:null,
    body:'Already local message :LocalEmoji: :smile:',content_warning:null,attachments:[attachment],mention_profile_ids:[]}});
  // No peer exists: this checkpoint cannot depend on a remote fetch.
  const durations=[];
  let handle;
  for(let visit=0;visit<3;visit++) {
    const start=performance.now();
    const posts=await query({kind:'posts',args:{channel_id:channel,page}});
    assert.equal(posts.kind,'posts');
    const presentation=await query({kind:'media_presentation',args:{channel_id:channel,attachment_id:attachment}});
    handle=presentation.args.value.presentation_handle;
    const chunks=[];
    for(let offset=0;offset<bytes.length;offset+=65536) {
      const chunk=await host.request('media.read',{presentation_handle:handle,offset,limit:65536});
      chunks.push(Buffer.from(chunk.content_base64,'base64'));
    }
    durations.push(Math.round(performance.now()-start));
    assert.deepEqual(Buffer.concat(chunks),bytes);
  }
  t.diagnostic(`Local message + ${bytes.length} byte attachment, three visits: ${durations.join(', ')} ms`);
  // Publish this device's account/profile link into its own community. There
  // are no invitations or remote peers in this fixture.
  await host.request('network.start');
  bridge=createBridge({launch:async()=>host,signal:t.signal});
  // Run `node node_modules/@angular/cli/bin/ng.js serve --host 127.0.0.1`
  // first. Use its real streaming proxy, not Playwright route interception.
  await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(4318,'127.0.0.1',resolve);});
  const nativeCalls=[];
  const nativeRequest=host.request;
  host.request=async(method,params)=>{
    const start=performance.now();
    try {return await nativeRequest(method,params);}
    finally {nativeCalls.push({method,duration:performance.now()-start});}
  };
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const browserPage=await browser.newPage();
  browserPage.setDefaultTimeout(10000);
  await browserPage.goto('http://127.0.0.1:4200');
  await browserPage.getByRole('region',{name:'Selected message board'}).waitFor({timeout:20000});
  await browserPage.locator('.channel-button').filter({hasText:original.name}).click();
  const attachmentImage=browserPage.locator('media-display img[alt="local.png"]').first();
  await attachmentImage.waitFor({timeout:20000});
  await attachmentImage.evaluate(img=>img.decode());
  const screenDurations=[];
  const visits=[];
  const imageSelectors=['media-display img[alt="local.png"]',
    '.channel-icon-still:not(.channel-icon-hidden) img, .channel-icon-animated:not(.channel-icon-hidden) img',
    'inline-message-emoji img[data-emoji-slug="LocalEmoji"]','inline-message-emoji img[data-emoji-slug="smile"]','pm-user-display img'];
  for(let visit=0;visit<Number(process.env.PULCHRA_PERFORMANCE_VISITS??3);visit++) {
    await browserPage.locator('.channel-button').filter({hasText:'Other board'}).click();
    await attachmentImage.waitFor({state:'detached'});
    nativeCalls.length=0;
    await browserPage.evaluate(selectors=>{
      window.__localContentTiming=null;
      document.addEventListener('click',()=>{
        const start=performance.now();
        let textReady;
        const visible=img=>img.getBoundingClientRect().width>0 && img.getBoundingClientRect().height>0 && getComputedStyle(img).visibility!=='hidden';
        const check=async()=>{
          const text=[...document.querySelectorAll('.message-text')].some(element=>element.textContent.includes('Already local message'));
          if(text && textReady===undefined) textReady=performance.now()-start;
          const images=selectors.map(selector=>[...document.querySelectorAll(selector)].find(visible));
          if(text && images.every(img=>img?.complete && img.naturalWidth>0)) {
            try {await Promise.all(images.map(img=>img.decode()));}
            catch {requestAnimationFrame(check);return;}
            requestAnimationFrame(()=>{window.__localContentTiming={textReady,rendered:performance.now()-start};});
          } else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      },{once:true,capture:true});
    },imageSelectors);
    await browserPage.locator('.channel-button').filter({hasText:original.name}).click();
    await browserPage.waitForFunction(()=>window.__localContentTiming!==null,{},{polling:'raf'});
    const timing=await browserPage.evaluate(()=>window.__localContentTiming);
    screenDurations.push(Math.round(timing.rendered));
    const native=Object.groupBy(nativeCalls,row=>row.method);
    visits.push({...timing,native:Object.fromEntries(Object.entries(native)
      .map(([method,rows])=>[method,{count:rows.length,total:Math.round(rows.reduce((sum,row)=>sum+row.duration,0)),max:Math.round(Math.max(...rows.map(row=>row.duration)))}]))});
  }
  t.diagnostic(`Channel click to message and decoded image: ${screenDurations.join(', ')} ms`);
  const idleStart=nativeCalls.length;
  await new Promise(resolve=>setTimeout(resolve,600));
  const idleAccountReads=nativeCalls.slice(idleStart).filter(row=>row.method==='account.events').length;
  assert.ok(idleAccountReads<=2,`Idle notification reads feed back into account wakes: ${idleAccountReads}`);
  // Opening the renderer rotates capabilities. Warm a current handle before
  // checking lock, so a previously invalid handle cannot make this test pass.
  session=await host.connectCommunity();
  const current=await query({kind:'media_presentation',args:{channel_id:channel,attachment_id:attachment}});
  handle=current.args.value.presentation_handle;
  const warmed=await host.request('media.read',{presentation_handle:handle,offset:0,limit:65536});
  assert.deepEqual(Buffer.from(warmed.content_base64,'base64'),bytes.subarray(0,65536));
  await host.request('account.lock');
  await assert.rejects(host.request('media.read',{presentation_handle:handle,offset:0,limit:65536}));
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/local-content-performance.json',JSON.stringify({attachmentBytes:bytes.length,
    nativeReadMs:durations,channelRenderMs:screenDurations,idleAccountReads,lockRevokesWarmHandle:true,visits},null,2));
  assert.ok(durations.every(ms=>ms<1000),`Local reads exceed one second: ${durations.join(', ')} ms`);
  assert.ok(screenDurations.every(ms=>ms<1000),`Channel display exceeds one second: ${screenDurations.join(', ')} ms`);
});
