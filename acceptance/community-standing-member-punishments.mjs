// Cross-device acceptance: currently blocked by report data not synchronizing to the subject host.
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID, randomBytes} from 'node:crypto';
import {createServer, request} from 'node:http';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('shield opens real community standing and back restores the message board', {timeout:180000}, async t => {
  const uiPort = Number(process.env.PULCHRA_TEST_UI_PORT ?? 4200);
  const root = await testDirectory(t, 'community-standing-');
  const namespace = 'pulchra-account-acceptance-' + randomUUID();
  const lifetime = new AbortController();
  const signal = AbortSignal.any([t.signal, lifetime.signal]);
  let host, peer, browser, bridge, gateway, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => {
      t.diagnostic((await page.locator('body').innerText()).slice(0,4000));
      await page.screenshot({path:'test-results/community-standing-failure.png'});
    });
    await attempt(() => browser?.close());
    lifetime.abort();
    await attempt(() => bridge?.stop());
    await attempt(() => peer?.stop());
    await attempt(() => host?.stop());
    await attempt(() => gateway?.closeAllConnections());
    if (gateway?.listening) await attempt(() => new Promise(resolve => gateway.close(resolve)));
    await attempt(() => cleanupCredentials(namespace+'-peer'));
    await attempt(() => cleanupCredentials(namespace));
  });
  host = await startAccountHost({consent:true}, {dataRoot:path.join(root,'account'), credentialService:namespace,
    listenerPort:58987, binary:process.env.PULCHRA_TEST_HOST, signal});
  await host.request('account.enroll', {username:'StandingOwner',passphrase:'Standing!9'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create', {display_name:'Standing acceptance'});
  const community = (await host.request('community.list')).find(c => c.active);
  const id = () => randomBytes(32).toString('hex');
  const administer = async operation => {
    const connection = await host.connectCommunity();
    const wrapper = (await connection.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:community.community_id,operation}}})).message.value;
    return wrapper.value ?? wrapper;
  };
  const report = async request => administer({kind:'reports',request});
  const query = async query => (await (await host.connectCommunity()).client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  const channel = (await query({kind:'channels',args:{page:{cursor:null,limit:100}}})).rows.find(c=>!c.internal).channel_id;
  const poll=async(read,ready)=> {
    for(let i=0;i<150;i++){const value=await read();if(ready(value))return value;await new Promise(resolve=>setTimeout(resolve,200));}
    assert.fail('Member fixture timed out');
  };
  peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'peer'),credentialService:namespace+'-peer',listenerPort:58988,binary:process.env.PULCHRA_TEST_HOST,signal});
  await peer.request('account.enroll',{username:'StandingMember',passphrase:'Standing!9'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('network.start');
  const ownerSession=await host.connectCommunity();
  const invite=(await ownerSession.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  const pending=(await poll(()=>ownerSession.client.community.joins({kind:'list'}),value=>value.rows.length)).rows[0];
  await ownerSession.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await poll(()=>peer.request('setup.poll'),value=>value.phase==='complete');
  await peer.request('network.start');
  const memberReport=async request => {
    const wrapper=(await (await peer.connectCommunity()).client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:community.community_id,operation:{kind:'reports',request}}}})).message.value;
    return wrapper.value ?? wrapper;
  };

  gateway = createServer((incoming,response) => {
    if (incoming.url.startsWith('/api/')) {bridge.server.emit('request',incoming,response);return;}
    const upstream = request({hostname:'127.0.0.1',port:uiPort,path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:'+uiPort}},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);});
    upstream.on('error',error=>{response.writeHead(502);response.end(error.message);}); incoming.pipe(upstream);
  });
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:'+gateway.address().port;
  bridge = createBridge({origin,launch:async()=>peer,signal});
  browser = await chromium.launch({channel:'msedge',headless:true});
  page = await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror', error => t.diagnostic(error.message));
  page.setDefaultTimeout(12000);
  await page.goto(origin+'/message-boards');
  await page.locator('channel-display').waitFor();
  await page.locator('channel-list .channel-button').first().waitFor();
  t.diagnostic('Initial community and message board ready.');
  await page.getByRole('button',{name:'Community support',exact:true}).click();
  await page.getByRole('heading',{name:'Community standing',exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('view'),'community-standing');
  await page.reload();
  await page.getByRole('heading',{name:'Community standing',exact:true}).waitFor();
  await page.getByText('No sustained reports',{exact:true}).waitFor();
  await page.screenshot({path:'test-results/community-standing-empty.png'});
  assert.equal(await page.locator('channel-display').isVisible(),false);
  assert.equal(await page.locator('channel-list').isVisible(),false);
  await page.getByRole('button',{name:'Back to message boards',exact:true}).click();
  await page.locator('channel-display').waitFor();

  assert.equal(new URL(page.url()).searchParams.has('view'),false);
  await page.goBack();
  await page.getByRole('heading',{name:'Community standing',exact:true}).waitFor();
  await page.goForward();
  await page.locator('channel-display').waitFor();

  let sustainedReport;
  for (const [name, sustained] of [['Spam',true],['Pending allegation',false]]) {
    const offence = id();
    const catalog = await administer({kind:'moderation',request:{kind:'list',definition_kind:'offence',enabled:null,cursor:null,limit:50}});
    assert.equal((await administer({kind:'moderation',request:{kind:'save',operation_id:id(),expected_policy_revision:catalog.policy_revision,expected_catalog_revision:catalog.catalog_revision,expected_version:null,value:{id:offence,version:'1',name,description:'',enabled:true,details:{kind:'offence',targets:['post'],default:null}}}})).kind,'saved');
    const postID = 'post05_'+id();
    await (await peer.connectCommunity()).client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{operation_id:'op05_'+id(),post_id:postID,channel_id:channel,reply_to_post_id:null,body:name,content_warning:null,attachments:[],mention_profile_ids:[]}}}}}});
    const post = (await poll(()=>query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}}),value=>value.rows.some(p=>p.post_id===postID))).rows.find(p=>p.post_id===postID);
    const reportID = id();
    assert.equal((await report({kind:'submit',operation_id:id(),report_id:reportID,offence:{id:offence,version:'1'},target:{kind:'post',id:postID.replace('post05_',''),expected_revision:post.revision},information:'Private reporter text',evidence:[],images:[]})).kind,'saved');
    if (sustained) {
      sustainedReport=reportID;
      const detail = await report({kind:'detail',report_id:reportID});
      assert.equal((await report({kind:'review',operation_id:id(),report_id:reportID,expected_head:detail.row.head,action:{kind:'resolve',sustained:true,reason:'Spam rule violation'}})).kind,'saved');
    }
  }
  await page.getByRole('button',{name:'Community support',exact:true}).click();
  await page.getByRole('heading',{name:'Spam',exact:true}).waitFor();
  const standing = page.locator('app-community-standing');
  assert.equal(await standing.getByRole('listitem').count(),1);
  assert.equal(await standing.getByText('Pending allegation',{exact:true}).count(),0);
  assert.equal(await standing.getByText('Private reporter text',{exact:true}).count(),0);
  assert.equal(await standing.getByRole('button',{name:'Appeal',exact:true}).count(),1, 'a sustained report without punishment must be appealable');
  await standing.getByRole('button',{name:'Spam',exact:true}).click();
  const evidenceDialog=page.getByRole('dialog');
  await evidenceDialog.getByRole('heading',{name:'Reported content',exact:true}).waitFor();
  await evidenceDialog.locator('discord-message-format').getByText('Spam',{exact:true}).waitFor();
  assert.equal(await evidenceDialog.getByText('Private reporter text',{exact:true}).count(),0);
  assert.equal(await evidenceDialog.getByText('Spam rule violation',{exact:true}).count(),0);
  assert.equal(await evidenceDialog.getByRole('heading',{name:'Punishments',exact:true}).count(),0);
  await page.screenshot({path:'test-results/community-standing-evidence.png'});
  await page.keyboard.press('Escape');
  await evidenceDialog.waitFor({state:'hidden'});
  const detail=await report({kind:'detail',report_id:sustainedReport});
  const punishmentPage=await report({kind:'punishments',report_id:sustainedReport});
  const warning=id(), restriction=id();
  for(const [action_id,action,reason] of [[warning,{kind:'warning'},'Please follow the community rules.'],[restriction,{kind:'restriction',denied:'2',channel:null,duration_seconds:'3600'},'Posting is restricted for one hour.']]) {
    const result=await report({kind:'apply_punishment',operation_id:id(),action_id,report_id:sustainedReport,expected_head:detail.row.head,expected_policy_revision:punishmentPage.policy_revision,action,reason,private_note:'Confidential punishment note',default:null});
    assert.equal(result.kind,'action_saved',JSON.stringify(result));
  }
  const memberPunishments=await memberReport({kind:'punishments',report_id:sustainedReport});
  assert.equal(memberPunishments.kind,'punishments',JSON.stringify(memberPunishments));
  assert.equal(memberPunishments.rows.length,2);
  assert.ok(memberPunishments.rows.every(row=>row.private_note===''));
  await standing.getByRole('button',{name:'Spam',exact:true}).click();
  await evidenceDialog.getByRole('heading',{name:'Punishments',exact:true}).waitFor();
  await evidenceDialog.getByText('Warning',{exact:true}).waitFor();
  await evidenceDialog.getByText('Restriction',{exact:true}).waitFor();
  await evidenceDialog.getByText('Posting is restricted for one hour.',{exact:true}).waitFor();
  assert.match(await evidenceDialog.innerText(),/Expires /);
  assert.equal(await evidenceDialog.getByText('Confidential punishment note',{exact:true}).count(),0);
  await page.screenshot({path:'test-results/community-standing-punishments.png'});
  await page.keyboard.press('Escape');
  await evidenceDialog.waitFor({state:'hidden'});
  const warningRow=(await report({kind:'punishments',report_id:sustainedReport})).rows.find(row=>row.id===warning);
  assert.equal((await report({kind:'revoke_punishment',operation_id:id(),action_id:warning,expected_head:warningRow.head,reason:'Warning withdrawn.'})).kind,'action_saved');
  await standing.getByRole('button',{name:'Spam',exact:true}).click();
  await evidenceDialog.getByText('Revoked',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await evidenceDialog.waitFor({state:'hidden'});

  await standing.getByRole('button',{name:'Appeal',exact:true}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Your explanation').fill('Please review the context of my message.');
  await page.screenshot({path:'test-results/community-standing-appeal-dialog.png'});
  await dialog.getByRole('button',{name:'Submit appeal',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await standing.getByText('Appeal pending',{exact:true}).waitFor();
  assert.match(await standing.innerText(), /Appealed /);
  await page.reload();
  await standing.getByText('Appeal pending',{exact:true}).waitFor();
  assert.equal(await standing.getByRole('button',{name:'Appeal',exact:true}).count(),0);
  const queue = await report({kind:'appeals',request:{kind:'queue',pending_only:true,cursor:null,limit:20}});
  assert.equal(queue.value.rows.length,1);
  assert.equal(queue.value.rows[0].information,'Please review the context of my message.');
  await page.screenshot({path:'test-results/community-standing.png'});
  await page.getByRole('button',{name:'Back to message boards',exact:true}).click();
  await page.locator('channel-display').waitFor();
  await page.locator('channel-list').waitFor();
});
