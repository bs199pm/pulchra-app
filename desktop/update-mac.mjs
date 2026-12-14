import path from 'node:path';
import {mkdtemp,realpath} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);

export function relaunchMacBundle(app) {
  // A direct relaunch inherits the previous process's macOS network privacy identity.
  const bundle = path.resolve(path.dirname(process.execPath), '../..');
  app.relaunch({execPath:'/usr/bin/open', args:[bundle]});
}

// The verified ZIP is expanded on the installed bundle's volume. renamex_np
// exchanges both directories atomically, including when the app is running.
export async function replaceMacBundle(archive,release,executable) {
  const current=path.resolve(path.dirname(executable),'../..');
  if(!current.endsWith('.app') || await realpath(current)!==current)throw Error('Unexpected installed app location');
  const temporary=await mkdtemp(path.join(path.dirname(current),'.pulchra-update-'));
  try {
    await exec('/usr/bin/ditto',['-x','-k',archive,temporary]);
    const next=path.join(temporary,'Pulchra Desktop.app');
    const plist=path.join(next,'Contents/Info.plist');
    for(const [key,value] of Object.entries({CFBundleIdentifier:'org.pulchra.desktop',CFBundleShortVersionString:release.version})){
      const {stdout}=await exec('/usr/libexec/PlistBuddy',['-c','Print :'+key,plist]);
      if(stdout.trim()!==value)throw Error('Unexpected desktop update bundle');
    }
    await exec('/usr/bin/codesign',['--verify','--deep','--strict',next]);
    await exec(path.join(current,'Contents/Resources/swap-bundles'),[current,next]);
  } finally {
    // Native removal treats app.asar as a regular file.
    await exec('/bin/rm',['-rf',temporary]);
  }
}
