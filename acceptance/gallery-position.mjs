import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

test('gallery arrows stay fixed across image dimensions', {timeout:120000}, async t=>{
  const origin=`http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4200}`;
  const dataRoot=await testDirectory(t,'gallery-position-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58994,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'no-preference'});
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(), headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      }); req.on('error', reject); req.end(incoming.postDataBuffer());
    }); if(response.status >= 400) t.diagnostic(`${incoming.postDataJSON()?.command ?? new URL(incoming.url()).pathname}: ${response.status} ${response.body}`); await route.fulfill(response);
  });
  page.on('pageerror', error => t.diagnostic(error.message));
  await page.goto(origin);
  await page.getByLabel('Username', {exact:true}).waitFor({timeout:10000}).catch(async error => {t.diagnostic(await page.locator('body').innerText()); throw error;});
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('ChannelReturn');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Channel Return');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  page.setDefaultTimeout(10000);
  const files=[];
  for (const [i,width,height] of [[0,1200,400],[1,400,1200],[2,800,800]]) {
    const png=await page.evaluate(({width,height,i})=>{
      const canvas=document.createElement('canvas'); canvas.width=width; canvas.height=height;
      const ctx=canvas.getContext('2d'); ctx.fillStyle=['#ba6633','#3388aa','#779933'][i]; ctx.fillRect(0,0,width,height);
      return canvas.toDataURL('image/png').split(',')[1];
    },{width,height,i});
    files.push({name:`gallery-${i}.png`,mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  }
  await page.getByRole('button',{name:'Add files',exact:true}).waitFor();
  const chooser=page.waitForEvent('filechooser',{timeout:30000});
  await page.getByRole('button',{name:'Add files',exact:true}).click();
  await (await chooser).setFiles(files);
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const pendingBody=page.locator('user-message .message-body').first();
  await pendingBody.locator('img').first().waitFor();
  assert.equal(await pendingBody.evaluate(el=>getComputedStyle(el).opacity),'0.6','Attachment-only message dims while waiting for the server');
  assert.equal(await pendingBody.evaluate(el=>getComputedStyle(el).filter),'grayscale(1)');
  assert.equal(await pendingBody.getAttribute('title'),'Waiting for the server to save this message');
  await page.locator('user-message .media-open-button').first().click();
  const viewer=page.locator('full-size-media-viewer');
  await viewer.waitFor();
  await page.waitForFunction(()=>!document.querySelector('full-size-media-viewer').classList.contains('media-transitioning'));
  for (const width of [1280,390]) {
    await page.setViewportSize({width,height:900});
    await page.waitForTimeout(300);
    const next=viewer.getByRole('button',{name:'Next slide',exact:true});
    const previous=viewer.getByRole('button',{name:'Previous slide',exact:true});
    const initial=await next.boundingBox();
    for (const index of [1,2,0]) {
      await viewer.getByRole('button',{name:`View attachment ${index+1} of 3`,exact:true}).click();
      await page.waitForTimeout(350);
      const current=await next.boundingBox();
      assert.ok(Math.abs(current.x-initial.x)<1 && Math.abs(current.y-initial.y)<1,JSON.stringify({width,initial,current}));
      const strip=await viewer.locator('.gallery-controls').boundingBox();
      assert.ok(strip.x>=0 && strip.x+strip.width<=width && strip.y+strip.height<=900);
      const image=await viewer.locator('.carousel-item').nth(index).locator('img.media-content').boundingBox();
      const frame=await viewer.boundingBox();
      assert.ok(Math.abs(image.height-frame.height)<2,'Gallery does not reserve image height for navigation');
    }
    await next.click();
    await viewer.getByRole('button',{name:'View attachment 2 of 3',exact:true}).and(viewer.locator('[aria-current="true"]')).waitFor();
    await previous.click();
    await page.waitForTimeout(500);
    await page.screenshot({path:`test-results/gallery-position-${width}.png`});
  }
  await viewer.getByRole('button',{name:'Close full-size media',exact:true}).click();
  await viewer.waitFor({state:'detached'});
  await page.setViewportSize({width:1280,height:900});
  await page.evaluate(()=>{
    const animate=Element.prototype.animate;
    Element.prototype.animate=function(frames,options){
      const animation=animate.call(this,frames,options);
      if(this.classList.contains('overlay-panel') && options?.duration===300){
        animation.pause(); animation.currentTime=0; window.galleryOpening=animation;
      }
      return animation;
    };
  });
  for (const [opened,selected] of [[0,0],[1,1],[2,2],[0,1],[1,2],[2,0]]) {
    await page.locator('user-message .media-open-button').nth(opened).click();
    await viewer.waitFor();
    await page.waitForTimeout(100);
    const clicked=await page.locator('user-message media-display img').nth(opened).boundingBox();
    const start=await viewer.evaluate((el,index)=>{
      const panel=el.closest('.overlay-panel'),animation=window.galleryOpening;
      const box=panel.getBoundingClientRect(),style=getComputedStyle(panel),scale=new DOMMatrix(style.transform).a;
      const insets=style.clipPath.match(/inset\((.*?) round/)[1].split(' ').map(parseFloat);
      const top=insets[0],right=insets[1]??top,bottom=insets[2]??top,left=insets[3]??right;
      const media=el.querySelectorAll('.media-viewport')[index],img=media.querySelector('img'),bounds=media.getBoundingClientRect();
      const ratio=img.naturalWidth/img.naturalHeight,width=Math.min(bounds.width,bounds.height*ratio),height=width/ratio;
      const result={opacity:Number(style.opacity),filter:style.filter,x:box.x+left*scale,y:box.y+top*scale,width:box.width-(left+right)*scale,height:box.height-(top+bottom)*scale,
        painted:{x:bounds.x+(bounds.width-width)/2,y:bounds.y+(bounds.height-height)/2,width,height}};
      animation.currentTime=150;
      result.midOpacity=Number(getComputedStyle(panel).opacity);
      result.midGrayscale=Number(getComputedStyle(panel).filter.match(/grayscale\(([^)]+)\)/)?.[1]);
      animation.finish();
      return result;
    },opened);
    assert.equal(start.opacity,0.6,'Opening begins with pending opacity');
    assert.equal(start.filter,'grayscale(1)','Opening begins with pending grayscale');
    assert.ok(start.midOpacity>0.6 && start.midOpacity<1,'Opacity interpolates during opening');
    assert.ok(start.midGrayscale>0 && start.midGrayscale<1,'Grayscale interpolates during opening');
    for(const key of ['x','y','width','height']) assert.ok(Math.abs(start[key]-clicked[key])<2,JSON.stringify({opened,clicked,start}));
    assert.ok(start.painted.x<=clicked.x+2 && start.painted.y<=clicked.y+2 &&
      start.painted.x+start.painted.width>=clicked.x+clicked.width-2 && start.painted.y+start.painted.height>=clicked.y+clicked.height-2,
      JSON.stringify({opened,clicked,start}));
    await page.waitForFunction(()=>!document.querySelector('full-size-media-viewer').classList.contains('media-transitioning'));
    if(opened!==selected) await viewer.getByRole('button',{name:`View attachment ${selected+1} of 3`,exact:true}).click();
    await page.waitForTimeout(500);
    const target=await page.locator('user-message media-display img').nth(selected).boundingBox();
    const endpoint=await viewer.evaluate((el,index)=>{
      el.querySelector('.close-button').click();
      const panel=el.closest('.overlay-panel');
      const animation=panel.getAnimations().find(a=>a.effect.getTiming().duration===260);
      if(!animation) return null;
      animation.pause(); animation.currentTime=260;
      const box=panel.getBoundingClientRect(), style=getComputedStyle(panel);
      const scale=new DOMMatrix(style.transform).a;
      const insets=style.clipPath.match(/inset\((.*?) round/)[1].split(' ').map(parseFloat);
      const top=insets[0],right=insets[1]??top,bottom=insets[2]??top,left=insets[3]??right;
      const media=el.querySelectorAll('.media-viewport')[index];
      const img=media.querySelector('img'); const bounds=media.getBoundingClientRect();
      const ratio=img.naturalWidth/img.naturalHeight;
      const width=Math.min(bounds.width,bounds.height*ratio),height=width/ratio;
      const result={opacity:Number(style.opacity),filter:style.filter,x:box.x+left*scale,y:box.y+top*scale,width:box.width-(left+right)*scale,height:box.height-(top+bottom)*scale,
        frames:animation.effect.getKeyframes(),painted:{x:bounds.x+(bounds.width-width)/2,y:bounds.y+(bounds.height-height)/2,width,height}};
      animation.finish();
      return result;
    },selected);
    assert.ok(endpoint,'Close has a return animation');
    assert.equal(endpoint.opacity,0.6,'Closing restores pending opacity');
    assert.equal(endpoint.filter,'grayscale(1)','Closing restores pending grayscale');
    for(const key of ['x','y','width','height']) assert.ok(Math.abs(endpoint[key]-target[key])<2,JSON.stringify({opened,selected,target,endpoint}));
    assert.ok(endpoint.painted.x<=target.x+2 && endpoint.painted.y<=target.y+2 &&
      endpoint.painted.x+endpoint.painted.width>=target.x+target.width-2 &&
      endpoint.painted.y+endpoint.painted.height>=target.y+target.height-2,JSON.stringify({opened,selected,target,endpoint}));
    await viewer.waitFor({state:'detached'});
  }
  await page.unrouteAll({behavior:'ignoreErrors'});
});







