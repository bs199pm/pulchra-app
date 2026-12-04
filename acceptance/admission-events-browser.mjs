import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import {request,createServer} from 'node:http';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {startAccountHost} from '@pulchra/standard-library';

test('pending join views update from events on both computers',{timeout:240000},async t=>{
  const root=await testDirectory(t, 'subscriptions-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const uiOrigin=process.env.PULCHRA_TEST_UI_ORIGIN;
  const historyEdits=Number(process.env.PULCHRA_POLICY_EDITS??0);
  let finalizationFailed;
  const failure=new Promise(resolve=>{finalizationFailed=resolve;});
  const proxies=[];
  const browserOrigin=async bridge=>{
    if(!uiOrigin)return `http://127.0.0.1:${bridge.server.address().port}`;
    // Stream event responses; buffering them would hide native change notifications.
    const proxy=createServer((incoming,outgoing)=>{
      const api=incoming.url.startsWith('/api/');
      const target=api?new URL(`http://127.0.0.1:${bridge.server.address().port}`):new URL(uiOrigin);
      const upstream=request({hostname:target.hostname,port:target.port,path:incoming.url,method:incoming.method,
        headers:{...incoming.headers,host:new URL(uiOrigin).host,...(api?{origin:uiOrigin}:{})}},response=>{
        outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);
      });
      upstream.on('error',()=>{if(!outgoing.headersSent)outgoing.writeHead(502);outgoing.end();});
      outgoing.on('close',()=>upstream.destroy());incoming.pipe(upstream);
    });
    proxies.push(proxy);await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
    return `http://127.0.0.1:${proxy.address().port}`;
  };
  const hints=[];let nativeOwner;let peerBridge;
  const bridge=createBridge({origin:uiOrigin??null,log:line=>{if(line.includes('independent admission finalization failed'))finalizationFailed(line);},dataRoot:root,credentialService:service,listenerPort:58895,
    launch:async(...args)=>{const host=await startAccountHost(...args);nativeOwner=host;return {...host,async *changes(options){for await(const value of host.changes(options)){hints.push(value.topics);yield value;}}};},
    signal:t.signal,binary:process.env.PULCHRA_TEST_HOST,frontendRoot:path.resolve('.package-work/ui/browser')});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    for(const proxy of proxies){await attempt(()=>proxy.closeAllConnections());await attempt(()=>new Promise(resolve=>proxy.close(resolve)));}
    if(peerBridge){await attempt(() => peerBridge.stop());await attempt(() => peerBridge.server.closeAllConnections());await attempt(() => new Promise(resolve=>peerBridge.server.close(resolve)));}
    await attempt(() => bridge.stop());await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(service));
    await attempt(() => cleanupCredentials(service+'-peer'));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(15000);
  const requests=[];
  page.on('request',request=>{if(request.url().endsWith('/api/invoke'))requests.push(request.postDataJSON());});
  await page.goto(await browserOrigin(bridge));
  const secret=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('SubscriptionAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(secret);await page.getByLabel('Repeat password',{exact:true}).fill(secret);
  await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  await page.getByRole('button',{name:'Create community',exact:true}).click();await page.getByLabel('Community name',{exact:true}).fill('Subscriptions');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await page.getByRole('link',{name:'Invite Management',exact:true}).click();
  await nativeOwner.request('network.start');
  const session=await nativeOwner.connectCommunity();
  let roles=await session.client.permission.admin({kind:'list_roles'});
  for(let i=0;i<historyEdits;i++){
    const result=await session.client.permission.admin({kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision,
      role:{id:randomBytes(32).toString('hex'),kind:'custom',name:`History ${i}`,description:'',color:null,permissions:'1',mentionable:false,display_separately:false,revision:'1'}});
    assert.equal(result.kind,'saved',JSON.stringify(result));roles={policy_revision:result.policy_revision};
  }
  const invitation=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1).invite_uri;
  peerBridge=createBridge({origin:uiOrigin??null,dataRoot:path.join(root,'peer'),credentialService:service+'-peer',listenerPort:58896,
    signal:t.signal,binary:process.env.PULCHRA_TEST_HOST,frontendRoot:path.resolve('.package-work/ui/browser')});
  await new Promise(resolve=>peerBridge.server.listen(0,'127.0.0.1',resolve));
  const peer=await browser.newPage();peer.setDefaultTimeout(20000);
  const peerRequests=[];peer.on('request',request=>{if(request.url().endsWith('/api/invoke'))peerRequests.push(request.postDataJSON());});
  await peer.goto(await browserOrigin(peerBridge));
  await peer.getByLabel('Username',{exact:true}).fill('EventPeer');
  await peer.getByLabel('Password',{exact:true}).fill(secret);await peer.getByLabel('Repeat password',{exact:true}).fill(secret);
  await peer.getByRole('button',{name:'Continue',exact:true}).click();await peer.getByRole('button',{name:'Continue',exact:true}).click();
  await peer.getByRole('button',{name:'Create Account',exact:true}).click();
  await peer.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  await peer.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true}).fill(invitation);
  await peer.getByRole('button',{name:'Use invite link',exact:true}).click();
  await peer.getByRole('button',{name:'Request to join',exact:true}).click();
  await page.getByRole('button',{name:'Approve EventPeer',exact:true}).waitFor({timeout:30000});
  const ownerReads=()=>requests.filter(row=>row.command==='community.joins').length;
  const peerReads=()=>peerRequests.filter(row=>row.command==='setup.poll').length;
  await peer.waitForTimeout(1000);const before=[ownerReads(),peerReads()];
  assert(before.every(count=>count>0),'Both views must load their initial snapshot');
  await peer.waitForTimeout(5000);
  assert.deepEqual([ownerReads(),peerReads()],before,'Pending views must not query repeatedly while waiting');
  await page.getByRole('button',{name:'Approve EventPeer',exact:true}).click();
  await page.getByRole('button',{name:'Confirm decision',exact:true}).click();
  const approvalMessage='Approval recorded. This does not confirm that the applicant joined.';
  await page.locator('[data-sonner-toast]').filter({hasText:approvalMessage}).waitFor();
  assert.equal(await page.locator('app-community-current-join').getByText(approvalMessage,{exact:true}).count(),0);
  if(process.env.PULCHRA_EXPECT_ADMISSION_FAILURE==='1'){
    const diagnostic=await Promise.race([failure,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Expected admission finalization failure')),30000);timer.unref();})]);
    assert.match(diagnostic,/AdmissionFinality\(SizeLimit\)/);
    await page.getByText('Join not confirmed',{exact:true}).waitFor();
    assert.equal(await page.getByText('Decision sent',{exact:true}).count(),0);
    assert.equal(await page.locator('app-community-current-join .list-status[data-tone="success"]').count(),0);
    await peer.getByText('Join not confirmed.',{exact:true}).waitFor();
    assert((await peer.locator('body').innerText()).includes('joining may have failed'));
    await peer.getByRole('button',{name:'Check join status',exact:true}).click();
    await peer.getByText('Join not confirmed.',{exact:true}).waitFor();
    assert.equal(await peer.getByRole('button',{name:'Open Subscriptions',exact:true}).count(),0);
    t.diagnostic('Real SizeLimit failure: owner shows unconfirmed approval; peer warns joining may have failed, including after checking status.');
    return;
  }
  await peer.getByRole('button',{name:'Open Subscriptions',exact:true}).waitFor({timeout:30000}).catch(async error=>{
    t.diagnostic((await peer.locator('body').innerText()).slice(0,3500));throw error;
  });
  await peer.getByRole('button',{name:'Open Subscriptions',exact:true}).click();
  await peer.getByRole('region',{name:'Selected message board'}).waitFor({timeout:30000});
  t.diagnostic('Owner received the pending request; peer left Awaiting approval and opened the community. No idle status polling.');
});
