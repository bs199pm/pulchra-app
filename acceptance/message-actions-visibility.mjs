import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from 'sass';
import {encapsulateStyle} from '@angular/compiler';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';

test('message actions choose one bar after dialog focus restoration, hover, and an open menu', async t => {
  let browser;
  onCleanup(t, async attempt => {await attempt(() => browser?.close());});
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page = await browser.newPage();
  const css = encapsulateStyle(compile('src/shared/components/message-actions/message-actions.component.scss').css, 'actions');
  await page.setContent('<style>.message-container{position:relative;height:150px;margin:30px;background:#eee}message-actions{--popover:white;--border:black;--radius:5px}</style><div class="message-container" id="one">First<message-actions></message-actions></div><div class="message-container" id="two">Second<message-actions></message-actions></div><dialog><button id="close">Close report</button></dialog>');
  await page.evaluate(css => {
    for (const bar of document.querySelectorAll('message-actions')) {
      bar.setAttribute('_nghost-actions', '');
      const root=bar;
      root.innerHTML=`<style>${css}</style><button>Report message</button>`;
      root.querySelector('button').onclick=()=>document.querySelector('dialog').showModal();
    }
    document.querySelector('#close').onclick=()=>document.querySelector('dialog').close();
  }, css);
  const visible = () => page.locator('message-actions').evaluateAll(bars => bars.filter(bar=>getComputedStyle(bar).opacity==='1').map(bar=>bar.parentElement.id));
  await page.locator('#one').hover();
  await page.locator('#one message-actions button').click();
  await page.locator('#close').click();
  await page.locator('#two').hover();
  assert.deepEqual(await visible(), ['two'], 'restored focus must not keep a second toolbar visible');
  await page.locator('#one message-actions').evaluate(bar=>bar.classList.add('actions-open'));
  assert.deepEqual(await visible(), ['one'], 'an open menu must take priority over hover');
  await page.locator('#one message-actions').evaluate(bar=>bar.classList.remove('actions-open'));
  await page.mouse.move(0,0);
  await page.locator('#one message-actions button').focus();
  assert.deepEqual(await visible(), ['one'], 'keyboard focus still reveals its toolbar');
});
