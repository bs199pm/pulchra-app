import assert from 'node:assert/strict';
import test from 'node:test';
import {writeFile, mkdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('Insights Chart.js renders, updates and resizes without a chart data dropdown', {timeout:90000}, async t=>{
  const dir=await testDirectory(t,'insights-chart-');
  const source=path.resolve('src/pages/community-management/insights-chart.component').replaceAll('\\','/');
  await writeFile(path.join(dir,'main.ts'),`
    import '@angular/compiler';
    import {Component,signal} from '@angular/core';
    import {bootstrapApplication} from '@angular/platform-browser';
    import {Chart} from 'chart.js';
    import {InsightsChartComponent} from '${source}';
    @Component({selector:'test-root',imports:[InsightsChartComponent],template:
      '<app-insights-chart title="Daily activity" [dates]="dates()" [series]="series()" />'})
    class Fixture {
      dates=signal(Array.from({length:14},(_,i)=>Date.UTC(2026,9,15+i)));
      series=signal([{label:'Active members',values:[null,null,0,1,2,1,3,2,4,3,2,4,5,3]},
        {label:'Participants',values:[null,null,0,0,1,0,2,1,1,2,1,2,3,1]}]);
      constructor(){Object.assign(window,{fixture:this,Chart});}
    }
    bootstrapApplication(Fixture);
  `);
  await writeFile(path.join(dir,'tsconfig.json'),JSON.stringify({compilerOptions:{target:'ES2022',module:'ES2022',moduleResolution:'bundler',experimentalDecorators:true,skipLibCheck:true,strict:true,lib:['ES2022','DOM'],outDir:'compiled',rootDir:path.resolve('.')},angularCompilerOptions:{strictTemplates:true},files:['main.ts']}));
  execFileSync(process.execPath,['node_modules/@angular/compiler-cli/bundles/src/bin/ngc.js','-p',path.join(dir,'tsconfig.json')],{stdio:'pipe'});
  const compiled=path.join(dir,'compiled',path.relative('.',dir),'main.js');
  // The fixture's absolute TS import is resolved to the compiler-emitted component.
  const component=path.join(dir,'compiled/src/pages/community-management/insights-chart.component.js');
  const result=await build({entryPoints:[compiled],bundle:true,write:false,format:'iife',plugins:[{name:'compiled-chart',setup(b){b.onResolve({filter:/insights-chart\.component$/},()=>({path:component}));}}]});
  let browser,server;
  onCleanup(t,async attempt=>{await attempt(()=>browser?.close());await attempt(()=>new Promise(resolve=>server?.close(resolve)));});
  const html=`<style>body{margin:24px;background:#10071c;color:#eee;font:14px Arial;--primary:#973afa;--info:#609dff;--muted-foreground:#afa8bd;--border:#382948;--popover:#22162f;--popover-foreground:#fff;--ring:#973afa}test-root{display:block;max-width:600px;padding:20px;border:1px solid var(--border);border-radius:12px}</style><test-root></test-root><script>${result.outputFiles[0].text}</script>`;
  server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html)});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>window.Chart?.getChart(document.querySelector('canvas'))?.width>0);
  assert.equal(await page.evaluate(()=>window.Chart.getChart(document.querySelector('canvas')).data.datasets[0].data[0]),null);
  assert.equal(await page.getByText('View chart data').count(),0);
  assert.equal(await page.locator('details, table').count(),0);
  const point=await page.evaluate(()=>{const c=window.Chart.getChart(document.querySelector('canvas'));const p=c.getDatasetMeta(0).data[10];const r=c.canvas.getBoundingClientRect();return {x:r.x+p.x,y:r.y+p.y};});
  await page.mouse.move(point.x,point.y);
  await page.waitForFunction(()=>window.Chart.getChart(document.querySelector('canvas')).tooltip.opacity===1);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/insights-chart.png'});
  await page.evaluate(()=>document.body.style.setProperty('--primary','#ff8800'));
  await page.waitForFunction(()=>window.Chart.getChart(document.querySelector('canvas')).data.datasets[0].borderColor==='#ff8800');
  await page.evaluate(()=>window.originalChart=window.Chart.getChart(document.querySelector('canvas')));
  await page.evaluate(()=>window.fixture.series.set([{label:'Active members',values:Array(14).fill(7)}]));
  await page.waitForFunction(()=>window.Chart.getChart(document.querySelector('canvas')).data.datasets[0].data[0]===7);
  assert.equal(await page.evaluate(()=>window.Chart.getChart(document.querySelector('canvas'))===window.originalChart),true,'Refresh must preserve the rendered chart instance');
  await page.setViewportSize({width:390,height:700});
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=390);
  assert.deepEqual(errors,[]);
});
