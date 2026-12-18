import {execFile} from 'node:child_process';
import {createRequire} from 'node:module';
import path from 'node:path';
import {promisify} from 'node:util';
import {build} from 'electron-builder';

const require = createRequire(import.meta.url);
const builderUtil = createRequire(require.resolve('app-builder-lib'))('builder-util');
const run = promisify(execFile);

// electron-builder 26.15.3 gives every piped command four minutes. Our
// per-file NSIS script can take longer. Keep the builder's output checks.
export async function buildDesktop(options) {
  const original = builderUtil.spawnAndWriteWithOutput;
  builderUtil.spawnAndWriteWithOutput = async (command, args, script, settings) => {
    if (path.basename(command).toLowerCase() !== 'makensis.exe') {
      return original(command, args, script, settings);
    }
    const started = Date.now();
    console.log('Compiling Windows installer with NSIS (20 minute limit)...');
    const result = run(command, args, {...settings, windowsHide:true, timeout:20*60_000, maxBuffer:32*1024*1024});
    result.child.stdin.on('error', error => {
      // An early compiler exit closes stdin. Preserve its stderr and exit code.
      if (error.code !== 'EPIPE') result.child.kill();
    });
    result.child.stdin.end(script);
    const output = await result;
    console.log(`NSIS finished in ${Math.round((Date.now()-started)/1000)}s.`);
    return output;
  };
  try {
    return await build(options);
  } finally {
    builderUtil.spawnAndWriteWithOutput = original;
  }
}
