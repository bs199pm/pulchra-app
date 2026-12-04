import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {dispatch} from './fixtures/legacy-http/sdk-dispatch.mjs';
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
  let host, browser, bridge, gateway, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => {
      t.diagnostic((await page.locator('body').innerText()).slice(0,4000));
      await page.screenshot({path:'test-results/community-standing-failure.png'});
    });
    await attempt(() => browser?.close());
    lifetime.abort();
    await attempt(() => bridge?.stop());
    await attempt(() => host?.stop());
    await attempt(() => gateway?.closeAllConnections());
    if (gateway?.listening) await attempt(() => new Promise(resolve => gateway.close(resolve)));
    await attempt(() => cleanupCredentials(namespace));
  });
  host = await startAccountHost({consent:true}, {dataRoot:path.join(root,'account'), credentialService:namespace,
    listenerPort:58987, binary:process.env.PULCHRA_TEST_HOST, signal});
  await host.request('account.enroll', {username:'StandingOwner',passphrase:'Standing!9'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create', {display_name:'Standing acceptance'});
  await dispatch(await host.connectCommunity(), 'asset.communityEmojis', {crop:{x:0.5,y:0.5,zoom:1},
    operation_id:randomBytes(32).toString('hex'), name:'AppealEmoji',
    content_base64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64'),
  });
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
  gateway = createServer((incoming,response) => {
    if (incoming.url.startsWith('/api/')) {bridge.server.emit('request',incoming,response);return;}
    const upstream = request({hostname:'127.0.0.1',port:uiPort,path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:'+uiPort}},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);});
    upstream.on('error',error=>{response.writeHead(502);response.end(error.message);}); incoming.pipe(upstream);
  });
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:'+gateway.address().port;
  bridge = createBridge({origin,launch:async()=>host,signal});
  browser = await chromium.launch({channel:'msedge',headless:true});
  page = await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror', error => t.diagnostic(error.message));
  page.setDefaultTimeout(12000);
  await page.goto(origin+'/message-boards');
  await page.locator('channel-display').waitFor();
  await page.locator('channel-list .channel-button').first().waitFor();
  t.diagnostic('Initial community and message board ready.');
  assert.equal(await page.locator('.community-support-trigger').count(),0);
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Community Support',exact:true}).click();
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
    await (await host.connectCommunity()).client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{operation_id:'op05_'+id(),post_id:postID,channel_id:channel,reply_to_post_id:null,body:name,content_warning:null,attachments:[],mention_profile_ids:[]}}}}}});
    const post = (await query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}})).rows.find(p=>p.post_id===postID);
    const reportID = id();
    assert.equal((await report({kind:'submit',operation_id:id(),report_id:reportID,offence:{id:offence,version:'1'},target:{kind:'post',id:postID.replace('post05_',''),expected_revision:post.revision},information:'Private reporter text',evidence:[],images:[]})).kind,'saved');
    if (sustained) {
      sustainedReport=reportID;
      const detail = await report({kind:'detail',report_id:reportID});
      if(process.env.PULCHRA_TEST_SELF_PUNISHMENT === '1') {
        assert.equal(detail.punishment_block_reason,'self');
        await page.goto(`http://127.0.0.1:${gateway.address().port}/community-management/${community.community_id}/reports/${reportID}`);
        await page.getByRole('button',{name:'Sustain report',exact:true}).click();
        const decision=page.getByRole('dialog');
        await decision.getByText('You cannot apply punishments to yourself. You can still sustain this report without punishment.',{exact:true}).waitFor();
        assert.equal(await decision.getByRole('radio').count(),1);
        assert.equal(await decision.getByText('Create a custom punishment',{exact:true}).count(),0);
        await page.screenshot({path:'test-results/self-punishment-blocked.png'});
        await decision.getByRole('button',{name:'Continue',exact:true}).click();
        await decision.getByRole('button',{name:'Confirm sustain',exact:true}).click();
        await decision.waitFor({state:'hidden'});
        const sustained=await report({kind:'detail',report_id:reportID});
        assert.equal(sustained.row.state,'sustained');
        assert.equal((await report({kind:'punishments',report_id:reportID})).rows.length,0);
        await page.goto(`http://127.0.0.1:${gateway.address().port}/community-management/${community.community_id}/reports/punishments`);
        await page.getByRole('button',{name:'Add punishment',exact:true}).click();
        await page.locator('#punishment-user').click();
        const ownOption=page.locator('[brnComboboxItem]').filter({hasText:'You cannot apply punishments to yourself.'});
        await ownOption.waitFor();
        assert.equal(await ownOption.getAttribute('aria-disabled'),'true');
        await page.screenshot({path:'test-results/self-punishment-picker-blocked.png'});
        return;
      }
      assert.equal((await report({kind:'review',operation_id:id(),report_id:reportID,expected_head:detail.row.head,action:{kind:'resolve',sustained:true,reason:'Spam rule violation'}})).kind,'saved');
    }
  }
  const discussion=await report({kind:'discussion',report_id:sustainedReport,operation_id:id()});
  assert.equal(discussion.kind,'discussion');
  assert.ok((await query({kind:'channels',args:{page:{cursor:null,limit:100}}})).rows.some(row=>row.channel_id===discussion.channel_id && row.internal));
  const sourceMessage=page.locator('user-message').filter({hasText:'Spam'}).first();
  await sourceMessage.hover();
  await sourceMessage.getByRole('button',{name:'Forward message',exact:true}).click();
  const forwardingDialog=page.getByRole('dialog',{name:'Forward message',exact:true});
  await forwardingDialog.locator('.destination-trigger').click();
  const destinationSearch=page.getByRole('combobox',{name:'Search destinations',exact:true});
  await destinationSearch.fill('Report discussion');
  await page.getByText('No matching destinations. Try another name.',{exact:true}).waitFor();
  await destinationSearch.fill('general');
  await page.getByRole('option').filter({hasText:'general'}).first().waitFor();
  await destinationSearch.press('Escape');
  await forwardingDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  const channelComposer = page.getByRole('textbox',{name:'New message text',exact:true});
  await channelComposer.fill('#');
  const channelOptions = page.getByRole('group',{name:'Channels',exact:true});
  await channelOptions.getByRole('option',{name:'#general',exact:true}).waitFor();
  assert.equal(await channelOptions.getByRole('option').filter({hasText:/Report (discussion|appeal)/}).count(),0);
  assert.equal(await channelOptions.getByRole('option',{name:'#general',exact:true}).locator('.mention-channel-fallback').innerText(),'#');
  await channelComposer.fill('');
  await page.locator('.community-support-trigger .support-unread-dot').waitFor({timeout:45000});
  await page.screenshot({path:'test-results/community-support-unread.png'});
  await page.getByRole('button',{name:'Community support',exact:true}).click();
  await page.getByRole('heading',{name:'Spam',exact:true}).waitFor();
  const notifications = async () => (await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'GET',path:'/users/me/notifications',query:{},body:null})).body.items;
  await page.bringToFront();
  let read = false;
  for(let attempt=0;attempt<40;attempt++) {
    const rows = (await notifications()).filter(row=>row.kind==='community_report_sustained');
    if(rows.length && rows.every(row=>row.read)) {read=true;break;}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  assert.ok(read,'Viewing the report marks its notification read');
  await page.getByRole('button',{name:'Back to message boards',exact:true}).click();
  assert.equal(await page.locator('.community-support-trigger').count(),0);
  await page.reload();
  await page.locator('channel-display').waitFor();
  assert.equal(await page.locator('.community-support-trigger').count(),0);
  assert.equal(await page.locator('.community-support-trigger').count(),0);
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Community Support',exact:true}).click();
  await page.getByRole('heading',{name:'Spam',exact:true}).waitFor();
  const standing = page.locator('app-community-standing');
  assert.equal(await standing.getByRole('listitem').count(),1);
  assert.equal(await standing.getByText('Pending allegation',{exact:true}).count(),0);
  assert.equal(await standing.getByText('Private reporter text',{exact:true}).count(),0);
  assert.equal(await standing.getByRole('button',{name:'Appeal',exact:true}).count(),0);
  await standing.getByText('Not appealed',{exact:true}).waitFor();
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
  // Opt-in rendering fixture only. Native member authorization is checked separately.
  if(process.env.PULCHRA_TEST_PUNISHMENT_PRESENTATION === '1') {
    const detail=await report({kind:'detail',report_id:sustainedReport});
    let revoked=false;
    await page.route('**/api/invoke',async route=> {
      const response=await route.fetch(); const body=await response.json();
      const replace=value=> {
        if(!value || typeof value!=='object') return;
        if(value.kind==='punishments') {
          const base={report_id:sustainedReport,actor:detail.row.subject,subject:detail.row.subject,private_note:'Private staff note',default:null,starts_ms:String(Date.now()-60000),head:'d'.repeat(64),reversal_reason:null};
          value.rows=[{...base,id:'a'.repeat(64),action:{kind:'warning'},reason:'Please follow the community rules.',expires_ms:null,state:revoked?'revoked':'active'},
            {...base,id:'b'.repeat(64),action:{kind:'restriction',denied:'2',channel:null,duration_seconds:'3600'},reason:'Posting is restricted for one hour.',expires_ms:String(Date.now()+3540000),state:'active'}];
        } else for(const child of Object.values(value))replace(child);
      };
      replace(body);await route.fulfill({response,json:body});
    });
    await standing.getByRole('button',{name:'Spam',exact:true}).click();
    await evidenceDialog.getByRole('heading',{name:'Punishments',exact:true}).waitFor();
    await evidenceDialog.getByText('Warning',{exact:true}).waitFor();
    await evidenceDialog.getByText('Restriction',{exact:true}).waitFor();
    await evidenceDialog.getByText('Posting is restricted for one hour.',{exact:true}).waitFor();
    assert.match(await evidenceDialog.innerText(),/Expires /);
    assert.equal(await evidenceDialog.getByText('Private staff note',{exact:true}).count(),0);
    await page.screenshot({path:'test-results/community-standing-punishments.png'});
    await page.keyboard.press('Escape');await evidenceDialog.waitFor({state:'hidden'});
    revoked=true;
    await standing.getByRole('button',{name:'Spam',exact:true}).click();
    await evidenceDialog.getByText('Revoked',{exact:true}).waitFor();
    await page.keyboard.press('Escape');await evidenceDialog.waitFor({state:'hidden'});
    await page.unroute('**/api/invoke');
  }
  await standing.getByRole('button',{name:'Spam',exact:true}).click();
  const dialog = page.getByRole('dialog');
  const composer=dialog.getByRole('textbox',{name:'Appeal explanation',exact:true});
  await dialog.getByRole('button',{name:'Insert emoji',exact:true}).click();
  const picker=page.getByRole('dialog',{name:'Emoji picker',exact:true});
  await picker.getByRole('searchbox',{name:'Search emoji',exact:true}).fill('AppealEmoji');
  await picker.getByRole('button',{name:'AppealEmoji',exact:true}).first().click({timeout:3000});
  await composer.locator('img[alt=":AppealEmoji:"]').waitFor();
  await composer.fill(':AppealEm');
  await page.getByRole('option',{name:':AppealEmoji:',exact:true}).click();
  await composer.locator('img[alt=":AppealEmoji:"]').waitFor();
  await composer.fill('Please review the context of my message.');
  await composer.press('Control+a');
  await dialog.getByRole('button', {name: 'Bold', exact: true}).click();
  await dialog.locator('discord-message-format').getByText('Spam',{exact:true}).waitFor();
  assert.equal(await dialog.locator('hlm-dialog-footer').count(),0);
  assert.equal(await dialog.getByRole('button',{name:'Add files',exact:true}).count(),0);
  await page.screenshot({path:'test-results/community-standing-appeal-dialog.png'});
  await dialog.getByRole('button',{name:'Submit appeal',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await standing.getByText('Appeal pending',{exact:true}).waitFor();
  assert.doesNotMatch(await standing.innerText(), /Appealed /);
  await page.reload();
  await standing.getByText('Appeal pending',{exact:true}).waitFor();
  assert.equal(await standing.getByRole('button',{name:'Appeal',exact:true}).count(),0);
  await standing.getByRole('button',{name:'Spam',exact:true}).click();
  await evidenceDialog.getByText('Appeal pending',{exact:true}).waitFor();
  assert.equal(await evidenceDialog.getByRole('button',{name:'Submit appeal',exact:true}).count(),0);
  assert.equal(await evidenceDialog.getByLabel('Appeal explanation').count(),0);
  assert.match(await evidenceDialog.innerText(),/Appealed /);
  const submittedAppeal = evidenceDialog.locator('details[aria-label="Your appeal"]');
  const appealMessage = submittedAppeal.locator('strong').filter({hasText:'Please review the context of my message.'});
  await appealMessage.waitFor();
  assert.match(await submittedAppeal.locator('summary').innerText(), /Your appeal[\s\S]*Appeal pending[\s\S]*Appealed /);
  await submittedAppeal.locator('summary').click();
  assert.equal(await appealMessage.isVisible(),false);
  await submittedAppeal.locator('summary').press('Enter');
  await appealMessage.waitFor();
  await page.screenshot({path:'test-results/community-standing-submitted-appeal.png'});
  await page.keyboard.press('Escape');await evidenceDialog.waitFor({state:'hidden'});
  const queue = await report({kind:'appeals',request:{kind:'queue',pending_only:true,cursor:null,limit:20}});
  assert.equal(queue.value.rows.length,1);
  assert.equal(queue.value.rows[0].information,'**Please review the context of my message.**');
  await page.screenshot({path:'test-results/community-standing.png'});
  await page.getByRole('button',{name:'Back to message boards',exact:true}).click();
  await page.locator('channel-display').waitFor();
  await page.locator('channel-list').waitFor();
  await page.goto(origin + `/community-management/${community.community_id}/reports/${sustainedReport}`);
  const appealSection = page.locator('details[aria-labelledby="report-appeal-heading"]');
  await appealSection.locator('strong').getByText('Please review the context of my message.', {exact:true}).waitFor();
  assert.equal(await page.getByRole('tab', {name:'Appeals',exact:true}).count(), 0);
  assert.equal(await appealSection.locator('message-composer').count(), 0);
  assert.equal(await page.locator('header').getByRole('button',{name:'Grant appeal',exact:true}).isDisabled(), true);
  assert.equal(await page.locator('header').getByRole('button',{name:'Deny appeal',exact:true}).isDisabled(), true);
  await appealSection.getByText('An eligible independent reviewer must decide this appeal.',{exact:false}).waitFor();
  assert.equal(await appealSection.evaluate(el => el.previousElementSibling?.querySelector('h3')?.textContent), 'Punishments');
  await appealSection.locator('summary').click();
  assert.equal(await appealSection.locator('markdown-renderer').isVisible(), false);
  await appealSection.locator('summary').press('Enter');
  await appealSection.locator('markdown-renderer').waitFor();
  await page.screenshot({path:'test-results/report-details-appeal.png'});
});
