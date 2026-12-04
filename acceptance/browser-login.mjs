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

test('browser sign-in preserves accounts and succeeds once after logout and renderer reloads', {timeout:90000}, async t => {
  const root = await testDirectory(t, 'browser-login-'), data = path.join(root, 'data'), app = path.join(root, 'app');
  const credentialService = 'pulchra-account-acceptance-' + randomUUID();
  const dataRoot = path.join(data, 'account'), passphrase = 'Login!7' + randomBytes(24).toString('hex');
  let host, background, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => background?.close());
    await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService));
  });
  const built = await currentBuild(process.cwd()); assert.ok(built);
  extractAll(path.join(built.directory, 'win-unpacked/resources/app.asar'), app);
  for (const name of ['bridge', 'desktop']) await cp(name, path.join(app, name), {recursive:true});
  if (process.env.PULCHRA_LOGIN_UI) await cp(path.resolve(process.env.PULCHRA_LOGIN_UI), path.join(app, 'ui'), {recursive:true});
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58844, signal:t.signal});
  await host.request('account.enroll', {username:'LoginAcceptance', passphrase, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Preserved account community'});
  await host.stop(); host = undefined;
  await mkdir(path.join(root, 'browser'));
  await writeFile(path.join(root, 'browser/disabled'), '');
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT:dataRoot, PULCHRA_DESKTOP_CREDENTIAL_SERVICE:credentialService,
    PULCHRA_DESKTOP_LISTENER_PORT:'58844', PULCHRA_BROWSER_DIRECTORY:path.join(root, 'browser')};
  delete env.ELECTRON_RUN_AS_NODE;
  background = await launchBackground({executablePath:path.resolve('node_modules/electron/dist/electron.exe'), args:[app], env});
  const runtime = await readRuntime(data);
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage(); page.setDefaultTimeout(15000);
  const loginErrors = [];
  page.on('response', async response => {
    if (new URL(response.url()).pathname === '/api/debug-error') {
      loginErrors.push({debug:response.request().postDataJSON()});
      return;
    }
    if (new URL(response.url()).pathname !== '/api/invoke') return;
    const request = response.request().postDataJSON();
    if (!response.ok() || /^(core\.|account\.)/.test(request.command)) loginErrors.push({command:request.command, status:response.status(), result:await response.json().catch(() => 'navigation interrupted response')});
  });
  // A failed discovery must offer a working recovery action, not an endless check.
  const failDiscovery = async route => {
    if (route.request().postDataJSON().command === 'profile.state') {
      await route.fulfill({status:503, contentType:'application/json', body:JSON.stringify({code:'host_request_failed'})});
    } else await route.continue();
  };
  await page.route('**/api/invoke', failDiscovery);
  await page.goto(runtime.origin + '/community-hub');
  await page.getByRole('heading', {name:'Could not check this computer', exact:true}).waitFor();
  await page.unroute('**/api/invoke', failDiscovery);
  await page.getByRole('button', {name:'Reload Pulchra', exact:true}).click();
  await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
  // A request that never responds must still leave recovery available.
  let discoveryStarted;
  let stall = true;
  const discoveryPending = new Promise(resolve => { discoveryStarted = resolve; });
  const stallDiscovery = async route => {
    if (stall && route.request().postDataJSON().command === 'profile.state') discoveryStarted();
    else await route.continue();
  };
  await page.route('**/api/invoke', stallDiscovery);
  await page.reload();
  await discoveryPending;
  await page.getByRole('heading', {name:'Checking this computer', exact:true}).waitFor();
  stall = false;
  await page.getByRole('button', {name:'Reload Pulchra', exact:true}).click();
  await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
  await page.unroute('**/api/invoke', stallDiscovery);
  await page.waitForURL('**/login');
  assert.equal(await page.title(), 'Sign in - Pulchra');
  await page.waitForFunction(version => document.querySelector('.account-version')?.textContent?.trim() === 'Version ' + version, built.manifest.version);
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/browser-login.png'});
  await page.reload(); await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname, '/login');
  assert.equal(await page.title(), 'Sign in - Pulchra');
  await page.getByRole('button', {name:'Create an account', exact:true}).click();
  await page.getByRole('heading', {name:'Create your account', exact:true}).waitFor();
  await page.reload();
  await page.getByRole('heading', {name:'Create your account', exact:true}).waitFor();
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
  await page.getByLabel('Username', {exact:true}).fill('LoginAcceptance');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  await page.waitForURL('**/message-boards');
  await page.getByRole('region',{name:'Selected message board'}).waitFor();
  await page.goto(runtime.origin + '/community-hub');
  await page.getByText('Preserved account community',{exact:true}).first().waitFor();
  assert.equal(await page.title(), 'Community hub - Pulchra');
  // A renderer reload can abandon a draft while the native host retains it.
  // Opening a saved community must leave setup mode before selecting it.
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.locator('#prototype-display-name').waitFor();
  await page.goto(runtime.origin + '/community-hub');
  await page.getByRole('button', {name:'Open Preserved account community', exact:true}).click();
  await page.waitForURL('**/message-boards');
  await page.getByRole('region', {name:'Selected message board'}).waitFor();
  await page.goto(runtime.origin + '/login');
  try { await page.waitForURL('**/message-boards'); }
  catch (error) {
    await page.screenshot({path:'test-results/browser-login-resume.png'});
    await writeFile('test-results/browser-login-resume.txt', page.url() + '\n' + await page.locator('body').innerText());
    throw error;
  }
  assert.equal(new URL(page.url()).pathname, '/message-boards');
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.getByRole('button', {name:'Open account menu', exact:true}).click();
    await page.getByRole('button', {name:'Log out', exact:true}).click();
    await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
    if (attempt !== 1) await page.reload();
    await page.getByLabel('Username', {exact:true}).fill('LoginAcceptance');
    await page.getByLabel('Password', {exact:true}).fill(passphrase);
    await page.getByRole('button', {name:'Login', exact:true}).click();
    try {
      await page.getByRole('region', {name:'Selected message board'}).waitFor();
      assert.equal(await page.getByText('Something went wrong. Nothing was changed. Please try again.', {exact:true}).count(), 0);
    } catch (error) {
      await writeFile('test-results/browser-login-repeat.json', JSON.stringify({attempt, errors:loginErrors, page:await page.locator('body').innerText()}, null, 2));
      throw error;
    }
  }
});

