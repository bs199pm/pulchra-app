import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('member details verify the password and typed confirmation before a real ownership transfer', {timeout:180000}, async t => {
  const root=await testDirectory(t,'ownership-transfer-browser-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const passphrase=`Ownership acceptance!7${randomUUID()}`;
  let owner, member, bridge, proxy, browser, page;
  const failures=[];
  onCleanup(t,async attempt=>{
    if (!t.passed && page) await attempt(async()=>t.diagnostic((await page.locator('body').innerText()).slice(-4500)));
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    await attempt(async()=>{bridge?.server.closeAllConnections();if(bridge?.server.listening)await new Promise(resolve=>bridge.server.close(resolve));});
    await attempt(async()=>{proxy?.closeAllConnections();if(proxy?.listening)await new Promise(resolve=>proxy.close(resolve));});
    if (!t.passed) for (const line of failures.slice(-24)) t.diagnostic(line);
    await attempt(()=>member?.stop()); await attempt(()=>owner?.stop());
    await attempt(()=>cleanupCredentials(service)); await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  const open=(name,port)=>startAccountHost({consent:true},{dataRoot:path.join(root,name),
    credentialService:service+(name==='owner'?'-peer':''),listenerPort:port,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log:(text,options)=>{if(options?.level==='error')failures.push(`${name}: ${text} ${JSON.stringify({fields:options.fields,location:options.location})}`);}});
  const until=async(fn,message)=>{
    for(let i=0;i<240;i++){if(await fn())return;await delay(250,undefined,{signal:t.signal});}
    assert.fail(message);
  };
  owner=await open('owner',58953); member=await open('member',58952);
  for(const [host,username] of [[owner,'UITransferOwner'],[member,'UITransferMember']])
    await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await owner.request('community.create',{display_name:'Ownership transfer'});
  const community_id=(await owner.request('community.list'))[0].community_id;
  const initial=await owner.request('community.ownership_status',{community_id});
  assert.equal(initial.can_transfer,true);
  await owner.request('network.start');
  let session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await member.request('setup.inspect',{invite_uri:invite.invite_uri});await member.request('setup.confirm');
  let pending;
  await until(async()=>{pending=(await session.client.community.joins({kind:'list'})).rows[0];return !!pending;},'Owner receives join request');
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await until(async()=>(await member.request('community.list')).some(row=>row.admission_state==='active'),'Member joins');
  await member.request('network.start');
  const member_community=(await member.request('community.list')).find(row=>row.admission_state==='active').community_id;
  bridge=createBridge({launch:async()=>owner,signal:t.signal,frontendRoot:path.resolve('public')});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));await bridge.open();
  proxy=createServer((req,res)=>{
    const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});
    upstream.on('error',()=>res.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(15000);
  const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${proxy.address().port}/community-management/${community_id}/members`);
  const openDialog=async()=>{await page.getByRole('button',{name:'View UITransferMember',exact:true}).click();await page.getByRole('button',{name:'Transfer ownership',exact:true}).click();};
  await page.getByRole('button',{name:'View UITransferMember',exact:true}).waitFor({timeout:45000});
  await openDialog();
  await page.getByLabel('Current password',{exact:true}).fill('Wrong ownership password!7');
  await page.getByRole('button',{name:'Verify and continue',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Password or authentication code was not accepted.'}).waitFor();
  assert.equal(await page.getByPlaceholder('Type TRANSFER to confirm').count(),0);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByRole('button',{name:'Transfer ownership',exact:true}).click();
  const verify=async()=>{
    await page.getByLabel('Current password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Verify and continue',exact:true}).click();
    await page.getByRole('heading',{name:'Confirm ownership transfer',exact:true}).waitFor();
  };
  await verify();
  assert.equal(await page.getByRole('button',{name:'Transfer ownership',exact:true}).isDisabled(),true);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/ownership-transfer-confirmation.png'});
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((await owner.request('community.ownership_status',{community_id})).owner_id,initial.owner_id);
  await page.getByRole('button',{name:'Transfer ownership',exact:true}).click();await verify();
  await page.getByPlaceholder('Type TRANSFER to confirm').fill('transfer');
  assert.equal(await page.getByRole('button',{name:'Transfer ownership',exact:true}).isDisabled(),true);
  await page.getByPlaceholder('Type TRANSFER to confirm').fill('TRANSFER');
  await page.getByRole('button',{name:'Transfer ownership',exact:true}).click();
  await until(async()=>(await owner.request('community.ownership_status',{community_id})).owner_id===pending.identity_id,'Rendered confirmation commits transfer');
  await until(async()=>(await member.request('community.ownership_status',{community_id:member_community})).can_transfer,'Recipient receives sole-owner authority');
  assert.equal((await owner.request('community.ownership_status',{community_id})).can_transfer,false);
  assert.deepEqual(pageErrors,[]);
  t.diagnostic('Real member dialog rejected the wrong password, cancelled safely, required TRANSFER, and transferred ownership to the named recipient.');
});
