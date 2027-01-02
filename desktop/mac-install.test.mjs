import test from 'node:test';
import assert from 'node:assert/strict';
import {sameMacHost} from './host-lifecycle.mjs';
import path from 'node:path';
import {mkdir,writeFile,realpath,cp,readFile} from 'node:fs/promises';
import {testDirectory} from '../acceptance/test-workspace.mjs';
import {macUpdateTarget,relaunchMacBundle} from './update-mac.mjs';
import {firstLaunch,shortcuts} from './setup/install.mjs';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {symlink,unlink} from 'node:fs/promises';

test('Mac reinstall refreshes a managed shortcut and preserves unrelated links', async t=>{
  const dir=await testDirectory(t,'mac-shortcut-');
  const target=path.join(dir,'Pulchra Desktop.app'),desktop=path.join(dir,'Shortcut.app');
  const paths={mac:true,target,desktop};
  const other=path.join(dir,'Other.app');
  await mkdir(target);
  await mkdir(other);
  await symlink(other,desktop,'junction');
  await assert.rejects(shortcuts(paths,true,false),/different shortcut/i);
  assert.equal(await realpath(desktop),await realpath(other));
  await unlink(desktop);
  await symlink(target,desktop,'junction');
  await shortcuts(paths,true,false);
  assert.equal(await realpath(desktop),await realpath(target));
  await shortcuts(paths,false,false);
  await assert.rejects(realpath(desktop),{code:'ENOENT'});
});

const sh=process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'/bin/sh';
test('Mac setup retries only busy launches and keeps the exact installed path and arguments',
  {skip:!existsSync(sh)},async t=>{
    const directory=await testDirectory(t,'mac-launch-');
    const log=path.join(directory,'setup failure.log');
    const {relaunchInstalledMac}=await import('./setup/install.mjs');
    const target="/Users/Test User's Home/Applications/Pulchra Desktop.app";
    let launch;
    relaunchInstalledMac({getVersion:()=>'1.2.3',relaunch:options=>{launch=options;}},target,['--apply-setup','--open-browser'],log);
    assert.equal(launch.execPath,'/bin/sh');
    const [option,script,...args]=launch.args;
    const run=input=>spawnSync(sh,[option,`
      exec 3>&1
      test_open() {
        printf '%s\\n' "$@" >&3
        if read -r reason; then echo "$reason" >&2; return 1; fi
        return 0
      }
      `+script.replaceAll('/usr/bin/open','test_open').replaceAll('/bin/sleep','true').replaceAll('/usr/bin/osascript','echo'),
      ...args],{encoding:'utf8',input});
    const busy='Error Domain=NSOSStatusErrorDomain Code=-47\n';
    const recovered=run(busy);
    assert.equal(recovered.status,0,recovered.stderr);
    const call=[target,'--args','--apply-setup','--open-browser',''].join('\n');
    assert.equal(recovered.stdout,call.repeat(2));
    const persistent=run(busy.repeat(5));
    assert.equal(persistent.status,1);
    assert.equal(persistent.stdout.split(call).length-1,4);
    assert.match(persistent.stdout,/Eject the Pulchra Desktop installer disk/);
    const denied=run('Permission denied\n');
    assert.equal(denied.status,1);
    const saved=await readFile(log,'utf8');
    assert.match(saved,/Pulchra 1.2.3 macOS .*launch failed after 4 attempt/);
    assert.match(saved,/Permission denied/);
    assert.equal(denied.stdout.split(call).length-1,1);
    assert.ok(denied.stdout.includes('Open the installed app at '+target+'. Permission denied'));
  });

test('only the setup bundle launches the Mac installer, including under App Translocation', () => {
  for (const parent of ['/Volumes/Pulchra Desktop', '/private/var/folders/test/AppTranslocation/11111111-1111-1111-1111-111111111111/d']) {
    const setup = {mac:true, source:parent+'/Pulchra Setup.app'};
    const desktop = {mac:true, source:parent+'/Pulchra Desktop.app'};
    assert.equal(firstLaunch(setup, []), true);
    assert.equal(firstLaunch(desktop, []), false);
    assert.equal(firstLaunch(desktop, ['--apply-setup']), false);
    assert.equal(firstLaunch(desktop, ['--apply-setup','--open-browser']), false);
  }
});

test('Mac host reuse recognizes a changed translocation mount only for the bundled host', () => {
  const suffix='/Pulchra Desktop.app/Contents/Resources/host/pulchra-host-v2';
  const first='/private/var/folders/test/AppTranslocation/11111111-1111-1111-1111-111111111111/d'+suffix;
  const second=first.replaceAll('1','2');
  assert.equal(sameMacHost(first,second),true);
  assert.equal(sameMacHost(second,'/Applications'+suffix),true);
  assert.equal(sameMacHost('/Applications'+suffix,first),true);
  assert.equal(sameMacHost(first,'/Downloads'+suffix),false);
  assert.equal(sameMacHost(first,second.replace('Desktop.app','Setup.app')),false);
  assert.equal(sameMacHost(first,second+'.other'),false);
});

test('a translocated Mac update targets and reopens only the matching installed copy',async t=>{
  const root=await realpath(await testDirectory(t,'mac-update-'));
  const name='Pulchra Desktop.app';
  const running=path.join(root,'AppTranslocation','11111111-1111-1111-1111-111111111111','d',name);
  const directories=[path.join(root,'home','Applications'),path.join(root,'Applications')];
  const [user,system]=directories.map(folder=>path.join(folder,name));
  const target=()=>macUpdateTarget(running,directories);
  const seal=app=>path.join(app,'Contents/_CodeSignature/CodeResources');
  await mkdir(path.dirname(seal(running)),{recursive:true});
  await writeFile(seal(running),'release resources');
  await writeFile(path.join(running,'Contents/Info.plist'),'0.1.60');
  await assert.rejects(target(),{code:'MAC_INSTALL_LOCATION'});
  await cp(running,user,{recursive:true});
  assert.equal(await target(),user);
  assert.equal(await macUpdateTarget(user,directories),user);
  await cp(running,system,{recursive:true});
  await assert.rejects(target(),{code:'MAC_INSTALL_LOCATION'});
  await writeFile(seal(user),'other build');
  assert.equal(await target(),system);
  let launch;
  relaunchMacBundle({relaunch:options=>{launch=options;}},await target());
  assert.deepEqual(launch,{execPath:'/usr/bin/open',args:[system]});
  await writeFile(path.join(system,'Contents/Info.plist'),'0.1.63');
  await assert.rejects(target(),{code:'MAC_INSTALL_LOCATION'});
});
