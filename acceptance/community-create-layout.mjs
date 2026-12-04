import assert from 'node:assert/strict';
import test from 'node:test';
import {request} from 'node:http';
import {randomUUID, randomBytes} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('community creation keeps its header action visible and submits the real form', {timeout:120000}, async t => {
  const dataRoot=await testDirectory(t,'create-layout-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58800,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());
    bridge.server.closeAllConnections();
    if(bridge.server.listening) await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror',error=>console.error(error.message));
  page.setDefaultTimeout(15000);
  await page.route('**/api/**',async route=>{
    const incoming=route.request();
    const response=await new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:'127.0.0.1:4200'}},res=>{
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject);req.end(incoming.postDataBuffer());
    });await route.fulfill(response);
  });
  await page.goto('http://127.0.0.1:4200');
  await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
  const passphrase=`Layout!9${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('LayoutPreview');
  await page.getByLabel('Password',{exact:true}).fill(passphrase);
  await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  await mkdir('test-results',{recursive:true});
  assert.equal(await page.locator('.my-communities .section-heading').getByRole('button',{name:'Create community',exact:true}).count(),1);
  assert.equal(await page.locator('.discovery-section').getByRole('button',{name:'Create community',exact:true}).count(),0);
  for(const viewport of [{width:1440,height:700},{width:390,height:600}]) {
    await page.setViewportSize(viewport);
    const heading=page.locator('.community-hub-page > .page-heading');
    const before=await heading.boundingBox();
    const scroll=page.locator('.community-hub-page > .hub-content');
    await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    const after=await heading.boundingBox(), scrollBox=await scroll.boundingBox();
    assert.ok(before && after && Math.abs(before.y-after.y)<1,'Hub header stays fixed while scrolling');
    assert.ok(scrollBox && Math.abs(scrollBox.x+scrollBox.width-viewport.width)<2,'Hub scrollbar reaches the page edge');
    assert.equal(await scroll.evaluate(el=>el.scrollWidth<=el.clientWidth),true,'Hub has no horizontal overflow');
    await scroll.evaluate(el=>{el.scrollTop=0;});
    await page.screenshot({path:`test-results/community-hub-${viewport.width}.png`,animations:'disabled'});
  }
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  const create=page.locator('.page-heading').getByRole('button',{name:'Create community',exact:true});
  assert.equal(await create.isDisabled(),true);
  await page.getByLabel('Community name',{exact:true}).fill('The Reading Room');
  await page.getByLabel('Description Optional').fill('A place to share good books and better conversations.');
  assert.equal(await create.isEnabled(),true);
  assert.equal(await page.locator('.public-disclosure').count(),0);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/create-community-desktop.png',animations:'disabled'});
  for(const viewport of [{width:1440,height:700},{width:390,height:760}]) {
    await page.setViewportSize(viewport);
    const scroll=page.locator('.community-create .onboarding-content');
    await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    const scrollBox=await scroll.boundingBox();
    assert.ok(scrollBox && Math.abs(scrollBox.x+scrollBox.width-viewport.width)<2,
      `Scrollbar is at the page edge: ${JSON.stringify({viewport,scrollBox})}`);
    const box=await create.boundingBox();
    assert.ok(box && box.y>=0 && box.y+box.height<=viewport.height,'Create stays within the viewport after scrolling');
    assert.equal(await page.locator('.community-create').evaluate(el=>el.scrollWidth<=el.clientWidth),true,'No horizontal overflow');
  }
  await page.screenshot({path:'test-results/create-community-mobile.png',animations:'disabled'});
  await page.setViewportSize({width:1440,height:900});
  await page.locator('.community-create .onboarding-content').evaluate(el=>{el.scrollTop=0;});
  await page.getByRole('button',{name:/Public Discoverable/}).click();
  await page.getByText('What appears publicly?',{exact:true}).click();
  assert.ok(await page.getByText(/Public listings share the community name/).isVisible());
  await page.getByRole('button',{name:/Private Invite only/}).click();
  await create.click();
  await page.waitForURL('**/message-boards');
  await page.getByRole('region',{name:'Selected message board'}).waitFor();
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await page.getByRole('button',{name:'Invite settings',exact:true}).waitFor();
  assert.equal(await page.locator('#invite-policy-heading').count(),0);
  assert.equal(await page.locator('table').count(),2);
  for (const range of await page.locator('.pagination-range').all()) assert.equal((await range.innerText()).trim(),'0\u20130 of 0');
  await page.screenshot({path:'test-results/invite-management-tables.png',animations:'disabled'});
  await page.getByRole('button',{name:'Invite settings',exact:true}).click();
  const settingsDialog=page.getByRole('dialog',{name:'Community invite settings',exact:true});
  await settingsDialog.locator('#invite-default-hours').fill('48');
  await settingsDialog.getByRole('button',{name:'Save invite settings',exact:true}).click();
  await settingsDialog.getByText('Invite settings saved.',{exact:true}).waitFor();
  await page.screenshot({path:'test-results/invite-settings-dialog.png',animations:'disabled'});
  await settingsDialog.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Invite settings',exact:true}).click();
  assert.equal(await settingsDialog.locator('#invite-default-hours').inputValue(),'48');
  await page.setViewportSize({width:390,height:850});
  await page.screenshot({path:'test-results/invite-settings-mobile.png',animations:'disabled'});
  assert.equal(await settingsDialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await settingsDialog.getByRole('button',{name:'Close',exact:true}).click();
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:'Create invite link',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Create an invite link',exact:true});
  await dialog.locator('#community-invite-mode').waitFor();
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:850});
    const cancel=await dialog.getByRole('button',{name:'Cancel',exact:true}).boundingBox();
    const submit=await dialog.getByRole('button',{name:'Create invite link',exact:true}).boundingBox();
    assert.ok(cancel && submit && Math.abs(cancel.y-submit.y)<2,'Cancel and Create share one footer row');
    await page.screenshot({path:`test-results/invite-dialog-${width}.png`,animations:'disabled'});
    const dimensions=await dialog.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,children:[...el.querySelectorAll('*')].filter(child=>child.getBoundingClientRect().right>el.getBoundingClientRect().right).map(child=>({tag:child.tagName,id:child.id,width:child.getBoundingClientRect().width}))}));
    assert.ok(dimensions.scroll<=dimensions.width,`Invite dialog does not overflow horizontally at ${width}: ${JSON.stringify(dimensions)}`);
  }
  await dialog.getByRole('switch',{name:'Unlimited joins',exact:true}).click();
  await dialog.getByRole('switch',{name:'Never expires',exact:true}).click();
  await dialog.locator('#community-invite-limit').waitFor({state:'detached'});
  await dialog.locator('#community-invite-expiry').waitFor({state:'detached'});
  assert.equal(await dialog.locator('#community-invite-limit').count(),0);
  assert.equal(await dialog.locator('#community-invite-expiry').count(),0);
  await dialog.getByRole('button',{name:'Create invite link',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await page.locator('#invite-links-heading').getByText('Invite links',{exact:true}).waitFor();
  await page.getByRole('button',{name:/^Copy invite /}).waitFor();
  assert.equal((await page.locator('.pagination-range').first().innerText()).trim(),'1\u20131 of 1');
  const footer=page.locator('.table-pagination').first();
  const frame=footer.locator('xpath=preceding-sibling::*[1]');
  const footerBox=await footer.boundingBox(), frameBox=await frame.boundingBox();
  assert.ok(footerBox && frameBox && Math.abs(footerBox.y-frameBox.y-frameBox.height)<2,'Pagination attaches to the table border');
  await page.screenshot({path:'test-results/management-pagination.png',animations:'disabled'});
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('link',{name:'Emojis & soundbites',exact:true}).click();
  for (const [searchName, addName, dialogName] of [
    ['Search emojis','Add emoji','Add emoji'],
    ['Search soundbites','Add soundbite','Add soundbite'],
  ]) {
    const search=page.getByRole('searchbox',{name:searchName,exact:true});
    await search.fill('no_matches');
    const header=search.locator('..');
    const add=header.getByRole('button',{name:addName,exact:true});
    const addBox=await add.boundingBox(), searchBox=await search.boundingBox();
    assert.ok(addBox && searchBox && searchBox.x>addBox.x+addBox.width,'Search is to the right of title and add button');
    await add.click();
    const mediaDialog=page.getByRole('dialog',{name:dialogName,exact:true});
    await mediaDialog.waitFor();
    await mediaDialog.getByRole('button',{name:'Cancel',exact:true}).click();
    await search.fill('');
  }
  await page.screenshot({path:'test-results/community-media-tables.png',animations:'disabled'});
  await page.setViewportSize({width:1440,height:600});
  const mediaScroll=page.locator('#management-content');
  const mediaBox=await mediaScroll.boundingBox();
  assert.ok(mediaBox && Math.abs(mediaBox.x+mediaBox.width-1440)<2,'Media page scrollbar reaches the page edge');
  assert.equal(await mediaScroll.evaluate(el=>el.scrollHeight>el.clientHeight+1),false,'Media tables scroll inside the page');
  for (const label of ['Community emojis','Community soundbite table']) {
    const tableViewport=page.getByRole('region',{name:label,exact:true});
    assert.equal(await tableViewport.evaluate(el=>getComputedStyle(el).overflowY),'auto');
  }
  await page.screenshot({path:'test-results/community-media-scrollbar.png',animations:'disabled'});
  await page.getByRole('link',{name:'Roles & Access',exact:true}).click();
  const roleAdd=page.getByRole('button',{name:'Create role',exact:true});
  await roleAdd.waitFor();
  const titleBox=await page.locator('#role-list-heading').boundingBox();
  const plusBox=await roleAdd.boundingBox();
  const roleSearch=await page.getByRole('searchbox',{name:'Search roles',exact:true}).boundingBox();
  assert.ok(titleBox && plusBox && roleSearch && plusBox.x>titleBox.x && plusBox.x<roleSearch.x && Math.abs(plusBox.y-roleSearch.y)<5);
  await page.screenshot({path:'test-results/community-roles-header.png',animations:'disabled'});
  await roleAdd.click();
  await page.getByRole('heading',{name:'Create role',exact:true}).waitFor();
});
