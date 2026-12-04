import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('one native resume returns ready state and cannot bypass focus verification or logout', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'session-resume-');
  const credentialService = 'pulchra-account-acceptance-' + randomUUID();
  let host;
  onCleanup(t, async attempt => {
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58948,
    signal:t.signal, ...(process.env.PULCHRA_ACCEPTANCE_HOST ? {binary:process.env.PULCHRA_ACCEPTANCE_HOST} : {})});
  const resume = (mode = 'authenticated', pin = null) => host.request('session.resume', {mode, pin});
  assert.equal((await resume()).kind, 'sign_in_required');
  const passphrase = 'Resume acceptance password 7!';
  await host.request('account.enroll', {username:'ResumeAcceptance', passphrase,
    enable_mfa:false, enable_windows_hello:false, focus_pin:'739281'});
  assert.deepEqual(await resume(), {kind:'ready', api_info:null, node:null});
  await host.request('community.create', {display_name:'Resume acceptance community'});
  const ready = await resume();
  assert.equal(ready.kind, 'ready');
  assert.equal(ready.api_info.lock_status.phase, 'unlocked');
  assert.ok(Array.isArray(ready.node.rows));
  await host.request('account.focus_policy');
  assert.equal((await resume()).kind, 'sign_in_required', 'authenticated mode cannot bypass an armed focus challenge');
  assert.equal((await resume('focus')).kind, 'pin_required');
  assert.equal((await resume('focus', '000000')).kind, 'rejected');
  assert.equal((await resume('focus', '739281')).api_info.lock_status.phase, 'unlocked');
  await host.request('account.lock');
  assert.equal((await resume('focus', '739281')).kind, 'sign_in_required');
  assert.equal((await resume()).kind, 'sign_in_required');
  await host.request('account.authenticate', {username:'ResumeAcceptance', passphrase, mfa_code:null});
  assert.equal((await resume()).api_info.lock_status.phase, 'unlocked', 'fresh sign-in opens the locked Core without renderer polling');
  await host.request('account.lock');
  await host.request('account.authenticate', {username:'ResumeAcceptance', passphrase, mfa_code:null});
  assert.equal((await resume()).api_info.lock_status.phase, 'unlocked', 'a later unlock does not reuse an old operation receipt');
  const firstIdentity = await host.request('account.identity');
  await host.request('account.add');
  await host.request('account.enroll', {username:'ResumeSecond', passphrase,
    enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Second resume community'});
  assert.equal((await resume()).api_info.lock_status.phase, 'unlocked');
  assert.notDeepEqual(await host.request('account.identity'), firstIdentity);
  await host.request('account.lock');
  await host.request('account.authenticate', {username:'ResumeAcceptance', passphrase, mfa_code:null});
  assert.equal((await resume()).api_info.lock_status.phase, 'unlocked');
  assert.deepEqual(await host.request('account.identity'), firstIdentity);
  if (process.env.PULCHRA_ACCEPTANCE_SESSION_TIMEOUT_MS) {
    await host.request('account.focus_policy');
    await delay(Number(process.env.PULCHRA_ACCEPTANCE_SESSION_TIMEOUT_MS) + 250);
    assert.equal((await resume('focus', '739281')).kind, 'sign_in_required', 'expired account requires full authentication');
    await host.request('account.authenticate', {username:'ResumeAcceptance', passphrase, mfa_code:null});
    assert.equal((await resume()).api_info.lock_status.phase, 'unlocked');
  }
});
