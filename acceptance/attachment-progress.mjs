import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,copyFile,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import {onCleanup} from './test-workspace.mjs';

test('queued composer files show preparation and acknowledged upload progress',{timeout:180000},async t=>{
  const fixture=await packagedDesktop(t,'attachment-progress-',{withServer:true});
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
      await page.screenshot({path:'test-results/attachment-progress-failure.png'});
      await writeFile('test-results/attachment-progress-failure.txt',await page.locator('body').innerText());
    });
  });
  await page.goto('https://pulchra.mors:'+port+'/community-hub');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.locator('#prototype-display-name').fill('Attachment progress');
  await page.locator('#prototype-description').fill('Real upload progress check');
  await page.locator('.create-community-action').click();
  await page.waitForURL(url=>url.pathname.startsWith('/a/c/'));
  await page.getByRole('button',{name:'Add files',exact:true}).waitFor();
  await page.evaluate(()=>{
    window.uploadProgressLabels=[];
    new MutationObserver(()=>{
      for(const row of document.querySelectorAll('.attachment-processing')){
        const name=row.querySelector('.attachment-info p')?.textContent?.trim();
        const label=row.querySelector('.attachment-type')?.textContent?.trim();
        if(label)window.uploadProgressLabels.push({name,label});
      }
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
  });
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Add files',exact:true}).click();
  await (await chooser).setFiles([
    {name:'first.txt',mimeType:'text/plain',buffer:Buffer.alloc(5*1024*1024,97)},
    {name:'second.png',mimeType:'image/png',buffer:await readFile('acceptance/fixtures/transparent-opening.png')},
  ]);
  await page.waitForFunction(()=>document.querySelectorAll('.attachment:not(.attachment-processing)').length===2,null,{timeout:60000});
  const labels=await page.evaluate(()=>window.uploadProgressLabels);
  assert.ok(labels.some(row=>row.name==='second.png'&&row.label==='Waiting…'),'Second file stays queued');
  assert.ok(labels.some(row=>row.name==='first.txt'&&row.label.includes('prepared')),'Active large file reports preparation');
  assert.ok(labels.some(row=>row.name==='first.txt'&&/^[1-9]\d?% uploaded$/.test(row.label)),'Active upload reports intermediate acknowledged progress');
  assert.ok(labels.some(row=>row.name==='second.png'&&row.label==='Processing…'),'Image conversion reports processing');
  await writeFile('test-results/attachment-progress.json',JSON.stringify({labels:[...new Map(labels.map(row=>[JSON.stringify(row),row])).values()],ready:2},null,2));
  t.diagnostic('Real host upload displayed intermediate percentages, queued state, and image processing before both files became ready.');
});
