import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {writeFile, readFile, mkdir} from 'node:fs/promises';
import {randomBytes, createHash} from 'node:crypto';
import path from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {testDirectory, onCleanup} from './test-workspace.mjs';

test('HST-16 first ordinary rendered v2 boundary', {timeout:180000}, async t => {
  const root=await testDirectory(t,'host-v2-baseline-');
  const binary=process.env.PULCHRA_V2_BINARY;
  assert.ok(binary,'Set PULCHRA_V2_BINARY to the guarded v2 executable');
  const report={package:'HST-16a',status:'FAIL',hostSha256:createHash('sha256').update(await readFile(binary)).digest('hex'),
    limits:'First rendered frontend boundary only; no account, server enrollment, messaging or offline/UI acceptance.'};
  let host,angular,browser,hostLog='',angularLog='';
  onCleanup(t, async attempt => {
    await attempt(()=>browser?.close());
    for(const child of [host,angular]) await attempt(async()=>{
      if(!child || child.exitCode!==null)return;
      const exited=once(child,'exit');
      if(process.platform==='win32') {
        const stop=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        await once(stop,'exit');
      } else child.kill();
      await exited;
    });
    await attempt(async()=>{
      await mkdir('test-results',{recursive:true});
      report.cleanup='owned browser, host, Angular dev server and disposable directory; no account created';
      await writeFile('test-results/host-v2-baseline.json',JSON.stringify(report,null,2)+'\n');
      await writeFile('test-results/host-v2-baseline-serve.log',angularLog);
    });
  });
  try {
    const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');
    const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
    const uiOrigin=`http://127.0.0.1:${port}`,token=randomBytes(32).toString('hex');
    const config=path.join(root,'host.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(root,'host-data'),local_token_stdin:true,browser_origins:[uiOrigin]}));
    host=spawn(binary,['--config',config],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    host.stderr.on('data',data=>{hostLog+=data;});
    const lines=createInterface({input:host.stdout});
    const originPromise=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('V2 startup deadline: '+hostLog)),15000);
      host.once('error',error=>{clearTimeout(timer);reject(error);});
      host.once('exit',code=>{clearTimeout(timer);reject(new Error('V2 exit '+code+': '+hostLog));});
      lines.on('line',line=>{if(line.startsWith('listening ')){clearTimeout(timer);resolve('http://'+line.slice(10));}});
    });
    host.stdin.end(token);
    const hostOrigin=await originPromise;
    angular=spawn(process.execPath,['node_modules/@angular/cli/bin/ng.js','serve','--host','127.0.0.1','--port',String(port)],
      {windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NG_CLI_ANALYTICS:'false'}});
    angular.stdout.on('data',data=>{angularLog+=data;});angular.stderr.on('data',data=>{angularLog+=data;});
    let ready=false;
    for(let index=0;index<100;index++){
      if(angular.exitCode!==null)throw new Error('Angular serve exited: '+angularLog.slice(-2000));
      try {if((await fetch(uiOrigin,{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}
      await delay(500);
    }
    assert.ok(ready,'Angular dev server readiness deadline');
    browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    const page=await browser.newPage();
    await page.addInitScript(({hostOrigin,token})=>{window.pulchraDesktop={hostOrigin,hostToken:token,onOpenLink:()=>()=>{}};},{hostOrigin,token});
    const responses=[],errors=[],consoleErrors=[],failedRequests=[],requests=[];
    report.responses=responses;report.pageErrors=errors;report.consoleErrors=consoleErrors;report.failedRequests=failedRequests;report.requests=requests;
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
    page.on('request',request=>{if(request.url().startsWith(hostOrigin))requests.push({path:new URL(request.url()).pathname,hasLocalAuthorization:Boolean(request.headers().authorization)});});
    page.on('requestfailed',request=>{if(request.url().startsWith(hostOrigin))failedRequests.push({path:new URL(request.url()).pathname,error:request.failure()?.errorText});});
    page.on('response',response=>{if(response.url().startsWith(hostOrigin))responses.push({path:new URL(response.url()).pathname,status:response.status(),hasLocalAuthorization:Boolean(response.request().headers().authorization)});});
    await page.goto(uiOrigin);
    await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor({timeout:10000});
    await delay(1500);
    report.firstBoundary=responses.find(response=>response.status>=400);
    report.responses=responses;report.pageErrors=errors;report.renderedText=await page.locator('body').innerText();
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/host-v2-baseline.png'});
    if(report.firstBoundary){assert.equal(report.firstBoundary.status,403);assert.equal(report.firstBoundary.hasLocalAuthorization,false);report.status='BASELINE_PASS';}
    else {assert.ok(consoleErrors.length||failedRequests.length,'No observed startup failure');report.status='FIRST_FAILURE_DIAGNOSED';}
    t.diagnostic('Captured ordinary Angular startup requests and rendered failure against actual v2; see browser diagnostics. No delivery claim.');
  } catch(error) {report.failure=error.message;throw error;}
});
