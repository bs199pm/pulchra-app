import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('Community standing uses the shared skeleton until its reports load', {timeout:60000}, async t => {
  const dataRoot = await testDirectory(t, 'standing-loading-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:58967, signal:t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname:'127.0.0.1', port:req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path:req.url, method:req.method, headers:{...req.headers, host:'127.0.0.1:4200', origin:'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => {
      t.diagnostic((await page.locator('body').innerText()).slice(0, 4000));
      await mkdir('test-results', {recursive:true});
      await page.screenshot({path:'test-results/community-standing-loading-failure.png'});
    });
    await attempt(() => browser?.close()); await attempt(() => proxy.closeAllConnections());
    if(proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  page = await browser.newPage({viewport:{width:1440,height:900}}); page.setDefaultTimeout(10000);
  page.on('pageerror', error => t.diagnostic(error.message));
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact:true}).fill('StandingLoading');
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByLabel('Repeat password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.getByLabel('Community name', {exact:true}).fill('Standing loading');
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
  let release;
  let loaded = new Promise(resolve => {release = resolve;});
  onCleanup(t, async () => release());
  await page.route('**/api/invoke', async route => {
    const call = route.request().postDataJSON();
    const operation = call.request?.message?.value?.operation;
    if(call.command === 'permission.administration' && operation?.kind === 'reports'
        && operation.request.kind === 'list' && operation.request.state === 'sustained') {
      const response = await route.fetch();
      await loaded; await route.fulfill({response});
    } else await route.continue();
  });
  await page.getByRole('button', {name:'Community menu', exact:true}).click();
  await page.getByRole('menuitem', {name:'Community Support', exact:true}).click();
  const standing = page.locator('app-community-standing');
  await standing.getByRole('heading', {name:'Community standing', exact:true}).waitFor();
  const skeleton = standing.getByRole('status', {name:'Loading community standing', exact:true});
  await skeleton.waitFor({timeout:3000});
  assert.ok(await skeleton.locator('app-skeleton').count() > 0);
  const placeholders = await skeleton.locator('.standing-skeleton-row, .table-row').first().locator('app-skeleton').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return {width:rect.width, height:rect.height};
  }));
  assert.ok(placeholders[0].width > placeholders[1].width * 1.5, 'The report title must be wider than a compact status pill.');
  assert.ok(placeholders[1].height > placeholders[2].height, 'Status placeholders must have pill height rather than text-line height.');
  assert.equal(await standing.getByText('Loading your community standing…', {exact:true}).count(), 0);
  assert.equal(await standing.getByText('No sustained reports', {exact:true}).count(), 0);
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/community-standing-loading.png'});
  await page.setViewportSize({width:700,height:900});
  const mobile = await skeleton.locator('.standing-skeleton-row').first().locator('app-skeleton').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect(); return {x:rect.x, y:rect.y};
  }));
  assert.equal(mobile.length, 4);
  assert.ok(mobile.every((cell, index) => Math.abs(cell.x - mobile[0].x) <= 1 && (!index || cell.y > mobile[index - 1].y)), 'Mobile placeholders must stack like report content.');
  await page.screenshot({path:'test-results/community-standing-loading-mobile.png'});
  await page.setViewportSize({width:1440,height:900});
  release();
  await standing.getByText('No sustained reports', {exact:true}).waitFor();
  assert.equal(await skeleton.count(), 0);

  // Create a real sustained account report so loading and loaded geometry can
  // be compared against the production renderer rather than a mocked row.
  const invoke = (command, request) => page.evaluate(async ({command, request}) => {
    const response = await fetch('/api/invoke', {method:'POST', headers:{'Content-Type':'application/json', 'X-Pulchra-UI':'1'}, body:JSON.stringify({command, request})});
    const result = await response.json(); if(result.error) throw new Error(JSON.stringify(result.error)); return result.value;
  }, {command, request});
  const community = (await invoke('community.list', {})).find(row => row.active);
  const profile = await invoke('profile.state', {});
  const administer = async operation => {
    const result = await invoke('permission.administration', {contract:'app-api/0.5', message:{kind:'administration_request', value:{community_id:community.community_id, operation}}});
    const wrapper = result.message.value; return wrapper.value ?? wrapper;
  };
  const id = () => randomBytes(32).toString('hex');
  const offence = id(), reportId = id();
  const catalog = await administer({kind:'moderation', request:{kind:'list', definition_kind:'offence', enabled:null, cursor:null, limit:50}});
  assert.equal((await administer({kind:'moderation', request:{kind:'save', operation_id:id(), expected_policy_revision:catalog.policy_revision, expected_catalog_revision:catalog.catalog_revision, expected_version:null,
    value:{id:offence, version:'1', name:'Standing report', description:'', enabled:true, details:{kind:'offence', targets:['member'], default:null}}}})).kind, 'saved');
  const report = request => administer({kind:'reports', request});
  assert.equal((await report({kind:'submit', operation_id:id(), report_id:reportId, offence:{id:offence, version:'1'}, target:{kind:'member', id:profile.identity_id}, information:'Layout acceptance', evidence:[], images:[]})).kind, 'saved');
  const detail = await report({kind:'detail', report_id:reportId});
  assert.equal((await report({kind:'review', operation_id:id(), report_id:reportId, expected_head:detail.row.head, action:{kind:'resolve', sustained:true, reason:'Layout acceptance'}})).kind, 'saved');
  loaded = new Promise(resolve => {release = resolve;});
  await page.reload(); await skeleton.waitFor();
  const cells = locator => locator.evaluate(element => [...element.children].map(child => {
    const rect = child.getBoundingClientRect(); return {x:rect.x, width:rect.width};
  }));
  const loadingCells = await cells(skeleton.locator('.standing-skeleton-row').first());
  release();
  const row = standing.getByRole('listitem').first();
  await row.getByRole('button', {name:'Standing report', exact:true}).waitFor();
  const readyCells = await cells(row);
  for(let column = 0; column < 4; column++) {
    assert.ok(Math.abs(loadingCells[column].x - readyCells[column].x) <= 1
      && Math.abs(loadingCells[column].width - readyCells[column].width) <= 1,
    `Column ${column + 1} must retain its position and width: ${JSON.stringify({loading:loadingCells[column], ready:readyCells[column]})}`);
  }
  await page.screenshot({path:'test-results/community-standing-loaded-report.png'});
});
