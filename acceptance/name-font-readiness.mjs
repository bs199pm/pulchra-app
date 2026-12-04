import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {compile} from 'sass';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {serveFrontend} from './fixtures/legacy-http/static.mjs';
import {onCleanup} from './test-workspace.mjs';
import path from 'node:path';

test('cold mixed-script names load only required faces together and warm names render synchronously', {timeout:60000}, async t=>{
  const css=compile('src/_bundled-fonts.scss').css+compile('src/_name-fonts.scss').css;
  const bundle=await build({stdin:{contents:`
    import {loadNameFonts} from './src/shared/components/user-display/name-font-readiness.ts';
    import {displayNameStyleLayers} from './src/shared/components/user-display/display-name-style.ts';
    import {decodeNameStyleCode} from './src/core/utils/name-style-code.ts';
    window.prepare=async()=>{
      const element=document.querySelector('#name');
      const style=await decodeNameStyleCode('pns3:AHoOdW5pZnJha3R1cmNvb2v-__4DAAAABQgCAiU__gE4rf7_V_7__QIDA_lzFiwDELmBLgPZRu9aVT_-AWg6_v8p7AoDA-xImR0DELmBJgOoVfdJ');
      Object.assign(element.style,displayNameStyleLayers(style).container);
      return element;
    };
    window.loadNameFonts=loadNameFonts;`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'iife'});
  let browser,server;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>server && new Promise(resolve=>server.close(resolve)));
  });
  server=createServer(async(req,res)=>{
    if(req.url.startsWith('/fonts/'))return serveFrontend(path.resolve('public'),req,res);
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<style>${css}:root{--font-sans:var(--font-bundled-sans),sans-serif}#name{font-family:var(--font-sans);font-size:16px;display:none}</style><span id="name">༺₱µᥣׁׅ֪₵𝔥яą 𖠀 ϻðяཧ༻</span><script>${bundle.outputFiles[0].text}</script>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  let baselineRequests;
  for(const optimized of [false,true]){
    const page=await browser.newPage();
    const requests=[];
    page.on('request',r=>{if(r.url().includes('/fonts/'))requests.push(r.url().split('/').at(-1));});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const result=await page.evaluate(async optimized=>{
      const el=await window.prepare();
      const start=performance.now();
      el.style.display='inline-block';
      const frames=[];
      let finished=false;
      const frame=()=>{
        if(getComputedStyle(el).visibility==='visible'){
          const width=el.getBoundingClientRect().width;
          if(frames.at(-1)?.width!==width)frames.push({ms:performance.now()-start,width});
        }
        if(!finished)requestAnimationFrame(frame);
      };
      if(optimized){
        const pending=window.loadNameFonts(el,el.textContent);
        if(pending){el.style.visibility='hidden';pending.then(()=>el.style.visibility='');}
      }
      requestAnimationFrame(frame);
      await new Promise(resolve=>requestAnimationFrame(resolve));
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      finished=true;
      return {ms:performance.now()-start,frames,warm:optimized ? window.loadNameFonts(el,el.textContent)===null : null};
    },optimized);
    t.diagnostic(JSON.stringify({optimized,...result,requests}));
    if(optimized){
      assert.equal(result.frames.length,1);assert.equal(result.warm,true);
      assert.deepEqual([...requests].sort(),baselineRequests);
    }else baselineRequests=[...requests].sort();
    await page.close();
  }
});
