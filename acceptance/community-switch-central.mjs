import test from 'node:test';
import {createHash} from 'node:crypto';
import {newRequestId} from '@pulchra/standard-library/browser';
import assert from 'node:assert/strict';
import {mkdir,copyFile,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import {onCleanup} from './test-workspace.mjs';

test('community switching restores isolated catalogs and history without rereading unchanged catalogs',{timeout:180000},async t=>{
  const hostPath=process.env.PULCHRA_SWITCH_HOST_BINARY;
  const hostArtifact=hostPath?{path:path.resolve(hostPath),sha256:createHash('sha256').update(await readFile(hostPath)).digest('hex')}:undefined;
  const fixture=await packagedDesktop(t,'community-switch-',{withServer:true,hostArtifact});
  const certificate=path.join(fixture.directory,'browser');
  await mkdir(certificate);
  const source=process.env.PULCHRA_TEST_BROWSER_CERTIFICATE;
  assert.ok(source,'Set PULCHRA_TEST_BROWSER_CERTIFICATE to the trusted browser certificate directory');
  for(const file of ['tls.json','server.pfx'])await copyFile(path.join(source,file),path.join(certificate,file));
  Object.assign(fixture.env,{PULCHRA_V2_BROWSER_DIRECTORY:certificate,
    PULCHRA_V2_UI_DIRECTORY:path.resolve('.package-work/ui/browser'),PULCHRA_V2_BROWSER_TLS_PORT:'0',PULCHRA_V2_BROWSER_HTTP_PORT:'0'});
  await fixture.launch();await fixture.enroll();
  await fixture.client.account.setLockOnBlur({enabled:false,passphrase:fixture.password,code:null});
  await fixture.close();
  const port=(await readFile(path.join(certificate,'port'),'utf8')).trim();
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--host-resolver-rules=MAP pulchra.mors 127.0.0.1','--no-proxy-server']});
  onCleanup(t,attempt=>attempt(()=>browser.close()));
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  onCleanup(t,async attempt=>{
    if(!t.passed)await attempt(async()=>{
      await page.screenshot({path:'test-results/community-switch-failure.png'});
      await writeFile('test-results/community-switch-failure.txt',await page.locator('body').innerText());
    });
  });
  await page.goto('https://pulchra.mors:'+port+'/community-hub');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.locator('#prototype-display-name').fill('Viewed community');
  await page.locator('#prototype-description').fill('Community list regression');
  await page.locator('.create-community-action').click();
  await page.waitForURL(url=>url.pathname.startsWith('/a/c/'));
  const viewed=new URL(page.url()).pathname.split('/')[3];
  const createGroup=async(scope,name)=>{
    const catalog=await fixture.client.groups.read(scope);
    const group={id:'cg_'+newRequestId(),name,description:'',position:0};
    await fixture.client.groups.change({requestId:newRequestId(),scopeId:scope,revision:Number(catalog.communityRevision),change:{kind:'put',group}});
  };
  await createGroup(viewed,'Category A');
  const createChannel=async(scope,name)=>fixture.client.channel.create({requestId:newRequestId(),parentScopeId:scope,parentRevision:Number((await fixture.client.community.ownership(scope)).revision),name,private:false});
  await createChannel(viewed,'Only A');
  await page.locator('.channel-button').filter({hasText:'Only A'}).click();
  const send=async body=>{
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(body);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.locator('[data-message-id]').filter({hasText:body}).first().waitFor();
    await page.waitForFunction(()=>!document.querySelector('[aria-label="New message text"]')?.textContent);
  };
  await send('History from A');
  const other=await fixture.client.community.create({requestId:newRequestId(),name:'Other community',description:'Switch target',visibility:'private'});
  await createGroup(other.scopeId,'Category B');
  await createChannel(other.scopeId,'Only B');
  await fixture.client.community.select({scopeId:viewed});
  const network=[];
  const timings=[];
  page.on('requestfinished',request=>{
    const timing=request.timing();
    if(request.url().includes('/v1/'))network.push({path:new URL(request.url()).pathname,start:timing.startTime,duration:Math.round(timing.responseEnd),request:Math.round(timing.requestStart),response:Math.round(timing.responseStart)});
  });
  const switchTo=async(name,id)=>{
    await page.getByRole('button',{name:'Open communities',exact:true}).click();
    await page.evaluate(({name,id})=>{
      window.switchTiming={id,start:null,ready:null};
      document.addEventListener('click',event=>{
        if(event.target.closest('button')?.getAttribute('aria-label')==='Open '+name)window.switchTiming.start=performance.now();
      },{capture:true,once:true});
      const check=()=>{
        const timing=window.switchTiming;
        const names=[...document.querySelectorAll('.channel-button')].map(e=>e.textContent);
        const wanted=name==='Viewed community'?'Only A':'Only B';
        const unwanted=name==='Viewed community'?'Only B':'Only A';
        if(timing.start!==null && location.pathname==='/a/c/'+id && names.some(n=>n.includes(wanted)) && !names.some(n=>n.includes(unwanted))
            && document.querySelector('[aria-label="New message text"]') && !document.querySelector('.channel-message-area app-skeleton-layout')
            && !document.querySelector('.channel-message-area [role="alert"]'))timing.ready=performance.now()-timing.start;
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    },{name,id});
    const start=performance.now();
    await page.getByRole('button',{name:'Open '+name,exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/a/c/'+id);
    await page.waitForFunction(()=>window.switchTiming.ready!==null);
    const ready=await page.evaluate(()=>window.switchTiming.ready);
    timings.push({name,ready});
    t.diagnostic(name+' usable in '+Math.round(ready)+' ms (automation '+Math.round(performance.now()-start)+' ms)');
    await writeFile('test-results/community-switch-network.json',JSON.stringify(network,null,2));
  };
  await switchTo('Other community',other.scopeId);
  await page.locator('.channel-button').filter({hasText:'Only B'}).click();
  await send('History from B');
  let release;
  const gate=new Promise(resolve=>release=resolve);
  let reads=0;
  await page.route('**/v1/channels/list',async route=>{reads++;await gate;await route.continue().catch(()=>{});});
  try {
    await switchTo('Viewed community',viewed);
    await page.locator('.channel-button').filter({hasText:'Only A'}).waitFor({timeout:3000});
    assert.equal(await page.locator('.channel-button').filter({hasText:'Only B'}).count(),0);
    await page.locator('[data-message-id]').filter({hasText:'History from A'}).first().waitFor({timeout:3000});
    await page.locator('.channel-group-label').filter({hasText:'Category A'}).waitFor({timeout:3000});
    assert.equal(await page.locator('.channel-group-label').filter({hasText:'Category B'}).count(),0);
    assert.equal(reads,0,'An unchanged warm community must not reload its channel catalog');
    await switchTo('Other community',other.scopeId);
    await page.locator('.channel-button').filter({hasText:'Only B'}).waitFor({timeout:3000});
    assert.equal(await page.locator('.channel-button').filter({hasText:'Only A'}).count(),0);
    await page.locator('[data-message-id]').filter({hasText:'History from B'}).first().waitFor({timeout:3000});
    await page.locator('.channel-group-label').filter({hasText:'Category B'}).waitFor({timeout:3000});
    assert.equal(await page.locator('.channel-group-label').filter({hasText:'Category A'}).count(),0);
    assert.equal(reads,0);
  } finally {release();await page.unrouteAll({behavior:'wait'});}
  await createChannel(viewed,'Added while away');
  await switchTo('Viewed community',viewed);
  await page.locator('.channel-button').filter({hasText:'Added while away'}).waitFor();
  assert.equal(await page.locator('.channel-button').filter({hasText:'Only B'}).count(),0);
  await page.screenshot({path:'test-results/community-switch.png'});
  await writeFile('test-results/community-switch-timings.json',JSON.stringify(timings,null,2));
  assert.ok(timings.every(row=>row.ready<500),`500 ms budget exceeded: ${JSON.stringify(timings)}`);
});



