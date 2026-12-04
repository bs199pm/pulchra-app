import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {request} from 'node:http';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run the Angular dev server on 4307 first. Only assets are proxied from it;
// all account/profile operations use the real HTTPS bridge and host.
test('compact profile link opens the normal profile without shared communities or following', {timeout:240000}, async t => {
  assert.ok(process.env.PULCHRA_TEST_HOST, 'Select the freshly built host binary');
  const directory=await testDirectory(t,'profile-links-');
  const tlsDirectory=path.join(directory,'tls');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  await mkdir('test-results',{recursive:true});
  const certificate=()=>execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
    $rsa=[Security.Cryptography.RSA]::Create(2048)
    $request=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=pulchra.mors',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $cert=$request.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-1),[DateTimeOffset]::Now.AddDays(1))
    try { [IO.File]::WriteAllBytes($env:PULCHRA_TEST_PFX,$cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,'test-only')) }
    finally { $cert.Dispose();$rsa.Dispose() }
  `],{windowsHide:true,stdio:'pipe',timeout:20000,env:{...process.env,PULCHRA_TEST_PFX:path.join(tlsDirectory,'server.pfx')}});
  let owner,bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());await attempt(()=>owner?.stop());
    for(const server of [bridge?.server,bridge?.browserServer]) if(server?.listening) {
      server.closeAllConnections();await attempt(()=>new Promise(resolve=>server.close(resolve)));
    }
    for(const namespace of [service,service+'-peer'])await attempt(()=>cleanupCredentials(namespace));
  });
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  owner=await startAccountHost({consent:true},{binary:process.env.PULCHRA_TEST_HOST,dataRoot:path.join(directory,'owner'),
    credentialService:service,listenerPort:58971,signal:t.signal,log:()=>{}});
  await owner.request('account.enroll',{username:'CompactIssuer',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  const social=(host,method,path,body=null,query={})=>host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query,body});
  const linked=await social(owner,'GET','/users/me/link');
  assert.equal(linked.status,200);
  const link=linked.body.link;
  assert.match(link,/^https:\/\/pulchra\.mors\/connect\/(?:[A-Za-z0-9_-]{94}|[A-Za-z0-9_-]{102})$/);
  const bytes=Buffer.from(link.split('/').at(-1),'base64url');
  assert.ok([70,76].includes(bytes.length));
  const userID=bytes.subarray(32,64).toString('hex');
  if(process.env.PULCHRA_PROFILE_CHECKPOINT==='generation')return;
  await mkdir(tlsDirectory,{recursive:true});certificate();
  const browserConfig={origin:'https://pulchra.mors',tls:{pfx:await readFile(path.join(tlsDirectory,'server.pfx')),passphrase:'test-only'}};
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
  const page=await browser.newPage({ignoreHTTPSErrors:true,permissions:['clipboard-read','clipboard-write']});page.setDefaultTimeout(20000);
  page.on('request', request=>{if(request.url().endsWith('/api/debug-error')) {const data=request.postDataJSON();if(['open_profile_link','copy_profile_link'].includes(data?.operation))t.diagnostic(JSON.stringify(data));}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const openLink=()=>page.goto(link);
  try {
    await openLink();assert.equal(await page.evaluate(()=>isSecureContext),true);
    await page.getByLabel('Username',{exact:true}).fill('CompactRecipient');
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByLabel('Repeat password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.waitForURL(`**/a/u/${userID}`,{timeout:8000});
    await page.getByRole('button',{name:'Follow',exact:true}).waitFor();
    const recipient=await bridge.open();
    assert.deepEqual(await recipient.request('community.list'),[]);
    assert.deepEqual(await owner.request('community.list'),[]);
    const profile=await social(recipient,'GET',`/users/${userID}`);
    assert.equal(profile.status,200);
    assert.equal(profile.body.profile.userID,userID);
    assert.deepEqual(errors,[]);
    await page.getByRole('button',{name:'Open account menu',exact:true}).click();
    await page.getByRole('link',{name:'View profile',exact:true}).click();
    await page.getByRole('button',{name:'Copy profile link',exact:true}).click();
    await page.getByText('Profile link copied. Keep Pulchra online so others can open it.',{exact:true}).waitFor({timeout:5000});
    const copied=await page.evaluate(()=>navigator.clipboard.readText());
    assert.match(copied,/^https:\/\/pulchra\.mors\/connect\/(?:[A-Za-z0-9_-]{94}|[A-Za-z0-9_-]{102})$/);
    const reverse=await social(owner,'POST','/users/connect',{link:copied});
    assert.equal(reverse.status,200,'The copied link reaches the sharing account');
    assert.notEqual(reverse.body.profile.userID,userID);
    // Both identities must still be authenticated, even with a valid reachable route.
    for(const offset of [0,32]) {
      const changed=Buffer.from(bytes);changed[offset]^=1;
      const rejected=await social(recipient,'POST','/users/connect',{link:'https://pulchra.mors/connect/'+changed.toString('base64url')});
      assert.ok(rejected.status>=400,'Wrong identity is rejected');
    }
    const legacy=await social(recipient,'POST','/users/connect',{link:'pulchra://profile/'+bytes.toString('base64url')});
    assert.ok(legacy.status>=400);
    await writeFile('test-results/compact-profile-links.json',JSON.stringify({https:true,testCertificateTrustException:true,codeCharacters:link.split('/').at(-1).length,copiedCodeCharacters:copied.split('/').at(-1).length,
      copyButtonAndReverseDiscovery:true,normalProfilePage:true,noSharedCommunity:true,noAutomaticFollow:true,wrongIdentitiesRejected:true,
      completedAt:new Date().toISOString()},null,2));
    t.diagnostic('Verified HTTPS profile navigation, no shared community, no automatic follow, and identity checks.');
  } catch(error) {
    const direct=await social(await bridge.open(),'POST','/users/connect',{link});
    t.diagnostic(`Direct profile fetch status: ${direct.status}; fields: ${JSON.stringify(Object.keys(direct.body?.profile??{}))}`);
    t.diagnostic((await page.locator('body').innerText()).slice(0,4000));throw error;
  }
});
