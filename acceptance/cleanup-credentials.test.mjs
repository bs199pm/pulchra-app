import assert from 'node:assert/strict';
import test from 'node:test';
import {cleanupCredentials} from './cleanup-credentials.mjs';

const service = 'pulchra-account-acceptance-00000000-0000-0000-0000-000000000000';

for (const failFirst of [false, true]) {
  test(`credential cleanup is scoped and attempts every target (failure=${failFirst})`, () => {
    const first = `first.${service}`, second = `second.${service}`;
    const unrelated = ['personal-account', `peer.${service}-peer`, `prefix.${service}-other`];
    const remaining = new Set([first, second, ...unrelated]);
    const attempted = [];
    const run = (command, args) => {
      assert.equal(command, 'cmdkey.exe');
      if (args[0] === '/list') return [...remaining].map(target => `  Target: ${target}`).join('\r\n');
      const target = args[0].slice('/delete:'.length);
      attempted.push(target);
      if (failFirst && target === first) throw new Error('Simulated credential deletion failure');
      remaining.delete(target);
      return '';
    };
    if (failFirst) assert.throws(() => cleanupCredentials(service, run), /Disposable credential cleanup failed/);
    else cleanupCredentials(service, run);
    assert.deepEqual(attempted, failFirst ? [first, second, first, first] : [first, second]);
    assert.deepEqual([...remaining], failFirst ? [first, ...unrelated] : unrelated);
  });
}

test('credential cleanup rejects a non-test namespace before invoking cmdkey', () => {
  assert.throws(() => cleanupCredentials('personal-account', () => assert.fail('Must not run')), /Only the disposable/);
});

test('credential cleanup removes a target that appears during verification', () => {
  const first = `first.${service}`, late = `late.${service}`;
  const remaining = new Set([first, 'personal-account']);
  let lists = 0;
  const deleted = [];
  cleanupCredentials(service, (_command, args) => {
    if (args[0] === '/list') {
      if (++lists === 2) remaining.add(late);
      return [...remaining].map(target => `Target: ${target}`).join('\n');
    }
    const target = args[0].slice('/delete:'.length);
    deleted.push(target);
    remaining.delete(target);
    return '';
  });
  assert.deepEqual(deleted, [first, late]);
  assert.deepEqual([...remaining], ['personal-account']);
});

test('credential cleanup succeeds after a transient deletion failure only when verified empty', () => {
  const target = `first.${service}`;
  let present = true, attempts = 0;
  cleanupCredentials(service, (_command, args) => {
    if (args[0] === '/list') return present ? `Target: ${target}` : '';
    if (++attempts === 1) throw new Error('Temporarily unavailable');
    present = false;
    return '';
  });
  assert.equal(attempts, 2);
  assert.equal(present, false);
});

test('credential cleanup does not accept successful deletion output when targets remain', () => {
  let attempts = 0;
  assert.throws(() => cleanupCredentials(service, (_command, args) => {
    if (args[0] === '/list') return `Target: retained.${service}`;
    attempts++;
    return 'Credential deleted successfully.';
  }), error => error instanceof AggregateError && error.errors.some(cause => /3 cleanup passes/.test(cause.message)));
  assert.equal(attempts, 3);
});
