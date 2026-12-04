import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
// Run while the Angular browser server is available at http://127.0.0.1:4200.
import assert from 'node:assert/strict';
import {request, createServer} from 'node:http';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';



test('soundbite upload, limit, VC playback and community management through the production bridge', {timeout:180000}, async t => {
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58803,signal:t.signal});
  let browser,peerBridge;
  const proxies=[];
  const peerRoot=await testDirectory(t,'soundbite-peer-');
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    for(const proxy of proxies){proxy.closeAllConnections();await attempt(()=>new Promise(resolve=>proxy.close(resolve)));} await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => peerBridge?.stop());
    await attempt(() => peerBridge?.server.closeAllConnections());
    if(peerBridge?.server.listening)await attempt(() => new Promise(resolve=>peerBridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService+'-peer'));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const instrument = () => {
    window.soundbiteStarts=[]; window.soundboardData=[];
    const create=RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel=function(...args){const channel=create.apply(this,args);if(args[0]==='pulchra.call-soundboard.v1')window.soundboardData.push(channel);return channel;};
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args) {if(this.context instanceof AudioContext)window.soundbiteStarts.push(this.buffer?.duration);return start.apply(this,args);};
  };
  await page.addInitScript(instrument);
  const failures=[];
  page.on('pageerror',error=>failures.push(error.message));
  // Preserve streaming native events while isolating each browser's account.
  const proxyBrowser=async targetBridge=> {
    const proxy=createServer((incoming,outgoing)=>{
      const api=incoming.url.startsWith('/api/');
      const upstream=request({hostname:'127.0.0.1',port:api?targetBridge.server.address().port:4200,path:incoming.url,
        method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:4200',...(api?{origin:'http://127.0.0.1:4200'}:{})}},response=>{
          outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);
      });
      upstream.on('error',()=>{if(!outgoing.headersSent)outgoing.writeHead(502);outgoing.end();});
      outgoing.on('close',()=>upstream.destroy());incoming.pipe(upstream);
    });
    proxies.push(proxy);await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
    return 'http://127.0.0.1:'+proxy.address().port;
  };
  const ownerOrigin=await proxyBrowser(bridge);
  try {
    await page.goto(ownerOrigin);
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor({timeout:20000});
    const username = 'BrowserAcceptance';
    const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor({timeout:15000});
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill('Browser Community');
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
    const configuredHost=await bridge.open();
    const configured=await configuredHost.connectCommunity();
    const channelPage=await configured.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
    const voiceChannel=channelPage.message.args.value.args.value.rows.find(row=>row.name==='general');
    assert.ok(voiceChannel,'Default channel exists');
    const saved=await configured.client.channel.settings({kind:'save',operation_id:'op05_'+randomBytes(32).toString('hex'),channel_id:voiceChannel.channel_id,expected_revision:voiceChannel.revision,name:voiceChannel.name,description:voiceChannel.description,nsfw:voiceChannel.nsfw,minimum_role:voiceChannel.minimum_role,icon:null,icon_still:null,calling_enabled:true,nsfw_message:''});
    assert.equal(saved.kind,'saved',JSON.stringify(saved));
    const customEmoji=await configured.client.asset.communityEmojis({crop:{x:0.5,y:0.5,zoom:1},operation_id:randomBytes(32).toString('hex'),name:'CallWave',content_base64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64')});
    const wav = seconds => {
      const samples=Math.round(seconds*48000), bytes=Buffer.alloc(44+samples*2);
      bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);
      bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(48000,24);bytes.writeUInt32LE(96000,28);
      bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(samples*2,40);
      for(let n=0;n<samples;n++)bytes.writeInt16LE(Math.round(Math.sin(n*440*2*Math.PI/48000)*8000),44+n*2);
      return {name:'chime.wav',mimeType:'audio/wav',buffer:bytes};
    };
    const manage = async () => {
      await page.getByRole('button',{name:'Community menu',exact:true}).click();
      await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
      await page.getByRole('link',{name:'Emojis & soundbites',exact:true}).click();
    };
    let catalogFailures=0;
    await page.route('**/api/invoke',async route=> {
      const call=route.request().postDataJSON();
      if(call?.command==='asset.get' && call.request?.kind==='soundbites' && catalogFailures<2) {
        catalogFailures++;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'host_request_failed'})});
      } else await route.continue();
    });
    await manage();
    assert.equal(await page.getByRole('heading',{name:'Emojis & soundbites',exact:true}).count(),0);
    const sounds=page.locator('app-soundboard');
    await sounds.getByRole('table',{name:'Community soundbites',exact:true}).waitFor();
    await sounds.getByText('No soundbites',{exact:true}).waitFor();
    assert.equal(catalogFailures,2,'Catalog automatically recovers after two failed requests');
    assert.equal(await sounds.getByRole('alert').count(),0);
    await sounds.getByRole('button',{name:'Add soundbite',exact:true}).click();
    const uploadDialog=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Add soundbite',exact:true})});
    await uploadDialog.getByLabel('Audio file (up to 10 seconds)',{exact:true}).setInputFiles(wav(10.1));
    await uploadDialog.getByRole('button',{name:'Save soundbite',exact:true}).waitFor();
    await uploadDialog.getByLabel('Soundbite name',{exact:true}).fill('Chime');
    await uploadDialog.getByLabel('Image (optional)',{exact:true}).setInputFiles('acceptance/fixtures/emoji.png');
    await uploadDialog.getByRole('button',{name:'Save soundbite',exact:true}).click();
    await sounds.getByRole('button',{name:'Preview Chime',exact:true}).waitFor();
    await sounds.getByRole('button',{name:'Preview Chime',exact:true}).click();
    await page.waitForFunction(()=>window.soundbiteStarts.includes(10));
    await sounds.locator('img').waitFor();
    await page.screenshot({path:'test-results/community-soundbites-desktop.png'});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await sounds.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:'test-results/community-soundbites-mobile.png'});
    await page.setViewportSize({width:1280,height:900});
    await sounds.getByRole('button',{name:'Rename Chime',exact:true}).click();
    await sounds.getByLabel('Soundbite name',{exact:true}).fill('Bell');
    await sounds.getByRole('button',{name:'Save soundbite',exact:true}).click();
    await sounds.getByRole('button',{name:'Preview Bell',exact:true}).waitFor();
    await page.reload();
    await sounds.getByRole('button',{name:'Preview Bell',exact:true}).waitFor();
    const ownerHost=await bridge.open();
    let owner=await ownerHost.connectCommunity();
    const invite=(await owner.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
    peerBridge=createBridge({dataRoot:peerRoot,credentialService:credentialService+'-peer',listenerPort:58804,signal:t.signal});
    await new Promise(resolve=>peerBridge.server.listen(0,'127.0.0.1',resolve));
    const peerHost=await peerBridge.open();
    await peerHost.request('account.enroll',{username:'SoundbiteListener',passphrase:'Acceptance!7'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    await peerHost.request('setup.inspect',{invite_uri:invite.invite_uri});await peerHost.request('setup.confirm');
    const poll=async(read,ready,label)=>{const deadline=Date.now()+30000;let value;while(Date.now()<deadline){value=await read();if(ready(value))return value;await delay(200);}assert.fail(label+': '+JSON.stringify(value));};
    const admission=(await poll(()=>owner.client.community.joins({kind:'list'}),value=>value.rows.some(row=>row.username==='SoundbiteListener'),'Soundbite listener admission')).rows.find(row=>row.username==='SoundbiteListener');
    await owner.client.community.joins({kind:'review',host_device:admission.host_device,request_id:admission.request_id,identity_id:admission.identity_id,device_id:admission.device_id,approve:true});
    await poll(()=>peerHost.request('setup.poll'),value=>value.phase==='complete','Listener joins');
    await peerHost.request('network.start');owner=await ownerHost.connectCommunity();
    const peer=await peerHost.connectCommunity();
    const operation=()=> randomBytes(32).toString('hex');
    const roleId=operation();
    const roles=await owner.client.permission.admin({kind:'list_roles'});
    const createdRole=await owner.client.permission.admin({kind:'create_role',operation_id:operation(),expected_policy_revision:roles.policy_revision,placement:null,
      role:{id:roleId,kind:'custom',name:'Call participant',description:'',color:null,icon_image:null,position:0,permissions:'67',mentionable:false,display_separately:false,revision:'1'}});
    assert.equal(createdRole.kind,'saved',JSON.stringify(createdRole));
    const currentRoles=await owner.client.permission.admin({kind:'list_roles'});
    const assignedRole=await owner.client.permission.admin({kind:'assign_role',operation_id:operation(),expected_policy_revision:currentRoles.policy_revision,role_id:roleId,member_id:peer.client.authorId,expected_role_revision:'1'});
    assert.equal(assignedRole.kind,'saved',JSON.stringify(assignedRole));
    await poll(()=>peer.client.permission.admin({kind:'inspect_access',channel_id:voiceChannel.channel_id.replace(/^channel05_/,''),target:null}),value=>value.kind==='inspection' && (BigInt(value.access.effective)&65n)===65n,'Call permission replicates');
    await poll(()=>peer.client.asset.get({kind:'soundbites'}),value=>value.rows.some(row=>row.name==='Bell'),'Soundbite catalog replicates');
    const other=await browser.newPage();other.setDefaultTimeout(15000);await other.addInitScript(instrument);other.on('pageerror',error=>failures.push(error.message));
    await other.goto((await proxyBrowser(peerBridge))+'/message-boards');
    await other.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
    await page.getByRole('link',{name:'Back to channels',exact:true}).click();
    await page.getByRole('tab',{name:'Voice Chat',exact:true}).click();
    await page.getByRole('button',{name:'Join call',exact:true}).click();
    await other.getByRole('tab',{name:'Voice Chat',exact:true}).click();
    await other.getByRole('heading',{name:'In this call',exact:true}).waitFor();
    await other.getByRole('button',{name:'Join call',exact:true}).click();
    await other.getByRole('button',{name:'Leave call',exact:true}).waitFor();
    for(const target of [page,other])await target.waitForFunction(()=>window.soundboardData.some(channel=>channel.readyState==='open'));
    await page.getByRole('button',{name:'Open emoji picker',exact:true}).click();
    const reactions=page.locator('emoji-panel');
    await reactions.getByRole('searchbox',{name:'Search emoji',exact:true}).fill('CallWave');
    await reactions.getByRole('button',{name:'CallWave',exact:true}).click();
    await Promise.all([page,other].map(target=>target.waitForFunction(id=>[...document.querySelectorAll('channel-call-tab [data-emoji]')].some(node=>node.getAttribute('data-emoji')===id && [...node.querySelectorAll('img')].some(img=>img.complete && img.naturalWidth>0)),customEmoji.id)));
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Open soundboard',exact:true}).click();
    const picker=page.getByRole('dialog',{name:'Soundboard',exact:true});
    assert.equal(await picker.getByRole('searchbox').count(),0);
    assert.equal(await picker.getByRole('button',{name:'Try again',exact:true}).count(),0);
    await picker.getByRole('button',{name:'Play Bell',exact:true}).click();
    await page.waitForFunction(()=>window.soundbiteStarts.includes(10));
    await other.waitForFunction(()=>window.soundbiteStarts.includes(10));
    await page.screenshot({path:'test-results/call-soundboard.png'});
    await picker.getByRole('button',{name:'Add soundbite',exact:true}).click();
    await page.screenshot({path:'test-results/soundboard-upload-form.png'});
    await picker.getByLabel('Audio file (up to 10 seconds)',{exact:true}).setInputFiles(wav(1));
    await picker.getByLabel('Soundbite name',{exact:true}).fill('FromCall');
    await picker.getByRole('button',{name:'Save soundbite',exact:true}).click();
    await picker.getByRole('button',{name:'Play FromCall',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Leave call',exact:true}).click();
    await other.getByRole('button',{name:'Leave call',exact:true}).click();
    await manage();
    await sounds.getByRole('button',{name:'Preview FromCall',exact:true}).waitFor();
    await sounds.getByRole('button',{name:'Remove Bell',exact:true}).click();
    await sounds.getByRole('button',{name:'Confirm remove soundbite',exact:true}).click();
    await sounds.getByRole('button',{name:'Preview Bell',exact:true}).waitFor({state:'detached'});
    await page.reload();
    await sounds.getByRole('button',{name:'Preview FromCall',exact:true}).waitFor();
    assert.equal(await sounds.getByRole('button',{name:'Preview Bell',exact:true}).count(),0);

    assert.deepEqual(failures,[]);
    t.diagnostic('Verified community emoji reactions render for both call participants, automatic recovery after two catalog failures, duration rejection, optional image, preview, rename, reload, VC picker playback/upload and persistent removal.');
  } catch(error) {
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    for(const target of browser.contexts().flatMap(context=>context.pages()))console.log('Page state:',(await target.locator('body').innerText()).slice(-3000));
    throw error;
  }
});
