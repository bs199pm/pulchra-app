import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {centralServer} from './central-server-fixture.mjs';

test('central punishment template catalog requires an authenticated session', async t => {
  const path = process.env.PULCHRA_TEST_SERVER;
  assert.ok(path, 'Set PULCHRA_TEST_SERVER to the built server executable');
  const sha256 = createHash('sha256').update(await readFile(path)).digest('hex');
  const server = await centralServer(t, {path, sha256});
  const route = '/v1/scopes/scope_' + 'a'.repeat(52) + '/punishment-templates';
  const response = await fetch(server.origin + route);
  assert.equal(response.status, 401);
  assert.ok(process.env.PULCHRA_TEST_CLIENT);
  await promisify(execFile)(process.env.PULCHRA_TEST_CLIENT, ['--template-check', server.origin], {windowsHide:true,timeout:30000});
  t.diagnostic('Server SHA-256 ' + sha256);
});
