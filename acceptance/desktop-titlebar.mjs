import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {_electron as electron} from 'playwright-core';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {launchBackground} from './background-fixture.mjs';

// Exercise the packaged account screen with the current source's plain CSS
// drag-region rules, without rebuilding Angular or touching a live account.
test('signed-out desktop titlebar has a native drag region and excludes window controls', {timeout:30000}, async t => {
  const directory = await testDirectory(t, 'titlebar-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const executablePath = process.env.PULCHRA_DESKTOP_EXECUTABLE
    ?? path.join(process.env.LOCALAPPDATA, 'Programs/Pulchra Desktop/Pulchra Desktop.exe');
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT:path.join(directory, 'account'),
    PULCHRA_DESKTOP_CREDENTIAL_SERVICE:service, PULCHRA_DESKTOP_LISTENER_PORT:'58910'};
  delete env.ELECTRON_RUN_AS_NODE;
  let desktop, background;
  onCleanup(t, async attempt => {
    await attempt(() => desktop?.close());
    await attempt(() => background?.close());
    await attempt(() => cleanupCredentials(service));
  });
  background = await launchBackground({executablePath, env});
  desktop = await electron.launch({executablePath, env});
  const page = await desktop.firstWindow();
  await page.locator('.account-titlebar').waitFor();
  const styles = await readFile('src/styles.scss', 'utf8');
  const dragRules = styles.match(/^\[(?:data-tauri|data-sdk)-drag-region\][^{}]*\{[^{}]*-webkit-app-region:[^{}]*\}/gm);
  assert.ok(dragRules?.length, 'The production stylesheet must define native drag regions.');
  await desktop.evaluate(({BrowserWindow}, css) => BrowserWindow.getAllWindows()[0].webContents.insertCSS(css), dragRules.join('\n'));
  assert.equal(await page.locator('.account-titlebar').evaluate(el => getComputedStyle(el).getPropertyValue('-webkit-app-region')), 'drag');
  const buttons = await page.locator('.account-titlebar button').all();
  assert.equal(buttons.length, 3);
  for(const button of buttons) {
    assert.equal(await button.evaluate(el => getComputedStyle(el).getPropertyValue('-webkit-app-region')), 'no-drag');
  }
});
