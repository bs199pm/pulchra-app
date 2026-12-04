import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

for (const existingCommunity of [false, true]) {
test(`invite inspection retains the hub and Cancel returns before cleanup (${existingCommunity ? 'existing community' : 'new account'})`, {timeout:120000}, async t=>{
  const root=await testDirectory(t,'invite-feedback-');
  const hosts=[],services=[];let bridge,proxy,browser;
  let releaseInspection,releaseCancellation;
  const inspecting=new Promise(resolve=>{releaseInspection=resolve;});
  const cancelling=new Promise(resolve=>{releaseCancellation=resolve;});
  let inspectionStarted=false,cancellationStarted=false;
  onCleanup(t,async attempt=>{
    releaseInspection();releaseCancellation();
    await attempt(()=>browser?.close());
    if(proxy){proxy.closeAllConnections();await attempt(()=>new Promise(resolve=>proxy.close(resolve)));}
    if(bridge){bridge.server.closeAllConnections();await attempt(()=>bridge.stop());await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}
    for(const host of hosts)await attempt(()=>host.stop());
    for(const service of services)await attempt(()=>cleanupCredentials(service));
  });
  async function account(name,port){
    const credentialService='pulchra-account-acceptance-'+randomUUID();services.push(credentialService);
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService,listenerPort:port,signal:t.signal,log:()=>{}});hosts.push(host);
    await host.request('account.enroll',{username:name,passphrase:'Acceptance!7'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  }
  const owner=await account('FeedbackOwner',59420);
  await owner.request('community.create',{display_name:'Invite feedback'});
  await owner.request('network.start');
  const session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:10,approval_mode:'approval_required'})).items.at(-1).invite_uri;
  const peer=await account('FeedbackPeer',59430);
  if(existingCommunity) await peer.request('community.create',{display_name:'Existing community'});
  bridge=createBridge({launch:async()=>peer,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  proxy=createServer((req,res)=>{
    const forward=body=>{
      const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridge.server.address().port:4200,path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});
      upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});res.on('close',()=>upstream.destroy());
      if(body)upstream.end(body);else req.pipe(upstream);
    };
    if(req.url==='/api/invoke'){
      const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',async()=>{
        const body=Buffer.concat(chunks),command=JSON.parse(body).command;
        if(command==='setup.inspect'){inspectionStarted=true;await inspecting;}
        if(command==='setup.cancel'){cancellationStarted=true;await cancelling;}
        forward(body);
      });
    }else forward();
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1200,height:820}});page.setDefaultTimeout(20000);
  await page.goto(`http://127.0.0.1:${proxy.address().port}/community-hub`);
  const input=page.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true});
  await input.fill(invite);
  await input.evaluate(element=>{
    window.inviteInput=element;window.inviteLoginFlashed=false;
    new MutationObserver(records=>{
      for(const record of records)for(const node of record.addedNodes){
        if(node instanceof Element && (node.matches('app-login') || node.querySelector('app-login')))window.inviteLoginFlashed=true;
      }
    }).observe(document.body,{childList:true,subtree:true});
  });
  await input.press('Enter');
  await page.getByRole('status',{name:'Opening invite',exact:true}).waitFor({timeout:2000});
  assert.equal(await input.isDisabled(),true);
  assert.equal(new URL(page.url()).pathname,'/community-hub');
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/invite-loading.png'});
  for(let i=0;i<100 && !inspectionStarted;i++)await new Promise(resolve=>setTimeout(resolve,50));
  assert.ok(inspectionStarted);
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(await page.evaluate(()=>window.inviteLoginFlashed),false,'Login must not mount while leaving an active community to inspect an invite');
  assert.equal(await input.evaluate(element=>element===window.inviteInput),true,'Search input must remain mounted');
  assert.equal(await page.getByRole('status',{name:'Opening invite',exact:true}).isVisible(),true,'Progress must remain visible throughout inspection');
  releaseInspection();
  await page.waitForURL('**/join/*');
  await page.getByRole('heading',{name:'Invite feedback',exact:true}).waitFor();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.waitForURL('**/community-hub',{timeout:2000});
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  assert.ok(cancellationStarted);
  assert.equal(await input.isDisabled(),true,'Actions stay serialized until cleanup completes');
  releaseCancellation();
  await page.waitForFunction(()=>document.querySelector('#community-discovery-query')?.disabled===false);
  assert.equal(new URL(page.url()).pathname,'/community-hub');
  t.diagnostic('Visible progress before inspection completed; hub returned while native cancellation was held pending.');
});

}
