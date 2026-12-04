import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('login shares administration reads and refreshes after policy changes', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'administration-reads-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
  const eventConnections=new Set();
  let host,bridge,proxy,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>proxy?.closeAllConnections());
    if(proxy?.listening)await attempt(()=>new Promise(resolve=>proxy.close(resolve)));
    await attempt(()=>host?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    await attempt(()=>bridge?.stop());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  console.log('[focus acceptance] Creating disposable host',credentialService);
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58927,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,timeout:30000,log:()=>{}});
  await host.request('account.prepare');
  await host.request('account.enroll',{username:'MetadataAcceptance',passphrase,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('account.security_update',{passphrase,mfa_code:null,change:{kind:'focus_lock',enabled:false}});
  await host.request('community.create',{display_name:'Shared permissions'});
  await host.request('account.lock');
  console.log('[focus acceptance] Community created; opening UI');
  bridge=createBridge({launch:async()=>host,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  proxy=createServer((incoming,outgoing)=>{
    if(incoming.url==='/api/events') {eventConnections.add(outgoing);outgoing.on('close',()=>eventConnections.delete(outgoing));}
    const upstream=request({hostname:'127.0.0.1',port:incoming.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},response=>{
      outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);
    });
    upstream.on('error',error=>outgoing.destroy(error));outgoing.on('close',()=>upstream.destroy());incoming.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  const counts={};
  page.on('request',request=>{
    if(!request.url().endsWith('/api/invoke'))return;
    const body=request.postDataJSON();
    if(body.command==='permission.administration') {
      const kind=body.request.message.value.operation.kind;
      counts[kind]=(counts[kind]??0)+1;
    }
  });
  await page.goto(`http://127.0.0.1:${proxy.address().port}/login`);
  await page.getByLabel('Username',{exact:true}).fill('MetadataAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(passphrase);
  await page.getByRole('button',{name:'Login',exact:true}).click();
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor({timeout:20000});
  await delay(5000);
  console.log('[administration acceptance] startup reads',counts);
  assert.equal(counts.list_roles,1,'Unchanged roles are read once after subscribing');
  assert.ok(counts.capabilities<=2,'Channel refreshes reuse unchanged capabilities');
  // Exercise ordinary channel refreshes within the established subscription.
  await page.evaluate(()=>window.ng.getComponent(document.querySelector('send-message')).boards.refreshChannels());
  const settled={...counts};
  await page.evaluate(async()=>{
    const boards=window.ng.getComponent(document.querySelector('send-message')).boards;
    for(let i=0;i<3;i++)await boards.refreshChannels();
  });
  assert.equal(counts.list_roles,settled.list_roles,'Repeated channel refreshes reuse the role snapshot');
  assert.equal(counts.capabilities,settled.capabilities,'Repeated channel refreshes reuse capabilities');
  const session=await host.connectCommunity();
  const admin=async operation=>(await session.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:session.communityId,operation}}})).message.value;
  const roles=await admin({kind:'list_roles'});
  const changed=await admin({kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision,
    role:{id:randomBytes(32).toString('hex'),kind:'custom',name:'New shared role',description:'',color:null,permissions:'1',mentionable:true,display_separately:false,revision:'1'}});
  assert.equal(changed.kind,'saved',JSON.stringify(changed));
  await page.waitForFunction(()=>window.ng.getComponent(document.querySelector('send-message'))?.roleCatalog.roles().some(role=>role.name==='New shared role'));
  assert.ok(counts.list_roles>1,'Native policy changes refresh the shared role directory');
  console.log('[administration acceptance] PASS: shared startup reads and live role update');
});
