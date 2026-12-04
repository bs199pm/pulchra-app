import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {request} from 'node:http';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run the Angular dev server on 4307 first. Only assets are proxied from it;
// all account/preview/admission operations use the real HTTPS bridge and host.
test('compact HTTPS link survives sign-up, previews without admission, cancels, and joins after approval', {timeout:240000}, async t => {
  assert.ok(process.env.PULCHRA_TEST_HOST, 'Select the freshly built host binary');
  const directory=await testDirectory(t,'compact-links-');
  const tlsDirectory=path.join(directory,'tls');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const setup=path.resolve('installer/setup.ps1');
  await mkdir('test-results',{recursive:true});
  const certificate=action=>execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',setup,
    '-Action',action,'-StateDirectory',tlsDirectory,'-TestOnly'],{windowsHide:true,stdio:'pipe',timeout:90000,
    env:{...process.env,PULCHRA_SETUP_PROGRESS_FILE:path.resolve('test-results/compact-certificate-progress.txt')}});
  let owner,bridge,browser,certInstalled=false;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());await attempt(()=>owner?.stop());
    for(const server of [bridge?.server,bridge?.browserServer]) if(server?.listening) {
      server.closeAllConnections();await attempt(()=>new Promise(resolve=>server.close(resolve)));
    }
    if(certInstalled)await attempt(()=>certificate('Remove'));
    for(const namespace of [service,service+'-peer'])await attempt(()=>cleanupCredentials(namespace));
  });
  certInstalled=true;certificate('Install');
  if(process.env.PULCHRA_JOIN_CHECKPOINT==='certificate')return;
  const tls=JSON.parse((await readFile(path.join(tlsDirectory,'tls.json'),'utf8')).replace(/^\uFEFF/,''));
  const browserConfig={origin:'https://pulchra.mors',tls:{pfx:await readFile(path.join(tlsDirectory,'server.pfx')),passphrase:tls.password}};
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  owner=await startAccountHost({consent:true},{binary:process.env.PULCHRA_TEST_HOST,dataRoot:path.join(directory,'owner'),
    credentialService:service,listenerPort:58971,signal:t.signal,log:()=>{}});
  await owner.request('account.enroll',{username:'CompactIssuer',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await owner.request('community.create',{display_name:'Compact Link Community',description:'Preview before joining',visibility:'private'});
  await owner.request('network.start');
  const session=await owner.connectCommunity();
  const create=()=>session.client.community.invites({kind:'create',use_limit:1,expires_at_unix_ms:Date.now()+3600000,approval_mode:'approval_required'});
  const created=await create();const invite=created.items[0];
  assert.match(invite.invite_uri,/^https:\/\/pulchra\.mors\/join\/[A-Za-z0-9_-]+$/);
  const code=invite.invite_uri.split('/').at(-1),bytes=Buffer.from(code,'base64url');
  assert.equal((bytes.length-40)%38,0);assert.ok(bytes.length>=78);
  bridge=createBridge({origin:null,browser:browserConfig,binary:process.env.PULCHRA_TEST_HOST,
    dataRoot:path.join(directory,'recipient'),credentialService:service+'-peer',listenerPort:58972,signal:t.signal});
  const [handler]=bridge.browserServer.listeners('request');bridge.browserServer.removeListener('request',handler);
  bridge.browserServer.on('request',(req,res)=>{
    if(req.url.startsWith('/api/')) {void handler(req,res);return;}
    const proxy=request({hostname:'127.0.0.1',port:4307,path:req.url,method:req.method,
      headers:{...req.headers,host:'127.0.0.1:4307'}},incoming=>{
      res.writeHead(incoming.statusCode,{...incoming.headers,'Referrer-Policy':'no-referrer'});incoming.pipe(res);
    });proxy.on('error',error=>{res.writeHead(502);res.end(error.message);});req.pipe(proxy);
  });
  // A separate loopback address tests the literal sharing URL without touching
  // the user's existing 127.0.0.1:443 listener or system hosts configuration.
  const port=443;
  await new Promise((resolve,reject)=>{
    bridge.browserServer.once('error',reject);bridge.browserServer.listen(port,'127.0.0.2',resolve);
  });
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--host-resolver-rules=MAP pulchra.mors 127.0.0.2','--no-proxy-server']});
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const openLink=()=>page.goto(invite.invite_uri);
  try {
    await openLink();assert.equal(await page.evaluate(()=>isSecureContext),true);
    await page.getByLabel('Username',{exact:true}).fill('CompactRecipient');
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByLabel('Repeat password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'Compact Link Community',exact:true}).waitFor();
    const recipient=await bridge.open();
    assert.deepEqual(await recipient.request('community.list'),[]);
    assert.equal((await session.client.community.joins({kind:'list'})).rows.length,0);
    assert.equal((await session.client.community.invites({kind:'list'})).items.find(v=>v.invite_id===invite.invite_id).use_count,0);
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.waitForURL('**/community-hub');assert.deepEqual(await recipient.request('community.list'),[]);
    await openLink();
    await page.getByRole('heading',{name:'Compact Link Community',exact:true}).waitFor();
    await page.getByRole('button',{name:'Request to join',exact:true}).click();
    let row;
    for(let i=0;i<80&&!row;i++) {
      row=(await session.client.community.joins({kind:'list'})).rows.find(v=>v.username==='CompactRecipient'&&v.decision===null);
      if(!row)await delay(250);
    }
    assert.ok(row,'Request reaches the community');
    await session.client.community.joins({kind:'review',host_device:row.host_device,request_id:row.request_id,
      identity_id:row.identity_id,device_id:row.device_id,approve:true});
    await page.getByRole('button',{name:'Open Compact Link Community',exact:true}).waitFor({timeout:60000});
    const communities=await recipient.request('community.list');assert.equal(communities.length,1);
    assert.deepEqual(errors,[]);
    // The removed format cannot start another preview through the real host.
    await assert.rejects(recipient.request('setup.inspect',{invite_uri:'pulchra://join/'+code}));
    await mkdir('test-results',{recursive:true});
    await writeFile('test-results/compact-join-links.json',JSON.stringify({trustedHttps:true,port,codeCharacters:code.length,
      routes:(bytes.length-40)/38,previewBeforeMembership:true,cancelWithoutConsumption:true,approvalAndMembership:true,
      oldSchemeRejected:true,completedAt:new Date().toISOString()},null,2));
    t.diagnostic(`Verified trusted HTTPS:${port}, preview, cancel, approval, membership and old-scheme rejection.`);
  } catch(error) {
    t.diagnostic((await page.locator('body').innerText()).slice(0,4000));throw error;
  }
});
