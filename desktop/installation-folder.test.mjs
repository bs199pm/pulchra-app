import test from 'node:test';
import assert from 'node:assert/strict';
import {installationFolder} from './setup/install.mjs';

test('opens the running installation, including custom folders, bundles and AppImages', () => {
  assert.equal(installationFolder('win32', 'D:\\My Apps\\Pulchra\\Pulchra.exe'), 'D:\\My Apps\\Pulchra');
  assert.equal(installationFolder('darwin', '/Applications/Pulchra Desktop.app/Contents/MacOS/Pulchra Desktop'), '/Applications');
  assert.equal(installationFolder('linux', '/tmp/.mount/app', '/opt/Apps/Pulchra.AppImage'), '/opt/Apps');
  assert.equal(installationFolder('linux', '/opt/Pulchra/pulchra'), '/opt/Pulchra');
});
