import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {cp, mkdir, writeFile, access} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

const execute = promisify(execFile);
test('host serves pulchra.mors over trusted HTTPS and shares the desktop account', {timeout:180000}, async t => {
  const directory = await testDirectory(t, 'hosted-browser-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const certificate = path.join(directory, 'browser');
  const setup = action => execute('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File',path.resolve('installer/setup.ps1'),'-Action',action,'-StateDirectory',certificate,'-TestOnly'], {windowsHide:true});
  let child, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(async () => {if (child && child.exitCode === null) {const closed=once(child,'exit');child.kill();await closed;}});
    await attempt(() => setup('Remove'));
    await attempt(() => cleanupCredentials(service));
  });
  const binary = process.env.PULCHRA_DIRECT_HOST_BINARY;
  assert.ok(binary, 'Set PULCHRA_DIRECT_HOST_BINARY to the independently built host');
  const ui = path.join(directory,'ui');
  const sdkOnly = process.env.PULCHRA_HOSTED_SDK_ONLY === '1';
  if (sdkOnly) {await mkdir(ui);await writeFile(path.join(ui,'index.html'), '<!doctype html><title>Hosted SDK acceptance</title>');}
  else {const source=path.resolve('.package-work/ui/browser');await access(path.join(source,'index.html'));await cp(source,ui,{recursive:true});}
  await build({stdin:{contents:"export {connectHost} from '../../pulchra-standard-library/src/browser.mjs';",resolveDir:import.meta.dirname},
    bundle:true,platform:'browser',format:'esm',outfile:path.join(ui,'acceptance-sdk.js')});
  await setup('Install');
  child=spawn(binary,['--serve'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,
    LOCALAPPDATA:path.join(directory,'native'),PULCHRA_HOST_CREDENTIAL_SERVICE:service,
    PULCHRA_HOST_LISTENER_PORT:'58946',PULCHRA_HOST_CLIENT_PORT:'0',PULCHRA_HOST_UI_ROOT:ui,
    PULCHRA_HOST_BROWSER_DIRECTORY:certificate,PULCHRA_HOST_BROWSER_HTTP_PORT:'0',PULCHRA_HOST_BROWSER_HTTPS_PORT:'0',
    PATH:path.resolve('node_modules/@pulchra/standard-library/bin/media-tools')+path.delimiter+process.env.PATH}});
  let diagnostic='';child.stderr.on('data',data=>{diagnostic+=data;});
  const listening=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Host did not listen: '+diagnostic)),30000);
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Host exited ${code}: ${diagnostic}`));});
    createInterface({input:child.stdout}).on('line',line=>{try{const event=JSON.parse(line);if(event.event==='listening'){clearTimeout(timer);resolve(event);}}catch{}});
  });
  assert.ok(listening.browser_origin, 'The host must open its HTTPS browser listener: '+diagnostic);
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--host-resolver-rules=MAP pulchra.mors 127.0.0.1']});
  const page=await browser.newPage(); // Certificate validation stays enabled.
  page.setDefaultTimeout(20000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  if(!sdkOnly) {
    const redirected=await page.request.get(listening.browser_http_origin+'/a/c/example?from=acceptance',{maxRedirects:0});
    assert.equal(redirected.status(),308);
    assert.equal(redirected.headers().location,listening.browser_origin+'/a/c/example?from=acceptance');
  }
  assert.equal((await page.goto(listening.browser_origin+'/a/c/example?from=acceptance')).status(),200);
  // These raw protocol probes run in Node, whose CA set differs from Edge's
  // Windows trust store. Browser navigation above keeps validation enabled.
  assert.equal((await page.request.get(listening.browser_origin+'/missing.js',{ignoreHTTPSErrors:true})).status(),404);
  await page.goto(listening.browser_origin);
  const password=`Acceptance!9${randomUUID()}`;
  if (!sdkOnly) {
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
    await page.getByLabel('Username',{exact:true}).fill('HostedBrowser');
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByLabel('Repeat password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  }
  const result=await page.evaluate(async ({origin,password,sdkOnly})=>{
    const {connectHost}=await import('/acceptance-sdk.js');
    const host=connectHost({endpoint:origin});
    if(sdkOnly) await host.request('account.enroll',{username:'HostedBrowser',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    const identity=await host.request('account.identity');
    await host.request('community.create',{display_name:'Hosted browser acceptance'});
    await host.request('network.start');
    const connection=await host.connectCommunity();
    const {channels}=await connection.client.channel.listCommunity();
    await connection.client.message.send('Message through host HTTPS',{channelId:channels[0].id});
    const messages=await connection.client.message.list({channelId:channels[0].id});
    host.disconnect();
    return {identity,messages};
  },{origin:listening.browser_origin,password,sdkOnly});
  assert.ok(result.messages.messages.some(message=>message.body==='Message through host HTTPS'));
  const native=await fetch(listening.origin+'/v1/control',{method:'POST',headers:{Origin:listening.origin,'X-Pulchra-Client':'1','Content-Type':'application/json'},
    body:JSON.stringify({id:'shared',method:'account.identity',params:{}})}).then(response=>response.json());
  assert.deepEqual(native.result,result.identity,'Desktop and HTTPS browser use the same account');
  if(!sdkOnly) {
    await page.goto(listening.browser_origin+'/message-boards');
    await page.getByText('Message through host HTTPS',{exact:true}).waitFor();
    await page.reload();
    await page.getByText('Message through host HTTPS',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  }
  const forbidden=await page.request.post(listening.browser_origin+'/v1/control',{ignoreHTTPSErrors:true,headers:{Origin:'https://untrusted.example','X-Pulchra-Client':'1'},data:{id:'bad',method:'account.status',params:{}}});
  assert.equal(forbidden.status(),400);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/hosted-browser.png'});
  await browser.close();browser=undefined;
  assert.equal(child.exitCode,null);
  assert.equal((await fetch(listening.origin+'/')).status,200);
  await writeFile('test-results/hosted-browser.json',JSON.stringify({https:true,certificateValidated:true,packagedUi:!sdkOnly,
    sharedAccount:true,messaging:true,hostSurvivesBrowser:true},null,2));
  t.diagnostic('Host-owned HTTPS, browser certificate validation, direct SDK messaging and shared native account passed.');
});
