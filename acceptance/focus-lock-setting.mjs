import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {cp, mkdir} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {extractAll} from '@electron/asar';
import {_electron as electron} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {currentBuild} from '../scripts/release-files.mjs';
import {launchBackground} from './background-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('account switch controls actual desktop focus locking and survives restart', {timeout:120000}, async t => {
  const root = await testDirectory(t, 'focus-setting-'), app = path.join(root, 'app');
  const dataRoot = path.join(root, 'data/account'), credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  let host, desktop, background, page;
  onCleanup(t, async attempt => {
    await attempt(() => desktop?.close()); await attempt(() => background?.close());
    await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService));
  });
  const built = await currentBuild(process.cwd()); assert.ok(built);
  extractAll(path.join(built.directory, 'win-unpacked/resources/app.asar'), app);
  for (const name of ['bridge', 'desktop']) await cp(name, path.join(app, name), {recursive:true});
  await cp('node_modules/@pulchra/standard-library', path.join(app, 'node_modules/@pulchra/standard-library'), {recursive:true});
  await cp('.package-work/ui/browser', path.join(app, 'ui'), {recursive:true});
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58863, signal:t.signal});
  await host.request('account.enroll', {username:'FocusSetting', passphrase, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Focus setting community'});
  await host.stop(); host = undefined;
  const executablePath = path.resolve('node_modules/electron/dist/electron.exe');
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT:dataRoot, PULCHRA_DESKTOP_CREDENTIAL_SERVICE:credentialService,
    PULCHRA_DESKTOP_LISTENER_PORT:'58863'};
  delete env.ELECTRON_RUN_AS_NODE;
  async function launch() {
    background = await launchBackground({executablePath,args:[app],env});
    desktop = await electron.launch({executablePath,args:[app],env});
    page = await desktop.firstWindow(); page.setDefaultTimeout(15000);
    await page.getByLabel('Username', {exact:true}).fill('FocusSetting');
    await page.getByLabel('Password', {exact:true}).fill(passphrase);
    await page.getByRole('button', {name:'Login', exact:true}).click();
    await page.waitForURL('**/message-boards');
    await page.goto(new URL('/a/u/settings?tab=security',page.url()).href);
    await page.getByRole('switch', {name:'Lock when app loses focus'}).waitFor();
  }
  async function change(enabled) {
    await page.getByRole('switch', {name:'Lock when app loses focus'}).click();
    await page.getByLabel('Current password', {exact:true}).fill(passphrase);
    await page.getByRole('button', {name:'Verify and continue', exact:true}).click();
    await page.getByRole('button', {name:'Save security changes', exact:true}).click();
    await page.getByRole('switch', {name:'Lock when app loses focus', checked:enabled}).waitFor();
  }
  async function blur(locked) {
    await desktop.evaluate(async ({BrowserWindow}) => {
      global.focusPrimary = BrowserWindow.getAllWindows()[0];
      global.focusOther = new BrowserWindow({width:400,height:300});
      await global.focusOther.loadURL('about:blank'); global.focusOther.focus();
    });
    const focus = await desktop.evaluate(() => ({primary:global.focusPrimary.isFocused(), other:global.focusOther.isFocused()}));
    t.diagnostic(`Native focus after switching: ${JSON.stringify(focus)}`);
    assert.deepEqual(focus, {primary:false, other:true}, 'The other native window must own focus');
    if (locked) await page.locator('focus-lock-screen').waitFor();
    else {
      // Observe beyond the deferred blur handler while the other native window owns focus.
      await page.waitForTimeout(600);
      assert.equal(await page.locator('focus-lock-screen').count(), 0);
      assert.equal(await page.getByRole('switch', {name:'Lock when app loses focus'}).isVisible(), true);
    }
    await desktop.evaluate(() => {global.focusOther.close();global.focusPrimary.focus();});
    await page.locator('focus-lock-screen').waitFor({state:'hidden'});
  }
  await launch();
  await page.getByRole('link', {name:'Privacy', exact:true}).click();
  const privacy = await page.locator('.permission-group').first().boundingBox();
  await page.getByRole('link', {name:'Security', exact:true}).click();
  await page.getByRole('button', {name:'Change password', exact:true}).waitFor();
  const security = await page.locator('app-security-settings').boundingBox();
  assert.ok(Math.abs(privacy.x - security.x) < 1 && Math.abs(privacy.width - security.width) < 1,
    'Security uses the same centered content width as Privacy in the desktop app');
  await page.getByRole('switch', {name:'Lock when app loses focus', checked:true}).waitFor();
  await blur(true);
  await change(false); await blur(false);
  await desktop.close(); desktop = undefined; await background.close(); background = undefined;
  await launch();
  await page.getByRole('switch', {name:'Lock when app loses focus', checked:false}).waitFor();
  await blur(false);
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/security-focus-setting.png'});
  await change(true); await blur(true);
  await page.getByRole('button', {name:'Open account menu', exact:true}).click();
  await page.getByRole('button', {name:'Log out', exact:true}).click();
  await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
});
