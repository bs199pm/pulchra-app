import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('contributions and profile reconciliation keep a completed empty posts view visible', {timeout: 60000}, async t => {
  const dataRoot = await testDirectory(t, 'profile-contributions-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort: 58975, signal: t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1',
      port: req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path: req.url, method: req.method,
      headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, releaseWatch, releaseContributions, releasePosts;
  const watchGate = new Promise(resolve => {releaseWatch = resolve;});
  const contributionGate = new Promise(resolve => {releaseContributions = resolve;});
  const postsGate = new Promise(resolve => {releasePosts = resolve;});
  onCleanup(t, async attempt => {
    releaseWatch(); releaseContributions(); releasePosts();
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  const host = await bridge.open();
  await host.request('account.enroll', {username: 'ContributionLoading', passphrase: `Acceptance!7${randomUUID()}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await host.request('community.create', {display_name: 'Profile loading acceptance'});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  let postsReads = 0;
  await page.route('**/api/invoke', async route => {
    const incoming = route.request();
    const body = incoming.method() === 'POST' ? incoming.postDataJSON() : null;
    const socialPath = body?.command === 'social.request' ? body.request.path : '';
    const postRead = body?.request?.method === 'GET' && /^\/users\/[^/]+\/posts$/.test(socialPath);
    if (postRead) postsReads++;
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    if (/\/watch$/.test(socialPath)) await watchGate;
    if (/\/contributions$/.test(socialPath)) await contributionGate;
    if (postRead && postsReads > 1) await postsGate;
    await route.fulfill(response);
  });
  await page.goto(`http://127.0.0.1:${proxy.address().port}/profile?tab=posts`);
  await page.locator('profile-posts .posts-empty').waitFor();
  assert.equal(postsReads, 1);
  await page.evaluate(() => {
    window.completedPostsView = document.querySelector('profile-posts .posts-empty');
    window.postsLoadingFlashes = 0;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof Element && (node.matches('.post-grid--loading') || node.querySelector('.post-grid--loading'))) window.postsLoadingFlashes++;
      }
    }).observe(document.querySelector('profile-posts'), {childList: true, subtree: true});
  });
  const refresh = page.waitForRequest(req => {
    const body = req.method() === 'POST' ? req.postDataJSON() : null;
    return body?.command === 'social.request' && body.request.method === 'GET' && /^\/users\/[^/]+\/posts$/.test(body.request.path);
  });
  releaseWatch(); releaseContributions();
  await refresh;
  assert.equal(await page.locator('profile-posts .post-grid--loading').count(), 0, 'Background profile/contribution refresh must not restore the posts skeleton');
  assert.equal(await page.evaluate(() => window.completedPostsView === document.querySelector('profile-posts .posts-empty')), true);
  releasePosts();
  await page.waitForFunction(() => document.querySelector('.stat-item--contributions .stat-value')?.textContent.trim() === '0');
  await page.locator('profile-posts .posts-empty').waitFor();
  assert.equal(await page.evaluate(() => window.postsLoadingFlashes), 0);
  assert.equal(await page.evaluate(() => window.completedPostsView.isConnected), true);
  t.diagnostic('Posts finish once and retain their empty state while contributions and real profile reconciliation refresh in the background.');
});
