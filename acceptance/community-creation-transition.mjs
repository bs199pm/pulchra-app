// Run against the frontend development server on port 4201; its proxy uses port 4318.
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('creation retains its form and cancelling another draft preserves community access', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'creation-transition-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin:'http://127.0.0.1:4201',binary:process.env.PULCHRA_TEST_HOST,dataRoot,credentialService,listenerPort:58800,signal:t.signal,
    log:(line,meta) => {if (meta?.stream === 'stderr') t.diagnostic(line);}});
  let browser, page;
  onCleanup(t, async attempt => {
    await attempt(() => page?.unrouteAll({behavior:'ignoreErrors'}));
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  // Use the development proxy directly so native session events stay streamed.
  await new Promise((resolve,reject) => {
    bridge.server.once('error',reject);
    bridge.server.listen(4318,'127.0.0.1',resolve);
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage();
  page.setDefaultTimeout(15000);
  let created = false;
  let creationStarted, releaseCreation, creationGate;
  await page.route('**/api/invoke', async route => {
    const command = route.request().postDataJSON()?.command;
    if (command === 'community.create') {creationStarted(); await creationGate;}
    const response = await route.fetch();
    if (!response.ok()) t.diagnostic(`Failed ${command}: ${response.status()} ${await response.text()}`);
    if (command === 'community.create') created = true;
    // Leave time for Angular to render between committed creation and metadata refresh.
    if (created && command === 'community.list') await new Promise(resolve => setTimeout(resolve, 500));
    await route.fulfill({response});
  });
  await page.goto('http://127.0.0.1:4201');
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

  for (const index of [1, 2]) {
    if (index === 2) {
      await page.getByRole('button',{name:'Open communities',exact:true}).click();
      await page.getByRole('link',{name:'Community hub',exact:true}).click();
      await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
      await page.getByRole('button',{name:'Create community',exact:true}).click();
      await page.getByLabel('Community name',{exact:true}).fill('Cancelled draft');
      await page.getByRole('button',{name:'Back to Community Hub',exact:true}).click();
      await page.getByRole('button',{name:'Actions for Transition Community 1',exact:true}).click();
      await page.getByRole('menuitem',{name:'Open community',exact:true}).click();
      await page.waitForURL('**/message-boards',{timeout:15000});
      await page.getByRole('region',{name:'Selected message board'}).waitFor();
      t.diagnostic('Existing community reopened after cancelling a new draft without reloading.');
      await page.getByRole('button',{name:'Open communities',exact:true}).click();
      await page.getByRole('link',{name:'Community hub',exact:true}).click();
      await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
    }
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill(`Transition Community ${index}`);
    const started = new Promise(resolve => {creationStarted = resolve;});
    creationGate = new Promise(resolve => {releaseCreation = resolve;});
    const routes=[];
    page.on('framenavigated', frame => {if(frame === page.mainFrame()) routes.push(new URL(frame.url()).pathname);});
    await page.evaluate(() => {
      window.creationLoginSeen = false;
      window.creationFormLost = false;
      const inspect = () => {
        if (location.pathname === '/message-boards') return;
        const form = document.querySelector('#create-community-form');
        if (!form?.getBoundingClientRect().height && !window.creationFormLost) window.creationFormLost = {route:location.pathname, text:document.body.innerText.slice(0,1200)};
        requestAnimationFrame(inspect);
      };
      requestAnimationFrame(inspect);
      new MutationObserver(() => {
        if(document.querySelector('#login-username')) window.creationLoginSeen = true;
      }).observe(document.body,{subtree:true,childList:true});
    });
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await started;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    try {
      assert(await page.locator('#create-community-form').isVisible(), 'Creation form disappeared while saving');
      assert.equal(await page.getByLabel('Community name',{exact:true}).inputValue(), `Transition Community ${index}`);
      assert(await page.locator('.create-community-action').isDisabled(), 'Creation must prevent duplicate submission');
    } finally {releaseCreation();}
    await page.waitForURL('**/message-boards',{timeout:30000});
    await page.getByRole('region',{name:'Selected message board'}).waitFor();
    assert(!routes.includes('/login'), `Creation visited login: ${JSON.stringify(routes)}`);
    assert.equal(await page.evaluate(() => window.creationLoginSeen), false, 'Login form flashed during creation');
    assert.equal(await page.evaluate(() => window.creationFormLost), false, `Creation form disappeared before navigation: ${JSON.stringify(await page.evaluate(() => window.creationFormLost))}`);
    t.diagnostic(`Creation ${index} routes: ${JSON.stringify(routes)}`);
  }
});
