import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopHost} from '../fixtures/central-unit-host.mjs';

test('desktop account status uses authenticated host control and rejects a mismatched reply', async t => {
  let mismatch = false;
  const host = await desktopHost(t, async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/control');
    let body = '';
    for await (const chunk of req) body += chunk;
    const {id, method, params} = JSON.parse(body);
    assert.equal(method, 'account.status');
    assert.deepEqual(params, {});
    res.end(JSON.stringify({id:mismatch ? 'wrong' : id, result:{kind:'ready'}}));
  });
  assert.deepEqual(await host.account.status(), {kind:'ready'});
  mismatch = true;
  await assert.rejects(host.account.status(), {code:'invalid_response'});
});
