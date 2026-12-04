import assert from 'node:assert/strict';
import test from 'node:test';
import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {verifyFocusRingClipping} from './focus-ring-clipping.mjs';
import {verifyMessageMenuFocus} from './message-menu-focus.mjs';

test('community creation has a dedicated route and component, with working history and completion', {timeout: 90000}, async t => {
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4200';
  const dataRoot = await testDirectory(t, 'create-community-route-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({origin, dataRoot, credentialService, listenerPort: 58974, signal: t.signal});
  let browser, page, refreshGate, releaseRefresh, creationGate, releaseCreation;
  onCleanup(t, async attempt => {
    releaseRefresh?.();
    releaseCreation?.();
    await attempt(async () => {
      if (!page) return;
      await mkdir('test-results', {recursive: true});
      await writeFile('test-results/create-community-route-body.txt', page.url() + '\n' + await page.locator('body').innerText());
    });
    await attempt(() => browser?.close());
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage({viewport: {width: 1280, height: 900}});
  page.setDefaultTimeout(15000);
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    if (refreshGate && incoming.method() === 'POST' && incoming.postDataJSON()?.command === 'profile.state') {
      await refreshGate;
    }
    if (creationGate && incoming.method() === 'POST' && incoming.postDataJSON()?.command === 'community.create') {
      await creationGate;
    }
    await route.fulfill(response);
  });
  const host = await bridge.open();
  await host.request('account.enroll', {username: 'CreateRouteTest', passphrase: `Acceptance!7${randomUUID()}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await page.goto(`${origin}/community-hub`);
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.waitForURL('**/create-community');
  assert.equal(new URL(page.url()).pathname, '/create-community');
  await page.locator('app-create-community').waitFor();
  await page.locator('#create-community-form[aria-busy="false"]').waitFor();
  assert.equal(await page.locator('app-prototype').count(), 0);
  await page.getByLabel('Community name', {exact: true}).fill('Route acceptance');
  refreshGate = new Promise(resolve => {releaseRefresh = resolve;});
  const focusRequest = page.waitForRequest(req => req.method() === 'POST' && req.postDataJSON()?.command === 'profile.state');
  const focusResponse = page.waitForResponse(res => res.request().method() === 'POST' && res.request().postDataJSON()?.command === 'profile.state');
  await page.evaluate(() => {
    const button = document.querySelector('.create-community-action');
    window.creationButtonLabels = [button.textContent.trim()];
    new MutationObserver(() => window.creationButtonLabels.push(button.textContent.trim()))
      .observe(button, {childList: true, subtree: true, characterData: true});
    Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => false});
    window.dispatchEvent(new Event('blur'));
    Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => true});
    window.dispatchEvent(new Event('focus'));
  });
  await focusRequest;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  try {
    assert.equal((await page.locator('.create-community-action').innerText()).trim(), 'Create community', 'Refocusing must not claim a creation is running');
    assert.equal(await page.locator('.create-community-action hlm-spinner').count(), 0);
  } finally {releaseRefresh(); refreshGate = null;}
  await focusResponse;
  await page.getByRole('button', {name: 'Create community', exact: true}).waitFor();
  assert.ok((await page.evaluate(() => window.creationButtonLabels)).every(label => label === 'Create community'));
  assert.equal(await page.getByLabel('Community name', {exact: true}).inputValue(), 'Route acceptance');
  t.diagnostic('Refocusing refreshes real host state without a Creating label or spinner and preserves the draft.');
  await page.goBack();
  await page.getByRole('button', {name: 'Create community', exact: true}).waitFor();
  assert.equal(new URL(page.url()).pathname, '/community-hub');
  await page.goForward();
  await page.getByRole('heading', {name: /Create a Community/}).waitFor();
  assert.equal(await page.getByLabel('Community name', {exact: true}).inputValue(), 'Route acceptance');
  await page.reload();
  await page.getByRole('heading', {name: /Create a Community/}).waitFor();
  assert.equal(new URL(page.url()).pathname, '/create-community');
  await page.getByRole('button', {name: 'Back to Community Hub', exact: true}).click();
  await page.waitForURL('**/community-hub');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.waitForURL('**/create-community');
  await page.locator('#create-community-form[aria-busy="false"]').waitFor();
  await page.getByLabel('Community name', {exact: true}).fill('Route acceptance');
  await page.getByLabel('Description', {exact: false}).fill('Created through its own page');
  await page.getByRole('button', {name: 'Public', exact: false}).click();
  await page.locator('.community-preview community-card').getByText('Route acceptance', {exact: true}).waitFor();
  for (const index of [0, 1]) {
    const selecting = page.waitForEvent('filechooser');
    await page.locator('.image-option').nth(index).getByRole('button', {name: 'Choose', exact: true}).click();
    await (await selecting).setFiles('acceptance/fixtures/emoji.png');
    await page.getByRole('button', {name: 'Use picture', exact: true}).click();
    await page.locator('.image-option').nth(index).getByRole('button', {name: 'Change', exact: true}).waitFor();
  }
  await mkdir('test-results', {recursive: true});
  await page.screenshot({path: 'test-results/create-community-route-desktop.png'});
  await page.setViewportSize({width: 390, height: 844});
  assert.ok(await page.locator('app-create-community').evaluate(el => el.scrollWidth <= innerWidth));
  await page.screenshot({path: 'test-results/create-community-route-mobile.png'});
  await page.setViewportSize({width: 1280, height: 900});
  creationGate = new Promise(resolve => {releaseCreation = resolve;});
  const creationRequest = page.waitForRequest(req => req.method() === 'POST' && req.postDataJSON()?.command === 'community.create');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await creationRequest;
  try {
    await page.getByRole('button', {name: 'Creating…', exact: true}).waitFor();
    assert.equal(await page.locator('.create-community-action hlm-spinner').count(), 1);
  } finally {releaseCreation(); creationGate = null;}
  await page.waitForURL('**/message-boards');
  await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
  await verifyFocusRingClipping(page);
  await verifyMessageMenuFocus(page);
  // Compare the complete Spartan focus treatment, including the crisp border.
  await page.keyboard.press('Tab');
  let reference;
  for (const selector of ['button[aria-label="Edit Uncategorized"]', '[hlmSidebarGroupLabel]', '[hlmSidebarMenuButton]']) {
    const control = page.locator(selector).first();
    await control.focus();
    await control.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    const focus = await control.evaluate(element => {
      const style = getComputedStyle(element);
      return {visible: element.matches(':focus-visible'), shadow: style.boxShadow, outlineStyle: style.outlineStyle,
        borderWidth: style.borderTopWidth, borderStyle: style.borderTopStyle, borderColor: style.borderTopColor};
    });
    assert.ok(focus.visible, `${selector} must receive keyboard focus`);
    reference ??= focus;
    assert.deepEqual(focus, reference, `${selector} must match the Edit group border and outer ring`);
    await page.screenshot({path: `test-results/focus-${selector.includes('GroupLabel') ? 'group' : selector.includes('MenuButton') ? 'channel' : 'edit'}.png`});
  }
  assert.equal(await page.getByText('Community created. Opening it now.', {exact: true}).count(), 0);
  await page.getByRole('button', {name: 'Open communities', exact: true}).click();
  await page.locator('.community-sheet').getByRole('button', {name: 'Create community', exact: true}).click();
  await page.waitForURL('**/create-community');
  await page.locator('#create-community-form[aria-busy="false"]').waitFor();
  assert.equal(await page.getByLabel('Community name', {exact: true}).inputValue(), '');
  await page.getByRole('button', {name: 'Back to Community Hub', exact: true}).click();
  await page.waitForURL('**/community-hub');
  const communityCard = page.locator('.community-card-open').first();
  const cardBounds = await communityCard.boundingBox();
  await page.keyboard.press('Tab');
  await communityCard.focus();
  const cardFocus = await communityCard.evaluate(element => {
    const style = getComputedStyle(element);
    return {width: style.outlineWidth, offset: style.outlineOffset, shadow: style.boxShadow};
  });
  assert.equal(cardFocus.width, '1px', 'Custom controls need the crisp inner edge');
  assert.equal(cardFocus.offset, '-1px', 'The inner edge must sit against the outer halo');
  assert.match(cardFocus.shadow, /\/ 0\.5\) 0px 0px 0px 3px/, 'Custom controls need the Spartan 3px outer halo');
  assert.deepEqual(await communityCard.boundingBox(), cardBounds, 'Focusing a custom control must not move or resize it');
  await page.screenshot({path: 'test-results/focus-community-card.png'});
  await communityCard.click();
  await page.waitForURL('**/message-boards');
  await page.getByRole('button', {name: 'Community menu', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Manage community', exact: true}).click();
  const management = page.locator('#management-content');
  await management.waitFor();
  await page.getByRole('button', {name: 'Invite settings', exact: true}).waitFor();
  assert.equal(await management.evaluate(element => element.tabIndex), -1, 'The management workspace must not be a Tab stop');
  const skipLink = page.getByRole('link', {name: 'Skip to management content', exact: true});
  await skipLink.focus();
  await skipLink.press('Enter');
  const managementFocus = await management.evaluate(element => {
    const style = getComputedStyle(element);
    return {focused: element === document.activeElement, outline: style.outlineStyle, shadow: style.boxShadow};
  });
  assert.deepEqual(managementFocus, {focused: true, outline: 'none', shadow: 'none'},
    'Skip navigation must retain its focus handoff without drawing a ring around the workspace');
  await page.keyboard.press('Tab');
  assert.equal(await management.evaluate(element => element.contains(document.activeElement) && element !== document.activeElement), true,
    'Tab after skip navigation must reach a control inside the management workspace');
  await page.screenshot({path: 'test-results/management-workspace-focus.png'});
  await page.getByRole('searchbox', {name: 'Search invite links', exact: true}).focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('table')), true,
    'Tab from invite search must reach a table control directly, skipping the scroll wrapper');
  for (const [section, component] of [['User Management', 'members'], ['Roles & Access', 'roles'], ['Community History', 'audit'],
    ['Reports & Punishments', 'reports'], ['Emojis & soundbites', 'emojis'], ['Invite Management', 'invites']]) {
    await page.getByRole('navigation', {name: 'Community management', exact: true}).getByRole('link', {name: section, exact: true}).click();
    await management.locator(`app-community-${component} [hlmTableContainer]`).first().waitFor();
    const tabStops = await management.locator('[hlmTableContainer]').evaluateAll(elements => elements.filter(element => element.tabIndex >= 0).map(element => element.getAttribute('aria-label')));
    assert.deepEqual(tabStops, [], `${section} table wrappers must not appear in Tab navigation`);
    const searchFields = management.locator('input[hlmInputGroupInput][type="search"]:not(.soundbite-search input)');
    for (const search of await searchFields.all()) {
      const icon = search.locator('..').locator('ng-icon[name="lucideSearch"]');
      assert.equal(await icon.count(), 1, `${section} table searches must have the standard search icon`);
      assert.equal(await icon.getAttribute('aria-hidden'), 'true', 'The search icon must be decorative');
      assert.ok(await icon.locator('svg').count(), 'The search icon must render');
    }
  }
  await page.screenshot({path: 'test-results/management-table-search-icons.png'});
  t.diagnostic('Verified hub and header entry points, browser history, direct reload, cancellation, branding, and creation redirect.');
});
