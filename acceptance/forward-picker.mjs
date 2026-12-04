import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';

test('forward destination dropdown searches and retains the selected channel', {timeout:120000}, async t=>{
  const origin=`http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4200}`;
  const dataRoot=await testDirectory(t,'forward-picker-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58992,signal:t.signal});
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
  const composer=page.getByRole('textbox',{name:'New message text',exact:true});
  await composer.fill('Forward picker acceptance https://github.com/nodejs/node');
  const videoPath = path.join(dataRoot,'forward-preview.mp4');
  await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
    ['-nostdin','-f','lavfi','-i','testsrc2=s=320x180:r=15','-t','1','-c:v','libx264','-pix_fmt','yuv420p',videoPath],{windowsHide:true});
  const chooserEvent = page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Add files',exact:true}).click();
  const imageBuffer = await readFile('acceptance/fixtures/emoji.png');
  await (await chooserEvent).setFiles([
    ...Array.from({length:4},(_,index)=>({name:index ? `image-${index}.png` : 'emoji.png',mimeType:'image/png',buffer:imageBuffer})),
    {name:'forward-preview.mp4',mimeType:'video/mp4',buffer:await readFile(videoPath)},
  ]);
  await page.getByRole('button',{name:'Remove emoji.png',exact:true}).waitFor();
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const message=page.locator('user-message').filter({hasText:'Forward picker acceptance'}).first();
  await message.waitFor();
  await message.hover();
  await message.getByRole('button',{name:'Forward message',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Forward message',exact:true});
  const trigger=dialog.locator('.destination-trigger');
  await trigger.waitFor();
  const preview = dialog.locator('.forward-message-preview');
  await preview.locator('.message-attachments media-display').first().waitFor();
  assert.equal(await preview.locator('.message-attachments media-display').count(),5,'Every attachment appears together in the preview');
  assert.equal(await dialog.getByRole('button',{name:/attachment previews/}).count(),0,'No attachment pagination');
  const gridLayout = el => ({
    columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,
    rows:getComputedStyle(el).gridTemplateRows.split(' ').length,
    spans:[...el.children].map(child => getComputedStyle(child).gridRow),
  });
  assert.deepEqual(await preview.locator('.message-attachments').evaluate(gridLayout),
    await message.locator('.message-attachments').first().evaluate(gridLayout),'Preview retains the sent message grid layout');
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('.forward-message-preview .message-attachments media-display img')];
    return images.length === 5 && images.every(img => img.complete && img.naturalWidth > 0);
  });
  assert.equal(await preview.locator('.media-open-button, video').count(),0,'Forwarded images and videos have no playback or expand controls');
  for (const image of await preview.locator('.message-attachments media-display img').all()) await image.click({force:true});
  assert.equal(await preview.locator('discord-message-format').evaluate(el => el.inert),true,'Entire message preview is inert');
  const link = preview.locator('a[href="https://github.com/nodejs/node"]').first();
  await link.waitFor();
  const currentURL = page.url();
  const currentPages = browser.contexts()[0].pages().length;
  await link.evaluate(el => el.focus());
  assert.equal(await link.evaluate(el => el === document.activeElement),false,'Preview links cannot receive keyboard focus');
  await link.click({force:true});
  assert.equal(page.url(),currentURL,'Preview link does not navigate');
  assert.equal(browser.contexts()[0].pages().length,currentPages,'Preview link does not open a tab');
  assert.equal(await page.getByRole('dialog').count(),1,'Clicking thumbnails leaves only the forward dialog open');
  assert.equal(await preview.evaluate(el => el.scrollHeight <= el.clientHeight), true, 'Attachment grid fits without scrolling');
  assert.equal(await dialog.locator('input').count(),0);
  const before=await dialog.boundingBox();
  await trigger.click();
  const search=page.getByRole('combobox',{name:'Search destinations',exact:true});
  assert.equal(await page.getByText(/Keep typing to narrow your search/).count(),0);
  assert.equal(await page.locator('.destination-results').evaluate(el => getComputedStyle(el).scrollbarWidth),'none');
  await search.fill('general');
  await page.getByRole('option').filter({hasText:'general'}).first().click();
  await search.waitFor({state:'detached'});
  assert.match(await trigger.innerText(),/general/);
  assert.equal(await dialog.locator('.destination-selected').count(),0);
  assert.equal(await dialog.getByRole('button',{name:'Forward',exact:true}).isEnabled(),true);
  const after=await dialog.boundingBox();
  assert.ok(Math.abs(after.height-before.height)<2,'Selection adds no extra row');
  assert.ok(after.height<650,'Dialog fits its attachment content');
  await trigger.click();
  await search.fill('no matching destination');
  await page.getByText('No matching destinations. Try another name.',{exact:true}).waitFor();
  await search.press('Escape');
  assert.match(await trigger.innerText(),/general/);
  await page.screenshot({path:'test-results/forward-picker-closed.png'});
  await trigger.click();
  await search.fill('general');
  await search.press('ArrowDown');
  await search.press('Enter');
  await search.waitFor({state:'detached'});
  await dialog.getByRole('button',{name:'Forward',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const sentQuote = page.locator('user-message .forwarded-message-card').first();
  await sentQuote.waitFor();
  assert.equal(await sentQuote.locator('.message-attachments media-display').count(),5);
  assert.equal(await sentQuote.locator('.forwarded-label').count(),0);
  assert.equal(await sentQuote.locator('community-forward-attribution [aria-label="Forwarded message"]').count(),1);
  assert.equal(await sentQuote.evaluate(el => getComputedStyle(el).borderTopWidth),'0px');
  assert.equal(await sentQuote.evaluate(el => getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  await sentQuote.locator('.media-open-button').first().waitFor();
  await page.screenshot({path:'test-results/forwarded-message-redesign.png'});
  const audioPath = path.join(dataRoot,'forward-audio.wav');
  await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
    ['-nostdin','-f','lavfi','-i','sine=frequency=440:duration=2',audioPath],{windowsHide:true});
  const audioChooser = page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Add files',exact:true}).click();
  await (await audioChooser).setFiles([
    {name:'forward-audio.wav',mimeType:'audio/wav',buffer:await readFile(audioPath)},
    {name:'forward-document.txt',mimeType:'text/plain',buffer:Buffer.from('Forward document preview acceptance')},
  ]);
  await composer.fill('Audio forward preview');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const audioMessage = page.locator('user-message').filter({hasText:'Audio forward preview'}).first();
  await audioMessage.waitFor();
  await audioMessage.getByRole('link',{name:'Download forward-document.txt',exact:true}).waitFor();
  await audioMessage.hover();
  await audioMessage.getByRole('button',{name:'Forward message',exact:true}).click();
  const audio = dialog.locator('audio');
  await audio.waitFor({state:'attached'});
  await page.waitForFunction(() => document.querySelector('.forward-message-preview audio')?.duration > 0);
  assert.equal(await dialog.getByRole('button',{name:'Play audio',exact:true,includeHidden:true}).isDisabled(),true);
  assert.equal(await dialog.getByRole('slider',{name:'Seek audio',exact:true,includeHidden:true}).isDisabled(),true);
  await dialog.getByRole('button',{name:'Play audio',exact:true,includeHidden:true}).click({force:true});
  await dialog.getByRole('slider',{name:'Seek audio',exact:true,includeHidden:true}).click({force:true});
  assert.deepEqual(await audio.evaluate(el => ({paused:el.paused,time:el.currentTime})),{paused:true,time:0});
  const fileCard = dialog.locator('.media-download');
  await fileCard.getByText('forward-document.txt',{exact:true}).waitFor();
  assert.equal(await fileCard.locator('a, button, [tabindex]').count(),0,'Forwarded file card has no interactive controls');
  let downloads = 0;
  page.on('download',()=>downloads++);
  await fileCard.click({force:true});
  assert.equal(downloads,0,'Clicking the file preview does not download it');
  assert.equal(await page.getByRole('dialog').count(),1);
  await trigger.click();
  await search.fill('general');
  await page.getByRole('option').filter({hasText:'general'}).first().click();
  await dialog.getByRole('button',{name:'Forward',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const fileQuote = page.locator('user-message .forwarded-message-card').filter({hasText:'Audio forward preview'});
  await fileQuote.waitFor();
  await fileQuote.scrollIntoViewIfNeeded();
  assert.ok((await fileQuote.boundingBox()).width < 650,'Audio and file quote fits its content instead of stretching to gallery width');
  assert.equal(await fileQuote.getByRole('button',{name:'Play audio',exact:true}).isEnabled(),true);
  await fileQuote.getByRole('link',{name:'Download forward-document.txt',exact:true}).waitFor();
  await page.screenshot({path:'test-results/forwarded-file-redesign.png'});
  await page.setViewportSize({width:600,height:900});
  assert.equal(await fileQuote.evaluate(el => el.scrollWidth <= el.clientWidth + 1),true,'Attribution wraps without overflowing a narrow quote');
  await page.unrouteAll({behavior:'ignoreErrors'});
});

