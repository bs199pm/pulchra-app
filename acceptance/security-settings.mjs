import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, createHmac} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {chromium} from 'playwright-core';
import {request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

export function totp(secret) {
  const bits = [...secret].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac('sha256', key).update(counter).digest(), offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

test('existing account security settings persist and govern subsequent sign-in', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'security-'), credentialService = 'pulchra-account-acceptance-' + randomUUID();
  let host;
  onCleanup(t, async attempt => { await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService)); });
  const options = {dataRoot, credentialService, listenerPort:58861, signal:t.signal,
    ...(process.env.PULCHRA_ACCEPTANCE_HOST ? {binary:process.env.PULCHRA_ACCEPTANCE_HOST} : {})};
  host = await startAccountHost({consent:true}, {...options, ...(process.env.PULCHRA_SECURITY_ENROLLMENT_HOST ? {binary:process.env.PULCHRA_SECURITY_ENROLLMENT_HOST} : {})});
  const passphrase = 'Original password correct horse 7!', next = 'Updated password correct horse 8!';
  await host.request('account.enroll', {username:'SecurityAcceptance', passphrase, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Preserved security account'});
  const identity = await host.request('account.identity');
  if (process.env.PULCHRA_SECURITY_ENROLLMENT_HOST) { await host.stop(); host = await startAccountHost({consent:true}, options); await host.request('account.authenticate', {username:'SecurityAcceptance', passphrase, mfa_code:null}); }
  assert.deepEqual(await host.request('account.security'), {mfa_enabled:false, windows_hello:false, pin:false, lock_on_blur:true});
  const update = (change, password = passphrase, mfa_code = null) => host.request('account.security_update', {passphrase:password, mfa_code, change});
  await assert.rejects(update({kind:'password', new_passphrase:next}, 'Wrong password correct horse 9!'));
  await update({kind:'password', new_passphrase:next});
  const enrollment = await update({kind:'enable_mfa'}, next);
  assert.equal(enrollment.kind, 'mfa_pending');
  assert.equal((await host.request('account.security')).mfa_enabled, false);
  await assert.rejects(host.request('account.security_confirm', {code:'invalid'}));
  await host.request('account.security_confirm', {code:totp(enrollment.secret)});
  await update({kind:'focus', windows_hello:false, pin:'739281'}, next, totp(enrollment.secret));
  assert.deepEqual(await host.request('account.security'), {mfa_enabled:true, windows_hello:false, pin:true, lock_on_blur:true});
  await update({kind:'focus_lock', enabled:false}, next, totp(enrollment.secret));
  await host.stop(); host = await startAccountHost({consent:true}, options);
  await assert.rejects(host.request('account.security'));
  await assert.rejects(host.request('account.authenticate', {username:'SecurityAcceptance', passphrase, mfa_code:null}));
  assert.equal((await host.request('account.authenticate', {username:'SecurityAcceptance', passphrase:next, mfa_code:null})).kind, 'mfa_required');
  await host.request('account.authenticate', {username:'SecurityAcceptance', passphrase:next, mfa_code:totp(enrollment.secret)});
  assert.deepEqual(await host.request('account.identity'), identity);
  assert.equal((await host.request('account.security')).lock_on_blur, false);
  await update({kind:'focus_lock', enabled:true}, next, totp(enrollment.secret));
  await assert.rejects(update({kind:'disable_mfa'}, next));
  await update({kind:'disable_mfa'}, next, totp(enrollment.secret));
  await update({kind:'focus', windows_hello:false, pin:null}, next);
  const cancelled = await update({kind:'enable_mfa'}, next);
  await host.request('account.security_cancel');
  await assert.rejects(host.request('account.security_confirm', {code:totp(cancelled.secret)}));
  await host.request('account.lock');
  assert.equal((await host.request('account.authenticate', {username:'SecurityAcceptance', passphrase:next, mfa_code:null})).kind, 'authenticated');
  assert.deepEqual(await host.request('account.security'), {mfa_enabled:false, windows_hello:false, pin:false, lock_on_blur:true});
});

