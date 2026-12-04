import test from 'node:test';
import assert from 'node:assert/strict';
import {centralHost} from '../../src/core/runtime/central-host.mjs';
import {desktopHost} from '../fixtures/central-unit-host.mjs';

test('desktop requires preload credentials, shares the local client and disconnects on page hide', async t => {
  globalThis.window = new EventTarget();
  try { assert.throws(centralHost, {code:'integration_missing'}); }
  finally { delete globalThis.window; }
  const host = await desktopHost(t, (_req, res) => res.writeHead(403).end());
  assert.equal(centralHost(), host);
  await assert.rejects(host.account.session(), {status:403});
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(host.signal.aborted, true);
});
