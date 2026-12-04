import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {randomUUID, createHmac} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('two accounts can be created and reopened independently on one computer', {timeout:120000}, async t => {
  const dataRoot = await testDirectory(t, 'multiple-accounts-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:58905, signal:t.signal, binary:process.env.PULCHRA_ACCEPTANCE_HOST});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname:'127.0.0.1', port:req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path:req.url, method:req.method, headers:{...req.headers, host:'127.0.0.1:4200', origin:'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => t.diagnostic(await page.locator('h1, h2, h3, [role=alert]').allTextContents()));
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
    await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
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
    if (call && ['account.add','network.status'].includes(call.command)) {
      const body = await response.json().catch(() => ({}));
      if (body.error) t.diagnostic(JSON.stringify({command:call.command, error:body.error}));
    }
  });
  await enroll('FirstLocalAccount', firstPassword);
  await createCommunity('First account community');
  await logout();
  await page.getByRole('button', {name:'Create an account', exact:true}).click();
  await page.getByRole('heading', {name:'Create your account', exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText('A new local account could not be started.', {exact:true}).count(), 0);
  await enroll('SecondLocalAccount', secondPassword);
  await page.goto(`${origin}/community-hub`);
  await page.getByText('No communities yet', {exact:true}).waitFor();
  await createCommunity('Second account community');
  await logout();
  await login('FirstLocalAccount', firstPassword, 'First account community');
  await logout();
  await login('SecondLocalAccount', secondPassword, 'Second account community');
});
