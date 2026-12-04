import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {mkdir, readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('profile notifications use real follows, requests, comments and reactions, and survive restart', {timeout: 120000}, async t => {
  const dataRoot = await testDirectory(t, 'profile-notifications-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, peer, bridge, browser, page;
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => peer?.stop());
    await attempt(() => cleanupCredentials(credentialService));
    await attempt(() => cleanupCredentials(credentialService + '-peer'));
  });
  const open = () => startAccountHost({consent: true}, {dataRoot: path.join(dataRoot, 'owner'), credentialService,
    listenerPort: 58914, binary: process.env.PULCHRA_TEST_HOST, signal: t.signal});
  host = await open();
  await host.request('account.enroll', {username: 'NotificationAcceptance',
    passphrase,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  const social = async (client, method, route, body = null, query = {}) => {
    const response = await client.request('social.request', {contract: 'pulchra-social/1',
      operation_id: randomUUID(), method, path: route, query, body});
    assert.equal(response.status, 200, `${route}: ${JSON.stringify(response.body)}`);
    return response.body;
  };
  assert.deepEqual((await social(host, 'GET', '/users/me/notifications')).items, []);
  peer = await startAccountHost({consent: true}, {dataRoot: path.join(dataRoot, 'peer'),
    credentialService: credentialService + '-peer', listenerPort: 58915,
    binary: process.env.PULCHRA_TEST_HOST, signal: t.signal});
  await peer.request('account.enroll', {username: 'NotificationFollower', passphrase,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  const {link} = await social(host, 'GET', '/users/me/link');
  const {profile} = await social(peer, 'POST', '/users/connect', {link});
  await social(peer, 'POST', `/users/${profile.userID}/follow`);
  const inbox = await social(host, 'GET', '/users/me/notifications');
  assert.equal(inbox.items.length, 1);
  assert.equal(inbox.items[0].kind, 'follow');
  assert.deepEqual((await social(peer, 'GET', '/users/me/notifications')).items, []);
  await social(host, 'PATCH', '/users/me/notifications', {read: true});
  inbox.items.forEach(row => {row.read = true;});
  await host.stop();
  host = await open();
  await host.request('account.authenticate', {username: 'NotificationAcceptance', passphrase, mfa_code: null});
  assert.deepEqual((await social(host, 'GET', '/users/me/notifications')).items, inbox.items);
  t.diagnostic('Real follow notification survived restart; the sender cannot read the recipient inbox.');

  const poll = async (read, ready, label) => {
    let value;
    for (let attempt = 0; attempt < 40; attempt++) {
      value = await read();
      if (ready(value)) return value;
      await delay(250);
    }
    assert.fail(`${label}: ${JSON.stringify(value)}`);
  };
  const notifications = () => social(host, 'GET', '/users/me/notifications');
  const follower = (await social(peer, 'GET', '/users/me')).profile.userID;
  await social(peer, 'DELETE', `/users/${profile.userID}/follow`);
  await social(host, 'PATCH', '/users/me/settings', {followApprovalRequired: true});
  const requested = await social(peer, 'POST', `/users/${profile.userID}/follow`);
  assert.equal(requested.follow.requestPending, true);
  assert.equal(requested.follow.isFollowing, false);
  const pending = (await notifications()).items.find(row => row.kind === 'follow_request');
  assert.equal(pending?.pending, true);
  if (process.env.PULCHRA_NOTIFICATION_UI) {
    bridge = createBridge({origin: null, frontendRoot: path.resolve(process.env.PULCHRA_NOTIFICATION_UI),
      launch: async () => host, signal: t.signal});
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
    page = await browser.newPage({viewport: {width: 1100, height: 800}});
    page.setDefaultTimeout(10000);
    await page.goto(`http://127.0.0.1:${bridge.server.address().port}/my-feed`);
    const bell = page.getByRole('link', {name: 'View unread notifications', exact: true});
    await bell.waitFor();
    assert.equal(await bell.locator('.notification-dot').count(), 1);
    assert.equal((await bell.innerText()).trim(), '', 'Header bell has no numeric count');
    const bellBounds = await bell.boundingBox();
    const profileBounds = await page.getByRole('button', {name: 'Open account menu', exact: true}).boundingBox();
    assert.ok(bellBounds.x + bellBounds.width <= profileBounds.x, 'Bell is left of the profile');
    await mkdir('test-results', {recursive: true});
    await page.screenshot({path: 'test-results/notification-header-bell.png', fullPage: true});
    await bell.click();
    await page.waitForURL('**/notifications');
    try { await page.getByRole('heading', {name: 'Notifications', exact: true}).waitFor(); }
    catch (error) { t.diagnostic((await page.locator('body').innerText()).slice(0, 1500)); throw error; }
    assert.equal(await page.getByRole('heading', {name: 'Profile updates', exact: true}).count(), 0);
    await page.getByText("View notifications about your profile and the communities you're part of.", {exact: true}).waitFor();
    await page.getByRole('button', {name: 'Open account menu', exact: true}).click();
    const initialUnread = (await notifications()).items.filter(row => !row.read).length;
    await page.locator('.notification-unread-count').filter({hasText: new RegExp(`^${initialUnread}$`)}).waitFor();
    await page.getByRole('navigation', {name: 'Account navigation'}).getByRole('link', {name: /Notifications/}).click();
    await page.getByRole('button', {name: 'Clear', exact: true}).waitFor();
    await page.getByRole('button', {name: 'Approve', exact: true}).click();
    await page.getByRole('button', {name: 'Approve', exact: true}).waitFor({state: 'hidden'});
  } else {
    await social(host, 'POST', `/users/me/follow-requests/${follower}`, {approve: true});
  }
  await poll(() => social(peer, 'GET', `/users/${profile.userID}/follow`), value => value.follow.isFollowing === true, 'Follow approval reaches requester');
  assert.equal((await notifications()).items.find(row => row.id === pending.id).pending, false);
  t.diagnostic('Follow requests do not grant follower access before approval; approval reaches the requester.');

  const chat = (await social(host, 'POST', '/channels', {kind: 'profile_chat', profileUserID: profile.userID})).channel;
  const comment = (await social(peer, 'POST', `/channels/${chat.channelID}/messages`, {message: 'Notification acceptance comment'})).message;
  assert.ok((await notifications()).items.some(row => row.kind === 'profile_comment' && row.resourceId === comment.messageID));
  const dm = (await social(peer, 'POST', '/channels', {kind: 'dm', dmType: 'direct', name: 'Notification DM', restricted: true})).channel;
  await social(peer, 'POST', `/channels/${dm.channelID}/members`, {userID: profile.userID});
  await poll(notifications, value => value.items.some(row => row.kind === 'dm_request' && row.resourceId === dm.channelID), 'DM request notification arrives');
  t.diagnostic('Real profile-chat comment and signed DM invitation created notification rows.');

  const bytes = await readFile('acceptance/fixtures/emoji.png');
  const reserved = await social(host, 'POST', '/users/me/posts', {description: 'Reaction milestone acceptance', audience: 'anyone',
    media: [{mimeType: 'image/png', fileSizeBytes: bytes.length, checksumSHA256: createHash('sha256').update(bytes).digest('hex')}]});
  await social(host, 'PUT', `/media/${reserved.uploads[0].mediaID}/content`, {offset: 0, data: bytes.toString('base64'), complete: true});
  await poll(() => social(host, 'GET', `/posts/${reserved.post.postID}/embed`), value => value.post.state === 'posted', 'Post finishes real media processing');
  await social(peer, 'GET', `/posts/${reserved.post.postID}/embed`, null, {owner: profile.userID});
  for (let index = 0; index < 10; index++) await social(peer, 'PATCH', `/posts/${reserved.post.postID}/reaction`, {emoji: `reaction${index}`, active: true});
  assert.equal((await notifications()).items.filter(row => row.kind === 'reaction_milestone' && row.threshold === 10).length, 1);
  await social(peer, 'PATCH', `/posts/${reserved.post.postID}/reaction`, {emoji: 'reaction9', active: false});
  await social(peer, 'PATCH', `/posts/${reserved.post.postID}/reaction`, {emoji: 'reaction9', active: true});
  assert.equal((await notifications()).items.filter(row => row.kind === 'reaction_milestone' && row.threshold === 10).length, 1);
  t.diagnostic('A real post crossed 10 total reactions; dipping below and recrossing did not duplicate the milestone.');

  // Exercise scrolling across the five-row page boundary.
  for (let i = 0; i < 5; i++) {
    await social(peer, 'POST', `/channels/${chat.channelID}/messages`, {message: `Pagination comment ${i + 1}`});
  }
  const complete = await notifications();
  if (page) {
    await page.setViewportSize({width:1100, height:500});
    await page.reload();
    try { await page.locator('app-notifications li').first().waitFor(); }
    catch (error) { t.diagnostic((await page.locator('body').innerText()).slice(0, 1500)); throw error; }
    assert.ok(complete.items.length > 5, 'Real notifications span multiple pages');
    const list = page.locator('app-notifications section');
    const headingTop = await page.locator('app-notifications header').evaluate(element => element.getBoundingClientRect().top);
    assert.equal(await list.evaluate(element => getComputedStyle(element).overflowY), 'auto', 'Only the notification list owns vertical scrolling');
    await list.hover();
    await page.mouse.wheel(0, 600);
    await page.waitForFunction(() => document.querySelector('app-notifications section').scrollTop > 0);
    await page.waitForFunction(count => document.querySelectorAll('app-notifications li').length === count, complete.items.length);
    assert.equal(await page.locator('app-notifications header').evaluate(element => element.getBoundingClientRect().top), headingTop, 'Heading and actions stay fixed');
    assert.equal(await page.evaluate(() => document.scrollingElement.scrollTop), 0, 'The page does not scroll');
    assert.ok(await list.evaluate(element => element.getBoundingClientRect().bottom <= innerHeight), 'List fits the window');
    assert.equal(await page.getByRole('button', {name:'Load more', exact:true}).count(), 0);
    // Observe a real periodic refresh while older notifications are visible.
    await page.evaluate(() => {
      window.notificationRefreshFlashes = [];
      const root = document.querySelector('app-notifications');
      window.notificationRefreshObserver = new MutationObserver(records => {
        for (const record of records) {
          if (record.type === 'attributes' && record.attributeName === 'disabled') window.notificationRefreshFlashes.push('button');
          if ([...record.removedNodes].some(node => node instanceof HTMLElement && node.matches('li'))) window.notificationRefreshFlashes.push('row');
        }
      });
      window.notificationRefreshObserver.observe(root, {subtree:true, childList:true, attributes:true, attributeFilter:['disabled']});
    });
    await page.waitForResponse(response => {
      if (!response.url().endsWith('/api/invoke')) return false;
      const request = response.request().postDataJSON();
      return request.command === 'social.request' && request.request.path === '/users/me/notifications'
        && request.request.query?.limit === '5' && !!request.request.query?.cursor;
    }, {timeout:35000});
    await page.waitForTimeout(250);
    assert.deepEqual(await page.evaluate(() => {
      window.notificationRefreshObserver.disconnect();
      return window.notificationRefreshFlashes;
    }), [], 'Background refresh does not remove rows or toggle action buttons');
    const readButton = page.getByRole('button', {name: 'Mark all as read', exact: true});
    assert.ok(await page.locator('app-notifications .unread').count() > 0);
    await page.getByRole('button', {name: 'Open account menu', exact: true}).click();
    const unreadBeforeRead = (await notifications()).items.filter(row => !row.read).length;
    await page.locator('.notification-unread-count').filter({hasText: new RegExp(`^${unreadBeforeRead}$`)}).waitFor();
    await page.waitForFunction(() => {const bounds = document.querySelector('.notification-unread-count')?.getBoundingClientRect(); return bounds && bounds.right <= window.innerWidth;});
    await page.screenshot({path: 'test-results/notification-menu-unread.png', fullPage: true});
    await page.getByRole('navigation', {name: 'Account navigation'}).getByRole('link', {name: /Notifications/}).click();
    await page.getByRole('button', {name: 'Clear', exact: true}).waitFor();
    await readButton.click();
    await poll(notifications, value => value.items.every(row => row.read), 'All notifications are read');
    await page.getByRole('link', {name: 'View unread notifications', exact: true}).waitFor({state: 'hidden'});
    await page.reload();
    await page.locator('app-notifications li').first().waitFor();
    assert.equal(await page.locator('app-notifications .unread').count(), 0);
    await page.getByRole('button', {name: 'Open account menu', exact: true}).click();
    assert.equal(await page.locator('.notification-unread-count').count(), 0);
    await page.getByRole('navigation', {name: 'Account navigation'}).getByRole('link', {name: /Notifications/}).click();
    await page.getByRole('button', {name: 'Clear', exact: true}).waitFor();
    const header = page.locator('app-notifications header');
    assert.equal(await header.getByRole('button').count(), 2);
    const headerBounds = await header.boundingBox();
    const clearBounds = await header.getByRole('button', {name: 'Clear', exact: true}).boundingBox();
    assert.ok(clearBounds.y >= headerBounds.y && clearBounds.y + clearBounds.height <= headerBounds.y + headerBounds.height, 'Clear is inside the title/subheader area');
    await list.hover();
    await page.mouse.wheel(0, 600);
    await page.waitForFunction(count => document.querySelectorAll('app-notifications li').length === count, complete.items.length);
    const postLink = page.getByRole('link').filter({hasText: 'Your post reached 10 reactions.'});
    assert.ok((await postLink.getAttribute('href')).includes(`postID=${reserved.post.postID}`));
    await mkdir('test-results', {recursive: true});
    await page.screenshot({path: 'test-results/notifications-desktop.png', fullPage: true});
    await page.setViewportSize({width: 390, height: 844});
    await page.screenshot({path: 'test-results/notifications-mobile.png', fullPage: true});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Mobile page does not overflow');
    await page.getByRole('button', {name: 'Clear', exact: true}).click();
    await page.getByText('No notifications available', {exact: true}).waitFor();
    await page.reload();
    await page.getByText('No notifications available', {exact: true}).waitFor();
    assert.equal(await page.locator('app-notifications li').count(), 0);
    await page.screenshot({path: 'test-results/notifications-cleared.png', fullPage: true});
    await browser.close(); browser = undefined;
    // The bridge owns this host once browser verification begins.
    await bridge.stop(); bridge.server.closeAllConnections();
    await new Promise(resolve => bridge.server.close(resolve)); bridge = undefined;
    t.diagnostic('Browser rendered all real notification rows, approved the request, preserved navigation targets and fit the mobile viewport.');
  }
  if (!page) await social(host, 'DELETE', '/users/me/notifications');
  await host.stop(); host = await open();
  await host.request('account.authenticate', {username: 'NotificationAcceptance', passphrase, mfa_code: null});
  assert.deepEqual((await notifications()).items, []);
  const nextComment = (await social(peer, 'POST', `/channels/${chat.channelID}/messages`, {message: 'New notification after clearing'})).message;
  const afterClear = (await notifications()).items;
  assert.equal(afterClear.length, 1);
  assert.equal(afterClear[0].read, false);
  assert.equal(afterClear[0].resourceId, nextComment.messageID);
  t.diagnostic('Clear all remained empty after reload and host restart; a new comment still produced a notification.');
});
