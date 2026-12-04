import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {writeFile, mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium,_electron} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

const angular = process.env.PULCHRA_DIRECT_UI === '1';
const desktop = process.env.PULCHRA_DIRECT_ELECTRON === '1';

test('browser SDK enrolls, reconnects and messages through an independently running host', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'direct-host-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const binary = process.env.PULCHRA_DIRECT_HOST_BINARY;
  assert.ok(binary, 'Set PULCHRA_DIRECT_HOST_BINARY to the standalone host executable');
  let child, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(async () => {if (child && child.exitCode === null) {const closed = once(child,'exit'); child.kill(); await closed;}});
    await attempt(() => cleanupCredentials(service));
  });
  const ui = path.join(root,'ui'); await mkdir(ui);
  await build({stdin:{contents:"export {connectHost} from '../../pulchra-standard-library/src/browser.mjs';", resolveDir:import.meta.dirname},
    bundle:true,platform:'browser',format:'esm',outfile:path.join(ui,'sdk.js')});
  await writeFile(path.join(ui,'index.html'), '<!doctype html><title>Direct host acceptance</title>');
  child = spawn(binary,['--serve'], {windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,
    LOCALAPPDATA:path.join(root,'native'),PULCHRA_HOST_CREDENTIAL_SERVICE:service,
    PATH:path.resolve('node_modules/@pulchra/standard-library/bin/media-tools')+path.delimiter+process.env.PATH,
    PULCHRA_HOST_LISTENER_PORT:'58940',PULCHRA_HOST_CLIENT_PORT:'0',PULCHRA_HOST_UI_ROOT:ui,
    ...(angular?{PULCHRA_HOST_UI_ORIGIN:'http://127.0.0.1:4200'}:{})}});
  let diagnostics=''; child.stderr.on('data',data=>{diagnostics+=data;});
  const lines = createInterface({input:child.stdout});
  const origin = await new Promise((resolve,reject) => {
    const timer=setTimeout(()=>reject(new Error('Host did not listen: '+diagnostics)),30000);
    child.once('error',reject);
    child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Host exited ${code}: ${diagnostics}`));});
    lines.on('line',line=>{try {const value=JSON.parse(line);if(value.event==='listening'){clearTimeout(timer);resolve(value.origin);}}catch{}});
  });
  let page;
  if(desktop) {
    const main=path.join(root,'electron.mjs');
    const installer=pathToFileURL(path.resolve('desktop/ui-protocol.mjs')).href;
    await writeFile(main,`import {app,BrowserWindow,protocol} from 'electron';
import {installUiProtocol} from ${JSON.stringify(installer)};
protocol.registerSchemesAsPrivileged([{scheme:'pulchra-ui',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
app.whenReady().then(async()=>{
installUiProtocol({protocol,root:${JSON.stringify(ui)},hostOrigin:${JSON.stringify(origin)}});
const window=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true}});
await window.loadURL('pulchra-ui://app');
app.on('window-all-closed',()=>app.quit());});`);
    const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
    browser=await _electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:[main],env,timeout:15000});
    page=await browser.firstWindow();
  } else {
    browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    page = await browser.newPage();
  }
  if (angular) {
    // Keep acceptance traffic on its disposable host, away from the live desktop account.
    await page.addInitScript(hostOrigin=>{window.pulchraDesktop={hostOrigin,onOpenLink:()=>()=>{}};},origin);
    page.setDefaultTimeout(20000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const startupErrors=[], controlReads=[];
    page.on('console',message=>{if(message.type()==='error' && message.text().includes('Pulchra UI error'))startupErrors.push(message.text());});
    page.on('request',request=>{if(new URL(request.url()).pathname==='/v1/control')controlReads.push(request.postDataJSON()?.method);});
    const assertSignedOutStartup=()=>{
      assert.deepEqual(controlReads.filter(method=>['core.handshake','network.status','network.diagnostics'].includes(method)),[],
        'Signed-out startup must not read Core or protected network state');
      assert.deepEqual(startupErrors,[],'Signed-out startup must not log failed application reads');
    };
    const requests=[];
    const failures=[];
    page.on('response',async response=>{if(new URL(response.url()).pathname==='/v1/control') {
      const value=await response.json().catch(()=>null);
      const method=response.request().postDataJSON()?.method;
      if(value?.error || method?.startsWith('account.'))failures.push({method,error:value?.error,
        ...(method==='account.events'?{generation:value?.result?.generation,authenticated:value?.result?.authenticated}:{})});
    }});
    page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/'))requests.push(request.url());});
    try {
      await page.goto('http://127.0.0.1:4200');
      await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
      assertSignedOutStartup();
      const username='DirectFrontend', password=`Acceptance!9${randomUUID()}`;
      await page.getByLabel('Username',{exact:true}).fill(username);
      await page.getByLabel('Password',{exact:true}).fill(password);
      await page.getByLabel('Repeat password',{exact:true}).fill(password);
      await page.getByRole('button',{name:'Continue',exact:true}).click();
      await page.getByRole('button',{name:'Continue',exact:true}).click();
      await page.getByRole('button',{name:'Create Account',exact:true}).click();
      await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
      await page.getByRole('button',{name:'Create community',exact:true}).click();
      await page.locator('#create-community-form[aria-busy="false"]').waitFor();
      await page.getByLabel('Community name',{exact:true}).fill('Direct frontend community');
      await page.getByRole('button',{name:'Create community',exact:true}).click();
      await page.waitForURL('**/message-boards');
      const choosing=page.waitForEvent('filechooser');
      await page.getByRole('button',{name:'Add files',exact:true}).click();
      await (await choosing).setFiles('acceptance/fixtures/emoji.png');
      await page.getByRole('button',{name:'Remove emoji.png',exact:true}).waitFor();
      const body='Angular talks directly through the SDK';
      await page.getByRole('textbox',{name:'New message text',exact:true}).fill(body);
      await page.getByRole('button',{name:'Send message',exact:true}).click();
      await page.locator('user-message').getByText(body,{exact:true}).waitFor();
      const headingSource=Array.from({length:6},(_,i)=>`${'#'.repeat(i+1)} Heading ${i+1}`).join('\n');
      const composer=page.getByRole('textbox',{name:'New message text',exact:true});
      await composer.fill(headingSource);
      const headingStyles=locator=>locator.evaluateAll(nodes=>nodes.map(node=>({text:node.textContent,
        size:parseFloat(getComputedStyle(node).fontSize)/parseFloat(getComputedStyle(node.parentElement).fontSize),
        weight:getComputedStyle(node).fontWeight,lineHeight:Number((parseFloat(getComputedStyle(node).lineHeight)/parseFloat(getComputedStyle(node).fontSize)).toFixed(3))})));
      const expectedHeadings=await headingStyles(composer.locator('h1,h2,h3,h4,h5,h6'));
      assert.equal(expectedHeadings.length,6);
      await page.getByRole('button',{name:'Send message',exact:true}).click();
      const sentHeadings=page.locator('user-message markdown-renderer').filter({has:page.locator('h1',{hasText:'Heading 1'})});
      await sentHeadings.locator('h6').waitFor();
      assert.deepEqual(await headingStyles(sentHeadings.locator('h1,h2,h3,h4,h5,h6')),expectedHeadings,
        'Sent headings must retain the composer typography');
      await page.locator('user-message').filter({has:page.locator('h1',{hasText:'Heading 1'})})
        .locator('.message-state').waitFor({state:'detached'});
      await page.getByRole('button',{name:'Open account menu',exact:true}).click();
      await page.getByRole('button',{name:'Log out',exact:true}).click();
      await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
      controlReads.length=0; startupErrors.length=0;
      await page.reload();
      await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
      assertSignedOutStartup();
      await page.getByLabel('Username',{exact:true}).fill(username);
      await page.getByLabel('Password',{exact:true}).fill(password);
      await page.getByRole('button',{name:'Login',exact:true}).click();
      await page.locator('user-message').getByText(body,{exact:true}).waitFor();
      await page.reload();
      await page.locator('user-message').getByText(body,{exact:true}).waitFor();
      await sentHeadings.locator('h6').waitFor();
      assert.deepEqual(await headingStyles(sentHeadings.locator('h1,h2,h3,h4,h5,h6')),expectedHeadings,
        'Heading typography must survive reloading the channel');
      await page.waitForFunction(()=>{const image=document.querySelector('user-message media-display img');return image instanceof HTMLImageElement && image.complete && image.naturalWidth>0;},null,{timeout:20000});
      assert.deepEqual(requests,[],'Angular must not call frontend bridge routes');
      assert.deepEqual(errors,[]);
      assert.equal(child.exitCode,null);
      t.diagnostic('Verified rendered Angular enrollment, community creation, messaging with an image attachment, logout/login and reload with no bridge requests.');
    } catch(error) {
      await mkdir('test-results',{recursive:true});
      await writeFile('test-results/direct-frontend.txt',`${error.stack}\n${errors.join('\n')}\n${JSON.stringify(failures)}\n${await page.locator('body').innerText()}\n${diagnostics}`);
      await page.screenshot({path:'test-results/direct-frontend.png'});
      throw error;
    }
    return;
  }
  await page.goto(desktop?'pulchra-ui://app/':origin);
  const password = `Acceptance!9${randomUUID()}`;
  const result = await page.evaluate(async ({password,origin}) => {
    const {connectHost} = await import('/sdk.js');
    const host = connectHost({endpoint:origin});
    const prepared = await host.request('account.prepare');
    const status = await host.request('account.status');
    await host.request('account.enroll',{username:'DirectHost',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    host.disconnect();
    const second = connectHost({endpoint:origin});
    const account = await second.request('account.identity');
    await second.request('account.lock');
    await second.request('account.authenticate',{username:'DirectHost',passphrase:password,mfa_code:null});
    await second.request('community.create',{display_name:'Direct host acceptance'});
    await second.request('network.start');
    const connection = await second.connectCommunity();
    const {channels} = await connection.client.channel.listCommunity();
    await connection.client.message.send('Direct SDK message',{channelId:channels[0].id});
    const messages = await connection.client.message.list({channelId:channels[0].id});
    const unavailableMedia=await fetch(second.mediaUrl('abcdefghijklmnop')).then(response=>response.status);
    let privateRejected=false;
    try {await second.publicResource('https://127.0.0.1/');}catch{privateRejected=true;}
    second.disconnect();
    return {prepared,status,account,messages,privateRejected,unavailableMedia};
  }, {password,origin});
  assert.deepEqual(result.prepared,{kind:'locked'});
  assert.deepEqual(result.status,{kind:'enrollment_required'});
  assert.ok(result.messages.messages.some(message=>message.body==='Direct SDK message'));
  assert.equal(result.unavailableMedia,404,'Approved UI origins can request media; missing handles stay unavailable');
  assert.equal(result.privateRejected,true,'Public previews cannot fetch private addresses');
  assert.equal(child.exitCode,null,'Disconnecting the SDK must leave the host running');
  const denied = await fetch(`${origin}/v1/control`,{method:'OPTIONS',headers:{Origin:'https://untrusted.example','Access-Control-Request-Method':'POST'}});
  assert.equal(denied.status,400);
});
