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
import {readFile} from 'node:fs/promises';
import {dispatch} from './fixtures/legacy-http/sdk-dispatch.mjs';

test('presence group switches the sidebar between channels and community members', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'community-members-');
  const namespace = 'pulchra-account-acceptance-' + randomUUID();
  const lifetime = new AbortController();
  const signal = AbortSignal.any([t.signal, lifetime.signal]);
  let owner, browser, bridge, gateway;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    lifetime.abort();
    await attempt(() => owner?.stop());
    await attempt(() => bridge?.stop());
    gateway?.closeAllConnections();
    if (gateway?.listening) await attempt(() => new Promise(resolve => gateway.close(resolve)));
    await attempt(() => cleanupCredentials(namespace));
  });
  const open = async (name, port, suffix) => {
    const host = await startAccountHost({consent:true}, {dataRoot:path.join(root,name), credentialService:namespace+suffix,
      listenerPort:port, binary:process.env.PULCHRA_TEST_HOST, signal});
    await host.request('account.enroll', {username:name,passphrase:'Members!9'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  owner = await open('MemberOwner', 58983, '');
  await owner.request('community.create', {display_name:'Member sidebar acceptance'});
  const setupConnection=await owner.connectCommunity();
  const firstChannel=(await setupConnection.client.channel.list()).channels[0];
  const channelID=`channel05_${firstChannel.id}`;
  const channelPage=await dispatch(setupConnection,'message.query',{contract:'app-api/0.5',
    message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
  const channel=channelPage.message.args.value.args.value.rows.find(row=>row.channel_id===channelID);
  const icon=await dispatch(setupConnection,'asset.channelIconImages',{
    channel_id:firstChannel.id,operation_id:randomBytes(32).toString('hex'),
    content_base64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64')});
  const settings=await setupConnection.client.channel.settings({kind:'save',operation_id:`op05_${randomBytes(32).toString('hex')}`,
    channel_id:channelID,expected_revision:channel.revision,name:channel.name,description:channel.description,
    nsfw:channel.nsfw,minimum_role:channel.minimum_role,icon:`attachment05_${icon.attachment_id}`,icon_still:null,
    calling_enabled:true,nsfw_message:'',mention_color:null});
  assert.equal(settings.kind,'saved');
  for (const kind of ['owner','everyone']) {
    const catalog=await setupConnection.client.permission.admin({kind:'list_roles'});
    const role=catalog.rows.find(row=>row.kind===kind);
    const saved=await setupConnection.client.permission.admin({kind:'update_role',
      operation_id:randomBytes(32).toString('hex'),expected_policy_revision:catalog.policy_revision,
      expected_role_revision:role.revision,
      role:{...role,revision:String(BigInt(role.revision)+1n),icon_image:'ff8800ff'.repeat(1024)}});
    assert.equal(saved.kind,'saved');
  }
  gateway=createServer((incoming,response)=>{
    if(incoming.url.startsWith('/api/')) {bridge.server.emit('request',incoming,response);return;}
    const upstream=request({hostname:'127.0.0.1',port:4200,path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:4200'}},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);});
    upstream.on('error',error=>{response.writeHead(502);response.end(error.message);});incoming.pipe(upstream);
  });
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+gateway.address().port;
  bridge=createBridge({origin,launch:async()=>owner,signal});
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror', error => t.diagnostic(error.stack));
  page.setDefaultTimeout(10000);
  await page.goto(origin+'/message-boards');
  const presence=page.getByRole('button',{name:'Show community members',exact:true});
  await presence.waitFor({timeout:10000});
  await page.locator('channel-list .channel-button').first().waitFor();
  await page.locator('channel-display').waitFor();
  const channelIcon=page.locator('channel-list .channel-icon-animated img').first();
  await channelIcon.waitFor();
  await channelIcon.evaluate(image=>image.decode());
  const originalIcon=await channelIcon.elementHandle();
  const originalSource=await channelIcon.getAttribute('src');
  const originalUrl=page.url();
  await presence.click();
  await page.getByRole('list',{name:'Community members',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Community members',exact:true}).count(),0);
  assert.equal(await page.locator('channel-list').count(),1,'Keep the loaded channel list mounted');
  assert.equal(await page.locator('channel-list').isVisible(),false);
  const members=page.getByRole('list',{name:'Community members',exact:true});
  await members.getByText('MemberOwner',{exact:true}).first().waitFor();
  assert.equal(page.url(),originalUrl,'Sidebar switch preserves the open channel');
  assert.equal(await page.locator('.community-card__status-dot').count(),0);
  const back=page.getByRole('button',{name:'1 channel',exact:true});
  await back.click();
  await page.locator('channel-list').waitFor();
  assert(await originalIcon.evaluate(image=>image.isConnected),'Toggle must retain the loaded image element');
  assert.equal(await channelIcon.getAttribute('src'),originalSource,'Toggle must retain the loaded image URL');
  assert(await channelIcon.evaluate(image=>image.complete && image.naturalWidth>0));
  await presence.focus();
  await page.keyboard.press('Enter');
  await members.waitFor();
  const connection=await owner.connectCommunity();
  const roles=await connection.client.permission.admin({kind:'list_roles'});
  const role=roles.rows.find(row=>row.kind==='owner');
  const community=(await owner.request('community.list')).find(row=>row.active);
  const setSeparate=async enabled => {
    await page.goto(origin+'/community-management/'+community.community_id+'/roles/'+role.id);
    const toggle=page.getByRole('switch',{name:'Show this role separately in member lists'});
    await toggle.waitFor();
    if ((await toggle.getAttribute('aria-checked')) !== String(enabled)) await toggle.click();
    await page.getByRole('button',{name:'Save role',exact:true}).click();
    await page.waitForURL(url=>url.pathname.endsWith('/roles'));
    await page.goto(origin+'/message-boards');
    await page.locator('channel-list .channel-button').first().waitFor();
    await presence.click();
  };
  await setSeparate(true);
  const ownerGroup=page.getByRole('button',{name:'owner (1)',exact:true});
  await ownerGroup.waitFor();
  const ownerIcon=ownerGroup.locator('img.member-group-icon');
  await ownerIcon.evaluate(image=>image.decode());
  assert.equal(await ownerIcon.evaluate(image=>image.naturalWidth),32);
  const ownerList=page.getByRole('list',{name:'owner members',exact:true});
  await ownerList.getByText('MemberOwner',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('list',{name:'everyone members',exact:true}).count(),0);
  await ownerGroup.click();
  await ownerList.waitFor({state:'hidden'});
  await ownerGroup.click();
  await ownerList.waitFor();
  await page.screenshot({path:'test-results/community-owner-group.png'});
  await setSeparate(false);
  await page.getByRole('list',{name:'everyone members',exact:true}).getByText('MemberOwner',{exact:true}).first().waitFor();
  assert.equal(await ownerGroup.count(),0);
  const everyoneIcon=page.getByRole('button',{name:'everyone (1)',exact:true}).locator('img.member-group-icon');
  await everyoneIcon.evaluate(image=>image.decode());
  assert.equal(await everyoneIcon.evaluate(image=>image.naturalWidth),32);
  await page.locator('.community-members-sidebar').evaluate(async element => {
    await Promise.all(element.getAnimations().map(animation => animation.finished));
  });
  await page.screenshot({path:'test-results/community-members-sidebar.png'});
  await back.focus();
  await page.keyboard.press('Enter');
  await presence.waitFor();
  await page.locator('channel-list').waitFor();
});
