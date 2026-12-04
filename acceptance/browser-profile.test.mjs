import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {access} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {prepareBrowserProfile} from '../scripts/browser-profile.mjs';

test('development accounts work within a session and leave no account or credentials after shutdown', {timeout: 60000}, async t => {
  const directory = await testDirectory(t, 'browser-profile-');
  let bridge;
  const profiles = [];
  const stop = async () => {
    await bridge?.stop();
    bridge?.server.closeAllConnections();
    if (bridge?.server.listening) await new Promise(resolve => bridge.server.close(resolve));
  };
  onCleanup(t, async attempt => {
    await attempt(stop);
    for (const profile of profiles) await attempt(() => profile.cleanup());
  });
  const open = async () => {
    const profile = await prepareBrowserProfile({directory});
    profiles.push(profile);
    bridge = createBridge({...profile, origin: null, listenerPort: 58941, signal: t.signal});
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    return profile;
  };
  const invoke = async (command, request = {}) => {
    const origin = `http://127.0.0.1:${bridge.server.address().port}`;
    const response = await fetch(`${origin}/api/invoke`, {
      method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json', 'X-Pulchra-UI': '1'},
      body: JSON.stringify({command, request}),
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.value;
  };
  const first = await open();
  assert.deepEqual(await invoke('account.status'), {kind: 'enrollment_required'});
  assert.deepEqual(await invoke('account.enroll', {
    username: 'TemporaryDev', passphrase: `Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null,
  }), {kind: 'configured'});
  await invoke('community.create', {display_name: 'Temporary community', description: '', visibility: 'private'});
  assert.equal((await invoke('community.list')).length, 1);
  await stop();
  await first.cleanup();
  await assert.rejects(access(path.dirname(first.dataRoot)), {code: 'ENOENT'});
  assert.ok(!execFileSync('cmdkey.exe', ['/list'], {encoding: 'utf8', windowsHide: true}).includes(first.credentialService));
  const second = await open();
  assert.notEqual(first.dataRoot, second.dataRoot);
  assert.notEqual(first.credentialService, second.credentialService);
  assert.deepEqual(await invoke('account.status'), {kind: 'enrollment_required'});
  await stop();
  await second.cleanup();
  await assert.rejects(access(path.dirname(second.dataRoot)), {code: 'ENOENT'});
});
