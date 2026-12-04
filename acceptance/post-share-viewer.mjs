import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID, randomBytes} from 'node:crypto';
import {binding} from '../scripts/sdk-binding.mjs';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('Sharing from the post viewer keeps the viewer open underneath', {timeout:120000}, async t => {
 const root = await testDirectory(t,'post-composer-');
 const service = 'pulchra-account-acceptance-' + randomUUID();
 let host,bridge,browser;
 onCleanup(t,async attempt => {
  await attempt(()=>browser?.close());
  await attempt(()=>bridge?.stop());
  if(bridge) {bridge.server.closeAllConnections(); if(bridge.server.listening) await attempt(()=>new Promise(r=>bridge.server.close(r)));}
  await attempt(()=>host?.stop());
  await attempt(()=>cleanupCredentials(service));
 });
 host = await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,listenerPort:58950,signal:t.signal});
 await host.request('account.enroll',{username:'ComposerTest',passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
 const styled=await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'PATCH',path:'/users/me',query:{},
   body:{displayNameStyle:{effect:'gradient',type:'horizontal',colorStop1:'#ff9900',colorStop2:'#9933ff',animationSpeed:5,animated:true,letterSpacing:0}}});
 assert.equal(styled.status,200);
 await host.request('community.create',{display_name:'Composer acceptance'});
 await host.request('network.start');
 const originalCommunity = (await host.request('community.list')).find(item=>item.active).community_id;
 await host.request('community.add');
 await host.request('community.create',{display_name:'Other joined community'});
 await host.request('network.start');
 const otherCommunity = (await host.request('community.list')).find(item=>item.active).community_id;
 assert.notEqual(originalCommunity,otherCommunity);
 const scoped = await host.connectCommunity(otherCommunity);
 await scoped.client.message.handshake({contract:'app-api/0.5',message:{kind:'handshake_request',args:{value:binding}}});
 const channelPage=await scoped.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
 const channel=channelPage.message.args.value.args.value.rows.find(row=>!row.internal);
 const icon=await scoped.client.asset.channelIconImages({channel_id:channel.channel_id.replace('channel05_',''),operation_id:randomBytes(32).toString('hex'),
   content_base64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64')});
 assert.equal((await scoped.client.channel.settings({kind:'save',operation_id:'op05_'+randomBytes(32).toString('hex'),channel_id:channel.channel_id,
   expected_revision:channel.revision,name:channel.name,description:channel.description,nsfw:channel.nsfw,minimum_role:channel.minimum_role,
   icon:'attachment05_'+icon.attachment_id,icon_still:null,calling_enabled:true,nsfw_message:'',mention_color:null})).kind,'saved');
 await host.request('community.select',{community_id:originalCommunity});
 bridge = createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
 await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
 browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page = await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(15000);
 await page.goto(`http://127.0.0.1:${bridge.server.address().port}/profile`);
 try { await page.getByRole('button',{name:'Create a new post',exact:true}).click(); } catch(error) { t.diagnostic(page.url() + '\n' + await page.locator('body').innerText()); throw error; }
 const dialog = page.locator('.post-composer-dialog');
 await dialog.waitFor();

 const bytes=await readFile('acceptance/fixtures/example.heic');
 await dialog.getByRole('textbox',{name:'Description',exact:true}).fill('Original description');
 await dialog.locator('input[type=file]').setInputFiles([{name:'EDIT.HEIC',mimeType:'image/heic',buffer:bytes}]);
 await page.waitForFunction(()=>document.querySelector('.composer-media img')?.naturalWidth>0);
 await dialog.getByRole('button',{name:'Share post',exact:true}).click();
 await dialog.waitFor({state:'hidden',timeout:60000});
 await page.locator('.post-tile').waitFor();
 await page.locator('.post-tile').click();
 const viewer=page.locator('.post-viewer-dialog');
 await viewer.getByText('Original description',{exact:true}).waitFor();
 const name=viewer.locator('.post-media-user .display-name-fill');
 await name.waitFor();
 await page.waitForFunction(()=>document.querySelector('.post-media-user .display-name-fill')?.getAnimations().some(animation=>animation.playState==='running'));
 const firstFrame=await name.evaluate(el=>getComputedStyle(el).backgroundImage);
 await page.waitForFunction(previous=>getComputedStyle(document.querySelector('.post-media-user .display-name-fill')).backgroundImage!==previous,firstFrame);
 await viewer.getByRole('button',{name:'Post actions',exact:true}).click();
 await page.getByRole('menuitem',{name:'Share',exact:true}).click();
 const share=page.locator('.forward-dialog');
 const beforeDropdown=await share.boundingBox();
 await share.getByRole('combobox',{name:'Send to'}).click();
 await page.getByRole('listbox',{name:'Channels and direct messages'}).waitFor();
 assert.ok(Math.abs((await share.boundingBox()).height-beforeDropdown.height)<2,'Opening destinations does not expand the dialog');
 assert.equal(await share.getByRole('listbox').count(),0,'Destinations live in the overlay, outside the dialog layout');
 await share.getByRole('textbox',{name:'Add a message',exact:true}).fill('A shared post');
 await page.screenshot({path:'test-results/post-share-dialog.png'});
 const layout=await share.evaluate(el=>{
  const dialog=el.getBoundingClientRect(),footer=el.querySelector('footer').getBoundingClientRect();
  return {left:Math.abs(dialog.left-footer.left),right:Math.abs(dialog.right-footer.right),bottom:Math.abs(dialog.bottom-footer.bottom)};
 });
 assert.ok(Object.values(layout).every(gap=>gap<2),'Footer meets the dialog edges');
 assert.equal(await viewer.isVisible(),true,'Viewer remains open while interacting with Share post');
 await share.getByRole('button',{name:'Cancel',exact:true}).click();
 await share.waitFor({state:'hidden'});
 assert.equal(await viewer.isVisible(),true,'Cancel returns to the viewer');
 await viewer.getByRole('button',{name:'Post actions',exact:true}).click();
 await page.getByRole('menuitem',{name:'Share',exact:true}).click();
 await share.getByRole('combobox',{name:'Send to'}).click();
 await page.keyboard.press('Escape');
 await page.getByRole('listbox',{name:'Channels and direct messages'}).waitFor({state:'hidden'});
 assert.equal(await share.isVisible(),true,'Escape dismisses only the dropdown first');
 await share.getByRole('textbox',{name:'Add a message',exact:true}).click();
 await page.getByRole('listbox',{name:'Channels and direct messages'}).waitFor({state:'hidden'});
 await page.keyboard.press('Escape');
 await share.waitFor({state:'hidden'});
 assert.equal(await viewer.isVisible(),true,'Escape closes only Share post');
 assert.equal(await viewer.getAttribute('data-state'),'open');
 await viewer.getByRole('button',{name:'Post actions',exact:true}).click();
 await page.getByRole('menuitem',{name:'Share',exact:true}).click();
 await share.getByRole('combobox',{name:'Send to'}).fill('Other joined community');
 const option=page.getByRole('option').filter({hasText:'general'});
 await option.waitFor();
 await page.waitForFunction(()=>document.querySelector('.destination-option destination-channel-icon img')?.naturalWidth>0);
 await page.screenshot({path:'test-results/share-destination-dropdown.png'});
 await option.click();
 assert.equal(await viewer.isVisible(),true,'Choosing a dropdown result preserves the underlying viewer');
 await share.getByRole('textbox',{name:'Add a message',exact:true}).fill('');
 await page.screenshot({path:'test-results/share-destinations.png'});
 await share.getByRole('button',{name:'Share',exact:true}).click();
 await share.waitFor({state:'hidden'});
 assert.equal((await host.request('community.list')).find(item=>item.active).community_id,originalCommunity,
   'Searching and sharing to another community leaves the active community unchanged');
 await assert.rejects(host.request('session.credential',{community_id:'community_'+'0'.repeat(32)}));
 await host.request('community.select',{community_id:otherCommunity});
 await page.goto(`http://127.0.0.1:${bridge.server.address().port}/message-boards`);
 await page.getByText('Shared a post',{exact:true}).waitFor();
 await page.locator('post-embed-card').getByText('Original description',{exact:true}).waitFor();
 await page.reload();
 await page.locator('post-embed-card').getByText('Original description',{exact:true}).waitFor();
});
