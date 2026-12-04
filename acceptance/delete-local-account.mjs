import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir, readdir, access} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID, createHmac} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('deleting one local account removes its data and preserves another account', {timeout:180000}, async t => {
  const dataRoot = await testDirectory(t, 'delete-local-account-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let bridge = createBridge({dataRoot, credentialService, listenerPort:58904, signal:t.signal, binary:process.env.PULCHRA_ACCEPTANCE_HOST});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname:'127.0.0.1', port:req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path:req.url, method:req.method, headers:{...req.headers, host:'127.0.0.1:4200', origin:'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => t.diagnostic((await page.locator('body').innerText()).slice(0,3000)));
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if(proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel:'msedge', headless:true});
  page = await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(10000);
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  await page.goto(origin);
  const firstPassword = `First account!7${randomUUID()}`;
  const secondPassword = `Second account!8${randomUUID()}`;
  const enroll = async (username, password) => {
    await page.getByLabel('Username', {exact:true}).fill(username);
    await page.getByLabel('Password', {exact:true}).fill(password);
    await page.getByLabel('Repeat password', {exact:true}).fill(password);
    await page.getByRole('button', {name:'Continue', exact:true}).click();
    await page.getByRole('button', {name:'Continue', exact:true}).click();
    await page.getByRole('button', {name:'Create Account', exact:true}).click();
    await page.getByRole('button', {name:'Open account menu', exact:true}).waitFor();
  };
  const createCommunity = async name => {
    await page.goto(`${origin}/community-hub`);
    await page.getByRole('button', {name:'Create community', exact:true}).click();
    await page.getByLabel('Community name', {exact:true}).fill(name);
    await page.getByRole('button', {name:'Create community', exact:true}).click();
    await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor({timeout:45000});
  };
  const logout = async () => {
    await page.getByRole('button', {name:'Open account menu', exact:true}).click();
    await page.getByRole('button', {name:'Log out', exact:true}).click();
    await page.getByRole('button', {name:'Login', exact:true}).waitFor();
  };
  const login = async (username, password, community) => {
    await page.getByLabel('Username', {exact:true}).fill(username);
    await page.getByLabel('Password', {exact:true}).fill(password);
    await page.getByRole('button', {name:'Login', exact:true}).click();
    await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
    assert.equal(await page.locator('.current-community-name').innerText(), community);
  };
  page.on('response', async response => {
    if (!response.url().includes('/api/invoke')) return;
    const call = response.request().postDataJSON();
    if (call && ['account.add','network.status','community.create','account.delete'].includes(call.command)) {
      const body = await response.json().catch(() => ({}));
      if (body.error) t.diagnostic(JSON.stringify({command:call.command, error:body.error}));
    }
  });
  await enroll('FirstLocalAccount', firstPassword);
  await createCommunity('First account community');
  const accountStorage=path.join(dataRoot,'native','Pulchra');
  const firstSocial=(await readdir(path.join(accountStorage,'account-social'))).map(id=>path.join(accountStorage,'account-social',id));
  const firstCommunities=(await readdir(path.join(accountStorage,'communities'),{withFileTypes:true}))
    .filter(entry=>entry.isDirectory()).map(entry=>path.join(accountStorage,'communities',entry.name));
  assert.ok(firstSocial.length && firstCommunities.length);

  await logout();
  await page.getByRole('button', {name:'Create an account', exact:true}).click();
  await page.getByRole('heading', {name:'Create your account', exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText('A new local account could not be started.', {exact:true}).count(), 0);
  await enroll('SecondLocalAccount', secondPassword);
  await page.goto(`${origin}/community-hub`);
  await page.getByText('No communities yet', {exact:true}).waitFor();
  await createCommunity('Second account community');
  await page.getByRole('textbox', {name:'New message text', exact:true}).fill('Keep this account message');
  await page.getByRole('button', {name:'Send message', exact:true}).click();
  await page.locator('user-message').getByText('Keep this account message', {exact:true}).waitFor();
  await logout();
  await login('FirstLocalAccount', firstPassword, 'First account community');
  await page.goto(`${origin}/a/u/settings?tab=security`);
  await page.getByRole('button', {name:'Delete account', exact:true}).click({timeout:5000});
  const dialog=page.getByRole('dialog', {name:'Verify your identity', exact:true});
  await dialog.getByLabel('Current password', {exact:true}).fill('Incorrect password 7!');
  await dialog.getByRole('button', {name:'Verify and continue', exact:true}).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await page.getByLabel('Confirm deletion', {exact:true}).count(), 0);
  await dialog.getByRole('button', {name:'Cancel', exact:true}).click();
  await page.getByRole('button', {name:'Delete account', exact:true}).click();
  await dialog.getByLabel('Current password', {exact:true}).fill(firstPassword);
  await dialog.getByRole('button', {name:'Verify and continue', exact:true}).click();
  const confirmation=page.getByLabel('Confirm deletion', {exact:true});
  await confirmation.waitFor();
  const remove=page.getByRole('button', {name:'Delete account', exact:true});
  assert.equal(await remove.isDisabled(), true);
  assert.ok((await confirmation.getAttribute('placeholder'))?.trim());
  await page.screenshot({path:'test-results/delete-local-account.png', animations:'disabled'});
  await page.getByRole('button', {name:'Cancel', exact:true}).click();
  await page.getByRole('button', {name:'Delete account', exact:true}).click();
  await dialog.getByLabel('Current password', {exact:true}).fill(firstPassword);
  await dialog.getByRole('button', {name:'Verify and continue', exact:true}).click();
  await confirmation.fill('DELETE');
  await remove.click();
  await page.getByRole('button', {name:'Login', exact:true}).waitFor();
  for (const deleted of [...firstSocial,...firstCommunities]) await assert.rejects(access(deleted), {code:'ENOENT'});
  await page.getByLabel('Username', {exact:true}).fill('FirstLocalAccount');
  await page.getByLabel('Password', {exact:true}).fill(firstPassword);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  await page.getByText('The username or passphrase was not accepted.', {exact:true}).waitFor();
  await login('SecondLocalAccount', secondPassword, 'Second account community');
  await page.locator('user-message').getByText('Keep this account message', {exact:true}).waitFor();
  await page.goto('about:blank');
  await bridge.stop(); bridge.server.closeAllConnections();
  await new Promise(resolve=>bridge.server.close(resolve));
  bridge=createBridge({dataRoot,credentialService,listenerPort:58904,signal:t.signal,binary:process.env.PULCHRA_ACCEPTANCE_HOST});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  await page.goto(origin);
  await page.getByRole('button', {name:'Login', exact:true}).waitFor();
  await login('SecondLocalAccount', secondPassword, 'Second account community');
  await page.locator('user-message').getByText('Keep this account message', {exact:true}).waitFor();
});
