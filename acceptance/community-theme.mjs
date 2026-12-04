import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID, randomBytes} from 'node:crypto';
import {createServer, request} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('community theme saves, reloads, replicates, and selects contrasting text', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'community-theme-');
  const namespace = 'pulchra-account-acceptance-' + randomUUID();
  const lifetime = new AbortController();
  const signal = AbortSignal.any([t.signal, lifetime.signal]);
  let owner, peer, browser, bridge, gateway;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    lifetime.abort();
    await attempt(() => owner?.stop());
    await attempt(() => peer?.stop());
    await attempt(() => bridge?.stop());
    gateway?.closeAllConnections();
    if (gateway?.listening) await attempt(() => new Promise(resolve => gateway.close(resolve)));
    await attempt(() => cleanupCredentials(namespace));
    await attempt(() => cleanupCredentials(namespace + '-peer'));
  });
  const until = async (read, accept, label) => {
    for (let n=0; n<100; n++) {const value=await read();if(accept(value))return value;await delay(250,undefined,{signal});}
    throw new Error(label);
  };
  const open = async (name, port, suffix) => {
    const host = await startAccountHost({consent:true}, {dataRoot:path.join(root,name), credentialService:namespace+suffix,
      listenerPort:port, binary:process.env.PULCHRA_TEST_HOST, signal});
    await host.request('account.enroll', {username:name,passphrase:'Theme!9'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  owner = await open('ThemeOwner', 58980, '');
  await owner.request('community.create', {display_name:'Theme acceptance'});
  let connection = await owner.connectCommunity();
  peer = await open('ThemeMember', 58981, '-peer');
  const invites = await connection.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
  const invite = invites.items.find(item=>!item.revoked&&item.use_count===0);
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  const pending = await until(()=>connection.client.community.joins({kind:'list'}),v=>v.rows.length>0,'join request');
  const join=pending.rows[0];
  await connection.client.community.joins({kind:'review',host_device:join.host_device,request_id:join.request_id,identity_id:join.identity_id,device_id:join.device_id,approve:true});
  await until(()=>peer.request('setup.poll'),v=>v.phase==='complete','admission');await peer.request('network.start');
  connection.stop();connection=await owner.connectCommunity();
  const peerConnection=await peer.connectCommunity();
  const current=await connection.client.community.branding({kind:'get'});
  await assert.rejects(()=>connection.client.community.branding({kind:'update',expected_revision:current.revision,name:current.name,
    description:current.description,theme_color:'red'}));
  await assert.rejects(()=>peerConnection.client.community.branding({kind:'update',expected_revision:current.revision,name:current.name,
    description:current.description,theme_color:'#22c55e'}));
  t.diagnostic('A regular member cannot change the theme.');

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
  const communities=await owner.request('community.list');const id=communities.find(row=>row.active).community_id;
  await page.goto(origin+'/community-management/'+id+'/display');
  const picker=page.getByLabel('Choose theme color');await picker.waitFor();
  const save=page.getByRole('button',{name:'Save changes',exact:true});
  for(const [color,foreground] of [['#ffff00','rgb(0, 0, 0)'],['#0000ff','rgb(255, 255, 255)']]) {
    await picker.fill(color);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()),color);
    await until(()=>save.evaluate(el=>getComputedStyle(el).color),value=>value===foreground,'live foreground transition');
    await save.click();
    await page.getByText('Community profile saved.',{exact:true}).waitFor();
    await until(()=>owner.request('community.list'),rows=>rows.find(row=>row.active)?.theme_color===color,'saved theme');
    await page.reload();await picker.waitFor();
    assert.equal(await page.getByLabel('Theme',{exact:true}).inputValue(),color);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()),color);
    // An unsaved preview must not change the native record or another member's theme.
    await picker.fill('#123456');
    assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),'#123456');
    assert.equal((await owner.request('community.list')).find(row=>row.active)?.theme_color,color);
    await page.getByRole('button',{name:'Discard changes',exact:true}).click();
    assert.equal(await page.getByLabel('Theme',{exact:true}).inputValue(),color);
    assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),color);
    await until(()=>peer.request('community.list'),rows=>rows.find(row=>row.active)?.theme_color===color,'peer theme replication');
    t.diagnostic(color+' saved, reloaded, discarded correctly, and replicated with '+foreground+' text.');
  }
  await page.getByRole('button',{name:'Reset theme to default'}).click();
  assert.equal(await page.getByLabel('Theme',{exact:true}).inputValue(),'#9333ea');
  assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),'');
  assert.equal((await owner.request('community.list')).find(row=>row.active)?.theme_color,'#0000ff');
  await page.getByRole('button',{name:'Discard changes',exact:true}).click();
  assert.equal(await page.getByLabel('Theme',{exact:true}).inputValue(),'#0000ff');
  await picker.fill('#22c55e');
  await page.getByText('Rules & Terms',{exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click();
  await page.locator('app-community-rules').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),'#0000ff');
  t.diagnostic('Reset previews purple without saving; Discard and leaving restore saved blue.');
  await page.screenshot({path:'test-results/community-theme.png'});
  await page.goto(origin+'/community-hub');
  assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),'');
});
