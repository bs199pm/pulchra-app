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

test('idle metadata stays quiet and actual presence changes refresh both views', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'metadata-events-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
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
  console.log('[metadata acceptance] Creating disposable host',credentialService);
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58927,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,timeout:30000,log:()=>{}});
  await host.request('account.prepare');
  await host.request('account.enroll',{username:'MetadataAcceptance',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Metadata events',description:'',visibility:'private'});
  console.log('[metadata acceptance] Community created; opening UI');
  bridge=createBridge({launch:async()=>host,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  proxy=createServer((incoming,outgoing)=>{
    const upstream=request({hostname:'127.0.0.1',port:incoming.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},response=>{
      outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);
    });
    upstream.on('error',error=>outgoing.destroy(error));outgoing.on('close',()=>upstream.destroy());incoming.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  const counts={'community.list':0,'community.realtimeSnapshot':0};
  page.on('request',req=>{if(req.url().endsWith('/api/invoke')) {const command=req.postDataJSON()?.command;if(command in counts)counts[command]++;}});
  page.on('pageerror',error=>console.log('[metadata acceptance] browser error',error.message));
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  await page.getByRole('region',{name:'Selected message board'}).waitFor({timeout:20000});
  await delay(6500);
  assert.ok(counts['community.list']>0 && counts['community.realtimeSnapshot']>0,JSON.stringify(counts));
  const before={...counts};
  console.log('[metadata acceptance] Checking 12 idle seconds',before);
  await delay(12000);
  assert.deepEqual(counts,before,'Neither metadata operation should repeat while idle');
  const session=await host.connectCommunity();
  const responseFor=command=>page.waitForResponse(response=>response.url().endsWith('/api/invoke')
    && response.request().postDataJSON()?.command===command,{timeout:10000});
  const realtime=responseFor('community.realtimeSnapshot'),catalog=responseFor('community.list');
  console.log('[metadata acceptance] Changing presence');
  await session.client.community.updatePresence({presence:'busy'});
  const [profiles,communities]=await Promise.all([realtime.then(r=>r.json()),catalog.then(r=>r.json())]);
  assert.ok(profiles.value.some(row=>row.presence==='busy'),'Realtime view receives the actual status change');
  assert.ok(communities.value.some(row=>row.presence_counts?.busy===1),'Catalog receives changed presence counts');
  console.log('[metadata acceptance] Checking typing expiry without catalog reads');
  const catalogReads=counts['community.list'];
  const {channels}=await session.client.channel.listCommunity();
  assert.match(channels[0]?.id ?? '',/^[a-f0-9]{64}$/);
  const typing=responseFor('community.realtimeSnapshot');
  await session.client.message.setTyping(true,{channelId:channels[0].id});
  assert.ok((await (await typing).json()).value.some(row=>row.typing_channel_ids.length));
  const expired=await page.waitForResponse(async response=>response.url().endsWith('/api/invoke')
    && response.request().postDataJSON()?.command==='community.realtimeSnapshot'
    && (await response.json()).value.every(row=>row.typing_channel_ids.length===0),{timeout:10000});
  assert.equal(expired.status(),200);
  assert.equal(counts['community.list'],catalogReads,'Typing and its expiry must not reload the catalog');
  console.log('[metadata acceptance] PASS: idle reads stopped; actual changes and expiry refreshed their views');
});
