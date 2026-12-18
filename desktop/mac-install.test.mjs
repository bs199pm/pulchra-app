import test from 'node:test';
import assert from 'node:assert/strict';
import {sameMacHost} from './host-lifecycle.mjs';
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
