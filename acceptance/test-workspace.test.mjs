import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {testDirectory} from './test-workspace.mjs';

for (const scenario of ['success', 'setup-failure', 'cleanup-failure']) {
  test(`test runner removes its workspace after ${scenario}`, async t => {
    const root = await testDirectory(t, 'cleanup-regression-');
    const record = path.join(root, 'directory.txt');
    const progress = path.join(root, 'progress.txt');
    const fixture = path.join(root, 'fixture.mjs');
    await writeFile(fixture, `
      import test from 'node:test';
      import {writeFile, appendFile} from 'node:fs/promises';
      import {testDirectory, onCleanup} from ${JSON.stringify(new URL('./test-workspace.mjs', import.meta.url).href)};
      test('disposable account', async t => {
        const directory = await testDirectory(t, 'cleanup-child-');
        await writeFile(${JSON.stringify(record)}, directory);
        await writeFile(directory + '/account.db', 'disposable data');
        if (${JSON.stringify(scenario)} === 'setup-failure') throw new Error('Setup failed');
        onCleanup(t, async attempt => {
          await attempt(() => { if (${JSON.stringify(scenario)} === 'cleanup-failure') throw new Error('Shutdown failed'); });
          await attempt(() => appendFile(${JSON.stringify(progress)}, 'credentials attempted\\n'));
          await attempt(() => { if (${JSON.stringify(scenario)} === 'cleanup-failure') throw new Error('Credential removal failed'); });
          await attempt(() => appendFile(${JSON.stringify(progress)}, 'peer cleanup attempted\\n'));
        });
      });
    `);
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const result = await new Promise(resolve => {
      execFile(process.execPath, ['--test', fixture], {env, timeout: 15000, windowsHide: true},
        (error, stdout, stderr) => resolve({error, output: stdout + stderr}));
    });
    assert.equal(result.error?.code ?? 0, scenario === 'success' ? 0 : 1, result.output);
    await assert.rejects(access(await readFile(record, 'utf8')), {code: 'ENOENT'});
    if (scenario !== 'setup-failure') {
      assert.equal(await readFile(progress, 'utf8'), 'credentials attempted\npeer cleanup attempted\n');
    }
    if (scenario === 'cleanup-failure') assert.match(result.output, /Test cleanup failed/);
  });
}
