import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {cp, mkdir, writeFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {extractAll} from '@electron/asar';
import {startAccountHost} from '@pulchra/standard-library';
import {currentBuild} from '../scripts/release-files.mjs';
import {readRuntime} from './fixtures/legacy-runtime-client.mjs';
import {launchBackground} from './background-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('custom emoji loading preserves inline message layout', {timeout:90000}, async t => {
  const root = await testDirectory(t, 'emoji-loading-'), data = path.join(root, 'data'), app = path.join(root, 'app');
  const credentialService = 'pulchra-account-acceptance-' + randomUUID();
  const dataRoot = path.join(data, 'account'), passphrase = 'Login!7' + randomBytes(24).toString('hex');
  let host, background, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => background?.close());
    await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService));
  });
  const built = process.env.PULCHRA_EMOJI_BUILD
    ? {directory:path.resolve(process.env.PULCHRA_EMOJI_BUILD)} : await currentBuild(process.cwd());
  assert.ok(built);
  extractAll(path.join(built.directory, 'win-unpacked/resources/app.asar'), app);
  for (const name of ['bridge', 'desktop']) await cp(name, path.join(app, name), {recursive:true});
  if (process.env.PULCHRA_EMOJI_UI) await cp(path.resolve(process.env.PULCHRA_EMOJI_UI), path.join(app, 'ui'), {recursive:true});
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58847, signal:t.signal});
  await host.request('account.enroll', {username:'LoginAcceptance', passphrase, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Preserved account community'});
  await host.stop(); host = undefined;
  await mkdir(path.join(root, 'browser'));
  await writeFile(path.join(root, 'browser/disabled'), '');
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT:dataRoot, PULCHRA_DESKTOP_CREDENTIAL_SERVICE:credentialService,
    PULCHRA_DESKTOP_LISTENER_PORT:'58847', PULCHRA_BROWSER_DIRECTORY:path.join(root, 'browser')};
  delete env.ELECTRON_RUN_AS_NODE;
  background = await launchBackground({executablePath:path.resolve('node_modules/electron/dist/electron.exe'), args:[app], env});
  const runtime = await readRuntime(data);
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage(); page.setDefaultTimeout(15000);
  await page.goto(runtime.origin + '/login');
  await page.getByLabel('Username', {exact:true}).fill('LoginAcceptance');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  await page.getByRole('button', {name:'Insert emoji', exact:true}).click();
  await page.getByRole('button', {name:'Upload community emoji', exact:true}).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name:'Choose image', exact:true}).click();
  await (await chooser).setFiles('acceptance/fixtures/emoji.png');
  await page.getByRole('button', {name:'Change image', exact:true}).waitFor();
  await page.getByLabel('Emoji name', {exact:true}).fill('LoadingEmoji');
  await page.getByRole('button', {name:'Upload emoji', exact:true}).click();
  await page.getByRole('searchbox', {name:'Search emoji', exact:true}).waitFor();
  await page.keyboard.press('Escape');
  const body = 'Before :LoadingEmoji: after';
  await page.getByRole('textbox', {name:'New message text', exact:true}).fill(body);
  await page.getByRole('button', {name:'Send message', exact:true}).click();
  const emoji = page.locator('user-message markdown-renderer img[data-emoji-slug="LoadingEmoji"]').first();
  await emoji.waitFor();
  let release;
  const delayed = new Promise(resolve => {release = resolve;});
  onCleanup(t, async () => release());
  await page.route('**/api/invoke', async route => {
    const call = route.request().postDataJSON();
    if (call.command === 'asset.get' && call.request.kind === 'emoji_image') await delayed;
    await route.continue();
  });
  await page.reload();
  await emoji.waitFor({state:'attached'});
  const measure = () => emoji.evaluate(element => {
    const rect = element.getBoundingClientRect(), message = element.closest('markdown-renderer').getBoundingClientRect();
    return {width:rect.width, height:rect.height, messageHeight:message.height,
      visibility:getComputedStyle(element).visibility, fontSize:parseFloat(getComputedStyle(element).fontSize)};
  });
  const pending = await measure();
  assert.equal(await page.locator('user-message inline-message-emoji app-skeleton').count(), 1);
  const originalMessageText = await emoji.evaluateHandle(element => element.closest('markdown-renderer').firstChild);
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/emoji-loading-pending.png'});
  assert.ok(pending.width <= pending.fontSize * 1.3 && pending.height <= pending.fontSize * 1.3, JSON.stringify(pending));
  assert.equal(pending.visibility, 'hidden', 'Undecoded emojis never expose a broken image');
  release();
  await page.waitForFunction(() => {
    const image = document.querySelector('user-message img[data-emoji-slug="LoadingEmoji"]');
    return image?.complete && image.naturalWidth > 0 && getComputedStyle(image).visibility === 'visible';
  });
  const loaded = await measure();
  assert.equal(loaded.width, pending.width);
  assert.equal(loaded.height, pending.height);
  assert.equal(loaded.messageHeight, pending.messageHeight);
  assert.equal(await originalMessageText.evaluate(node => node.isConnected), true, 'Emoji loading preserves the surrounding message DOM');
  assert.equal(await page.locator('user-message inline-message-emoji app-skeleton').count(), 0);
  await page.screenshot({path:'test-results/emoji-loading-ready.png'});
  const originalEmoji = await emoji.elementHandle();
  // Edit in another window: the reader must retain its decoded image when the
  // update arrives, rather than testing the editor that intentionally replaces it.
  const editor = await browser.newPage();
  editor.setDefaultTimeout(15000);
  await editor.goto(page.url());
  const message = editor.locator('user-message').filter({hasText:'Before'}).first();
  await message.hover();
  await message.getByRole('button', {name:'Edit message', exact:true}).click();
  await editor.getByRole('textbox', {name:'Edit message', exact:true}).fill('Updated :LoadingEmoji: after');
  await editor.getByRole('button', {name:'Save changes', exact:true}).click();
  await page.locator('user-message').getByText('Updated', {exact:false}).first().waitFor();
  assert.equal(await originalEmoji.evaluate(element => element.isConnected), true, 'Message updates retain the decoded emoji element');
  assert.equal(await emoji.evaluate(element => getComputedStyle(element).visibility), 'visible');
  assert.equal(await page.locator('user-message inline-message-emoji app-skeleton').count(), 0);
});
