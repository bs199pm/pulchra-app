import assert from 'node:assert/strict';
import test from 'node:test';
import {request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

for (const builtIn of ['owner', 'everyone']) test(`${builtIn} appearance saves through the editor while protected fields remain unchanged`, {timeout: 120000}, async t => {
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
  const admin = operation => invoke('permission.administration', {contract: 'app-api/0.5', message: {
    kind: 'administration_request', value: {community_id: community.community_id, operation},
  }});
  const roles = (await admin({kind: 'list_roles'})).message.value;
  for (const role of roles.rows) assert.equal(BigInt(role.permissions) & (1n << 23n), 0n);

  const owner=roles.rows.find(role=>role.kind===builtIn);

  await page.goto(`http://127.0.0.1:4200/community-management/${community.community_id}/roles/${owner.id}`);
  const editor=page.locator('app-community-roles');
  await editor.locator('#role-description').waitFor();
  assert.equal(await editor.locator('#role-name').isDisabled(),true);
  assert.equal(await editor.locator('.permission-group [role=checkbox]').evaluateAll(nodes=>nodes.every(el=>el.disabled)),true);
  await editor.locator('#role-description').fill(`${builtIn} appearance`);
  await editor.locator('#role-color').fill('#123456');
  await editor.locator('#role-icon').setInputFiles('acceptance/fixtures/emoji.png');
  await editor.getByAltText('Role icon preview').waitFor();
  await editor.getByRole('button',{name:'Save role',exact:true}).click();
  await page.waitForURL(`**/roles`);
  let current=(await admin({kind:'list_roles'})).message.value;
  let saved=current.rows.find(role=>role.id===owner.id);
  assert.equal(saved.description,`${builtIn} appearance`); assert.equal(saved.color,'#123456');
  assert.ok(saved.icon_image?.length===8192);
  for(const key of ['name','kind','position','permissions','mentionable','display_separately']) assert.equal(saved[key],owner[key]);
  for(const patch of [{name:'Renamed owner'},{permissions:'0'},{position:1},{mentionable:!owner.mentionable},{display_separately:!owner.display_separately}]) {
    const result=(await admin({kind:'update_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:current.policy_revision,expected_role_revision:saved.revision,role:{...saved,...patch,revision:String(BigInt(saved.revision)+1n)}})).message.value;
    assert.equal(result.kind,'error');
  }
  await page.goto(`http://127.0.0.1:4200/community-management/${community.community_id}/roles/${owner.id}`);
  await editor.getByAltText('Role icon preview').waitFor();
  assert.equal(await editor.locator('#role-description').inputValue(),`${builtIn} appearance`);
  assert.equal(await editor.locator('#role-color').inputValue(),'#123456');
  await editor.locator('.role-members').getByAltText(`Role: ${builtIn}`,{exact:true}).waitFor();
  await page.screenshot({path:`test-results/${builtIn}-appearance.png`});
  await editor.getByRole('button',{name:'Remove icon',exact:true}).click();
  await editor.getByRole('button',{name:'Save role',exact:true}).click();
  await page.waitForURL(`**/roles`);
  current=(await admin({kind:'list_roles'})).message.value;
  assert.equal(current.rows.find(role=>role.id===owner.id).icon_image ?? null,null);
});
