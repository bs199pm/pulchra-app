import {lstat, realpath, rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const targets = [];
// Fixed artifact directories only. Live account data and test fixtures are not
// artifacts; test-workspace.mjs owns each acceptance run's disposable account.
for (const name of ['tmp', '.tmp', 'test-results']) {
  const target = path.join(root, name);
  const info = await lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) continue;
  if (path.dirname(target) !== root || info.isSymbolicLink() || await realpath(target) !== target) {
    throw new Error(`Refusing to clean redirected artifacts: ${name}`);
  }
  targets.push(target);
}
// Validate every target before deleting any of them.
for (const target of targets) {
  await rm(target, {recursive: true, force: true, maxRetries: 5, retryDelay: 250});
  console.log(`Removed ${path.basename(target)}`);
}
