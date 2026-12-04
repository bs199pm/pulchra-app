import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile, writeFile, open, stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('Post media halves navigate without visible arrows', {timeout:300000}, async t=>{
 const root=await testDirectory(t,'post-navigation-'),service='pulchra-account-acceptance-'+randomUUID();
 let host,bridge,browser;
 onCleanup(t,async attempt=>{
  await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
  if(bridge){bridge.server.closeAllConnections();if(bridge.server.listening)await attempt(()=>new Promise(r=>bridge.server.close(r)));}
  await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(service));
 });
 host=await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,listenerPort:58953,signal:t.signal});
 await host.request('account.enroll',{username:'NavigationTest',passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
 await host.request('community.create',{display_name:'Navigation acceptance'});await host.request('network.start');
 bridge=createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
 await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
 browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 await page.goto(`http://127.0.0.1:${bridge.server.address().port}/profile`);
 await page.getByRole('button',{name:'Create a new post',exact:true}).click();
 const dialog=page.locator('.post-composer-dialog');
 const bytes=await readFile('acceptance/fixtures/emoji.png');
 const videoPath=path.join(root,'controls.mp4');
 await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
  ['-y','-f','lavfi','-i','color=c=blue:s=320x240:r=24','-t','8','-c:v','libx264','-pix_fmt','yuv420p',videoPath]);
 if(process.env.PULCHRA_LARGE_VIDEO==='1') {
  // A valid MP4 free box makes the source exceed 100 MiB without a long encode.
  const length=(await stat(videoPath)).size,boxSize=101*1024*1024;
  const file=await open(videoPath,'r+');
  try {
   const header=Buffer.alloc(8);header.writeUInt32BE(boxSize);header.write('free',4);
   await file.write(header,0,header.length,length);await file.truncate(length+boxSize);
  } finally {await file.close();}
  assert.ok((await stat(videoPath)).size>100*1024*1024);
 }
 const images=[1,2].map(index=>path.join(root,`image-${index}.png`));
 await Promise.all(images.map(image=>writeFile(image,bytes)));
 await dialog.locator('input[type=file]').setInputFiles([...images,videoPath]);
 try {
  await dialog.getByRole('button',{name:'Share post',exact:true}).click({timeout:240000});
 } catch(error) {t.diagnostic(await dialog.innerText());throw error;}
 await dialog.waitFor({state:'hidden',timeout:240000});
 await page.locator('.post-tile').click();
 const viewer=page.locator('.post-viewer-dialog'),carousel=viewer.locator('.post-media-carousel');
 const expectSlide=async number=>page.waitForFunction(n=>{
  const carousel=document.querySelector('.post-media-carousel');
  const slide=carousel?.querySelectorAll('.post-media-slide')[n-1];
  return carousel?.querySelector('hlm-carousel-slide-display [aria-hidden=true]')?.textContent.trim()===`${n} / 3`
    && Math.abs(slide.getBoundingClientRect().left-carousel.getBoundingClientRect().left)<1;
 },number);
 await expectSlide(1);
 const clickHalf=async right=>{
  const area=await carousel.boundingBox();
  const x=area.x+area.width*(right?.75:.25),y=area.y+area.height*.55;
  await page.mouse.click(x,y);
 };
 await clickHalf(false);await expectSlide(1);
 await clickHalf(true);await expectSlide(2);
 await clickHalf(true);await expectSlide(3);
 const video=carousel.locator('video');
 await page.waitForFunction(()=>document.querySelector('.post-media-carousel video')?.readyState>=2);
 if(process.env.PULCHRA_LARGE_VIDEO==='1') {
  const id=(await video.getAttribute('src')).split('/').at(-1);
  const response=await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'GET',path:`/media/${id}`,query:{},body:null});
  assert.equal(response.status,200);
  assert.ok(response.body.asset.fileSizeBytes<100*1024*1024,'Large source is compressed below the published-media limit');
 }
 assert.equal(await video.evaluate(el=>el.controls),false,'Posts use shared controls instead of native controls');
 await carousel.getByRole('button',{name:'Play video',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.post-media-carousel video')?.currentTime>0);
 await carousel.getByRole('button',{name:'Pause video',exact:true}).click();
 const seek=carousel.getByRole('slider',{name:'Seek video',exact:true});
 await seek.fill('4');
 await page.waitForFunction(()=>document.querySelector('.post-media-carousel video')?.currentTime>=3.9);
 await expectSlide(3);
 await page.screenshot({path:'test-results/post-video-controls.png'});
 await carousel.getByRole('button',{name:'Play video',exact:true}).click();
 await clickHalf(true);await expectSlide(3);
 await clickHalf(false);await expectSlide(2);
 assert.equal(await video.evaluate(el=>el.paused),true,'Leaving a video pauses it');
 await carousel.focus();await page.keyboard.press('ArrowLeft');await expectSlide(1);
 const drag=async (start,end)=>{
  const area=await carousel.boundingBox(),y=area.y+area.height*.55;
  const before=(await carousel.locator('.post-media-slide').first().boundingBox()).x;
  await page.mouse.move(area.x+area.width*start,y);
  await page.mouse.down();
  for(let step=1;step<=20;step++){
   await page.mouse.move(area.x+area.width*(start+(end-start)*step/20),y);
   await page.waitForTimeout(20);
  }
  const after=(await carousel.locator('.post-media-slide').first().boundingBox()).x;
  assert.ok(Math.abs(after-before)>area.width*.4,'The media follows the pointer during dragging');
  await page.mouse.up();
 };
 // Start on the previous half at the first image, where previous navigation is unavailable.
 await drag(.45,-.15);await expectSlide(2);
 await drag(.2,.8);await expectSlide(1);
 await clickHalf(true);await expectSlide(2);
 await clickHalf(false);await expectSlide(1);
 assert.equal(await carousel.locator('.post-media-nav ng-icon').count(),0);
 await viewer.getByRole('button',{name:'Post actions',exact:true}).click();
 await page.getByRole('menuitem',{name:'Edit post',exact:true}).waitFor();await expectSlide(1);
 await carousel.locator('hlm-carousel-slide-display').click();
 await page.screenshot({path:'test-results/post-media-navigation.png'});
 await viewer.getByRole('button',{name:'Close posts',exact:true}).click();await viewer.waitFor({state:'hidden'});
});
