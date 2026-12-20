import path from 'node:path';
import {mkdtemp,readFile,realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);

export function relaunchMacBundle(app,bundle) {
  // A direct relaunch inherits the previous process's macOS network privacy identity.
  app.relaunch({execPath:'/usr/bin/open', args:[bundle]});
}

// Gatekeeper may run a read-only copy. Only replace a matching installation
// in one of the two locations supported by Pulchra Setup.
export async function macUpdateTarget(running, directories=[path.join(homedir(),'Applications'),'/Applications']) {
  if(!running.endsWith('.app') || await realpath(running)!==running)throw Error('Unexpected installed app location');
  if(!running.split(path.sep).includes('AppTranslocation'))return running;

  const manifest=bundle=>readFile(path.join(bundle,'Contents/_CodeSignature/CodeResources'));
  const plist=bundle=>readFile(path.join(bundle,'Contents/Info.plist'));
  const [seal,info]=await Promise.all([manifest(running),plist(running)]);
  const matches=[];
  for(const directory of directories){
    const candidate=path.join(directory,'Pulchra Desktop.app');
    try{
      if(await realpath(candidate)===candidate && info.equals(await plist(candidate)) && seal.equals(await manifest(candidate)))
        matches.push(candidate);
    }catch(error){if(error.code!=='ENOENT')throw error;}
  }
  if(matches.length!==1)throw Object.assign(Error('Cannot identify a unique installed Pulchra Desktop bundle.'),{code:'MAC_INSTALL_LOCATION'});
  return matches[0];
}

// The verified ZIP is expanded on the installed bundle's volume. renamex_np
// exchanges both directories atomically, including when the app is running.
export async function replaceMacBundle(archive,release,executable) {
  const running=path.resolve(path.dirname(executable),'../..');
  const current=await macUpdateTarget(running);
  if(current!==running)await exec('/usr/bin/codesign',['--verify','--deep','--strict',current]);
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
    await exec(path.join(running,'Contents/Resources/swap-bundles'),[current,next]);
    return current;
  } finally {
    // Native removal treats app.asar as a regular file.
    await exec('/bin/rm',['-rf',temporary]);
  }
}
