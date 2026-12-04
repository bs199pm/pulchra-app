import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp, realpath, lstat, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

// Development sessions never open the installed desktop or an older dev account.
export async function prepareBrowserProfile({directory = tmpdir()} = {}) {
  const parent = await realpath(directory);
  const root = await mkdtemp(path.join(parent, 'pulchra-browser-dev-'));
  const credentialService = `pulchra-browser-dev-${randomUUID()}`;
  return {
    dataRoot: path.join(root, 'account'),
    credentialService,
    async cleanup() {
      if (process.platform === 'win32') {
        const options = {encoding: 'utf8', windowsHide: true, timeout: 15000};
        const targets = () => execFileSync('cmdkey.exe', ['/list'], options).split(/\r?\n/)
          .map(line => /^\s*Target:\s*(.+)$/.exec(line)?.[1].trim())
          .filter(target => target?.endsWith(`.${credentialService}`));
        for (const target of targets()) execFileSync('cmdkey.exe', [`/delete:${target}`], options);
        if (targets().length) throw new Error('Temporary development credentials remain.');
      }
      const info = await lstat(root).catch(error => {if (error.code !== 'ENOENT') throw error;});
      if (!info) return;
      if (path.dirname(root) !== parent || !path.basename(root).startsWith('pulchra-browser-dev-')
          || info.isSymbolicLink() || await realpath(root) !== root) {
        throw new Error('Refusing to clean a redirected development profile.');
      }
      await rm(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
    },
  };
}
