import assert from 'node:assert/strict';
import test from 'node:test';
import {request} from 'node:http';
import {randomUUID, randomBytes} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('every management table has an attached range footer', {timeout:120000}, async t => {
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
  await page.getByLabel('Community name',{exact:true}).fill('Table pagination test');
  await page.locator('.page-heading').getByRole('button',{name:'Create community',exact:true}).click();
  await page.waitForURL('**/message-boards');
  await page.getByRole('region',{name:'Selected message board'}).waitFor();
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await page.getByRole('button',{name:'Invite settings',exact:true}).waitFor();
  const managementBase=page.url().match(/^.*\/community-management\/[^/]+/)[0];
  for (const route of ['invites','emojis','roles','roles/channels','roles/categories','members','audit','reports','reports/types','reports/definitions','reports/punishments']) {
    console.log(`Checking ${route}`);
    await page.evaluate(url=>{history.pushState(null,'',url);window.dispatchEvent(new PopStateEvent('popstate'));},`${managementBase}/${route}`);
    const component=route.startsWith('roles/') ? 'access' : route === 'reports/types' || route === 'reports/definitions' ? 'moderation-definitions' : route === 'reports/punishments' ? 'punishments' : route;
    await page.locator(`app-community-${component}`).waitFor();
    await page.locator('table').first().waitFor();
    for (const heading of await page.locator('#management-content h3').all()) {
      assert.doesNotMatch(await heading.innerText(), /\(\d+\)/, `No redundant heading count on ${route}`);
    }
    const footers=page.locator('.table-pagination, app-table-pagination');
    await footers.first().waitFor();
    assert.equal(await footers.count(),await page.locator('table').count(),`Every table has a footer on ${route}`);
    for (const footer of await footers.all()) {
      assert.match(await footer.innerText(),/\d+\u2013\d+ of \d+/);
      const nav=footer.locator('nav');
      assert.equal(await nav.getByRole('button',{name:'Previous page',exact:true}).count(),1);
      assert.equal(await nav.getByRole('button',{name:'Next page',exact:true}).count(),1);
    }
    if (['reports','reports/types','reports/definitions','reports/punishments'].includes(route)) {
      for (const height of [900,600]) {
        await page.setViewportSize({width:1440,height});
        const layout=await page.locator('#management-content').evaluate(el=>{
          const footer=el.querySelector('.table-pagination, app-table-pagination').getBoundingClientRect();
          const frame=el.querySelector('.table-frame').getBoundingClientRect();
          const bounds=el.getBoundingClientRect();
          return {bottom:footer.bottom,expectedBottom:bounds.bottom-parseFloat(getComputedStyle(el).paddingBottom),height:frame.height,overflow:el.scrollHeight-el.clientHeight};
        });
        assert.ok(Math.abs(layout.bottom-layout.expectedBottom)<2,`${route} footer reaches the content bottom: ${JSON.stringify(layout)}`);
        assert.ok(layout.height>300,`${route} table fills remaining height`);
        assert.ok(layout.overflow<2,`${route} does not scroll the whole page`);
      }
      await page.setViewportSize({width:1440,height:900});
    }
    await page.screenshot({path:`test-results/pagination-${route.replaceAll('/','-')}.png`,animations:'disabled'});
    const addName={'reports/types':'Add report type','reports/definitions':'Add default punishment','reports/punishments':'Add punishment'}[route];
    if (addName) {
      const add=page.getByRole('button',{name:addName,exact:true});
      const group=add.locator('..');
      assert.equal(await group.locator('h3').count(),1,'Add button sits beside the table name');
      const addBox=await add.boundingBox();
      const searchBox=await page.getByRole('searchbox').boundingBox();
      assert.ok(addBox && searchBox && addBox.x<searchBox.x && Math.abs(addBox.y-searchBox.y)<5,'Search is on the right');
      await add.click();
      await page.getByRole('dialog').waitFor();
      if (route === 'reports/punishments') {
        await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
        const confirmation=page.getByRole('alertdialog');
        if (await confirmation.isVisible()) await confirmation.getByRole('button',{name:/Discard/}).click();
      } else await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({state:'detached'});
    }
  }
});
