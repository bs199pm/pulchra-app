import {mkdir, mkdtemp, lstat, realpath, rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const base = path.resolve(process.env.PULCHRA_ACCEPTANCE_ROOT
  ?? fileURLToPath(new URL('../.acceptance-data/', import.meta.url)));
const scopes = new WeakMap();

function scope(t) {
  if (scopes.has(t)) return scopes.get(t);
  const state = {directories: [], callbacks: []};
  scopes.set(t, state);
  t.after(async () => {
    const errors = [];
    const attempt = async operation => {
      try { return await operation(); } catch (error) { errors.push(error); }
    };
    // Every shutdown and credential operation gets a chance to run. Report
    // failures after removing the disposable files, never silently ignore them.
    for (const callback of state.callbacks.toReversed()) await attempt(() => callback(attempt));
    for (const directory of state.directories) {
      await attempt(async () => {
        if (path.dirname(directory) !== path.resolve(base)
            || (await lstat(directory)).isSymbolicLink()
            || await realpath(directory) !== directory) {
          throw new Error('Refusing to clean a redirected test directory');
        }
        await rm(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 250});
      });
    }
    if (errors.length) throw new AggregateError(errors, 'Test cleanup failed', {cause: errors[0]});
  });
  return state;
}

export async function testDirectory(t, prefix) {
  if (!/^[a-z0-9-]+-$/.test(prefix)) throw new Error('Invalid test directory prefix');
  const state = scope(t);
  await mkdir(base, {recursive: true});
  if ((await lstat(base)).isSymbolicLink() || await realpath(base) !== path.resolve(base)) {
    throw new Error('Refusing a redirected acceptance-data directory');
  }
  const directory = await mkdtemp(path.join(base, prefix));
  state.directories.push(directory);
  return directory;
}

// Register resource shutdown before starting the resource. Each independent
// operation inside the callback must use attempt so later operations still run.
export function onCleanup(t, callback) {
  scope(t).callbacks.push(callback);
}
