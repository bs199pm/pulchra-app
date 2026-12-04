import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {compileString} from 'sass';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';

test('repeating name gradients render the same pattern across the animation loop', {timeout:60000}, async t => {
  let browser;
  onCleanup(t, async attempt => { await attempt(() => browser?.close()); });
  const bundle = await build({stdin: {contents: `
    import {displayNameStyleLayers} from './src/shared/components/user-display/display-name-style';
    import {nameGradientBackground, nameGradientAnimation} from './src/core/utils/name-gradient';
    Object.assign(window, {displayNameStyleLayers, nameGradientBackground, nameGradientAnimation});
  `, resolveDir: process.cwd(), loader:'ts'}, bundle:true, write:false, platform:'browser'});
  const css = compileString('@use "member-name-presentation" as names; @include names.member-name-presentation;', {loadPaths:['src']}).css;
  browser = await chromium.launch({channel:'msedge', headless:true});
  const page = await browser.newPage({viewport:{width:600,height:160}, reducedMotion:'no-preference'});
  await page.setContent(`<style>${css} body {margin:0;background:#20192d} #pattern {width:580px;height:140px;font:bold 60px sans-serif}</style><div id="pattern"></div>`);
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const pattern = page.locator('#pattern');
  const frame = async time => {
    await pattern.evaluate((el,time) => {
      for (const animation of el.getAnimations()) { animation.pause(); animation.effect.updateTiming({iterations:1,fill:'both'}); animation.currentTime=time; }
    }, time);
    return (await pattern.screenshot({animations:'allow'})).toString('base64');
  };
  const difference = (a,b) => page.evaluate(async ([a,b]) => {
    const pixels = async value => {
      const image = new Image(); image.src='data:image/png;base64,'+value; await image.decode();
      const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
      const ctx=canvas.getContext('2d'); ctx.drawImage(image,0,0); return ctx.getImageData(0,0,image.width,image.height).data;
    };
    const x=await pixels(a), y=await pixels(b);
    return x.reduce((sum,value,index)=>sum+Math.abs(value-y[index]),0)/x.length;
  }, [a,b]);
  for (const surface of ['editor','name']) for (const type of ['radial','linear','conic']) for (const speed of [10,-10]) {
    await pattern.evaluate((el,{surface,type,speed}) => {
      const layer={type,angle:90,repeating:true,size:58,x:-215,y:236,animationSpeed:speed,blendMode:'difference',
        stops:[{color:'#ec4899',position:29},{color:'#40b989',position:38},{color:'#a347ff',position:73}]};
      const layers=[layer];
      const style=surface==='editor' ? {...window.nameGradientBackground(layers,0),animation:window.nameGradientAnimation(layers)}
        : window.displayNameStyleLayers({effect:'gradient',type:'radial',layers,animated:true,animationSpeed:speed,colorStop1:'#ec4899',letterSpacing:0},true).fill;
      el.removeAttribute('style'); el.textContent=surface==='name'?'Smooth pattern':'';
      for (const [key,value] of Object.entries(style)) el.style.setProperty(key,value);
    }, {surface,type,speed});
    const start=await frame(0), end=await frame(2000);
    const seam=await difference(start,end);
    t.diagnostic(`${surface} ${type} speed ${speed}: loop pixel difference ${seam.toFixed(4)}`);
    assert(seam<0.5, `${surface} ${type}: loop must return to the same pattern, difference=${seam}`);
    assert(await difference(start,await frame(1000))>1, 'The pattern must actually animate');
    assert(await difference(await frame(1999),await frame(1))<1, 'Adjacent frames across the loop stay continuous');
  }
});
