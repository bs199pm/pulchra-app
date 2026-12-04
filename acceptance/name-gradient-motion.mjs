// Run against the frontend development server on port 4201; its proxy uses port 4318.
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';

import {startAccountHost} from '@pulchra/standard-library';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('name gradient motion saves, reloads and reverses', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'name-gradient-motion-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  const bridge=createBridge({launch:async (...args) => host=await startAccountHost(...args),origin:'http://127.0.0.1:4201',binary:process.env.PULCHRA_TEST_HOST,dataRoot,credentialService,listenerPort:58800,signal:t.signal,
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

  await page.goto('http://127.0.0.1:4201/a/u/settings?tab=name-style');
  await page.getByRole('button', {name:'Gradient',exact:true}).click();
  await page.locator('.gradient-advanced summary').click();
  const motion = page.getByRole('combobox', {name:'Motion',exact:true});
  await motion.waitFor();
  assert.match(await motion.innerText(), /Continuous/);
  await motion.click();
  await page.getByRole('option', {name:'Bounce',exact:true}).click();
  const speed = page.getByLabel('Layer 1 animation speed (0 is static)', {exact:true});
  await speed.fill('10');
  const preview = page.locator('.name-style-preview__fill').first();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.name-style-preview__fill')).animationDirection === 'alternate');
  const phases = await preview.evaluate(el => {
    const a = el.getAnimations()[0]; a.pause();
    return [500,1500,2500,3500].map(time => {a.currentTime=time; return parseFloat(getComputedStyle(el).getPropertyValue('--display-name-gradient-phase-0'));});
  });
  assert(phases[1] > phases[0] && phases[2] > phases[3], 'Bounce travels forward then backward');
  assert(Math.abs(phases[0]-phases[3])<0.01 && Math.abs(phases[1]-phases[2])<0.01, 'Return leg retraces the same pattern');
  await speed.fill('-10');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.name-style-preview__fill')).animationDirection === 'alternate-reverse');
  await speed.fill('0');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.name-style-preview__fill')).animationName === 'none');
  await speed.fill('10');
  await page.getByRole('button', {name:'Save changes',exact:true}).click();
  await page.getByText('Settings saved', {exact:true}).waitFor();
  await page.reload();
  await page.locator('.gradient-advanced summary').click();
  assert.match(await motion.innerText(), /Bounce/);
  assert.equal(await preview.evaluate(el => getComputedStyle(el).animationDirection), 'alternate');
  await browser.contexts()[0].grantPermissions(['clipboard-read','clipboard-write']);
  await page.getByRole('button', {name:'Copy style',exact:true}).click();
  const code = await page.evaluate(() => navigator.clipboard.readText());
  const {decodeNameStyleCode} = await import('../src/core/utils/name-style-code.ts');
  assert.equal((await decodeNameStyleCode(code)).layers[0].motion, 'bounce');
  await motion.click();
  await page.getByRole('option', {name:'Continuous',exact:true}).click();
  assert.equal(await preview.evaluate(el => getComputedStyle(el).animationDirection), 'normal');
  for (const value of ['-10','0']) {
    await speed.fill(value);
    await motion.click();
    await page.getByRole('option', {name:'Bounce',exact:true}).click();
    await page.getByRole('button', {name:'Save changes',exact:true}).click();
    await page.getByText('Settings saved', {exact:true}).waitFor();
    await page.reload();
    await page.locator('.gradient-advanced summary').click();
    assert.equal(await speed.inputValue(), value);
    assert.match(await motion.innerText(), /Bounce/);
    assert.equal(await preview.evaluate(el => getComputedStyle(el).animationName === 'none'), value === '0');
  }
  t.diagnostic('Motion selector, forward/return legs, negative speed, still, saved reload and copied style verified.');
});
