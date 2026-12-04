import test from 'node:test';
import assert from 'node:assert/strict';
import {streamCommandCatalog} from '../../src/core/runtime/command-catalog.mjs';

test('each composer catalog refresh reads once for a central scope; invalid or canceled scopes never read', async () => {
  const controller = new AbortController(), events = [];
  const refresh = scope => streamCommandCatalog(scope, controller.signal,
    () => events.push('changed'), () => events.push('unavailable'));
  const scope = 'scope_' + 'a'.repeat(52);
  await refresh(scope);
  await refresh(scope);
  await refresh('channel05_' + 'a'.repeat(64));
  controller.abort();
  await refresh(scope);
  assert.deepEqual(events, ['changed', 'changed', 'unavailable']);
});
