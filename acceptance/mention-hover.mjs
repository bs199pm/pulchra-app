import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {compileString} from 'sass';
import {chromium} from 'playwright';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import path from 'node:path';
import {readFile} from 'node:fs/promises';

test('channel and role mentions keep their hover color during live editor refreshes',async t=>{
  const directory=await testDirectory(t,'mention-hover-'),script=path.join(directory,'editor.js');
  await build({stdin:{contents:`import {EditableMarkdown} from './src/shared/components/message-text-editor/editable-markdown';
    window.mount = source => {
      const editor=new EditableMarkdown(document.querySelector('#editor'),()=>undefined,
        value=>value===source ? source.startsWith('<#')?'# Announcements':'@ Moderator':undefined,()=> '#60a5fa');
      window.refresh=()=>editor.render('check out '+source); window.refresh();
    };`,resolveDir:process.cwd()},bundle:true,platform:'browser',outfile:script});
  const css=compileString('@use "./src/message-formatting" as m; @include m.message-formatting;',{loadPaths:[process.cwd()]}).css;
  const browser=await chromium.launch({channel:'msedge',headless:true});
  onCleanup(t,attempt=>attempt(()=>browser.close()));
  const page=await browser.newPage();
  await page.setContent(`<style>body{padding:40px;background:#210000;color:white;font:16px Arial}${css}</style><div id="editor" contenteditable="true"></div>`);
  await page.addScriptTag({content:await readFile(script,'utf8')});
  for(const source of ['<#scope_'+'a'.repeat(52)+'>','<@&moderator>']){
    await page.evaluate(source=>window.mount(source),source);
    await page.locator('.editor-mention').hover();
    await page.waitForTimeout(180);
    const expected=await page.locator('.editor-mention').evaluate(el=>getComputedStyle(el).backgroundColor);
    const colors=await page.evaluate(async()=>{
      const colors=[];
      for(let refresh=0;refresh<5;refresh++){
        window.refresh();
        for(let frame=0;frame<8;frame++){
          await new Promise(requestAnimationFrame);
          // rAF runs before hit testing/paint. Sample the painted hover state,
          // not the transient pre-paint state of a newly inserted element.
          await new Promise(resolve=>setTimeout(resolve,0));
          colors.push(getComputedStyle(document.querySelector('.editor-mention')).backgroundColor);
        }
      }
      return [...new Set(colors)];
    });
    assert.deepEqual(colors,[expected],source+' should remain highlighted under a stationary pointer');
  }
});
