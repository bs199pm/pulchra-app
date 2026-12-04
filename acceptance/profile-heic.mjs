import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('HEIC files with missing MIME types publish as viewable profile photos', {timeout:120000}, async t => {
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
 host = await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,listenerPort:58946,signal:t.signal});
 await host.request('account.enroll',{username:'ComposerTest',passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
 await host.request('community.create',{display_name:'Composer acceptance'});
 await host.request('network.start');
 bridge = createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
 await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
 browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page = await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(15000);
 await page.goto(`http://127.0.0.1:${bridge.server.address().port}/profile`);
 try { await page.getByRole('button',{name:'Create a new post',exact:true}).click(); } catch(error) { t.diagnostic(page.url() + '\n' + await page.locator('body').innerText()); throw error; }
 const dialog = page.locator('.post-composer-dialog');
 await dialog.waitFor();
 // Public libheif sample; provenance: fixtures/example.heic.source.txt. Never use personal photos.
 const videoFile=path.join(root,'sample.MOV');
 await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),['-nostdin','-f','lavfi','-i','testsrc2=s=320x240:r=10','-t','1','-c:v','libx265','-tag:v','hvc1','-pix_fmt','yuv420p10le',videoFile],{windowsHide:true});
 const bytes = await readFile('acceptance/fixtures/example.heic');
 await dialog.locator('input[type=file]').setInputFiles([
  {name:'PHOTO.HEIC',mimeType:'',buffer:bytes},
  {name:'PHOTO-2.HEIC',mimeType:'application/octet-stream',buffer:bytes},
  {name:'sample.MOV',mimeType:'',buffer:await readFile(videoFile)},
 ]);
 await page.waitForFunction(()=>document.querySelectorAll('.composer-media figure').length===3,{},{timeout:5000});
 assert.equal(await page.getByText('Some files are not supported images or videos.',{exact:true}).count(),0);
 await dialog.getByRole('status').first().waitFor();
 await page.waitForFunction(()=>document.querySelectorAll('.composer-media figure img').length===2 && Array.from(document.querySelectorAll('.composer-media figure img')).every(img=>img.complete && img.naturalWidth>0),{},{timeout:60000});
 await page.waitForFunction(()=>{const video=document.querySelector('.composer-media figure video');return video?.videoWidth>0;},{},{timeout:60000});
 await dialog.getByRole('textbox',{name:'Description',exact:true}).fill('Testing **[wave]testing[/wave]** testing.');
 await dialog.getByRole('button',{name:'Share post',exact:true}).click();
 await dialog.waitFor({state:'hidden',timeout:60000});
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.post-tile img')).some(img=>img.complete && img.naturalWidth>0),{},{timeout:60000});
 await page.getByRole('button',{name:'Create a new post',exact:true}).click();
 await dialog.locator('input[type=file]').setInputFiles([{name:'SECOND.HEIC',mimeType:'image/heic',buffer:bytes}]);
 await page.waitForFunction(()=>document.querySelector('.composer-media img')?.naturalWidth>0);
 await page.evaluate(()=>{
  window.existingPostTile=document.querySelector('.post-tile');
  window.postsDisappeared=false;
  window.postRefreshObserver=new MutationObserver(()=>{
   if(!window.existingPostTile.isConnected || document.querySelector('.post-grid--loading')) window.postsDisappeared=true;
  });
  window.postRefreshObserver.observe(document.querySelector('profile-posts'),{childList:true,subtree:true});
 });
 await dialog.getByRole('button',{name:'Share post',exact:true}).click();
 await dialog.waitFor({state:'hidden',timeout:60000});
 await page.waitForFunction(()=>document.querySelectorAll('.post-tile').length===2,{},{timeout:60000});
 assert.equal(await page.evaluate(()=>{window.postRefreshObserver.disconnect();return window.postsDisappeared;}),false,'Sharing another post keeps existing tiles mounted without showing the loading grid');
 for (const {width,height} of [...[320,390,500,768,1024,1280,1440,1920,2560].map(width=>({width,height:800})),{width:1920,height:1080},{width:1280,height:720}]) {
  await page.setViewportSize({width,height});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const geometry=await page.locator('.profile-page').evaluate(el=>{
   const panel=el.querySelector('.profile-tabs-section').getBoundingClientRect();
   const header=el.querySelector('.profile-header .profile-content').getBoundingClientRect();
   const backdrop=el.querySelector('.profile-content-backdrop');
   return {available:el.clientWidth,panel:panel.width,header:header.width,left:panel.left,headerLeft:header.left,backdrop:backdrop.getBoundingClientRect().width,gutter:getComputedStyle(el).scrollbarGutter,border:getComputedStyle(backdrop).borderLeftWidth,overflow:el.scrollWidth>el.clientWidth};
  });
  const expected=Math.min(geometry.available,960,width*.125+672);
  assert.ok(Math.abs(geometry.panel-expected)<1,`Profile panel width at ${width}px`);
  assert.ok(Math.abs(geometry.header-geometry.panel)<1 && Math.abs(geometry.headerLeft-geometry.left)<1,'Header and content align');
  assert.equal(geometry.overflow,false,'No horizontal page overflow');
  if(width<=576) {
   const actions=await page.locator('.profile-topline--compact-actions').evaluate(el=>{
    const buttons=el.querySelector('.profile-actions').getBoundingClientRect();
    const joined=el.querySelector('.profile-meta-row').getBoundingClientRect();
    return {buttonMid:(buttons.top+buttons.bottom)/2,joinedMid:(joined.top+joined.bottom)/2,buttonsLeft:buttons.left,joinedRight:joined.right};
   });
   assert.ok(Math.abs(actions.buttonMid-actions.joinedMid)<1,'Mobile actions share the joined-date row');
   assert.ok(actions.joinedRight<actions.buttonsLeft,'Joined date and actions do not overlap');
   await page.screenshot({path:`test-results/profile-actions-${width}.png`});
  }
  if(width<=768) {
   assert.equal(geometry.gutter,'auto');
   assert.equal(geometry.border,'0px');
   assert.ok(Math.abs(geometry.panel-geometry.available)<1,'Phone and tablet content fills available width');
  } else {
   assert.ok(Math.abs(geometry.backdrop-geometry.panel)<1,'Desktop backdrop matches the panel width');
  }
  const density=await page.locator('.profile-page').evaluate(el=>{
   const grid=el.querySelector('.post-grid');
   const tile=el.querySelector('.post-tile').getBoundingClientRect();
   return {columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,ratio:tile.width/tile.height,height:tile.height,gap:parseFloat(getComputedStyle(grid).rowGap),available:el.clientHeight-el.querySelector('.profile-header').offsetHeight-el.querySelector('.profile-tabs-bar').offsetHeight};
  });
  assert.ok(Math.abs(density.ratio-.75)<.01,'Thumbnails retain the 3:4 portrait ratio');
  if(width>=1024) {
   const targetRows=density.available<480?1.5:2.25;
   const visibleRows=(density.available-(Math.ceil(targetRows)-1)*density.gap)/density.height;
   assert.ok(Math.abs(visibleRows-targetRows)<.5,`About ${targetRows} rows below the full header at ${width}px; got ${visibleRows}`);
   t.diagnostic(`${width}×${height}px: ${density.columns} columns, ${visibleRows.toFixed(2)} visible portrait rows`);
  } else assert.equal(density.columns,3,'Narrow screens retain three columns');
  if(width===390 || width===1440 || width===1920) await page.screenshot({path:`test-results/profile-fluid-${width}.png`});
 }
 for (const viewport of [{width:1280,height:500},{width:390,height:200}]) {
 await page.setViewportSize(viewport);
 const profilePage=page.locator('.profile-page');
 assert.equal(await profilePage.evaluate(el=>getComputedStyle(el).overflowY),'auto','Posts must have a scroll container');
 const tabStyle=await profilePage.evaluate(el=>{
  const bar=el.querySelector('.profile-tabs-bar');
  const section=el.querySelector('.profile-tabs-section');
  return {background:getComputedStyle(bar).backgroundColor,width:bar.getBoundingClientRect().width,sectionWidth:section.getBoundingClientRect().width};
 });
 const underline=await page.locator('.profile-tabs-list').evaluate(el=>{
  const button=el.querySelector('button[data-state="active"]');
  const style=getComputedStyle(button,'::after');
  return {bottom:button.getBoundingClientRect().bottom-parseFloat(getComputedStyle(button).borderBottomWidth)-parseFloat(style.bottom),separatorBottom:el.getBoundingClientRect().bottom};
 });
 assert.ok(Math.abs(underline.bottom-underline.separatorBottom)<1,'Active underline overlaps the tab separator');
 assert.equal(tabStyle.background,'rgba(0, 0, 0, 0)','Tabs retain the profile background');
 assert.ok(Math.abs(tabStyle.width-tabStyle.sectionWidth)<1,'Tabs extend to both edges of the profile');
 assert.equal(await page.locator('.posts-tab-panel').evaluate(el=>getComputedStyle(el).paddingLeft),'0px','Posts sit flush with the profile edges');
 const canScrollPastHeader=await profilePage.evaluate(el=>el.scrollHeight-el.clientHeight>=el.querySelector('.profile-header').offsetHeight);
 await profilePage.hover();
 await page.mouse.wheel(0,600);
 if (canScrollPastHeader) {
 await page.waitForFunction(()=>document.querySelector('.profile-page').classList.contains('profile-page--scrolled'));
 await page.waitForFunction(()=>document.querySelector('.profile-compact-identity').getBoundingClientRect().height>=47);
 const layout=await profilePage.evaluate(el=>{
  const bar=el.querySelector('.profile-tabs-bar').getBoundingClientRect();
  const tile=el.querySelector('.post-tile').getBoundingClientRect();
  return {top:el.getBoundingClientRect().top,barTop:bar.top,barHeight:bar.height,tileBottom:tile.bottom,bottom:el.getBoundingClientRect().bottom,scrollTop:el.scrollTop};
 });
 assert.ok(layout.scrollTop>0);
 assert.ok(Math.abs(layout.barTop-layout.top)<=1,'Compact header stays at the viewport top');
 assert.ok(layout.barHeight<=49,'Compact identity and tabs fit in one 48px row');
 assert.equal(await page.locator('.profile-tabs-bar').evaluate(el=>getComputedStyle(el).backdropFilter),'none','Post images do not blur through the compact header');
 assert.ok(await page.locator('.profile-tabs-bar').evaluate(el=>Math.abs(el.querySelector('.profile-compact-identity').getBoundingClientRect().top-el.querySelector('.profile-tab-controls').getBoundingClientRect().top)<1),'Identity and tabs share one row');
 }
 await page.mouse.wheel(0,600);
 await page.waitForFunction(()=>{const el=document.querySelector('.profile-page');return el.scrollHeight-el.clientHeight-el.scrollTop<2;});
 assert.ok(await profilePage.evaluate(el=>el.querySelector('.post-tile').getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom+1),'Bottom of post can be reached');
 await page.screenshot({path:`test-results/profile-scroll-compact-${viewport.width}.png`});
 await page.mouse.wheel(0,-2000);
 await page.waitForFunction(()=>document.querySelector('.profile-page').scrollTop===0 && !document.querySelector('.profile-page').classList.contains('profile-page--scrolled'));
 await page.locator('[hlmTabsTrigger="chat"]').click();
 await page.waitForFunction(()=>!document.querySelector('.profile-page').classList.contains('profile-page--posts'));
 assert.equal(await profilePage.evaluate(el=>getComputedStyle(el).overflowY),'hidden');
 assert.ok(await profilePage.evaluate(el=>Math.abs(el.querySelector('.chat-tab-panel').getBoundingClientRect().width-el.querySelector('.profile-tabs-section').getBoundingClientRect().width)<1),'Chat uses the full profile content width');
 assert.equal(await profilePage.evaluate(el=>el.scrollTop),0);
 await page.locator('[hlmTabsTrigger="posts"]').click();
 await page.waitForFunction(()=>document.querySelector('.profile-page').classList.contains('profile-page--posts'));
 assert.equal(await page.locator('.profile-compact-identity').getAttribute('aria-hidden'),'true');
 }
 await page.setViewportSize({width:1280,height:800});
 await page.screenshot({path:'test-results/profile-heic.png'});
 await page.evaluate(()=>window.existingPostTile.click());
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.post-viewer-dialog img')).some(img=>img.complete && img.naturalWidth>0),{},{timeout:30000});
 await page.evaluate(()=>{
  window.reactionAnimations=[];
  const animate=Element.prototype.animate;
  Element.prototype.animate=function(frames,options){
   if(this.closest('button[messageReaction]')) window.reactionAnimations.push(this.className);
   return animate.call(this,frames,options);
  };
 });
 const viewer=page.locator('.post-viewer-dialog');
 const formatted=viewer.locator('markdown-renderer');
 assert.equal(await formatted.innerText(),'Testing testing testing.');
 assert.equal(await formatted.locator('strong .markdown-effect-wave-character').count(),7);
 assert.notEqual(await formatted.locator('.markdown-effect-wave-character').first().evaluate(el=>getComputedStyle(el).animationName),'none');
 await viewer.getByRole('button',{name:'Add reaction',exact:true}).first().click();
 await page.getByRole('searchbox',{name:'Search emoji',exact:true}).fill('grinning face');
 await page.getByRole('button',{name:'grinning face',exact:true}).click();
 const reaction=viewer.locator('button[messageReaction]').first();
 await reaction.waitFor();
 assert.equal(await reaction.getAttribute('aria-pressed'),'true');
 await page.waitForFunction(()=>window.reactionAnimations.includes('reaction-emoji') && window.reactionAnimations.includes('reaction-count'));
 await reaction.click();
 await reaction.waitFor({state:'detached'});
 t.diagnostic('HEIC selections accepted and published; thumbnail and full viewer decoded successfully.');
});
