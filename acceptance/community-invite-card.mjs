import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from './fixtures/legacy-runtime/sdk-binding.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {onCleanup, testDirectory} from './test-workspace.mjs';

test('message invite uses the standard card and opens the existing join preview without joining', {timeout: 120000}, async t => {
  const directory = await testDirectory(t, 'community-invite-card-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4201';
  const binary = process.env.PULCHRA_TEST_HOST;
  let issuer, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => issuer?.stop());
    if (bridge?.server.listening) {
      await attempt(() => bridge.server.closeAllConnections());
      await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    }
    for (const namespace of [service, service + '-peer']) await attempt(() => cleanupCredentials(namespace));
  });
  issuer = await startAccountHost({consent: true}, {binary, dataRoot: path.join(directory, 'issuer'),
    credentialService: service, listenerPort: 58981, signal: t.signal, log: () => {}});
  if (process.env.PULCHRA_INVITE_CARD_CHECKPOINT !== 'lookup') {
    assert.deepEqual(await issuer.request('core.binding'), SDK_BINDING,
      'Build the host with the same protocol binding as the installed frontend SDK before browser acceptance.');
  }
  const password = `Acceptance!7${randomUUID()}`;
  const enroll = username => ({username, passphrase: password, enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await issuer.request('account.enroll', enroll('InviteCardIssuer'));
  await issuer.request('community.create', {display_name: 'Invitation Card Community', description: 'A community shared in a message', visibility: 'private'});
  await issuer.request('network.start');
  const session = await issuer.connectCommunity();
  const invite = (await session.client.community.invites({kind: 'create', use_limit: 1,
    expires_at_unix_ms: Date.now() + 3600000, approval_mode: 'approval_required'})).items[0];
  bridge = createBridge({origin, binary, dataRoot: path.join(directory, 'recipient'),
    credentialService: service + '-peer', listenerPort: 58982, signal: t.signal});
  const recipient = await bridge.open();
  await recipient.request('account.enroll', enroll('InviteCardRecipient'));
  await recipient.request('community.create', {display_name: 'Message Source Community'});
  const profile = await recipient.request('profile.state');
  const communities = await recipient.request('community.list');
  assert.equal(communities[0].network_id, profile.network_id, 'Saved membership exposes the network identity used by invitations');
  const membership = rows => rows.map(({community_id, active, admission_state}) => ({community_id, active, admission_state}));
  for (let i = 0; i < 2; i++) {
    const preview = await recipient.request('setup.preview_invite', {invite_uri: invite.invite_uri});
    assert.equal(preview.community_name, 'Invitation Card Community');
    assert.equal(preview.description, 'A community shared in a message');
    assert.equal(preview.approximate_member_count, 1);
  }
  assert.deepEqual(await recipient.request('profile.state'), profile, 'Lookup preserves the active profile');
  assert.deepEqual(membership(await recipient.request('community.list')), membership(communities), 'Lookup creates no draft or membership');
  assert.deepEqual(await recipient.request('setup.requests'), []);
  assert.equal((await session.client.community.joins({kind: 'list'})).rows.length, 0);
  assert.equal((await session.client.community.invites({kind: 'list'})).items.find(row => row.invite_id === invite.invite_id).use_count, 0);
  if (process.env.PULCHRA_INVITE_CARD_CHECKPOINT === 'lookup') return;
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  const failures = [];
  const failedRequests = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('response', response => {
    if (!response.ok() && new URL(response.url()).pathname === '/api/invoke') {
      failedRequests.push({command: response.request().postDataJSON()?.command, status: response.status()});
    }
  });
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const upstream = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      upstream.on('error', reject); upstream.end(incoming.postDataBuffer());
    }).catch(async error => {
      // Community changes close scoped streams. Deliver the network failure to
      // the browser so its normal reconnect path runs, rather than rejecting
      // Playwright's route callback as an unrelated test-runner exception.
      t.diagnostic(`Browser network failure: ${new URL(incoming.url()).pathname} (${error.code ?? error.message})`);
      await route.abort('failed');
      return null;
    });
    if (!response) return;
    await route.fulfill(response);
  });
  try {
    await page.goto(origin);
    const composer = page.getByRole('textbox', {name: 'New message text', exact: true});
    await composer.waitFor();
    await composer.fill(invite.invite_uri);
    await composer.press('Enter');
    const card = page.locator('community-invite-card community-card');
    await card.getByRole('heading', {name: 'Invitation Card Community', exact: true}).waitFor();
    assert.equal(await card.getByText('A community shared in a message', {exact: true}).count(), 1);
    assert.equal(await page.locator('.message-text').getByText(invite.invite_uri, {exact: true}).count(), 0);
    assert.deepEqual(await recipient.request('profile.state'), profile);
    assert.deepEqual(membership(await recipient.request('community.list')), membership(communities));
    await mkdir('test-results', {recursive: true});
    await page.screenshot({path: 'test-results/community-invite-card.png'});
    await page.reload();
    await card.getByRole('heading', {name: 'Invitation Card Community', exact: true}).waitFor();
    const sourceUrl = page.url();
    await page.getByRole('link', {name: 'Preview Invitation Card Community', exact: true}).click();
    await page.waitForURL(origin + new URL(invite.invite_uri).pathname);
    await page.getByRole('heading', {name: 'You’ve been invited to join', exact: true}).waitFor();
    await page.reload();
    await page.getByRole('heading', {name: 'You’ve been invited to join', exact: true}).waitFor();
    t.diagnostic('Message card opened the join preview.');
    await page.getByRole('button', {name: 'Request to join', exact: true}).waitFor();
    assert.equal((await recipient.request('community.list')).filter(row => row.community_name === 'Invitation Card Community').length, 0);
    assert.deepEqual(await recipient.request('setup.requests'), []);
    assert.equal((await session.client.community.joins({kind: 'list'})).rows.length, 0);
    assert.equal((await session.client.community.invites({kind: 'list'})).items.find(row => row.invite_id === invite.invite_id).use_count, 0);
    await page.getByRole('button', {name: 'Cancel', exact: true}).click();
    await page.waitForURL(sourceUrl);
    await composer.waitFor();
    assert.equal((await recipient.request('profile.state')).network_id, profile.network_id);
    assert.deepEqual(membership(await recipient.request('community.list')), membership(communities));
    assert.equal((await session.client.community.invites({kind: 'list'})).items.find(row => row.invite_id === invite.invite_id).use_count, 0);
    await recipient.request('network.start');
    const ownSession = await recipient.connectCommunity(communities[0].community_id);
    const ownInvite = (await ownSession.client.community.invites({kind: 'create', use_limit: 1,
      expires_at_unix_ms: Date.now() + 3600000, approval_mode: 'approval_required'})).items[0];
    await recipient.request('community.add');
    await recipient.request('community.create', {display_name: 'Second saved community'});
    await page.goto(origin + '/?open=' + encodeURIComponent(ownInvite.invite_uri));
    await page.waitForURL(origin + new URL(ownInvite.invite_uri).pathname);
    await page.getByRole('heading', {name: 'You’re already a member', exact: true}).waitFor();
    await page.reload();
    await page.getByRole('heading', {name: 'You’re already a member', exact: true}).waitFor();
    assert.equal(await page.getByRole('button', {name: 'Request to join', exact: true}).count(), 0);
    await page.getByRole('button', {name: 'Open community', exact: true}).click();
    await page.waitForURL('**/message-boards');
    await composer.waitFor();
    assert.equal((await recipient.request('profile.state')).network_id, profile.network_id);
    assert.equal((await recipient.request('community.list')).length, 2, 'Opening an existing membership creates no duplicate community');
    assert.deepEqual(await recipient.request('setup.requests'), []);
    const restoredSession = await recipient.connectCommunity(communities[0].community_id);
    assert.equal((await restoredSession.client.community.invites({kind: 'list'})).items.find(row => row.invite_id === ownInvite.invite_id).use_count, 0);
    assert.equal((await restoredSession.client.community.joins({kind: 'list'})).rows.length, 0);
    await composer.fill(ownInvite.invite_uri);
    await composer.press('Enter');
    const memberCard = page.getByRole('link', {name: 'Preview Message Source Community', exact: true});
    await memberCard.waitFor();
    const memberSourceUrl = page.url();
    await memberCard.click();
    await page.getByRole('heading', {name: 'You’re already a member', exact: true}).waitFor();
    await page.getByRole('button', {name: 'Cancel', exact: true}).click();
    await page.waitForURL(memberSourceUrl);
    await composer.waitFor();
    assert.equal((await recipient.request('profile.state')).network_id, profile.network_id);
    const unavailableUri = 'https://pulchra.mors/join/unavailable-invite';
    await composer.fill(unavailableUri);
    await composer.press('Enter');
    const unavailableCard = page.getByRole('link', {name: 'Invite Unavailable', exact: true});
    await unavailableCard.getByRole('heading', {name: 'Invite Unavailable', exact: true}).waitFor();
    const unavailableBox = await unavailableCard.boundingBox();
    const validBox = await memberCard.boundingBox();
    assert(Math.abs(unavailableBox.width - validBox.width) < 1, 'Unavailable invite keeps the community card width');
    assert(unavailableBox.height >= validBox.height * 0.85, 'Unavailable invite retains the community card form factor');
    await page.screenshot({path: 'test-results/unavailable-invite-card.png'});
    await unavailableCard.click();
    await page.getByRole('heading', {name: 'Invite Unavailable', exact: true}).waitFor();
    await page.getByRole('button', {name: 'Back', exact: true}).click();
    await page.waitForURL(memberSourceUrl);
    await composer.waitFor();
    assert.equal((await recipient.request('profile.state')).network_id, profile.network_id);
    assert.deepEqual(failures, []);
    t.diagnostic('Posted and reloaded an invite card, cancelled without consuming it, and opened an existing membership without requesting to join.');
  } catch (error) {
    t.diagnostic(JSON.stringify({url: page.url(), failures, failedRequests}));
    t.diagnostic((await page.locator('body').innerText()).slice(0, 3500));
    t.diagnostic((await page.locator('body').innerText()).slice(0, 3500));
    throw error;
  }
});
