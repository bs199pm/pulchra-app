import assert from 'node:assert/strict';
import test from 'node:test';
import {request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('category access renders current native overwrite responses and survives reload', {timeout: 120000}, async t => {
  const dataRoot = await testDirectory(t, 'category-access-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let browser, bridge;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  bridge = createBridge({dataRoot, credentialService, listenerPort: 58834, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const page = await browser.newPage(); page.setDefaultTimeout(15000);
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: '127.0.0.1:4200'}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      }); req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  await page.goto('http://127.0.0.1:4200');
  await page.getByLabel('Username', {exact: true}).fill('CategoryAcceptance');
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Password', {exact: true}).fill(passphrase);
  await page.getByLabel('Repeat password', {exact: true}).fill(passphrase);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('heading', {name: 'My Communities', exact: true}).waitFor();
  const invoke = (command, body) => page.evaluate(async ({command, body}) => {
    const response = await fetch('/api/invoke', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pulchra-UI': '1'},
      body: JSON.stringify({command, request: body})});
    if (!response.ok) throw new Error(`${command}: ${response.status}`);
    return (await response.json()).value;
  }, {command, body});
  await invoke('community.create', {display_name: 'Category acceptance', visibility: 'private'});
  const [community] = await invoke('community.list', {});
  const category = randomBytes(32).toString('hex');
  const created = await invoke('message.command', {contract: 'app-api/0.5', message: {kind: 'command_request', args: {value: {
    command: {kind: 'create_channel_group', args: {operation_id: `op05_${randomBytes(32).toString('hex')}`,
      channel_group_id: `channel_group05_${category}`, name: 'Private category', description: ''}},
  }}}});
  assert.equal(created.message.args.value.kind, 'committed');
  const reply = await invoke('permission.administration', {contract: 'app-api/0.5', message: {kind: 'administration_request', value: {
    community_id: community.community_id, operation: {kind: 'read_overwrites', scope: {kind: 'category', id: category}, target: null, cursor: null, limit: 100},
  }}});
  assert.equal(reply.message.value.kind, 'overwrites');
  assert.equal(Object.hasOwn(reply.message.value, 'legacy_minimum_role'), false);
  const admin = operation => invoke('permission.administration', {contract: 'app-api/0.5', message: {
    kind: 'administration_request', value: {community_id: community.community_id, operation},
  }});
  const roles = (await admin({kind: 'list_roles'})).message.value;
  for (const role of roles.rows) assert.equal(BigInt(role.permissions) & (1n << 23n), 0n);
  const everyone = roles.rows.find(role => role.kind === 'everyone');
  const saved = (await admin({kind: 'set_overwrite', operation_id: randomBytes(32).toString('hex'),
    expected_policy_revision: reply.message.value.policy_revision, scope_id: category,
    expected_scope_revision: reply.message.value.scope_revision, expected_category_revision: null,
    target: {kind: 'role', id: everyone.id, revision: everyone.revision}, expected_overwrite_revision: null,
    value: {allow: '0', deny: '1'},
  })).message.value;
  assert.equal(saved.kind, 'saved');
  await page.setViewportSize({width: 1440, height: 1000});
  await page.goto(`http://127.0.0.1:4200/community-management/${community.community_id}/roles/categories/${category}`);
  const access = page.locator('app-community-access');
  await access.getByRole('heading', {name: 'Access rules (1)', exact: true}).waitFor();
  const back = access.getByRole('link', {name: 'Back to category access', exact: true});
  assert.equal(await back.getAttribute('title'), null);
  await back.hover();
  await page.getByRole('tooltip').filter({hasText: 'Back to category access'}).waitFor();
  assert.equal(await page.getByText('Category access is unavailable.', {exact: true}).count(), 0);
  assert.deepEqual(await access.locator('.saved-rules th').allTextContents().then(values => values.map(value => value.trim())), ['Name', 'Type', 'Source', 'Actions']);
  assert.equal(await access.getByRole('button', {name: 'Filter Type', exact: true}).count(), 1);
  assert.equal(await access.getByRole('button', {name: 'Add role or person', exact: true}).count(), 1);
  await mkdir('test-results', {recursive: true});
  await page.screenshot({path: 'test-results/category-access-layout.png'});
  const expand = access.getByRole('button', {name: `View permissions for ${everyone.name}`, exact: true});
  await expand.click();
  const editor = access.locator('.permission-editor');
  await editor.waitFor();
  assert.equal(await editor.locator('#override-0 [aria-pressed="true"]').getAttribute('aria-label'), 'Block');
  assert.deepEqual(await editor.locator('#override-1 button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['Allow', 'Inherit', 'Block']);
  await page.screenshot({path: 'test-results/category-access-editing.png'});
  await page.setViewportSize({width: 1000, height: 600});
  await access.locator('.access-page-content').evaluate(element => element.scrollTop = 0);
  await access.locator('.saved-rules thead').hover();
  await page.mouse.wheel(0, 400);
  await page.waitForFunction(() => document.querySelector('app-community-access .access-page-content').scrollTop > 0, {}, {timeout: 3000});
  await editor.locator('#override-1').getByRole('button', {name: 'Allow', exact: true}).click();
  await access.getByRole('button', {name: 'Save changes', exact: true}).click();
  await access.getByText('Access settings saved.', {exact: true}).waitFor();
  const updated = (await admin({kind: 'read_overwrites', scope: {kind: 'category', id: category}, target: null, cursor: null, limit: 100})).message.value;
  assert.deepEqual(updated.rows.find(row => row.target.id === everyone.id).value, {allow: '2', deny: '1'});
  await page.reload();
  await expand.click();
  await editor.waitFor();
  assert.equal(await editor.locator('#override-1 [aria-pressed="true"]').getAttribute('aria-label'), 'Allow');
  assert.equal(await editor.locator('#override-0 [aria-pressed="true"]').getAttribute('aria-label'), 'Block');
  await editor.locator('#override-0').getByRole('button', {name: 'Inherit', exact: true}).click();
  await editor.locator('#override-1').getByRole('button', {name: 'Inherit', exact: true}).click();
  await access.getByRole('button', {name: 'Save changes', exact: true}).click();
  await access.getByRole('heading', {name: 'Access rules (0)', exact: true}).waitFor();
  assert.equal(await access.locator('.rule-expand').count(), 0);
  await access.getByRole('button', {name: 'Add role or person', exact: true}).click();
  await page.locator('#access-role').click();
  await page.locator('#access-role-picker [brncomboboxitem]').filter({hasText: everyone.name}).click();
  await editor.waitFor();
  assert.equal(await access.locator('.rule-expand').count(), 1);
  await editor.locator('#override-1').getByRole('button', {name: 'Block', exact: true}).click();
  await access.getByRole('button', {name: 'Save changes', exact: true}).click();
  await access.getByText('Access settings saved.', {exact: true}).waitFor();
  await page.reload();
  await access.getByRole('heading', {name: 'Access rules (1)', exact: true}).waitFor();
  assert.equal(await access.locator('.rule-expand').count(), 1);
  const remove=access.getByRole('button', {name: `Remove override for ${everyone.name}`, exact: true});
  assert.equal(await remove.getAttribute('title'), null);
  await remove.hover();
  await page.getByRole('tooltip').filter({hasText: 'Remove override'}).waitFor();
  await remove.click();
  await page.getByRole('button', {name: 'Cancel', exact: true}).click();
  assert.equal(await access.locator('.rule-expand').count(), 1);
  await remove.click();
  await page.getByRole('button', {name: 'Remove override', exact: true}).click();
  await access.getByRole('heading', {name: 'Access rules (0)', exact: true}).waitFor();
  await page.reload();
  await access.getByRole('heading', {name: 'Access rules (0)', exact: true}).waitFor();
});
