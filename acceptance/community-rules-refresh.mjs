import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('refresh waits for rules without flashing an acceptance dialog', {timeout: 120000}, async t => {
  const dataRoot = await testDirectory(t, 'community-urls-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.server.closeAllConnections());
    await attempt(() => bridge?.stop());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent: true}, {dataRoot, credentialService,
    binary: process.env.PULCHRA_TEST_HOST, signal: t.signal, log: () => {}});
  await host.request('account.enroll', {username: 'UrlTester', passphrase: `Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await host.request('community.create', {display_name: 'URL First'});
  const first = (await host.request('community.list')).find(row => row.active).community_id;
  await host.request('community.add');
  await host.request('community.create', {display_name: 'URL Second'});
  const second = (await host.request('community.list')).find(row => row.active).community_id;
  bridge = createBridge({launch: async () => host, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(4318, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const base = 'http://127.0.0.1:4200';
  const community = second;
  const boardUrl = `${base}/a/c/${community}`;
  const managementUrl = `${boardUrl}/community-management/invites`;
  await page.addInitScript(() => {
    window.rulesDialogsSeen = 0;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof Element && (node.matches('.community-rules-dialog') || node.querySelector('.community-rules-dialog'))) window.rulesDialogsSeen++;
      }
    }).observe(document, {childList: true, subtree: true});
  });
  await page.goto(boardUrl);
  await page.locator('channel-display').waitFor();
  const admin = operation => page.evaluate(async ({community, operation}) => {
    const response = await fetch('/api/invoke', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pulchra-UI': '1'},
      body: JSON.stringify({command: 'permission.administration', request: {contract: 'app-api/0.5',
        message: {kind: 'administration_request', value: {community_id: community, operation}}}})});
    const reply = await response.json();
    if (!response.ok) throw new Error(JSON.stringify(reply));
    return reply.value.message.value;
  }, {community, operation});
  const reloadWithoutDialog = async (url, content) => {
    let release, requested;
    const pending = new Promise(resolve => {release = resolve;});
    const readStarted = new Promise(resolve => {requested = resolve;});
    const handler = async route => {
      const body = route.request().postDataJSON();
      if (body?.command === 'permission.administration' && body.request?.message?.value?.operation?.kind === 'read_rules') {
        requested(); await pending;
      }
      await route.continue();
    };
    await page.route('**/api/invoke', handler);
    try {
      await page.goto(url);
      await readStarted;
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.community-rules-dialog').count(), 0, 'No rules modal while acceptance is still being checked');
      release();
      await content().waitFor();
      assert.equal(await page.evaluate(() => window.rulesDialogsSeen), 0, 'No transient rules modal during refresh');
      await page.reload();
      await content().waitFor();
      assert.equal(await page.evaluate(() => window.rulesDialogsSeen), 0, 'No transient rules modal after reload');
    } finally {release(); await page.unrouteAll({behavior: 'wait'});}
  };
  await reloadWithoutDialog(boardUrl, () => page.locator('channel-display'));
  const rules = await admin({kind: 'read_rules'});
  assert.equal((await admin({kind: 'publish_rules', operation_id: randomBytes(32).toString('hex'),
    expected_policy_revision: rules.policy_revision, enabled: true, markdown: 'Refresh acceptance rules.'})).kind, 'saved');
  await page.reload();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Refresh acceptance rules.', {exact: true}).waitFor();
  assert.equal(await page.locator('.community-gated-content').evaluate(element => element.inert), true);
  await dialog.getByRole('button', {name: 'I accept the rules & terms', exact: true}).click();
  await dialog.waitFor({state: 'hidden'});
  assert.equal((await admin({kind: 'read_rules'})).accepted, true);
  await reloadWithoutDialog(boardUrl, () => page.locator('channel-display'));
  await reloadWithoutDialog(managementUrl, () => page.getByRole('heading', {name: 'Invite links', exact: true}));
});
