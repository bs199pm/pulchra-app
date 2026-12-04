import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('a populated community completes approved admissions within five seconds', {timeout: 240000}, async t => {
  assert.ok(process.env.PULCHRA_STARTUP_REUSE, 'A completed disposable startup fixture is required');
  const root = path.resolve(process.env.PULCHRA_STARTUP_REUSE);
  assert.equal(path.dirname(root), path.resolve('.acceptance-data'));
  const saved = JSON.parse(await readFile(path.join(root, 'startup-fixture.json'), 'utf8'));
  assert.equal(saved.ready, true);
  const binary = process.env.PULCHRA_STARTUP_HOST;
  let owner, peer, service, watcher;
  const trials = [];
  const stages = [];
  const log = (message, options) => {
    if (message.includes('admission processor stage')) {
      stages.push({atUnixMs: Date.now(), message});
      console.log(`${Date.now()} ${message}`);
    } else if (options?.level === 'error') console.error(`${Date.now()} ${message}`);
  };
  onCleanup(t, async attempt => {
    watcher?.abort();
    await attempt(async () => {
      await mkdir('test-results', {recursive: true});
      await writeFile(`test-results/admission-latency-${Date.now()}.json`, JSON.stringify({trials, stages}, null, 2));
    });
    await attempt(() => peer?.stop());
    await attempt(() => owner?.stop());
    if (service) await attempt(() => cleanupCredentials(service));
  });
  owner = await startAccountHost({consent: true}, {dataRoot: path.join(root, 'account'),
    credentialService: saved.credentialService, listenerPort: 58845, binary, signal: t.signal, log});
  await owner.request('account.authenticate', {username: 'StartupAcceptance', passphrase: saved.passphrase, mfa_code: null});
  await owner.request('core.handshake', SDK_BINDING);
  await owner.request('core.command', {correlation_id: 'correlation_admission-unlock', idempotency_key: 'idempotency_admission-unlock',
    command: {kind: 'begin_unlock', args: {method: 'operating_system'}}});
  await owner.request('network.start');
  for (let trial = 1; trial <= 3; trial++) {
    const session = await owner.connectCommunity();
    const membersBefore = await session.client.community.getMemberCount();
    assert.ok(membersBefore >= 50);
    const listInvites = async () => {
      const rows = []; let cursor;
      do {
        const page = await session.client.community.invites({kind: 'list', ...(cursor ? {cursor} : {})});
        rows.push(...page.items); cursor = page.next;
      } while (cursor);
      return rows;
    };
    const previousInvites = new Set((await listInvites()).map(row => row.invite_id));
    await session.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'});
    const created = (await listInvites()).filter(row => !previousInvites.has(row.invite_id));
    assert.equal(created.length, 1);
    const [invite] = created;
    assert.equal(invite.use_count, 0);
    console.log(`Admission trial ${trial}: invite created for ${membersBefore} existing members`);
    service = `pulchra-account-acceptance-${randomUUID()}`;
    const username = `LatencyMember${randomBytes(4).toString('hex')}`;
    peer = await startAccountHost({consent: true}, {dataRoot: path.join(root, username), credentialService: service,
      listenerPort: 59200 + trial, binary, signal: t.signal, log});
    await peer.request('account.enroll', {username, passphrase: `Acceptance!7${randomBytes(24).toString('hex')}`,
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    await peer.request('setup.inspect', {invite_uri: invite.invite_uri});
    watcher = new AbortController();
    const ownerChanges = owner.changes({signal: AbortSignal.any([watcher.signal, t.signal, AbortSignal.timeout(120000)])});
    await ownerChanges.next();
    await peer.request('setup.confirm');
    console.log(`Admission trial ${trial}: request submitted`);
    let pending;
    while (!pending) {
      let cursor;
      do {
        const page = await session.client.community.joins({kind: 'list', ...(cursor ? {cursor} : {})});
        const row = page.rows.find(row => row.username === username);
        if (row) { pending = row; break; }
        cursor = page.next_cursor;
      } while (cursor);
      if (!pending) assert.equal((await ownerChanges.next()).done, false, 'Owner event stream ended');
    }
    watcher.abort();
    watcher = new AbortController();
    const changes = peer.changes({signal: AbortSignal.any([watcher.signal, t.signal, AbortSignal.timeout(120000)])});
    await changes.next();
    const completed = (async () => {
      for await (const event of changes) if (event.topics & 16) return;
      assert.fail('Admission notification stream ended');
    })();
    completed.catch(() => {});
    const started = performance.now();
    const measurement = {trial, membersBefore, approvalUnixMs: Date.now()};
    trials.push(measurement);
    console.log(`Admission trial ${trial}: approving request`);
    await session.client.community.joins({kind: 'review', host_device: pending.host_device, request_id: pending.request_id,
      identity_id: pending.identity_id, device_id: pending.device_id, approve: true});
    measurement.reviewMs = Math.round(performance.now() - started);
    await completed;
    measurement.notifiedMs = Math.round(performance.now() - started);
    assert.equal((await peer.request('setup.poll')).phase, 'complete');
    watcher.abort(); watcher = undefined;
    const readyMs = Math.round(performance.now() - started);
    measurement.readyMs = readyMs;
    t.diagnostic(`Trial ${trial}, ${membersBefore} existing members: approval to installed membership ${readyMs} ms`);
    session.stop();
    await peer.stop(); peer = undefined;
    await cleanupCredentials(service); service = undefined;
    assert.ok(readyMs < 5000, `Admission took ${readyMs} ms`);
  }
});
