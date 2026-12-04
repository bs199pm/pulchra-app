// WP-01.02: fail closed at the first unavailable production boundary.
// This preflight is not yet the complete two-device acceptance harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, stat, mkdir, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {probeCentralNetwork} from './central-network.mjs';

test('central migration: offline recipient after sender exit and server restart', {timeout: 180000}, async t => {
  const report = {
    startedAt: new Date().toISOString(),
    stage: 'artifact-preflight',
    result: 'FAIL',
    artifacts: [],
    topology: 'NOT ENFORCED — no processes may launch',
    remainingStages: [
      'enforce and probe client-to-client network denial',
      'start independent server and two disposable hosts',
      'enroll A/B through installed SDK and normal UI; authorize membership/keys',
      'stop B; send from A; assert central durable acceptance',
      'stop A; restart server with retained disposable data',
      'start B; assert one decrypted rendered message',
      'inspect server ciphertext and clean task-owned resources',
    ],
  };
  // Register before setup. testDirectory owns deletion even when preflight fails.
  await testDirectory(t, 'central-migration-');
  onCleanup(t, async attempt => {
    await attempt(async () => {
      const directory = new URL('../test-results/migration/', import.meta.url);
      await mkdir(directory, {recursive: true});
      await writeFile(new URL('target-scenario.json', directory), JSON.stringify(report, null, 2) + '\n');
    });
  });
  try {
    if (process.env.PULCHRA_ACCEPTANCE_NETWORK_PROBE === '1') {
      report.stage = 'network-probe';
      await probeCentralNetwork(t, report);
      report.topology = report.network.status;
    }
    report.stage = 'artifact-preflight';
    for (const [role, supplied] of [
      ['server', process.env.PULCHRA_CENTRAL_SERVER_BINARY],
      ['host', process.env.PULCHRA_DIRECT_HOST_BINARY],
    ]) {
      assert.ok(supplied, `${role} artifact missing: set ${role === 'server' ? 'PULCHRA_CENTRAL_SERVER_BINARY' : 'PULCHRA_DIRECT_HOST_BINARY'} to an independently built executable; no fixture or peer fallback is allowed`);
      const filename = path.resolve(supplied);
      assert.ok((await stat(filename)).isFile(), `${role} artifact is not a file`);
      const bytes = await readFile(filename);
      report.artifacts.push({role, path: filename, bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex')});
    }
    report.stage = 'network-isolation';
    assert.fail('Network isolation and remaining production stages are not implemented. Artifact presence does not pass WP-01.02 or central-delivery acceptance.');
  } catch (error) {
    report.failure = error.message;
    throw error;
  }
});
