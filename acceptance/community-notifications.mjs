import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {createHash,randomBytes,randomUUID} from 'node:crypto';

import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {mkdir, readFile} from 'node:fs/promises';
import {request as httpRequest} from 'node:http';

for(const restart of [false])test(`community notifications reach the recipient and stay cleared after restart`,{timeout:180000},async t=>{
  const root=await testDirectory(t, 'admission-history-');const service=`pulchra-account-acceptance-${randomUUID()}`;
  let browser,bridge,ownerBridge;
  const hosts=[];const warnings=[];const secrets=new Map();
  const open=async(name,port)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+(name==='HistoryPeer'?'-peer':''),
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:line=>{if(line.includes('finalization failed')||line.includes('punishment notice')||line.includes('administration ')||line.includes('notice ')||line.includes('error source=')){warnings.push(line);console.error(line);}}});
    hosts.push(host);const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;secrets.set(name,passphrase);await host.request('account.enroll',{username:name,passphrase,
      enable_mfa:false,enable_windows_hello:false,focus_pin:null});return host;
  };
  onCleanup(t, async attempt => {
    await attempt(()=>browser?.close());
    await attempt(()=>ownerBridge?.stop());
    await attempt(()=>ownerBridge?.server.closeAllConnections());
    if(ownerBridge?.server.listening)await attempt(()=>new Promise(resolve=>ownerBridge.server.close(resolve)));
    await attempt(()=>bridge?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    for(const host of hosts.reverse())await attempt(() => host.stop());
    for(const suffix of ['','-peer'])await attempt(() => cleanupCredentials(service+suffix));
  });
  const owner=await open('HistoryOwner',58892);
  const nameStyle={effect:'solid',colorStop1:'#ff9900',outlineColor:'#ff0000',outlineWidth:2};
  const styled=await owner.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'PATCH',path:'/users/me',query:{},body:{displayNameStyle:nameStyle}});
  assert.equal(styled.status,200);
  await owner.request('community.create',{display_name:'History acceptance'});
  let session=await owner.connectCommunity();
  const initialCommunity=(await owner.request('community.list')).find(row=>row.active);
  await session.client.community.branding({kind:'update',expected_revision:initialCommunity.branding_revision,
    name:'History acceptance',description:'',icon:{kind:'replace',content_base64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64')},banner:{kind:'keep'}});
  const query=async query=>(await session.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  await owner.request('network.start');
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  let peer=await open('HistoryPeer',58893);
  const peerSocial=async(method,path,body=null)=>{
    const response=await peer.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query:{},body});
    assert.equal(response.status,200,JSON.stringify(response));return response.body;
  };
  const avatar=await readFile('acceptance/fixtures/emoji.png');
  const media=await peerSocial('POST','/media',{mimeType:'image/png',fileSizeBytes:avatar.length,
    checksumSHA256:createHash('sha256').update(avatar).digest('hex'),imageResizePreset:'compact',spoilered:false});
  await peerSocial('PUT',`/media/${media.mediaID}/content`,{offset:0,data:avatar.toString('base64'),complete:true});
  await peerSocial('PATCH','/users/me',{displayName:'History Applicant',profilePicture:{imageMediaID:media.mediaID}});
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  if(restart){
    await peer.stop();hosts.pop();
    peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',
      listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
    hosts.push(peer);
    await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
  }
  const community=(await owner.request('community.list')).find(row=>row.active);
  let pending;
  for(let i=0;i<40&&!pending;i++){
    pending=(await session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='HistoryPeer');if(!pending)await delay(250);
  }
  assert(pending,'Owner receives admission request');
  const ownerNotifications=async(method='GET')=>(await owner.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path:'/users/me/notifications',query:{},body:null})).body.items;
  let joinNotice;
  for(let n=0;n<40&&!joinNotice;n++){
    joinNotice=(await ownerNotifications()).find(row=>row.kind==='community_join_request'&&row.resourceId===pending.request_id);
    if(!joinNotice)await delay(250);
  }
  assert.ok(joinNotice,'A member with join-request access receives a notification without opening the notifications page');
  assert.equal(joinNotice.managementPreview?.person?.username, 'HistoryPeer', 'Join notification names the applicant');
  assert.equal(joinNotice.managementPreview?.person?.displayName, 'History Applicant');
  assert.match(joinNotice.managementPreview?.avatarUrl ?? '', /^data:image\/webp;base64,/);
  if(process.env.PULCHRA_NOTIFICATION_UI){
    ownerBridge=createBridge({origin:null,frontendRoot:path.resolve(process.env.PULCHRA_NOTIFICATION_UI),launch:async()=>owner,signal:t.signal});
    await new Promise(resolve=>ownerBridge.server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({channel:'msedge',headless:true});
    const page=await browser.newPage({viewport:{width:1100,height:850}});
    await page.goto(`http://127.0.0.1:${ownerBridge.server.address().port}/notifications`);
    const join=page.locator('.management-notification').filter({hasText:'requested to join.'});
    await join.waitFor();
    assert.match(await join.innerText(),/History Applicant/);
    await join.locator('img').evaluate(image=>image.decode());
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/community-join-notification.png',fullPage:true});
    await browser.close();browser=undefined;
    session=await owner.connectCommunity();
    t.diagnostic('Pending join notification rendered the custom display name and decoded avatar.');
  }
  const watcher=new AbortController();
  const changes=peer.changes({signal:watcher.signal});
  await changes.next(); // Initial resync is not an approval notification.
  onCleanup(t, async attempt => { await attempt(() => watcher.abort()); });
  const approved=(async()=>{for await(const event of changes){if(event.topics&16)return;}})();
  approved.catch(()=>{});
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await Promise.race([approved,delay(45000,undefined,{signal:t.signal}).then(()=>{throw new Error('No native approval event');})]);
  const communities=await peer.request('community.list');
  const peerCommunity=communities.find(value=>value.community_name===community.community_name&&value.admission_state==='active');
  assert(communities.some(value=>value.community_name===community.community_name && value.admission_state==='active'),'Native waiter must install membership before announcing completion');
  const state=await peer.request('setup.poll');
  assert.equal(state.phase,'complete');
  const inbox=await peer.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'GET',path:'/users/me/notifications',query:{},body:null});
  assert(inbox.body.items.some(row=>row.kind==='community_accepted'),'Approved member receives a durable community acceptance notification');
  watcher.abort();
  const social=async(method='GET')=> {
    const result=await peer.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path:'/users/me/notifications',query:{},body:null});
    assert.equal(result.status,200);return result.body.items;
  };
  const poll=async(read,ready,label)=> {
    let value;for(let n=0;n<60;n++){value=await read();if(ready(value))return value;await delay(250);}
    assert.fail(`${label}: ${JSON.stringify(value)}`);
  };
  await peer.request('network.start');
  session=await owner.connectCommunity();
  const roles=await session.client.permission.admin({kind:'list_roles'});
  assert.equal(roles.kind,'roles');
  const everyone=roles.rows.find(role=>role.kind==='everyone');
  assert.ok(everyone,JSON.stringify(roles));
  const channels=await query({kind:'channels',args:{page:{cursor:null,limit:100}}});
  const channel=channels.rows.find(row=>!row.internal).channel_id;
  const post=async(body,warning=null,client=session.client)=>{
    const id=`post05_${randomBytes(32).toString('hex')}`;
    const result=await client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,
      post_id:id,channel_id:channel,reply_to_post_id:null,body,content_warning:warning,attachments:[],mention_profile_ids:warning?[]:[`profile05_${pending.identity_id}`]}}}}}});
    assert.equal(result.message.kind,'command_outcome',JSON.stringify(result));return id;
  };
  const directText=`**Hello** <@profile05_${pending.identity_id}> *formatted* \`code\` ||secret||`;
  const direct=await post(directText);
  const role=await post(`Hello <@&${everyone.id}>`);
  const quiet=await post(`Quiet <@profile05_${pending.identity_id}> <@&${everyone.id}>`,'silent:mentions:v1');
  const feed=await poll(social,rows=>rows.some(row=>row.resourceId===direct&&row.messagePreview?.author?.displayNameStyle)&&rows.some(row=>row.resourceId===role),'Direct and role mention notifications with author styling');
  assert.equal(feed.find(row=>row.resourceId===direct).kind,'community_mention');
  assert.equal(feed.find(row=>row.resourceId===role).kind,'community_role_mention');
  assert.equal(feed.find(row=>row.resourceId===direct).messagePreview?.body, directText);
  assert.equal(feed.find(row=>row.resourceId===role).messagePreview?.body, `Hello <@&${everyone.id}>`);
  assert.equal(feed.find(row=>row.resourceId===direct).messagePreview?.authorName, 'HistoryOwner');
  assert.equal(feed.find(row=>row.resourceId===direct).messagePreview?.author?.displayName, 'HistoryOwner');
  assert.deepEqual(feed.find(row=>row.resourceId===direct).messagePreview.author.displayNameStyle,nameStyle);
  assert.equal(feed.find(row=>row.resourceId===direct).messagePreview?.userMentions?.[`profile05_${pending.identity_id}`], 'History Applicant');
  assert.ok(!feed.some(row=>row.resourceId===quiet));
  if(process.env.PULCHRA_NOTIFICATION_PREVIEW_ONLY) {
    await peer.request('community.create',{display_name:'Other community'});
    assert.equal((await social()).find(row=>row.resourceId===direct).messagePreview.body, directText, 'Preview remains available with a different active community');
    if(process.env.PULCHRA_NOTIFICATION_DEV_URL) {
      const origin=process.env.PULCHRA_NOTIFICATION_DEV_URL;
      bridge=createBridge({origin,launch:async()=>peer,signal:t.signal});
      await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
      browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
      const page=await browser.newPage({viewport:{width:1100,height:850}});
      page.setDefaultTimeout(15000);
      page.on('pageerror',error=>t.diagnostic(error.message));
      await page.route('**/api/**',async route=>{
        const incoming=route.request();
        const response=await new Promise((resolve,reject)=>{
          const request=httpRequest({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
            method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=>{
            const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
          });request.on('error',reject);request.end(incoming.postDataBuffer());
        });
        await route.fulfill(response);
      });
      await page.goto(origin+'/notifications');
      const mention=page.locator('app-notifications .mention-notification').filter({has:page.locator(`a[href*="selectedMessageID=${direct}"]`)});
      try { await mention.locator('.markdown-mention').getByText('@History Applicant',{exact:true}).waitFor(); }
      catch(error) {
        t.diagnostic(`${page.url()} ${(await page.locator('body').innerText()).slice(0,3000)}`);
        await mkdir('test-results',{recursive:true});
        await page.screenshot({path:'test-results/notification-previews-failure.png',fullPage:true});
        throw error;
      }
      assert.equal(await page.locator('.unread-dot').count(),0);
      await mention.locator('.community-avatar img').waitFor();
      assert.ok(await mention.locator('.community-avatar img').evaluate(el=>el.complete&&el.naturalWidth>0),'Community image remains visible');
      assert.match(await mention.locator('.mention-context').innerText(),/HistoryOwner\s+mentioned you in History acceptance\./);
      const heading=await mention.locator('.mention-heading').boundingBox();
      const timestamp=await mention.locator('time').boundingBox();
      assert.ok(timestamp.x>heading.x+heading.width/2 && timestamp.y<heading.y+heading.height,'Date is at the right of the top row');
      assert.equal(await mention.locator('strong').textContent(),'Hello');
      assert.equal(await mention.locator('em').textContent(),'formatted');
      assert.equal(await mention.locator('code').textContent(),'code');
      assert.equal(await mention.locator('.display-name-fill').evaluate(el=>getComputedStyle(el).color),'rgb(255, 153, 0)');
      assert.equal(await mention.locator('.display-name-outline').count(),1);
      assert.equal(await mention.locator('.pfp').evaluate(el=>el.getBoundingClientRect().width),28);
      const spoiler=mention.locator('button.markdown-spoiler');
      assert.equal(await spoiler.getAttribute('aria-expanded'),'false');
      await spoiler.click();
      assert.equal(await spoiler.getAttribute('aria-expanded'),'true');
      assert.equal(new URL(page.url()).pathname,'/notifications','Revealing a spoiler does not navigate away');
      await spoiler.click();
      assert.equal(await mention.evaluate(el=>getComputedStyle(el).filter),'none');
      const unreadColor=await mention.locator('.message-preview').evaluate(el=>getComputedStyle(el).color);
      await mkdir('test-results',{recursive:true});
      await page.screenshot({path:'test-results/notification-previews-unread.png',fullPage:true});
      await page.getByRole('button',{name:'Mark all as read',exact:true}).click();
      await page.waitForFunction(()=>[...document.querySelectorAll('app-notifications li')].every(el=>el.classList.contains('read')));
      assert.equal(await mention.evaluate(el=>getComputedStyle(el).filter),'none');
      assert.equal(await mention.locator('.profile-picture-container').evaluate(el=>getComputedStyle(el).opacity),'1');
      assert.notEqual(await mention.locator('.message-preview').evaluate(el=>getComputedStyle(el).color),unreadColor);
      assert.equal(await mention.locator('.display-name-fill').evaluate(el=>getComputedStyle(el).color),'rgb(255, 153, 0)');
      await mkdir('test-results',{recursive:true});
      await page.screenshot({path:'test-results/notification-previews.png',fullPage:true});
      await page.setViewportSize({width:390,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile notifications fit the viewport');
      await page.screenshot({path:'test-results/notification-previews-mobile.png',fullPage:true});
      await mention.locator('.mention-context').click();
      await page.waitForURL(url=>url.pathname==='/message-boards'&&url.searchParams.get('selectedMessageID')===direct);
      t.diagnostic('Community image, styled author with 28px avatar, mention context and right-aligned date share the notification header; rich formatting, mobile layout and message links pass.');
    }
    return;
  }
  const action=randomBytes(32).toString('hex');
  const punishment=await session.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:community.community_id,
    operation:{kind:'reports',request:{kind:'apply_punishment',action_id:action,operation_id:randomBytes(32).toString('hex'),report_id:null,expected_head:null,
      subject:pending.identity_id,expected_policy_revision:roles.policy_revision,action:{kind:'warning'},reason:'Notification acceptance warning',private_note:'Private note must not appear in notifications',default:null}}}}});
  assert.equal(punishment.message.value.value.kind,'action_saved',JSON.stringify(punishment));
  const complete=await poll(social,rows=>rows.some(row=>row.kind==='community_punishment'&&row.resourceId===action),'Punishment notification');
  assert.ok(!JSON.stringify(complete).includes('Private note'));
  assert.ok(complete.every(row=>!row.community||row.community.name===community.community_name));
  const administer=async operation=>{
    const value=(await session.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:community.community_id,operation}}})).message.value;
    return ['moderation','reports'].includes(value.kind)?value.value:value;
  };
  const offence=randomBytes(32).toString('hex'), report=randomBytes(32).toString('hex');
  const catalog=await administer({kind:'moderation',request:{kind:'list',definition_kind:'offence',enabled:null,cursor:null,limit:50}});
  assert.equal(catalog.kind,'page',JSON.stringify(catalog));
  const saved=await administer({kind:'moderation',request:{kind:'save',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:catalog.policy_revision,
    expected_catalog_revision:catalog.catalog_revision,expected_version:null,value:{id:offence,version:'1',name:'Notification report',description:'',enabled:true,details:{kind:'offence',targets:['member'],default:null}}}});
  assert.equal(saved.kind,'saved',JSON.stringify(saved));
  if(process.env.PULCHRA_NOTIFICATION_APPEALS_ONLY) {
    const id=()=>randomBytes(32).toString('hex');
    const staffRole=id();
    const rolesBefore=await administer({kind:'list_roles'});
    const created=await administer({kind:'create_role',operation_id:id(),expected_policy_revision:rolesBefore.policy_revision,
      role:{id:staffRole,kind:'custom',name:'Appeal reviewers',description:'',color:null,position:0,permissions:String((1n<<25n)|(1n<<34n)),mentionable:false,display_separately:false,revision:'1'}});
    assert.equal(created.kind,'saved',JSON.stringify(created));
    assert.equal((await administer({kind:'assign_role',operation_id:id(),expected_policy_revision:created.policy_revision,role_id:staffRole,member_id:pending.identity_id,expected_role_revision:'1'})).kind,'saved');
    await poll(async()=> (await (await peer.connectCommunity()).client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:peerCommunity.community_id,operation:{kind:'capabilities'}}}})).message.value,
      value=>value.kind==='capabilities'&&(BigInt(value.effective_permissions)&(1n<<34n))!==0n,'Replicated appeal-review permission');
    const own=(await query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}})).rows.find(row=>row.post_id===direct);
    const targetIdentity=own.author_profile_id.replace('profile05_','');
    assert.equal((await administer({kind:'reports',request:{kind:'submit',operation_id:id(),report_id:report,offence:{id:offence,version:'1'},target:{kind:'member',id:targetIdentity},information:'Private reporter text',evidence:[],images:[]}})).kind,'saved');
    const detail=await administer({kind:'reports',request:{kind:'detail',report_id:report}});
    assert.equal((await administer({kind:'reports',request:{kind:'review',operation_id:id(),report_id:report,expected_head:detail.row.head,action:{kind:'resolve',sustained:true,reason:'Test finding'}}})).kind,'saved');
    assert.ok(!(await social()).some(row=>row.kind==='community_appeal_submitted'));
    const submitAppeal={kind:'appeals',request:{kind:'submit_report',operation_id:id(),appeal_id:id(),report_id:report,information:'Private formatted **appeal**'}};
    const result=await administer({kind:'reports',request:submitAppeal});
    assert.equal(result.kind,'appeals',JSON.stringify(result));
    assert.equal(result.value.kind,'saved',JSON.stringify(result));
    assert.equal((await administer({kind:'reports',request:submitAppeal})).value.exact_replay,true);
    const alerts=await poll(social,rows=>rows.some(row=>row.kind==='community_appeal_submitted'),'Submitted appeal reaches authorized staff account');
    assert.equal(alerts.filter(row=>row.kind==='community_appeal_submitted').length,1);
    assert.equal(alerts.find(row=>row.kind==='community_appeal_submitted').resourceId,report);
    assert.ok(!JSON.stringify(alerts).includes('Private formatted'));
    assert.ok(!(await ownerNotifications()).some(row=>row.kind==='community_appeal_submitted'),'No self-notification');
    const origin=process.env.PULCHRA_NOTIFICATION_DEV_URL ?? 'http://127.0.0.1:4200';
    bridge=createBridge({origin,launch:async()=>peer,signal:t.signal});
    await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({channel:'msedge',headless:true});
    const page=await browser.newPage({viewport:{width:1100,height:850}});page.setDefaultTimeout(15000);
    await page.route('**/api/**',async route=>{
      const incoming=route.request();
      const response=await new Promise((resolve,reject)=>{
        const req=httpRequest({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
          method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=>{
          const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
        });req.on('error',reject);req.end(incoming.postDataBuffer());
      });await route.fulfill(response);
    });
    await page.goto(origin+'/notifications');
    const notice=page.getByText(`An appeal was submitted in ${community.community_name}.`,{exact:true});
    await notice.waitFor();
    const link=page.locator(`a[href="/community-management/${peerCommunity.community_id}/reports/${report}"]`);
    assert.equal(await link.count(),1,JSON.stringify({expected:`/community-management/${peerCommunity.community_id}/reports/${report}`,actual:await notice.evaluate(el=>el.closest('a')?.getAttribute('href'))}));
    await page.screenshot({path:'test-results/appeal-submitted-notification.png'});
    const currentRoles=await administer({kind:'list_roles'});
    const reviewerRole=currentRoles.rows.find(row=>row.id===staffRole);
    assert.equal((await administer({kind:'update_role',operation_id:id(),expected_policy_revision:currentRoles.policy_revision,
      expected_role_revision:reviewerRole.revision,role:{...reviewerRole,permissions:String(1n<<25n),revision:String(BigInt(reviewerRole.revision)+1n)}})).kind,'saved');
    await poll(async()=> (await (await peer.connectCommunity()).client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:peerCommunity.community_id,operation:{kind:'capabilities'}}}})).message.value,
      value=>value.kind==='capabilities'&&(BigInt(value.effective_permissions)&(1n<<34n))===0n,'Revoked appeal-review permission');
    await poll(social,rows=>!rows.some(row=>row.kind==='community_appeal_submitted'),'Appeal alerts disappear when staff lose review permission');
    assert.ok((await social()).some(row=>row.kind==='community_report'),'Report-view permission remains independent');
    await social('DELETE');
    assert.ok(!(await social()).some(row=>row.kind==='community_appeal_submitted'),'Clearing does not regenerate the alert');
    await browser.close();browser=undefined;
    await bridge.stop();bridge.server.closeAllConnections();await new Promise(resolve=>bridge.server.close(resolve));bridge=undefined;
    peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});hosts.push(peer);
    await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
    assert.ok(!(await social()).some(row=>row.kind==='community_appeal_submitted'),'Cleared appeal alert stays cleared after restart');
    return;
  }
  const submitted=await administer({kind:'reports',request:{kind:'submit',operation_id:randomBytes(32).toString('hex'),report_id:report,
    offence:{id:offence,version:'1'},target:{kind:'member',id:pending.identity_id},information:'Private report acceptance',evidence:[],images:[]}});
  assert.equal(submitted.kind,'saved',JSON.stringify(submitted));
  const reportNotices = await poll(ownerNotifications,rows=>rows.some(row=>row.kind==='community_report'&&row.resourceId===report),'Authorized report notification');
  const reportPreview = reportNotices.find(row=>row.resourceId===report).managementPreview;
  assert.equal(reportPreview?.offenceName, 'Notification report');
  assert.equal(reportPreview?.targetKind, 'member');
  assert.equal(reportPreview?.person?.username, 'HistoryPeer');
  assert.ok(!JSON.stringify(reportPreview).includes('Private report acceptance'));
  if(process.env.PULCHRA_NOTIFICATION_OUTCOMES_ONLY) {
    assert.ok(!(await social()).some(row=>row.kind==='community_report_sustained'),'Pending reports do not notify the subject');
    const detail=await administer({kind:'reports',request:{kind:'detail',report_id:report}});
    const review={kind:'review',operation_id:randomBytes(32).toString('hex'),report_id:report,expected_head:detail.row.head,action:{kind:'resolve',sustained:true,reason:'Private decision context'}};
    assert.equal((await administer({kind:'reports',request:review})).kind,'saved');
    assert.equal((await administer({kind:'reports',request:review})).exact_replay,true);
    const outcomes=await poll(social,rows=>rows.some(row=>row.kind==='community_report_sustained'),'Sustained report outcome reaches ordinary member');
    assert.equal(outcomes.filter(row=>row.kind==='community_report_sustained').length,1);
    assert.ok(!JSON.stringify(outcomes).includes('Private decision context'));
    assert.ok(!JSON.stringify(outcomes).includes('Private report acceptance'));
    const origin=process.env.PULCHRA_NOTIFICATION_DEV_URL ?? 'http://127.0.0.1:4200';
    bridge=createBridge({origin,launch:async()=>peer,signal:t.signal});
    await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({channel:'msedge',headless:true});
    const page=await browser.newPage({viewport:{width:1100,height:850}});page.setDefaultTimeout(15000);
    await page.route('**/api/**',async route=>{
      const incoming=route.request();
      const response=await new Promise((resolve,reject)=>{
        const req=httpRequest({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
          method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=>{
          const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
        });req.on('error',reject);req.end(incoming.postDataBuffer());
      });await route.fulfill(response);
    });
    await page.goto(origin+'/notifications');
    const notice=page.getByText(`You broke the rules in ${community.community_name} and have been issued a warning. No restrictions were applied to your account.`,{exact:true});
    await notice.waitFor();
    await page.getByText(`You broke the rules in ${community.community_name}, and action has been taken against your account.`,{exact:true}).waitFor();
    await page.screenshot({path:'test-results/moderation-outcome-notification.png'});
    await notice.click();
    await page.waitForURL(url=>url.pathname==='/message-boards'&&url.searchParams.get('view')==='community-standing');
    await page.getByRole('heading',{name:'Community standing',exact:true}).waitFor();
    await social('DELETE');
    assert.ok(!(await social()).some(row=>row.kind==='community_report_sustained'),'Clearing does not regenerate the decision');
    await browser.close();browser=undefined;
    await bridge.stop();bridge.server.closeAllConnections();await new Promise(resolve=>bridge.server.close(resolve));bridge=undefined;
    peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});hosts.push(peer);
    await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
    assert.ok(!(await social()).some(row=>row.kind==='community_report_sustained'),'Cleared decision stays cleared after restart');
    return;
  }
  const budget=async bytes=>{
    const current=await administer({kind:'read_contribution_budget'});
    assert.equal(current.kind,'contribution_budget',JSON.stringify(current));
    const saved=await administer({kind:'set_contribution_budget',operation_id:randomBytes(32).toString('hex'),expected_revision:current.value.revision,budget_bytes:String(bytes)});
    assert.equal(saved.kind,'contribution_budget_saved',JSON.stringify(saved));
    return poll(()=>administer({kind:'committed_capacity'}),value=>value.kind==='committed_capacity'&&value.bytes===String(bytes)&&value.consumed_bytes!==null,'Published community capacity');
  };
  const peerSession=await peer.connectCommunity();
  for(let i=0;i<10;i++)await post('Storage notification acceptance '+ 'x'.repeat(4000),null,peerSession.client);
  await budget(1_000_000);
  const initialCapacity=await poll(()=>administer({kind:'committed_capacity'}),value=>Number(value.consumed_bytes)>0,'Retained member contributions are counted');
  await budget(Math.ceil(Number(initialCapacity.consumed_bytes)/0.78));
  await poll(ownerNotifications,rows=>rows.some(row=>row.kind==='community_storage'&&row.threshold===75),'Community storage 75% warning');
  await budget(1);
  await poll(ownerNotifications,rows=>rows.some(row=>row.kind==='community_storage'&&row.threshold===100),'Community storage 100% warning');
  await budget(1_000_000);
  assert.ok(!(await social()).some(row=>['community_report','community_join_request','community_storage'].includes(row.kind)),'Ordinary members do not receive management notifications');
  const ownerRows=await ownerNotifications();
  assert.equal(ownerRows.filter(row=>row.kind==='community_join_request').length,1);
  assert.equal(ownerRows.filter(row=>row.kind==='community_report').length,1);
  const managementBits=(1n<<16n)|(1n<<25n)|(1n<<36n);
  const staffRole=randomBytes(32).toString('hex');
  const setManagementAccess=async enabled=>{
    const current=await administer({kind:'list_roles'});
    const role=current.rows.find(row=>row.id===staffRole);
    const result=await administer(enabled?{kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:current.policy_revision,
      role:{id:staffRole,kind:'custom',name:'Notification staff',description:'',color:null,position:0,permissions:String(managementBits),mentionable:false,display_separately:false,revision:'1'}}:
      {kind:'update_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:current.policy_revision,
      expected_role_revision:role.revision,role:{...role,permissions:'0',revision:String(BigInt(role.revision)+1n)}});
    assert.equal(result.kind,'saved',JSON.stringify(result));
    if(enabled){
      const assigned=await administer({kind:'assign_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:result.policy_revision,
        role_id:staffRole,member_id:pending.identity_id,expected_role_revision:'1'});
      assert.equal(assigned.kind,'saved',JSON.stringify(assigned));
    }
    await poll(async()=> (await peerSession.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:peerCommunity.community_id,operation:{kind:'capabilities'}}}})).message.value,
      value=>value.kind==='capabilities'&&((BigInt(value.effective_permissions)&managementBits)===managementBits)===enabled,'Replicated management access');
  };
  await setManagementAccess(true);
  const delegatedReport=randomBytes(32).toString('hex');
  const delegated=await administer({kind:'reports',request:{kind:'submit',operation_id:randomBytes(32).toString('hex'),report_id:delegatedReport,
    offence:{id:offence,version:'1'},target:{kind:'member',id:pending.identity_id},information:'Delegated reviewer notification',evidence:[],images:[]}});
  assert.equal(delegated.kind,'saved',JSON.stringify(delegated));
  await poll(async()=>{
    const reports=(await peerSession.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:peerCommunity.community_id,
      operation:{kind:'reports',request:{kind:'list',related_to:null,mine:false,state:null,subject:null,cursor:null,limit:50}}}}})).message.value;
    return {reports,notices:await social()};
  },value=>value.notices.some(row=>row.kind==='community_report'&&row.resourceId===delegatedReport),'Delegated reviewer receives new report notification');
  await setManagementAccess(false);
  assert.ok(!(await social()).some(row=>['community_report','community_join_request','community_storage'].includes(row.kind)),'Revoked access removes private management notices on the next read');
  if(process.env.PULCHRA_NOTIFICATION_UI){
    bridge=createBridge({origin:null,frontendRoot:path.resolve(process.env.PULCHRA_NOTIFICATION_UI),launch:async()=>peer,signal:t.signal});
    await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    const page=await browser.newPage({viewport:{width:1100,height:850}});page.setDefaultTimeout(15000);
    const origin=`http://127.0.0.1:${bridge.server.address().port}`;
    const pendingRequests=new Map();
    page.on('request',request=>{if(request.url().endsWith('/api/invoke')){const value=request.postDataJSON();pendingRequests.set(request,{command:value.command,path:value.request?.path});}});
    page.on('requestfinished',request=>pendingRequests.delete(request));
    page.on('requestfailed',request=>pendingRequests.delete(request));
    page.on('pageerror',error=>console.error('Notification browser:',error.message));
    await page.goto(origin+'/notifications');
    try { await page.getByText(`You broke the rules in ${community.community_name}, and action has been taken against your account.`,{exact:true}).waitFor(); }
    catch(error) {
      console.error('Pending notification requests:',[...pendingRequests.values()]);
      console.error('Notification page:',page.url(),(await page.locator('body').innerText()).slice(0,2500));
      await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/community-notifications-failure.png',fullPage:true});throw error;
    }
    assert.equal(await page.locator('app-notifications li').count(),complete.length);
    await page.waitForFunction(count=>{
      const images=[...document.querySelectorAll('app-notifications .community-avatar img')];
      return images.length===count && images.every(image=>image.complete && image.naturalWidth>0);
    },complete.filter(row=>row.community&&!row.managementPreview).length);
    const mention=page.locator(`a.mention-context[href*="selectedMessageID=${direct}"]`);
    assert.ok((await mention.getAttribute('href')).includes(`selectedMessageID=${direct}`));
    await mkdir('test-results',{recursive:true});
    await page.getByRole('button',{name:'Mark all as read',exact:true}).click();
    await poll(social,rows=>rows.length>0&&rows.every(row=>row.read),'Community notifications marked read');
    await page.screenshot({path:'test-results/community-notifications.png',fullPage:true});
    await mention.click();
    await page.waitForURL(url=>url.pathname==='/message-boards'&&url.searchParams.get('selectedMessageID')===direct);
    await page.goto(origin+'/notifications');
    await page.getByRole('button',{name:'Clear',exact:true}).click();
    await page.getByText('No notifications available',{exact:true}).waitFor();
    await browser.close();browser=undefined;
    await bridge.stop();bridge.server.closeAllConnections();await new Promise(resolve=>bridge.server.close(resolve));bridge=undefined;
    // The bridge owns peer; reopen below before asserting restart persistence.
  }else await social('DELETE');
  if(process.env.PULCHRA_NOTIFICATION_UI){
    await owner.request('community.create',{display_name:'Other selected community'});
    const crossCommunity=await ownerNotifications();
    assert.equal(crossCommunity.find(row=>row.resourceId===report)?.managementPreview?.offenceName,'Notification report',
      'Reports retain details when another community is selected');
    bridge=ownerBridge;ownerBridge=undefined;
    browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    const page=await browser.newPage({viewport:{width:1100,height:850}});
    const origin=`http://127.0.0.1:${bridge.server.address().port}`;
    await page.goto(origin+'/notifications');
    for(const [text,suffix] of [
      [`A new join request is waiting in ${community.community_name}.`,'invites'],
      ['Member report against','reports'],
      [`${community.community_name}'s storage is 75% full.`,'storage'],
      [`${community.community_name}'s storage is 100% full.`,'storage'],
    ]){
      const link=page.locator(`a[href$="/community-management/${community.community_id}/${suffix}"]`).filter({hasText:text}).first();await link.waitFor();
      assert.ok((await link.getAttribute('href')).endsWith(`/community-management/${community.community_id}/${suffix}`));
    }
    const reportRows=page.locator('.management-notification').filter({hasText:'Member report against'});
    const reportTexts=await reportRows.allInnerTexts();
    assert.ok(reportTexts.length>0);
    for(const text of reportTexts){
      assert.match(text, /History Applicant/);
      assert.match(text, /Notification report/);
    }
    await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/community-management-notifications.png',fullPage:true});
    await page.locator(`a[href$="/community-management/${community.community_id}/reports"]`).first().click();
    await page.waitForURL(url=>url.pathname.endsWith('/reports'));
    await page.locator('app-community-reports').waitFor();
    await page.goto(origin+'/notifications');
    await page.getByRole('button',{name:'Clear',exact:true}).click();
    await page.getByText('No notifications available',{exact:true}).waitFor();
    await browser.close();browser=undefined;
    await bridge.stop();bridge.server.closeAllConnections();await new Promise(resolve=>bridge.server.close(resolve));bridge=undefined;
  }else await ownerNotifications('DELETE');
  if(!process.env.PULCHRA_NOTIFICATION_UI)assert.deepEqual(await social(),[]);
  await peer.stop();hosts.pop();
  peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});hosts.push(peer);
  await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
  await delay(2500);
  assert.deepEqual(await social(),[],'Cleared community events do not return after restart');
  await owner.stop();
  const reopenedOwner=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryOwner'),credentialService:service,listenerPort:58892,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});hosts.push(reopenedOwner);
  await reopenedOwner.request('account.authenticate',{username:'HistoryOwner',passphrase:secrets.get('HistoryOwner'),mfa_code:null});
  const restored=(await reopenedOwner.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'GET',path:'/users/me/notifications',query:{},body:null})).body.items;
  assert.deepEqual(restored,[],'Cleared management notifications do not return after restart');
  t.diagnostic('Join requests, reports and community storage warnings at 75% and 100% reached the authorized owner only; no duplicate rows and clearing survived restart.');
  t.diagnostic('Real approval, direct mention, role mention and warning produced private notification rows; silent mentions were suppressed and clearing survived restart.');
  t.diagnostic('Approval installed membership and emitted completion without a setup status polling loop.');
});
