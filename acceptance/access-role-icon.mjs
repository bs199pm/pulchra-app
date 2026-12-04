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
test('access rule displays the saved role icon beside its name after reload',{timeout:120000},async t=>{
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
 await set(64n,0n);
 const changed=await admin({kind:'update_role',operation_id:id(),expected_policy_revision:(await admin({kind:'list_roles'})).policy_revision,expected_role_revision:everyone.revision,role:{...everyone,revision:String(BigInt(everyone.revision)+1n),icon_image:'AAAARFJJRkY8AAAAV0VCUFZQOCAwAAAA0AEAnQEqEAAQAAFAIiWgAnS6AfgAA7AA/vRRH/5+Z3bi/qt/+wz/rzL68y/7BYAA'}});assert.equal(changed.kind,'saved',JSON.stringify(changed));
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
 const page=await openPage(owner);
 await page.locator('channel-list .channel-button').filter({hasText:'general'}).waitFor();
 const communityID=await page.evaluate(()=>window.ng.getComponent(document.querySelector('channel-list')).boards.prototype.activeCommunity().community_id);
 await page.goto(new URL(page.url()).origin+'/community-management/'+communityID+'/roles/channels/'+channel);
 const row=page.locator('.saved-rules tr').filter({has:page.getByRole('button',{name:'View permissions for everyone',exact:true})});
 await row.waitFor();
 assert.equal(await row.locator('img.role-table-icon').count(),1,'access role name must have its saved icon');
 const icon=row.locator('img.role-table-icon');
 await icon.evaluate(image=>image.decode());
 assert.equal(await icon.evaluate(image=>image.naturalWidth),16);
 const expand=row.getByRole('button',{name:'View permissions for everyone',exact:true});
 await expand.click();
 const header=page.locator('.access-page-header');
 for(const name of ['Save changes','Cancel','Reset to default']) await header.getByRole('button',{name,exact:true}).waitFor();
 assert.equal(await page.locator('.access-page-actions').count(),0);
 assert.equal(await page.getByText('Saving an exception stops category syncing.',{exact:true}).count(),0);
 await expand.click();
 assert.equal(await expand.getAttribute('aria-expanded'),'false');
 assert.equal(await row.getAttribute('data-state'),null,'collapsed row must not remain selected');
 await expand.click();
 await page.locator('#override-1').getByRole('button',{name:'Allow',exact:true}).click();
 await header.getByRole('button',{name:'Save changes',exact:true}).click();
 await page.getByText('Access settings saved.',{exact:true}).waitFor();
 await page.screenshot({path:'test-results/access-role-icon.png'});
 await page.reload();await row.waitFor();await row.locator('img.role-table-icon').evaluate(image=>image.decode());
});