test('profile Security tab changes password, MFA and PIN through the production bridge', {timeout:120000}, async t => {
  const dataRoot = await testDirectory(t, 'security-browser-'), credentialService = 'pulchra-account-acceptance-' + randomUUID();
  const origin = process.env.PULCHRA_SECURITY_UI ?? 'http://127.0.0.1:4200';
  const bridge = createBridge({origin, dataRoot, credentialService, listenerPort:58862, signal:t.signal, binary:process.env.PULCHRA_ACCEPTANCE_HOST});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage({viewport:{width:1440, height:1000}}); page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname:'127.0.0.1', port:bridge.server.address().port, path:new URL(incoming.url()).pathname,
        method:incoming.method(), headers:{...incoming.headers(), host:new URL(origin).host}}, res => {
        const chunks=[]; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks)}));
      }); req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  try {
    await page.goto(origin);
    await page.getByLabel('Username', {exact:true}).fill('SecurityBrowser');
    const password = 'Browser security password 7!', next = 'Updated browser password 8!';
    await page.getByLabel('Password', {exact:true}).fill(password);
    await page.getByLabel('Repeat password', {exact:true}).fill(password);
    await page.getByRole('button', {name:'Continue', exact:true}).click();
    await page.getByRole('button', {name:'Continue', exact:true}).click();
    await page.getByRole('button', {name:'Create Account', exact:true}).click();
    await page.getByRole('heading', {name:'My Communities', exact:true}).waitFor();
    await page.getByRole('button', {name:'Create community', exact:true}).click();
    await page.getByLabel('Community name', {exact:true}).fill('Security browser community');
    await page.getByRole('button', {name:'Create community', exact:true}).click();
    await page.waitForURL('**/message-boards');
    await page.goto(origin + '/a/u/settings');
    await page.getByRole('link', {name:'Privacy', exact:true}).click();
    const privacyRow = page.locator('.permission-group').first();
    await privacyRow.waitFor();
    const privacyBounds = await privacyRow.boundingBox();
    const privacyType = await privacyRow.locator('h3').evaluate(element => {
      const style = getComputedStyle(element); return [style.fontSize, style.fontWeight];
    });
    await page.getByRole('link', {name:'Security', exact:true}).click();
    await page.getByRole('button', {name:'Change password', exact:true}).waitFor();
    const securityBounds = await page.locator('app-security-settings').boundingBox();
    assert.ok(Math.abs(securityBounds.x - privacyBounds.x) < 1, 'Security and Privacy share the left edge');
    assert.ok(Math.abs(securityBounds.width - privacyBounds.width) < 1, 'Security and Privacy share the full centered content width');
    const securityRow = page.locator('.security-row').first();
    assert.deepEqual(await securityRow.locator('h3').evaluate(element => {
      const style = getComputedStyle(element); return [style.fontSize, style.fontWeight];
    }), privacyType, 'Security uses the same heading typography as Privacy');
    const actionBounds = await securityRow.getByRole('button').boundingBox();
    assert.ok(Math.abs(actionBounds.x + actionBounds.width - securityBounds.x - securityBounds.width) < 1, 'Actions align with the right content edge');
    assert.equal(await securityRow.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:'test-results/security-layout-desktop.png', fullPage:true});
    await page.setViewportSize({width:390, height:844});
    await page.getByRole('button', {name:'Change password', exact:true}).waitFor();
    assert.equal(await page.locator('.settings-scroll').evaluate(element => element.scrollWidth <= element.clientWidth), true, 'Security fits the mobile content width');
    await page.screenshot({path:'test-results/security-layout-mobile.png', fullPage:true});
    await page.setViewportSize({width:1440, height:1000});
    await page.getByRole('button', {name:'Change password', exact:true}).click();
    await page.getByLabel('Current password', {exact:true}).fill(password);
    await page.getByRole('button', {name:'Verify and continue', exact:true}).click();
    await page.getByLabel('New password', {exact:true}).fill(next);
    await page.getByLabel('Repeat new password', {exact:true}).fill(next);
    await page.getByRole('button', {name:'Save security changes', exact:true}).click();
    await page.getByText('Security settings updated.', {exact:true}).waitFor();
    await page.getByRole('button', {name:'Set up MFA', exact:true}).click();
    await page.getByLabel('Current password', {exact:true}).fill(next);
    await page.getByRole('button', {name:'Verify and continue', exact:true}).click();
    await page.getByRole('button', {name:'Continue to authenticator setup', exact:true}).click();
    const secret = await page.getByLabel('Setup key', {exact:true}).inputValue();
    await page.getByLabel('Authenticator code', {exact:true}).fill(totp(secret));
    await page.getByRole('button', {name:'Verify and enable MFA', exact:true}).click();
    await page.getByText('Security settings updated.', {exact:true}).waitFor();
    await page.getByRole('button', {name:'Configure focus unlock', exact:true}).click();
    await page.getByLabel('Current password', {exact:true}).fill(next);
    await page.getByLabel('Current authentication code', {exact:true}).fill(totp(secret));
    await page.getByRole('button', {name:'Verify and continue', exact:true}).click();
    await page.getByLabel('Use a PIN to unlock when returning to the app').check();
    await page.getByLabel('Focus PIN', {exact:true}).fill('739281');
    await page.getByRole('button', {name:'Save security changes', exact:true}).click();
    await page.getByText('Security settings updated.', {exact:true}).waitFor();
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:'test-results/security-settings.png', fullPage:true});
    await page.getByRole('button', {name:'Open account menu', exact:true}).click();
    await page.getByRole('button', {name:'Log out', exact:true}).click();
    await page.getByLabel('Username', {exact:true}).fill('SecurityBrowser');
    await page.getByLabel('Password', {exact:true}).fill(next);
    await page.getByRole('button', {name:'Login', exact:true}).click();
    await page.getByLabel('Six-digit authentication code', {exact:true}).fill(totp(secret));
    await page.getByRole('button', {name:'Verify', exact:true}).click();
    await page.waitForURL('**/message-boards');
    await page.goto(origin + '/a/u/settings?tab=security');
    await page.getByLabel('Pulchra PIN', {exact:true}).fill('739281');
    await page.getByRole('button', {name:'Unlock', exact:true}).click();
    await page.getByRole('button', {name:'Disable MFA', exact:true}).click();
    await page.getByLabel('Current password', {exact:true}).fill(next);
    await page.getByLabel('Current authentication code', {exact:true}).fill(totp(secret));
    await page.getByRole('button', {name:'Verify and continue', exact:true}).click();
    await page.getByRole('button', {name:'Save security changes', exact:true}).click();
    await page.getByRole('button', {name:'Set up MFA', exact:true}).waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    await mkdir('test-results', {recursive:true});
    // Do not capture password fields or authenticator setup secrets in diagnostics.
    console.error('Security browser checkpoint:', page.url(), await page.locator('h1, h2, h3, [role=alert], #focus-lock-description').allTextContents(), errors);
    throw error;
  }
});
