import test from 'node:test';
import assert from 'node:assert/strict';
import {sameMacHost} from './host-lifecycle.mjs';
import path from 'node:path';
import {mkdir,writeFile,realpath,cp} from 'node:fs/promises';
import {testDirectory} from '../acceptance/test-workspace.mjs';
import {macUpdateTarget,relaunchMacBundle} from './update-mac.mjs';
import {firstLaunch} from './setup/install.mjs';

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
