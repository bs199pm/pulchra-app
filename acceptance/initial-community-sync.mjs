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
import {setTimeout as delay} from 'node:timers/promises';

test('initial join waits for current community history before opening',{timeout:240000},async t=>{
  const root=await testDirectory(t, 'subscriptions-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const formerService=`pulchra-account-acceptance-${randomUUID()}`;
  const uiOrigin=process.env.PULCHRA_TEST_UI_ORIGIN;
  const historyEdits=80;
  const proxies=[];
  const peerLog=[];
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
  let nativeOwner;let nativePeer;let peerBridge;let formerHost;
  const bridge=createBridge({origin:uiOrigin??null,log:line=>{if(/initial-history|finalization failed/.test(line))t.diagnostic(line);},dataRoot:root,credentialService:service,listenerPort:58895,
    launch:async(...args)=>{nativeOwner=await startAccountHost(...args);return nativeOwner;},
    signal:t.signal,binary:process.env.PULCHRA_TEST_HOST,frontendRoot:path.resolve('.package-work/ui/browser')});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => formerHost?.stop());
    for(const proxy of proxies){await attempt(()=>proxy.closeAllConnections());await attempt(()=>new Promise(resolve=>proxy.close(resolve)));}
    if(peerBridge){await attempt(() => peerBridge.stop());await attempt(() => peerBridge.server.closeAllConnections());await attempt(() => new Promise(resolve=>peerBridge.server.close(resolve)));}
    await attempt(() => bridge.stop());await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(service));
    await attempt(() => cleanupCredentials(service+'-peer'));
    await attempt(() => cleanupCredentials(formerService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(15000);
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
  const until=async(read,accept,label)=>{
    const deadline=Date.now()+45000;
    for(;;){const value=await read();if(accept(value))return value;
      assert(Date.now()<deadline,label);await delay(200);}
  };
  const createInvite=async()=>{
    const previous=new Set((await session.client.community.invites({kind:'list'})).items.map(row=>row.invite_id));
    return (await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.find(row=>!previous.has(row.invite_id)).invite_uri;
  };
  const formerInvite=await createInvite();
  formerHost=await startAccountHost({consent:true},{dataRoot:path.join(root,'former'),credentialService:formerService,
    listenerPort:58897,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:()=>{}});
  await formerHost.request('account.enroll',{username:'FormerMember',passphrase:secret,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await formerHost.request('setup.inspect',{invite_uri:formerInvite});await formerHost.request('setup.confirm');
  const formerRequest=await until(async()=>(await session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='FormerMember'),Boolean,'Former member request');
  await session.client.community.joins({kind:'review',host_device:formerRequest.host_device,request_id:formerRequest.request_id,
    identity_id:formerRequest.identity_id,device_id:formerRequest.device_id,approve:true});
  await until(()=>formerHost.request('setup.poll'),state=>state.phase==='complete','Former member admitted');
  await formerHost.request('network.start');
  const formerCommunity=(await until(()=>formerHost.request('community.list'),rows=>rows.some(row=>row.admission_state==='active'),'Former member ready'))[0];
  await session.renewCredential();
  const invitation=await createInvite();
  await formerHost.request('community.leave',{community_id:formerCommunity.community_id});
  await until(()=>session.client.community.realtimeSnapshot(),rows=>!rows.some(row=>row.identity_id===formerRequest.identity_id&&!row.departed),'Former member departure');
  let roles=await session.client.permission.admin({kind:'list_roles'});
  for(let i=0;i<historyEdits;i++){
    const result=await session.client.permission.admin({kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision,
      role:{id:randomBytes(32).toString('hex'),kind:'custom',name:`History ${i}`,description:'',color:null,permissions:'1',mentionable:false,display_separately:false,revision:'1'}});
    assert.equal(result.kind,'saved',JSON.stringify(result));roles={policy_revision:result.policy_revision};
  }
  const raw=async command=>{const result=(await session.client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command}}}})).message.args.value;assert.equal(result.kind,'committed',JSON.stringify(result));};
  const removedChannel=(await session.client.channel.list()).channels[0].id;
  const currentChannel=randomBytes(32).toString('hex');
  await raw({kind:'create_channel',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,channel_id:`channel05_${currentChannel}`,channel_group_id:null,name:'Current channel',description:'',nsfw:false,minimum_role:'member'}});
  await raw({kind:'delete_channel',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,channel_id:`channel05_${removedChannel}`,expected_revision:'1'}});
  const expectedPolicy=(await session.client.permission.admin({kind:'list_roles'})).policy_revision;
  peerBridge=createBridge({log:line=>{peerLog.push(line);if(peerLog.length>150)peerLog.shift();},launch:async(...args)=>{nativePeer=await startAccountHost(...args);return nativePeer;},origin:uiOrigin??null,dataRoot:path.join(root,'peer'),credentialService:service+'-peer',listenerPort:58896,
    signal:t.signal,binary:process.env.PULCHRA_TEST_HOST,frontendRoot:path.resolve('.package-work/ui/browser')});
  await new Promise(resolve=>peerBridge.server.listen(0,'127.0.0.1',resolve));
  const peer=await browser.newPage();peer.setDefaultTimeout(20000);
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
  await page.getByRole('button',{name:'Approve EventPeer',exact:true}).click();
  await page.getByRole('button',{name:'Confirm decision',exact:true}).click();
  const approvalMessage='Approval recorded. This does not confirm that the applicant joined.';
  await page.locator('[data-sonner-toast]').filter({hasText:approvalMessage}).waitFor();
  assert.equal(await page.locator('app-community-current-join').getByText(approvalMessage,{exact:true}).count(),0);
  await peer.getByText('Syncing community history...',{exact:false}).waitFor({timeout:30000});
  assert.equal(await peer.getByRole('button',{name:'Open Subscriptions',exact:true}).count(),0);
  await peer.goto(new URL('/message-boards',peer.url()).href);
  await peer.waitForURL('**/community-hub');
  assert.equal(await peer.locator('channel-display').count(),0,'Direct navigation must not mount the unfinished community');
  await peer.getByRole('button',{name:'Open Subscriptions',exact:true}).waitFor({timeout:90000}).catch(async error=>{
    t.diagnostic((await peer.locator('body').innerText()).slice(0,3500));t.diagnostic(peerLog.join('\n'));throw error;
  });
  const peerSession=await nativePeer.connectCommunity();
  const actualPolicy=await peerSession.client.permission.admin({kind:'list_roles'});
  assert.equal(actualPolicy.policy_revision,expectedPolicy,'Open must wait for the latest community history, not an intermediate policy revision');
  const channels=await peerSession.client.channel.list();
  assert(channels.channels.some(row=>row.id===currentChannel),'Current channel must be present before entry');
  assert(!channels.channels.some(row=>row.id===removedChannel),'Deleted channel must be absent before entry');
  const members=await peerSession.client.community.realtimeSnapshot();
  assert(!members.some(row=>row.identity_id===formerRequest.identity_id&&!row.departed),'Former member must not appear as a current member before entry');
  await peer.getByRole('button',{name:'Open Subscriptions',exact:true}).click();
  await peer.getByRole('region',{name:'Selected message board'}).waitFor({timeout:30000});
  await raw({kind:'create_post',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
    post_id:`post05_${randomBytes(32).toString('hex')}`,channel_id:`channel05_${currentChannel}`,
    reply_to_post_id:null,body:'Live message after history is ready',content_warning:null,
    attachments:[],mention_profile_ids:[]}});
  await peer.getByText('Live message after history is ready',{exact:true}).waitFor({timeout:20000});
  t.diagnostic('Initial entry waited for complete policy history, channel deletions and member departures, including across a page reload.');
});
