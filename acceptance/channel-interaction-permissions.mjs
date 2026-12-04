import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';
import test from 'node:test';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
const id=()=>randomBytes(32).toString('hex');
const bit=(1n<<45n)|(1n<<46n)|(1n<<47n);
const envelope=(kind,value)=>({contract:'app-api/0.5',message:{kind,args:{value}}});
test('channel interaction permissions accept overrides and replicate independently of visibility',{timeout:180000},async t=>{
 const root=await testDirectory(t,'link-permissions-');const credentialService='pulchra-account-acceptance-'+randomUUID();let owner,peer,browser;const bridges=[], gateways=[];
 onCleanup(t,async attempt=>{await attempt(()=>browser?.close());for(const gateway of gateways){await attempt(()=>gateway.closeAllConnections());if(gateway.listening)await attempt(()=>new Promise(resolve=>gateway.close(resolve)));}for(const bridge of bridges){await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}await attempt(()=>peer?.stop());await attempt(()=>owner?.stop());await attempt(()=>cleanupCredentials(credentialService));await attempt(()=>cleanupCredentials(credentialService+'-peer'));});
 const open=async(name,port,suffix)=>{const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:credentialService+suffix,listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});await host.request('account.enroll',{username:name,passphrase:'Preview!7'+id(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});return host;};
 owner=await open('RenderOwner',58970,'');await owner.request('community.create',{display_name:'Link permission acceptance'});
 let connection=await owner.connectCommunity();let client=connection.client;
 const admin=async operation=>{if(connection.signal.aborted){connection=await owner.connectCommunity();client=connection.client;}return client.permission.admin(operation);};
 const roles=await admin({kind:'list_roles'});const everyone=roles.rows.find(r=>r.kind==='everyone');
 const scopes=await admin({kind:'list_scopes',scope_kind:'channel',cursor:null,limit:100});const channel=scopes.rows.find(r=>r.name==='general').id;
 const set=async(allow,deny)=>{const page=await admin({kind:'read_overwrites',scope:{kind:'channel',id:channel},target:null,cursor:null,limit:100});const previous=page.rows.find(r=>r.target.id===everyone.id);const result=await admin({kind:'set_overwrite',operation_id:id(),expected_policy_revision:page.policy_revision,scope_id:channel,expected_scope_revision:page.scope_revision,expected_category_revision:page.synced?page.category?.revision??null:null,target:{kind:'role',id:everyone.id,revision:everyone.revision},expected_overwrite_revision:previous?.revision??null,value:{allow:String(allow),deny:String(deny)}});assert.equal(result.kind,'saved',JSON.stringify(result));};
 // This fails on the old native catalog: the new permission bit is rejected.
 await set(bit|64n,0n);
 peer=await open('RenderMember',58971,'-peer');
 const invites=await client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});const invite=invites.items.find(i=>!i.revoked&&i.use_count===0);
 await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
 const until=async(action,accept,label)=>{for(let n=0;n<100;n++){const value=await action();if(accept(value))return value;await delay(200,undefined,{signal:t.signal});}throw new Error(label);};
 const pending=await until(()=>client.community.joins({kind:'list'}),v=>v.rows.length>0,'join request');const join=pending.rows[0];
 await client.community.joins({kind:'review',host_device:join.host_device,request_id:join.request_id,identity_id:join.identity_id,device_id:join.device_id,approve:true});
 await until(()=>peer.request('setup.poll'),v=>v.phase==='complete','admission');await peer.request('network.start');
 connection.stop();connection=await owner.connectCommunity();client=connection.client;let readerConnection=await peer.connectCommunity();
 const query=async q=>{if(readerConnection.signal.aborted)readerConnection=await peer.connectCommunity();return (await readerConnection.client.message.query(envelope('query_request',{query:q}))).message.args.value.args.value;};
 const channels=()=>query({kind:'channels',args:{page:{cursor:null,limit:100}}});
 await until(channels,v=>v.rows.some(r=>r.channel_id==='channel05_'+channel&&(r.permissions&7168)===7168),'interaction grants replicated');

 const waitMask = mask => until(channels,v=>v.rows.some(r=>r.channel_id==='channel05_'+channel&&(r.permissions&7169)===mask),'channel permissions replicated');
 for (const [deny, expected] of [[1n<<45n,6145],[1n<<46n,5121],[1n<<47n,3073]]) {
   await set(64n,deny); await waitMask(expected);
 }
 await set(64n,1n<<45n); await waitMask(6145);
 const ownerRows=(await client.message.query(envelope('query_request',{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}))).message.args.value.args.value.rows;
 assert.ok(ownerRows.some(r=>r.channel_id==='channel05_'+channel&&(r.permissions&1025)===1025),'owner bypasses Everyone denial');
 if(process.env.PULCHRA_PERMISSION_BROWSER!=='1') return;
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const openPage=async host=>{
   await host.request('core.handshake',SDK_BINDING);
   let bridge;
   // Pipe the native event stream; route.fetch buffers it forever and blocks startup.
   const gateway=createServer((incoming,response)=>{
     if(incoming.url.startsWith('/api/')) {bridge.server.emit('request',incoming,response);return;}
     const upstream=request({hostname:'127.0.0.1',port:4201,path:incoming.url,method:incoming.method,
       headers:{...incoming.headers,host:'127.0.0.1:4201'}},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);});
     upstream.on('error',error=>{response.writeHead(502);response.end(error.message);});incoming.pipe(upstream);
   });gateways.push(gateway);
   await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
   const origin=`http://127.0.0.1:${gateway.address().port}`;
   bridge=createBridge({origin,launch:async()=>host});bridges.push(bridge);
   const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(15000);
   page.on('pageerror',error=>t.diagnostic(error.message));
   page.on('console',message=>{if(message.type()==='error' && /NG[0-9]+|Circular dependency/.test(message.text()))t.diagnostic(message.text());});
   await page.goto(origin+'/message-boards');return page;
 };
 const page=await openPage(peer);
 const row=page.locator('channel-list .channel-button').filter({hasText:'general'});
 try {await row.waitFor();}catch(error){t.diagnostic(await page.locator('body').innerText());await page.screenshot({path:'test-results/channel-permission-failure.png'});throw error;}
 assert.equal(await row.getAttribute('aria-disabled'),'true','information channel stays visible but cannot open');
 await row.evaluate(button=>button.click());
 assert.equal(await page.evaluate(()=>window.ng.getComponent(document.querySelector('channel-list')).boards.selectedChannel()?.name??null),null);
 await page.goto(new URL(page.url()).origin+'/message-boards?selectedChannelID=channel05_'+channel+'&channelTab=messages');
 await row.waitFor();
 assert.equal(await page.evaluate(()=>window.ng.getComponent(document.querySelector('channel-list')).boards.selectedChannel()?.name??null),null,'deep link does not open denied channel');
 const ownerPage=await openPage(owner);
 await ownerPage.locator('channel-list .channel-button').filter({hasText:'general'}).click();
 await ownerPage.getByRole('tab',{name:'Voice Chat',exact:true}).waitFor();
 const communityID=await ownerPage.evaluate(()=>window.ng.getComponent(document.querySelector('channel-list')).boards.prototype.activeCommunity().community_id);
 await ownerPage.goto(new URL(ownerPage.url()).origin+'/community-management/'+communityID+'/roles/channels/'+channel);
 await ownerPage.getByRole('button',{name:/View permissions for everyone/i}).click();
 for(const label of ['Open channel','Use emoji reactions in VC','Use soundboard in VC'])await ownerPage.getByText(label,{exact:true}).waitFor();
 assert.equal(await ownerPage.locator('#override-45').getByRole('button',{name:'Block',exact:true}).getAttribute('aria-pressed'),'true');
 await ownerPage.locator('#override-46').getByRole('button',{name:'Block',exact:true}).click();
 await ownerPage.getByRole('button',{name:'Save changes',exact:true}).click();
 await waitMask(4097);
 await ownerPage.screenshot({path:'test-results/channel-interaction-overrides.png'});
 t.diagnostic('Owner editor saved the new VC override and the member received it.');
 await set(64n,0n);await waitMask(7169);
 await page.reload();await row.click();
 await page.getByRole('tab',{name:'Voice Chat',exact:true}).click();
 await page.getByRole('button',{name:'Join call',exact:true}).click();
 await page.getByRole('button',{name:'Leave call',exact:true}).waitFor();
 t.diagnostic('Member joined a real voice call with both interaction controls enabled.');
 const reaction=page.getByRole('button',{name:'Open emoji picker',exact:true});
 const soundboard=page.getByRole('button',{name:'Open soundboard',exact:true});
 assert.equal(await reaction.isEnabled(),true);assert.equal(await soundboard.isEnabled(),true);
 await set(64n,1n<<46n);await waitMask(5121);
 await page.waitForFunction(()=>document.querySelector('button[aria-label="Open emoji picker"]')?.disabled===true);
 assert.equal(await soundboard.isEnabled(),true);
 await set(64n,1n<<47n);await waitMask(3073);
 await page.waitForFunction(()=>document.querySelector('button[aria-label="Open soundboard"]')?.disabled===true);
 assert.equal(await reaction.isEnabled(),true);
 await page.getByRole('button',{name:'Leave call',exact:true}).click();
 t.diagnostic('Verified visible but unopenable channel, blocked deep link, owner access, and independent live VC permission updates.');
});
