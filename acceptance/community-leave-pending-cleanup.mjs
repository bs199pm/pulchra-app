import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {createServer, request} from 'node:http';
import {writeFile, access, mkdir} from 'node:fs/promises';
import {randomUUID, randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('accepted leave stays out of the hub and sidebar while Windows cleanup is pending', {timeout:120000, skip:process.platform !== 'win32'}, async t => {
  const dataRoot=await testDirectory(t,'leave-pending-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const options={dataRoot,credentialService,listenerPort:59720,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal};
  const bridge=createBridge(options);
  const proxy=createServer((req,res)=>{
    const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{
      res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
    });
    upstream.on('error',()=>res.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
  });
  let browser,page,holder,reopened;
  const release=async()=>{
    if(holder && holder.exitCode===null) {const closed=once(holder,'exit');holder.stdin.end('\n');await closed;}
  };
  onCleanup(t,async attempt=>{
    await attempt(()=>mkdir('test-results',{recursive:true}));
    await attempt(()=>page?.screenshot({path:'test-results/community-leave-pending.png',fullPage:true}));
    await attempt(()=>browser?.close());
    await attempt(release);
    await attempt(()=>proxy.closeAllConnections());
    if(proxy.listening) await attempt(()=>new Promise(resolve=>proxy.close(resolve)));
    await attempt(()=>bridge.stop());
    bridge.server.closeAllConnections();
    if(bridge.server.listening) await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>reopened?.stop());
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const account=await bridge.open();
  const auth={username:'LeavingOwner',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,mfa_code:null};
  await account.request('account.enroll',{...auth,mfa_code:undefined,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await account.request('community.create',{display_name:'Community to leave'});
  const community=(await account.request('community.list'))[0];
  const heldFile=path.join(dataRoot,'native/Pulchra/communities',community.community_id,'held-cleanup-fixture');
  await writeFile(heldFile,'disposable cleanup fixture');
  holder=spawn('powershell.exe',['-NoProfile','-Command',
    '$held = [System.IO.File]::Open($env:PULCHRA_TEST_LOCK_PATH, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None); [Console]::Out.WriteLine("held"); [Console]::Out.Flush(); [Console]::ReadLine() | Out-Null; $held.Dispose()'],
    {windowsHide:true,env:{...process.env,PULCHRA_TEST_LOCK_PATH:heldFile},stdio:['pipe','pipe','pipe']});
  const [ready]=await once(holder.stdout,'data',{signal:AbortSignal.timeout(10000)});
  assert.match(ready.toString(),/held/);
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage();page.setDefaultTimeout(20000);
  const origin=`http://127.0.0.1:${proxy.address().port}`;
  await page.goto(origin+'/message-boards');
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Leave community',exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Leave community',exact:true}).click();
  await page.locator('#my-communities-title').waitFor();
  await page.waitForFunction(()=>document.querySelector('.community-list-controls button')?.disabled===false);
  assert.deepEqual(await account.request('community.list'),[]);
  assert.equal(await page.getByText(/Unavailable community/i).count(),0);
  assert.equal(await page.getByText('That community action could not be completed. Please try again.',{exact:true}).count(),0);
  await access(heldFile);
  await page.reload();await page.locator('#my-communities-title').waitFor();
  assert.equal(await page.getByRole('list',{name:'My Communities',exact:true}).count(),0);
  assert.equal(await page.getByText(/Unavailable community/i).count(),0);
  t.diagnostic('Leave succeeded and stayed absent after reload while the file remained locked.');
  await release();await browser.close();browser=undefined;page=undefined;
  await bridge.stop();
  reopened=await startAccountHost({consent:true},options);
  await reopened.request('account.authenticate',auth);
  assert.deepEqual(await reopened.request('community.list'),[]);
  await assert.rejects(access(heldFile));
  t.diagnostic('Restart completed deferred file cleanup without restoring the community.');
});
