import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {_electron as electron} from 'playwright-core';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('Desktop permits main-frame call fullscreen and exits it', {timeout:30000},async t=>{
  const directory=await testDirectory(t,'call-fullscreen-');
  let desktop,server;
  onCleanup(t,async attempt=>{
    await attempt(()=>desktop?.close());await attempt(()=>server?.closeAllConnections());
    if(server?.listening)await attempt(()=>new Promise(resolve=>server.close(resolve)));
  });
  server=createServer((_req,res)=>res.end(`<!doctype html><article id="tile"><button id="full">Full screen</button><button id="exit">Exit fullscreen</button><iframe sandbox="allow-scripts" srcdoc="<input aria-label='Player search'>"></iframe></article><script>
    full.onclick=()=>tile.requestFullscreen().catch(e=>window.failure=e.message);
    exit.onclick=()=>document.exitFullscreen();
  </script>`));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const main=path.join(directory,'main.cjs');
  await writeFile(main,`const {app,BrowserWindow}=require('electron');
    app.setPath('userData',${JSON.stringify(directory)});
    app.whenReady().then(async()=>{
      const w=new BrowserWindow({show:false,frame:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
      global.permissionRequests=[];
      const install=w.webContents.session.setPermissionRequestHandler.bind(w.webContents.session);
      w.webContents.session.setPermissionRequestHandler=handler=>install((contents,permission,callback,details)=>handler(contents,permission,allowed=>{
        global.permissionRequests.push({permission,allowed,details});callback(allowed);
      },details));
      const {installDesktopPermissions}=await import(${JSON.stringify(new URL('../desktop/permissions.mjs',import.meta.url).href)});
      installDesktopPermissions(w,${JSON.stringify(origin)});
      await w.loadURL(${JSON.stringify(origin)});
    });`);
  const env={...process.env}; delete env.ELECTRON_RUN_AS_NODE;
  desktop=await electron.launch({executablePath:fileURLToPath(new URL('../node_modules/electron/dist/electron.exe',import.meta.url)),args:[main],env});
  const page=await desktop.firstWindow();
  const search=page.frameLocator('iframe').getByRole('textbox',{name:'Player search'});
  await search.fill('unfinished song search');
  await page.getByRole('button',{name:'Full screen',exact:true}).click();
  try {await page.waitForFunction(()=>document.fullscreenElement!==null||window.failure,{},{timeout:5000});}
  catch(error){t.diagnostic(JSON.stringify(await desktop.evaluate(()=>global.permissionRequests)));throw error;}
  assert.equal(await page.evaluate(()=>window.failure??null),null);
  assert.equal(await page.evaluate(()=>document.fullscreenElement?.id),'tile');
  assert.equal(await search.inputValue(),'unfinished song search');
  await search.fill('search while fullscreen');
  await page.getByRole('button',{name:'Exit fullscreen',exact:true}).click();
  await page.waitForFunction(()=>document.fullscreenElement===null);
  assert.equal(await search.inputValue(),'search while fullscreen');
});
