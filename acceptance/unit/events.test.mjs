import test from 'node:test';
import assert from 'node:assert/strict';
import {subscribeFrames} from '../../src/core/runtime/client.mjs';
import {desktopHost} from '../fixtures/central-unit-host.mjs';

test('desktop observes account state through the authenticated host stream', {timeout:5000}, async t => {
  const state = {generation:'ab'.repeat(16) + ':1', phase:'locked'};
  const closed = Promise.withResolvers();
  const routes = [];
  await desktopHost(t, (req, res) => {
    routes.push(req.url);
    if (req.url === '/v1/changes') {
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      res.write('data: ready\n\n');
      res.on('close', closed.resolve);
    } else res.end(JSON.stringify(state));
  });
  const next = Promise.withResolvers();
  const unsubscribe = subscribeFrames(next.resolve);
  try {
    assert.deepEqual(await next.promise, {event:'account-state', state});
    assert.deepEqual(routes, ['/v1/changes','/v1/account/session']);
  } finally { unsubscribe(); }
  await closed.promise;
});
