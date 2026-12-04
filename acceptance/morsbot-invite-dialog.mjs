import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createRequire} from 'node:module';
import {_electron as electron} from 'playwright-core';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('visible Morsbot opens its invite dialog after loading',{timeout:30000},async t=>{
  const root=await testDirectory(t,'morsbot-dialog-');
  const require=createRequire(path.resolve('../morsbot/package.json'));
  let app;
  onCleanup(t,async attempt=>{await attempt(()=>app?.close());});
  const env={...process.env,MORSBOT_DESKTOP_DATA_ROOT:root};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({executablePath:require('electron'),args:[path.resolve('../morsbot/desktop/main.mjs')],
    env});
  const page=await app.firstWindow();page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',error=>errors.push(String(error)));
  await page.waitForLoadState('domcontentloaded');
  const handler=await page.locator('#add-community').evaluate(button=>typeof button.onclick);
  assert.equal(handler,'function',JSON.stringify(errors));
  await page.getByRole('button',{name:'Add community',exact:true}).click();
  await page.getByLabel('Community invite').fill('dialog-check');
  assert.equal(await page.getByLabel('Community invite').inputValue(),'dialog-check');
  assert.deepEqual(errors,[]);
});
