import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {execFile,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
import {connectCentralHost,newRequestId} from '@pulchra/standard-library/central';
import {startCentralHost} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

const exec=promisify(execFile);
const liveDelivery=process.env.PULCHRA_CHAT_DELIVERY==='1';
const readCoverage=process.env.PULCHRA_FE11_READ_COVERAGE==='1';
const hostCatchup=readCoverage||process.env.PULCHRA_FE11_HOST_CATCHUP==='1';
const traceServer=hostCatchup||process.env.PULCHRA_FE11_TRACE_SERVER==='1';
const communityOwner=traceServer||process.env.PULCHRA_FE11_COMMUNITY==='5';
const communityCatchup=communityOwner||process.env.PULCHRA_FE11_COMMUNITY==='4';
const communityMetadata=communityCatchup||process.env.PULCHRA_FE11_COMMUNITY==='3';
const communityQualification=communityMetadata||process.env.PULCHRA_FE11_COMMUNITY==='1'||process.env.PULCHRA_FE11_COMMUNITY==='2';
const communitySecond=process.env.PULCHRA_FE11_COMMUNITY==='2';
const channelQualification=communityQualification||process.env.PULCHRA_FE11_CHANNEL==='1';
const presenceQualification=channelQualification||process.env.PULCHRA_FE11_PRESENCE==='1';
const liveInboxOnly=process.env.PULCHRA_FE11_INBOX_LIVE==='1';
const inboxQualification=presenceQualification||liveInboxOnly||process.env.PULCHRA_FE11_INBOX==='1';
const idleQualification=inboxQualification||process.env.PULCHRA_FE11_IDLE==='1';
const streamQualification=idleQualification||process.env.PULCHRA_FE11_STREAM==='1';
const historyOnly=process.env.PULCHRA_FE11_HISTORY==='1';
const profileBatch=process.env.PULCHRA_FE11_PROFILE==='1'||historyOnly;
const featureBatch=process.env.PULCHRA_FE11_FEATURES==='1';
const executablePath=path.resolve(process.env.PULCHRA_FE11_DESKTOP??(readCoverage?'.package-work/output-0.1.359/win-unpacked/Pulchra Desktop.exe':hostCatchup?'.package-work/output-0.1.358/win-unpacked/Pulchra Desktop.exe':communityOwner?'.package-work/output-0.1.357/win-unpacked/Pulchra Desktop.exe':communityCatchup?'.package-work/output-0.1.356/win-unpacked/Pulchra Desktop.exe':communityMetadata?'.package-work/output-0.1.355/win-unpacked/Pulchra Desktop.exe':communitySecond?'.package-work/output-0.1.354/win-unpacked/Pulchra Desktop.exe':communityQualification?'.package-work/output-0.1.353/win-unpacked/Pulchra Desktop.exe':channelQualification?'.package-work/output-0.1.352/win-unpacked/Pulchra Desktop.exe':presenceQualification?'.package-work/output-0.1.351/win-unpacked/Pulchra Desktop.exe':inboxQualification?'.package-work/output-0.1.350/win-unpacked/Pulchra Desktop.exe':idleQualification?'.package-work/output-0.1.349/win-unpacked/Pulchra Desktop.exe':streamQualification?'.package-work/output-0.1.348/win-unpacked/Pulchra Desktop.exe':'.package-work/output/win-unpacked/Pulchra Desktop.exe'));
async function freePort(){
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));return port;
}
// Attribute only publications with an observed status transition or prior expiry.
// Other requests, including presence list reads, stay in the idle budget.
function observePresence(page,endpoint){
  const leases=new Map(),pending=new WeakMap(),events=[];
  page.on('request',req=>{
    if(req.method()!=='POST'||req.url()!==endpoint+'/v1/signals/publish')return;
    const input=req.postDataJSON();
    if(input?.kind!=='presence')return;
    const status=input.active?input.presence:'offline',previous=leases.get(input.scopeId),at=Date.now();
    const reason=!previous?'initial':status!==previous.status?'change':input.active&&at>=previous.until?'expiry':'duplicate';
    const event={reason,accepted:false};events.push(event);pending.set(req,{input,status,event});
  });
  page.on('response',async res=>{
    const tracked=pending.get(res.request());if(!tracked||!res.ok())return;
    const receipt=await res.json().catch(()=>null);
    const until=Number(receipt?.expiresAt)*1000;
    if(!Number.isSafeInteger(until)||until<=0)return;
    leases.set(tracked.input.scopeId,{status:tracked.status,until});tracked.event.accepted=true;
  });
  return events;
}
test('current packaged desktop uses central accounts and ordered messages',{timeout:2400000},async t=>{
  const dir=await testDirectory(t,'fe-packaged-');
  const pkg=JSON.parse(await readFile(path.join(path.dirname(executablePath),'resources/node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json')));
  const manifest=readCoverage?'fe-p11-read-coverage':hostCatchup?'fe-p11-host-catchup':channelQualification?'fe-p11-channel':inboxQualification?'fe-p11-inbox':idleQualification?'fe-p11-idle':pkg.serverSchemaVersion===79?'fe-p08-schema79':'fe-p11-stream';
  const {artifacts}=liveDelivery?{artifacts:{host:{sha256:pkg.hostSha256},server:{path:process.env.PULCHRA_SERVER_BINARY,sha256:pkg.serverSha256}}}:JSON.parse(await readFile(process.env.PULCHRA_FE11_ARTIFACTS??`../pulchra-host-v2/test-results/${manifest}/artifacts.json`,'utf8'));
  assert.equal(artifacts.host.sha256,pkg.hostSha256);assert.equal(artifacts.server.sha256,pkg.serverSha256);
  let observe;
  const server=liveDelivery && process.env.PULCHRA_CHAT_SERVER_SHA256
    ? {path:process.env.PULCHRA_SERVER_BINARY,sha256:process.env.PULCHRA_CHAT_SERVER_SHA256} : artifacts.server;
  const remote=await centralServer(t,server,(traceServer||liveDelivery)?{observeRequest:(method,url)=>observe?.(method,url)}:{});

  const actors=[],report={passed:[],failures:[],stage:'launch',metrics:{}};
  if(liveDelivery)report.artifacts={desktop:path.basename(path.dirname(path.dirname(executablePath))),hostSha256:process.env.PULCHRA_CHAT_HOST?process.env.PULCHRA_CHAT_HOST_SHA256:pkg.hostSha256,serverSha256:server.sha256,postgres:process.env.PULCHRA_CHAT_POSTGRES_BIN?'native':'docker'};
  const stage=name=>{report.stage=name;console.log(name,JSON.stringify(report.metrics));};
  function recordBudgetResults(){
    const m=report.metrics;
    const exclusive={sendMs:1000,unlockMs:3000,channelOpenMs:3000};
    const observed={...m,secondIdleRequests:report.secondIdleRequests};
    for(const [key,events] of [['idleRequests',report.idlePresence],['secondIdleRequests',report.secondIdlePresence]]){
      if(events)observed[key]-=events.filter(e=>e.accepted && ['change','expiry'].includes(e.reason)).length;
    }
    for(const [key,limit] of Object.entries({...exclusive,reconnectMs:20000,openRequests:60,
        idleRequests:0,secondIdleRequests:0,peakRequests:8,pendingAfterNavigation:0,pendingAfterLock:0})){
      if(observed[key]===undefined || report.failures.some(f=>f.metric===key))continue;
      const strict=Object.hasOwn(exclusive,key);
      if(strict?observed[key]>=limit:observed[key]>limit)
        report.failures.push({metric:key,observed:observed[key],limit,required:strict?'less than':'at most'});
    }
    if(m.listenersAfter>m.listenersBefore && !report.failures.some(f=>f.metric==='live DOM listeners after navigation'))report.failures.push({metric:'live DOM listeners after navigation',before:m.listenersBefore,after:m.listenersAfter});
  }
  async function stop(actor){
    const closing=actor.app?.close();closing?.catch(()=>{});
    if (actor.app) {
      const process=actor.app.process();
      if(process.exitCode===null && process.signalCode===null)
        await once(process,'exit',{signal:AbortSignal.timeout(15000)});
    }
    let state;
    try{state=JSON.parse(await readFile(path.join(actor.root,'host-session.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    if(state&&actor.running){
      await exec('taskkill.exe',['/PID',String(state.pid),'/T','/F'],{windowsHide:true});actor.running=false;
    }
    await closing;actor.app=null;
  }
  onCleanup(t,async attempt=>{
    for(const actor of actors) if(actor.app && actor.page && !actor.page.isClosed()){
      await attempt(async()=>{
        report[actor.username]=await actor.page.evaluate(()=>({path:location.pathname,login:!!document.querySelector('#login-passphrase'),hub:!!document.querySelector('app-community-hub'),creating:!!document.querySelector('#create-community-form'),board:!!document.querySelector('[aria-label="New message text"]'),cards:document.querySelectorAll('.community-card-open').length,shield:!!document.querySelector('#focus-pin')}));
      });
    }
    for(const actor of actors){
      await attempt(async()=>{
        if(actor.client&&!actor.running && actor.credential){
          const child=spawn(path.join(path.dirname(executablePath),'resources/host/pulchra-host-v2.exe'),['--config',actor.config],{windowsHide:true,stdio:['pipe','pipe','ignore']});
          try{
            const ready=once(createInterface({input:child.stdout}),'line',{signal:AbortSignal.timeout(15000)});
            child.stdin.end(actor.credential);await ready;
            if((await actor.client.account.status()).kind==='ready'){
              await actor.client.account.unlock({passphrase:actor.password});await actor.client.account.remove();
            }
          }finally{if(child.exitCode===null){const ended=once(child,'exit');child.kill();await ended;}}
        }
        if(actor.client&&actor.running&&(await actor.client.account.status()).kind==='ready'){
          if((await actor.client.account.session()).phase!=='authenticated')await actor.client.account.unlock({passphrase:actor.password});
          await actor.client.account.remove();
        }
      });
      await attempt(()=>stop(actor));
      actor.client?.disconnect();
    }
    recordBudgetResults();
    report.measurementStatus=report.failures.length?'failed':(['completed measurements','feature checks complete','live inbox complete','profile complete','stream measurements complete'].includes(report.stage)?'finished':'interrupted');
    await attempt(()=>writeFile(process.env.PULCHRA_FE11_REPORT??(readCoverage?'test-results/fe-p11-read-coverage-desktop.json':hostCatchup?'test-results/fe-p11-host-catchup-desktop.json':traceServer?'test-results/fe-p11-community-server-trace.json':communityOwner?'test-results/fe-p11-community-owner-desktop.json':communityCatchup?'test-results/fe-p11-community-catchup-desktop.json':communityMetadata?'test-results/fe-p11-community-metadata-desktop.json':communitySecond?'test-results/fe-p11-community-selection-desktop.json':communityQualification?'test-results/fe-p11-community-desktop.json':channelQualification?'test-results/fe-p11-channel-desktop.json':presenceQualification?'test-results/fe-p11-presence-desktop.json':liveInboxOnly?'test-results/fe-p11-inbox-live-desktop.json':inboxQualification?'test-results/fe-p11-inbox-desktop.json':idleQualification?'test-results/fe-p11-idle-desktop.json':streamQualification?'test-results/fe-p11-stream-desktop.json':historyOnly?'test-results/fe-p11-history.json':profileBatch?'test-results/fe-p11-profile.json':featureBatch?'test-results/fe-p11-features.json':'test-results/fe-p11-desktop.json'),JSON.stringify(report,null,2)+'\n'));
  });
  async function launch(actor){
    const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:actor.root,PULCHRA_V2_CONFIG:actor.config,PULCHRA_HOST_ORIGIN:actor.endpoint};
    delete env.ELECTRON_RUN_AS_NODE;delete env.PULCHRA_V2_BINARY;delete env.PULCHRA_V2_SHA256;
    if(liveDelivery&&process.env.PULCHRA_CHAT_HOST){
      env.PULCHRA_V2_BINARY=process.env.PULCHRA_CHAT_HOST;
      env.PULCHRA_V2_SHA256=process.env.PULCHRA_CHAT_HOST_SHA256;
    }
    actor.app=await electron.launch({executablePath,env,timeout:25000,args:['--user-data-dir='+path.dirname(actor.root)]});
    actor.running=true;
    actor.page=await actor.app.firstWindow({timeout:20000});
    if(liveDelivery){
      const session=await actor.page.context().newCDPSession(actor.page);
      await session.send('Emulation.setFocusEmulationEnabled',{enabled:true});
    }
    actor.presence=observePresence(actor.page,actor.endpoint);
    actor.page.setDefaultTimeout(45000);
    await actor.page.waitForSelector('#account-title');
    const connection=await actor.page.evaluate(()=>({endpoint:window.pulchraDesktop.hostOrigin,token:window.pulchraDesktop.hostToken}));
    actor.client?.disconnect();actor.credential=connection.token;actor.client=connectCentralHost(connection);
  }
  async function create(label){
    const root=path.join(dir,label,'central-v2');await mkdir(root,{recursive:true});
    const port=await freePort(),endpoint='http://127.0.0.1:'+port,config=path.join(root,'host.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+port,data_dir:path.join(root,'vault'),local_token_stdin:true,browser_origins:['pulchra-ui://app'],allow_loopback_server_http:true,default_server_url:remote.origin}));
    const actor={root,config,endpoint,username:'fe11_'+label,password:'Desktop!21-'+randomBytes(16).toString('hex')};actors.push(actor);
    await launch(actor);
    const page=actor.page;
    await page.locator('#register-username').fill(actor.username);await page.locator('#register-passphrase').fill(actor.password);
    await page.locator('#register-repeat-passphrase').fill(actor.password);
    for(let i=0;i<3;i++)await page.locator('.account-form--enrollment button[type=submit]').click();
    await page.locator('app-community-hub').waitFor();
    actor.identity=await actor.client.server.enroll();
    report.passed.push(label+' account created through packaged onboarding');
    return actor;
  }
  const owner=await create('owner');
  const a=owner.client;
  stage('create community through packaged screen');
  await owner.page.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.page.locator('#prototype-display-name').fill('Packaged garden');
  await owner.page.locator('#prototype-description').fill('Disposable central desktop verification');
  const failedRoutes=[];
  owner.page.on('response',res=>{if(res.status()>=400 && res.url().startsWith(owner.endpoint)) failedRoutes.push([new URL(res.url()).pathname.replace(/(?:scope_|pid_|pdev_)[a-z2-7]+/g,'id'),res.status()]);});
  const routes=[],diagnostics=[];
  owner.page.on('request',req=>{const u=new URL(req.url());if(u.origin===owner.endpoint)routes.push(req.method()+' '+u.pathname.replace(/(?:scope_|pid_|pdev_)[a-z2-7]+/g,'id'));});
  owner.page.on('console',msg=>{if(msg.type()==='error'&&msg.text().startsWith('Pulchra UI error ')){
    const [,op]=msg.text().match(/^Pulchra UI error ([a-zA-Z0-9_.:-]+)/)||[];
    if(op)diagnostics.push(op);
  }});
  await owner.page.locator('.create-community-action').click();
  try {
    await owner.page.waitForFunction(()=>location.pathname==='/message-boards'||location.pathname.startsWith('/a/c/'),{},{timeout:60000});
    report.passed.push('packaged community creation');
  } catch {
    report.failures.push({scenario:'create community navigation',path:new URL(owner.page.url()).pathname.split('/').slice(0,2).join('/'),failedRoutes:[...failedRoutes],routes:[...new Set(routes)],diagnostics:[...diagnostics],dom:await owner.page.evaluate(()=>({path:location.pathname,form:!!document.querySelector('#create-community-form'),buttons:[...document.querySelectorAll('.create-community-action')].map(b=>({disabled:b.disabled,text:b.textContent.trim()}))})),session:(await a.account.session()).phase,alertCount:await owner.page.locator('[role=alert]').count()});
  }
  const current=(await a.community.list()).communities;
  assert.ok(current.some(row=>row.name==='Packaged garden'),'community creation must persist the submitted name');
  const {scopeId}=current.find(row=>row.name==='Packaged garden');
  console.log('Community form result',JSON.stringify(report.failures));
  if(featureBatch){
    const navigate=async target=>owner.page.evaluate(path=>{
      history.pushState(null,'',path);window.dispatchEvent(new PopStateEvent('popstate'));
    },target);
    await navigate('/network');
    await owner.page.getByRole('button',{name:'Refresh view'}).click();
    await owner.page.getByText('Connected to the configured server.',{exact:true}).waitFor();
    report.passed.push('packaged Network refresh');
    await navigate('/notifications');
    const filter=owner.page.getByPlaceholder('Search notifications');
    await filter.fill('FE11 disposable filter');
    await owner.page.locator('.empty[role=status]').filter({hasText:/notifications/i}).first().waitFor();
    report.passed.push('packaged inbox and search');
    const marker='FE11-console-'+randomBytes(12).toString('hex');
    await owner.page.evaluate(text=>console.error(text),marker);
    await owner.page.waitForTimeout(250);
    const log=await readFile(path.join(path.dirname(owner.root),'debug.log'),'utf8');
    assert.ok(log.includes('renderer_console') && ![marker,owner.password,owner.credential,'FE11 disposable filter'].some(v=>log.includes(v)));
    report.passed.push('packaged desktop log excludes fixture content and credentials');
    stage('feature checks complete');assert.deepEqual(report.failures,[]);return;
  }
  if(profileBatch){
    stage('profile selected channel');
    const channel=(await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await a.roles.list(scopeId)).revision),name:'Profile board',private:true})).scopeId;
    const send=async i=>{
      const request={requestId:newRequestId(),scopeId:channel,text:'FE11 workload '+i};
      for(let attempt=0;;attempt++){
        try{await a.message.send(request);return;}catch(error){if(error.status!==503||attempt>=2)throw error;await new Promise(r=>setTimeout(r,1000));}
      }
    };
    for(let i=0;i<25;i++)await send(i);
    const page=owner.page;
    async function visitBoard(){
      const trigger=page.getByRole('button',{name:'Open communities',exact:true});await trigger.click();
      await page.locator('a.community-hub-link').click();
      await page.getByRole('button',{name:'Open Packaged garden',exact:true}).click();
      await page.locator('.channel-button').filter({hasText:'Profile board'}).click();
    }
    const pending=new Set(),counts={},samples=[],sizes=[];
    page.on('request',req=>{
      if(!req.url().startsWith(owner.endpoint+'/'))return;
      pending.add(req);const route=new URL(req.url()).pathname.replace(/(?:scope_|pid_|pdev_|op_|file_)[a-z2-7]+|[0-9a-f]{32,}/g,':id');
      counts[route]=(counts[route]??0)+1;
    });
    for(const event of ['requestfailed','requestfinished'])page.on(event,req=>pending.delete(req));
    page.on('response',res=>{if(res.url()===owner.endpoint+'/v1/messages/history'&&res.ok()&&res.request().method()==='POST')
      samples.push(res.json().then(body=>sizes.push(body.messages.length)).catch(()=>{}));});
    if(!historyOnly){
    await visitBoard();await page.locator('[data-message-id]').filter({hasText:'FE11 workload 24'}).first().waitFor();
    await page.waitForTimeout(5000);for(const key in counts)delete counts[key];
    await page.waitForTimeout(30000);
    report.idleRoutes={...counts};report.metrics.idleRequests=Object.values(counts).reduce((a,b)=>a+b,0);
    stage('profile history');await writeFile('test-results/fe-p11-idle-routes.json',JSON.stringify(report.idleRoutes,null,2));
    await page.getByRole('button',{name:'Open communities',exact:true}).click();await page.locator('a.community-hub-link').click();
    }else{
      await page.getByRole('button',{name:'Open communities',exact:true}).click();await page.locator('a.community-hub-link').click();
    }
    for(let i=25;i<150;i++)await send(i);
    // The history workload starts with 150 retained local records. This is separate from the offline catch-up scenario.
    for(let page=0;page<64;page++){if(!(await a.message.sync(channel)).hasMore)break;assert.ok(page<63,'local history catch-up bound');}
    let before=null;const pages=[];
    do{
      const batch=await a.message.history({scopeId:channel,before});
      pages.push(batch.messages.length);before=batch.nextBefore;assert.ok(pages.length<=3);
    }while(before!==null);
    assert.equal(pages.reduce((n,m)=>n+m,0),150);
    report.retainedHistoryPages=pages;stage('open retained history');
    await page.getByRole('button',{name:'Open Packaged garden',exact:true}).click();
    await page.locator('.channel-button').filter({hasText:'Profile board'}).click();
    const oldest=page.locator('[data-message-id]').filter({hasText:/FE11 workload 0(?:\D|$)/}).first();
    await page.locator('[data-message-id]').filter({hasText:'FE11 workload 149'}).first().waitFor({state:'attached',timeout:90000});
    for(let i=0;i<3&&!await oldest.count();i++){
      const n=await page.locator('[data-message-id]').count();
      await page.getByRole('button',{name:'Load older messages',exact:true}).click();
      await page.waitForFunction(count=>document.querySelectorAll('[data-message-id]').length>count,n,{timeout:30000});
    }
    await oldest.waitFor({state:'attached'});await Promise.all(samples);assert.ok(sizes.length>=3&&sizes.every(n=>n<=50));report.metrics.historyMax=Math.max(...sizes);
    report.passed.push('150-message packaged history reached oldest via pages of up to 50');
    await a.account.lock();await page.waitForTimeout(5000);report.metrics.pendingAfterLock=pending.size;
    stage('profile complete');return;
  }
  const recipient=await create('member'),b=recipient.client;
  stage('legitimate membership and board setup');
  for(const actor of actors){
    stage('publish fixture profile '+actor.username);
    if((await actor.client.account.session()).phase!=='authenticated')await actor.client.account.unlock({passphrase:actor.password});
    await actor.client.server.enroll();
    await actor.client.identity.publish({username:actor.username,displayName:actor.username,listed:true});
  }
  await a.identity.get(recipient.identity.identityId);await b.identity.get(owner.identity.identityId);
  if(liveInboxOnly){
    const page=recipient.page;
    await page.bringToFront();
    await page.evaluate(()=>{
      history.pushState(null,'','/notifications');window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.locator('.empty[role=status]').filter({hasText:/notifications/i}).first().waitFor();
    let reads=0;
    page.on('request',req=>{if(req.method()==='POST' && req.url()===recipient.endpoint+'/v1/notification-inbox')reads++;});
    await page.waitForTimeout(30000);
    report.openInboxIdleReads=reads;
    await a.social.change({requestId:newRequestId(),kind:'follow.set',targetIdentity:recipient.identity.identityId,revision:0,value:true});
    await page.locator('.description').filter({hasText:'started following you.'}).first().waitFor();
    report.passed.push('remote follow appears in the already-open packaged inbox');
    assert.equal(report.openInboxIdleReads,0);
    stage('live inbox complete');return;
  }
  async function grant(target,isChannel){
    const offer={requestId:newRequestId(),scopeId:target,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId};
    const bundle=await b.prekey.publish(offer);
    const input={requestId:newRequestId(),scopeId:target,recipientIdentity:recipient.identity.identityId,recipientDevice:recipient.identity.deviceId,prekeyId:bundle.prekeyId};
    if(isChannel){await a.channel.grant(input);await b.channel.join({scopeId:target,prekeyRequestId:offer.requestId});}
    else{await a.community.admit(input);await b.community.join({scopeId:target,prekeyRequestId:offer.requestId});}
  }
  await grant(scopeId,false);await a.message.sync(scopeId);
  const channel=(await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await a.roles.list(scopeId)).revision),name:'Packaged board',private:true})).scopeId;
  async function verifyCatalogPermissions(client){
    const {channels}=await client.channel.list({parentScopeId:scopeId,after:0});
    const row=channels.find(entry=>entry.scopeId===channel);
    assert.equal(row?.keyStatus,'available');
    assert.equal(row.permissions,(await client.channel.capabilities(channel)).permissions);
    return row.permissions;
  }
  if(channelQualification){
    const catalog=await b.channel.list({parentScopeId:scopeId,after:0});
    assert.ok(!catalog.channels.some(row=>row.scopeId===channel));
    report.passed.push('private channel omitted before recipient grant');
    if(hostCatchup)await assert.rejects(b.channel.postingMode(channel),e=>e.status===403);

  }
  await grant(channel,true);
  const board=actor=>actor.page.locator('.channel-button').filter({hasText:'Packaged board'}).first();
  const editor=actor=>actor.page.locator('[aria-label="New message text"][contenteditable=true]');
  const hub=async actor=>{
    if(await actor.page.locator('app-community-hub').isVisible())return;
    await actor.page.locator('app-community-hub:visible,a.community-hub-link:visible,button[aria-label="Open communities"]:visible').first().waitFor();
    if(await actor.page.locator('app-community-hub').isVisible())return;
    const link=actor.page.locator('a.community-hub-link').first();
    if(!await link.isVisible())await actor.page.getByRole('button',{name:'Open communities',exact:true}).click();
    await link.click();
    await actor.page.locator('app-community-hub').waitFor();
  };
  async function open(actor,timing){
    const messageVisible=timing && visible(actor).first().waitFor().then(()=>{timing.messageVisibleMs=elapsed();});
    // The enclosing navigation reports failures; also handle an early locator timeout.
    messageVisible?.catch(()=>{});
    await actor.page.getByRole('button',{name:'Open Packaged garden',exact:true}).click();
    if(timing){
      await board(actor).waitFor();timing.channelButtonVisibleMs=elapsed();
      await board(actor).evaluate(button=>button.addEventListener('click',()=>window.performance.mark('fe11-channel-click'),{capture:true,once:true}));
    }
    await board(actor).click();
    if(timing){
      timing.channelClickMs=await actor.page.evaluate(()=>performance.getEntriesByName('fe11-channel-click').at(-1).startTime-performance.getEntriesByName('fe11-open-start').at(-1).startTime);
      await Promise.all([editor(actor).waitFor().then(()=>{timing.composerVisibleMs=elapsed();}),messageVisible]);
    }else await editor(actor).waitFor();
  }
  const marker='FE11 acceptance '+randomBytes(12).toString('hex');
  if(liveDelivery){
    let growHistory, verifyHistory;
    const concentratedHistory=process.env.PULCHRA_CHAT_CONCENTRATED_HISTORY==='1';
    const measuredBoards=[{id:channel,name:'Packaged board'}];
    if(process.env.PULCHRA_CHAT_LARGE_HISTORY==='1'){
      const scale=report.scale={categories:0,channels:0,accepted:0,confirmedThrough:0,stage:'create categories'};
      for(let i=0;i<3;i++){
        const group={id:'cg_'+newRequestId(),name:'History group '+i,description:'',position:i};
        const revision=Number((await a.groups.read(scopeId)).communityRevision);
        await a.groups.change({requestId:newRequestId(),scopeId,revision,change:{kind:'put',group}});
        scale.categories++;
        for(let j=0;j<2;j++){
          const name='History board '+i+'-'+j;
          const parentRevision=Number((await a.groups.read(scopeId)).communityRevision);
          const row=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision,name,private:true,groupId:group.id,position:j});
          await grant(row.scopeId,true);
          measuredBoards.push({id:row.scopeId,name});
          scale.channels++;
        }
      }
      const rooms=measuredBoards.slice(1);
      const expected=new Map(rooms.map(room=>[room.id,[]]));
      growHistory=async target=>{
        for(let batch=scale.accepted/12;scale.accepted<target;batch++){
          const room=rooms[concentratedHistory && batch>=rooms.length?0:batch%rooms.length];
          scale.stage='send history to '+room.name;
          let sequence;
          for(let j=0;j<12;j++){
            const text='History sample '+batch+'-'+j;
            const result=await a.message.send({requestId:newRequestId(),scopeId:room.id,text});
            sequence=result.sequence;
            expected.get(room.id).push(text);
            scale.accepted++;
          }
          for(const [side,client] of [['recipient',b],['sender',a]]){
            scale.stage=side+' sync '+room.name;
            let page;
            do{page=await client.message.sync(room.id);}while(page.hasMore);
            assert.equal(String(page.cursor),String(sequence));
          }
          scale.confirmedThrough=scale.accepted;
          if(batch%10===9)console.log('History accepted and synchronized:',scale.confirmedThrough);
        }
      };
      verifyHistory=async()=>{
        scale.stage='verify all recipient history pages';
        for(const room of rooms){
          const texts=[],wanted=expected.get(room.id);
          let before=null;
          do{
            const page=await b.message.history({scopeId:room.id,before});
            texts.unshift(...page.messages.map(row=>row.text).filter(text=>text.startsWith('History sample ')));
            assert.ok(texts.length<=wanted.length);
            assert.ok(page.nextBefore===null || before===null || BigInt(page.nextBefore)<BigInt(before));
            before=page.nextBefore;
          }while(before!==null);
          assert.deepEqual(texts,wanted);
        }
        scale.verifiedRecipientMessages=scale.accepted;
        scale.historyPerChannel=Object.fromEntries(rooms.map(room=>[room.name,expected.get(room.id).length]));
      };
    }
    for(const actor of [recipient,owner]){
      await actor.client.community.select({scopeId});
      await actor.page.reload();
      await actor.page.locator('#login-passphrase,app-community-hub,.channel-button').first().waitFor();
      if(await actor.page.locator('#login-passphrase').isVisible()){
        await actor.page.locator('#login-username').fill(actor.username);
        await actor.page.locator('#login-passphrase').fill(actor.password);
        await actor.page.locator('.account-form button[type=submit]').click();
        await actor.page.locator('#login-passphrase').waitFor({state:'hidden'});
      }
      if(!await board(actor).isVisible()){
        await hub(actor);await actor.page.getByRole('button',{name:'Open Packaged garden',exact:true}).click();
      }
      await board(actor).click();await editor(actor).waitFor();
    }
    report.metrics.deliveryMs=[];
    report.deliveries=[];
    let localRequests;
    for(const [actor,side] of [[owner,'sender'],[recipient,'recipient']]){
      const pending=new WeakMap();
      actor.page.on('request',request=>{
        if(!localRequests||!request.url().startsWith(actor.endpoint+'/'))return;
        const route=new URL(request.url()).pathname;
        if(!['/v1/messages','/v1/sync','/v1/sync/window','/v1/messages/page'].includes(route))return;
        const event={side,route,start:Date.now()};localRequests.push(event);pending.set(request,event);
      });
      actor.page.on('response',response=>{
        const event=pending.get(response.request());
        if(event)event.end=Date.now();
      });
    }
    for(const history of growHistory?[0,360,720,1080]:[0]){
      await growHistory?.(history);
      for(let i=0;i<8;i++){
        const room=measuredBoards.length===1?measuredBoards[0]:measuredBoards[concentratedHistory?1:1+i%(measuredBoards.length-1)];
        if(measuredBoards.length>1){
          for(const actor of [owner,recipient]){
            await actor.page.locator('.channel-button').filter({hasText:room.name}).click();
            await editor(actor).waitFor();
          }
        }
        const text=marker+' '+history+' '+i;
        await new Promise(resolve=>setTimeout(resolve,3000));
        const typingCase=i%2?'announced':'quick';
        const typingStarted=typingCase==='announced'?owner.page.waitForResponse(response=>{
          if(!response.url().endsWith('/v1/signals/publish')||response.request().method()!=='POST')return false;
          const input=response.request().postDataJSON();
          return input.kind==='typing'&&input.active&&input.scopeId===room.id&&response.ok();
        },{timeout:10000}):null;
        await editor(owner).fill(text);
        if(typingStarted)await typingStarted;
        await recipient.page.evaluate(text=>{
          window.deliveryObserved=null;
          const observer=new MutationObserver(()=>{
            const row=[...document.querySelectorAll('[data-message-id^=op_]')].find(el=>el.textContent.includes(text)&&el.checkVisibility());
            if(row){
              const bounds=row.getBoundingClientRect();
              if(bounds.height>0&&bounds.bottom>0&&bounds.top<innerHeight){
                observer.disconnect();window.deliveryObserved=performance.timeOrigin+performance.now();
              }
            }
          });
          observer.observe(document.body,{subtree:true,childList:true,characterData:true});
        },text);
        const send=owner.page.getByRole('button',{name:'Send message',exact:true});
        const events=[];
        localRequests=[];
        observe=(method,url)=>{
          const kind=method==='POST'&&url==='/v1/operations'?'append':url.startsWith('/v1/scopes/'+room.id+'/events?')?'events':null;
          if(!kind)return;
          const event={kind,start:Date.now()};events.push(event);
          return status=>Object.assign(event,{status,end:Date.now()});
        };
        await send.evaluate(el=>el.addEventListener('click',()=>window.deliverySubmitted=performance.timeOrigin+performance.now(),{capture:true,once:true}));
        const presence=i===6?'away':i===7?'online':undefined;
        await Promise.all([send.click(),presence && owner.client.signals.publish({scopeId,kind:'presence',active:true,presence})]);
        await recipient.page.waitForFunction(()=>window.deliveryObserved!==null,null,{timeout:20000,polling:25});
        const submitted=await owner.page.evaluate(()=>window.deliverySubmitted);
        const elapsed=Math.round(await recipient.page.evaluate(()=>window.deliveryObserved)-submitted);
        observe=undefined;
        const relative=({start,end,...event})=>({...event,startMs:Math.round(start-submitted),endMs:end===undefined?null:Math.round(end-submitted)});
        report.deliveries.push({history,typingCase,presence,elapsed,localRequests:localRequests.map(relative),serverRequests:events.map(relative)});
        localRequests=undefined;
        await owner.page.waitForFunction(text=>{
          const rows=[...document.querySelectorAll('[data-message-id]')].filter(row=>row.textContent.includes(text));
          return rows.length===1 && rows[0].dataset.messageId.startsWith('op_');
        },text,{timeout:10000});
        console.log('Click to visible:',elapsed,'ms');report.metrics.deliveryMs.push(elapsed);
      }
    }
    await verifyHistory?.();
    stage('completed measurements');
    const missed=report.metrics.deliveryMs.filter(ms=>ms<0||ms>=500);
    if(missed.length)report.failures.push({metric:'deliveryMs',observed:missed,limit:500,required:'less than'});
    assert.equal(missed.length,0,'Every live message must arrive within 500 ms');
    return;
  }
  for(let i=0;i<24;i++)await a.message.send({requestId:newRequestId(),scopeId:channel,text:'FE11 history '+i});
  await stop(recipient);
  stage('offline send and exact retry');
  if(communityMetadata){
    report.ownerOpenHttpErrors=[];
    owner.page.on('response',response=>{
      if(response.url().startsWith(owner.endpoint+'/') && response.status()>=400 && report.ownerOpenHttpErrors.length<30){
        report.ownerOpenHttpErrors.push({route:new URL(response.url()).pathname.replace(/(?:scope_|pid_|pdev_|op_|file_)[a-z2-7]+/g,':id'),status:response.status()});
      }
    });
  }
  await owner.page.bringToFront();
  if(await owner.page.locator('#login-passphrase').isVisible()){
    await owner.page.locator('#login-username').fill(owner.username);await owner.page.locator('#login-passphrase').fill(owner.password);
    await owner.page.locator('.account-form button[type=submit]').click();
  }
  await owner.page.locator('#login-passphrase').waitFor({state:'hidden'});
  if(await board(owner).isVisible())await board(owner).click();
  else {await hub(owner);await open(owner);}
  await editor(owner).waitFor();
  let lost=false,attempts=0,firstId,start;
  await owner.page.route('**/v1/messages',async route=>{
    if(route.request().method()!=='POST')return route.continue();
    const request=route.request().postDataJSON();if(request.text!==marker)return route.continue();
    attempts++;
    if(lost){assert.equal(request.requestId,firstId);return route.continue();}
    report.sendDispatchMs=Math.round(performance.now()-start);
    if(traceServer){
      report.sendServerRequests=[];
      observe=(method,path)=>{
        // Keep only the two routes used by the measured send. Other simultaneous
        // UI work may also inspect the session.
        const route=new URL(path,'http://localhost').pathname;
        if(!['/v1/session','/v1/operations'].includes(route))return;
        const span={method,route,startMs:Math.round(performance.now()-start)};
        report.sendServerRequests.push(span);
        return status=>{span.status=status;span.headersMs=Math.round(performance.now()-start);};
      };
    }
    const response=await route.fetch();assert.ok(response.ok());report.metrics.sendMs=performance.now()-start;firstId=request.requestId;lost=true;observe=undefined;
    await route.abort('failed');
  });
  await editor(owner).fill(marker);
  start=performance.now();await owner.page.getByRole('button',{name:'Send message',exact:true}).click();
  await owner.page.getByRole('button',{name:'Retry',exact:true}).click();
  const visible=actor=>actor.page.locator('[data-message-id^=op_]').filter({hasText:marker});
  await visible(owner).first().waitFor();report.metrics.sendIncludingRetryMs=Math.round(performance.now()-start);
  assert.equal(attempts,2);assert.equal(await visible(owner).count(),1);
  if(channelQualification)report.ownerCatalogPermissions=await verifyCatalogPermissions(a);
  await stop(owner);await remote.restart();
  stage('reconnect recipient after restart');
  const reconnect=performance.now();await launch(recipient);
  await recipient.page.locator('#login-username').fill(recipient.username);
  await recipient.page.locator('#login-passphrase').fill(recipient.password);
  const login=performance.now(),unlockRequests=new Map();
  const observeUnlock=req=>{
    if(!req.url().startsWith(recipient.endpoint+'/'))return;
    const route=new URL(req.url()).pathname.replace(/(?:scope_|pid_|pdev_|op_|file_)[a-z2-7]+|[0-9a-f]{32,}/g,':id');
    unlockRequests.set(req,{route,startMs:Math.round(performance.now()-login)});
  };
  const finishUnlock=res=>{const span=unlockRequests.get(res.request());if(span){span.headersMs=Math.round(performance.now()-login);span.status=res.status();}};
  recipient.page.on('request',observeUnlock);recipient.page.on('response',finishUnlock);
  await recipient.page.locator('.account-form button[type=submit]').click();
  await recipient.page.locator('#login-passphrase').waitFor({state:'hidden'});
  await hub(recipient);
  report.metrics.unlockMs=performance.now()-login;
  recipient.page.off('request',observeUnlock);recipient.page.off('response',finishUnlock);
  report.unlockRequests=[...unlockRequests.values()];
  const active=new Set();let count=0,peak=0;
  const page=recipient.page,historyLimits=[];
  const historySamples=[];
  page.on('response',res=>{
    if(res.url()===recipient.endpoint+'/v1/messages/history' && res.ok() && res.request().method()==='POST'){
      historySamples.push(res.json().then(page=>historyLimits.push(page.messages.length)).catch(()=>{}));
    }
  });
  const routesCounted={};
  const pageReady=[];
  let opened,measuring=false;
  const elapsed=()=>Math.round(performance.now()-opened);
  const timeline={selectedChannelRequests:[],channelListRequests:0,childCapabilitiesRequests:0};
  if(traceServer){
    timeline.serverRequests=[];
    observe=(method,path)=>{
      if(!measuring)return;
      const url=new URL(path,'http://localhost');
      const route=url.pathname.replace(/(?:scope_|pid_|pdev_|op_|file_)[a-z2-7]+/g,':id');
      const span={method,route,startMs:elapsed()};
      if(url.pathname==='/v1/scopes/'+channel+'/events'){
        span.selected=true;span.after=Number(url.searchParams.get('after'));span.limit=Number(url.searchParams.get('limit'));
      }
      timeline.serverRequests.push(span);
      return status=>{span.status=status;span.headersMs=elapsed();};
    };
  }
  const spans=new Map();
  if(communityQualification)timeline.hostRequests=[];
  page.on('request',req=>{
    if(!measuring || !req.url().startsWith(recipient.endpoint+'/'))return;
    const route=new URL(req.url()).pathname;
    if(route==='/v1/channels/list' && req.method()==='POST')timeline.channelListRequests++;
    if(route==='/v1/scopes/'+channel+'/capabilities' && req.method()==='GET')timeline.childCapabilitiesRequests++;
    const selected=req.method()==='POST' && ['/v1/sync','/v1/messages/history'].includes(route) && req.postDataJSON()?.scopeId===channel;
    if(communityQualification && !selected){
      const span={route:route.replace(/(?:scope_|pid_|pdev_|op_|file_)[a-z2-7]+/g,':id'),method:req.method(),startMs:elapsed()};
      spans.set(req,span);timeline.hostRequests.push(span);
    }
    if(!selected)return;
    const span={operation:route==='/v1/sync'?'sync':'history',startMs:elapsed()};spans.set(req,span);timeline.selectedChannelRequests.push(span);
  });
  page.on('response',res=>{const span=spans.get(res.request());if(span){span.headersMs=elapsed();span.status=res.status();}});
  page.on('requestfinished',req=>{const span=spans.get(req);if(span)span.finishedMs=elapsed();});
  page.on('response',res=>{
    if(!opened || !res.ok() || res.url()!==recipient.endpoint+'/v1/messages/history')return;
    pageReady.push(Math.round(performance.now()-opened));
  });
  page.on('request',req=>{
    if(!req.url().startsWith(recipient.endpoint+'/'))return;
    active.add(req);count++;peak=Math.max(peak,active.size);
    const route=new URL(req.url()).pathname.replace(/(?:scope_|pid_|pdev_|op_|file_)[a-z2-7]+|[0-9a-f]{32,}/g,':id');
    routesCounted[route]=(routesCounted[route]??0)+1;
  });
  for(const event of ['requestfailed','requestfinished'])page.on(event,req=>active.delete(req));
  if(channelQualification)await page.evaluate(()=>performance.mark('fe11-open-start'));
  opened=performance.now();measuring=channelQualification;
  await open(recipient,channelQualification?timeline:undefined);await visible(recipient).first().waitFor();measuring=false;
  if(channelQualification)report.channelOpenTimeline=timeline;
  report.historyResponseMsAtFirstRow=[...pageReady];
  report.metrics.channelOpenMs=performance.now()-opened;
  report.metrics.reconnectMs=Math.round(performance.now()-reconnect);report.metrics.openRequests=count;
  assert.equal(await visible(recipient).count(),1);report.passed.push('offline sender exit, server restart, exactly one decrypted row after exact retry');
  stage('settled budgets and route cleanup');
  await page.waitForTimeout(5000);const idleStart=count,firstPresence=recipient.presence.length;const idleBaseline={...routesCounted};await page.waitForTimeout(30000);
  report.idlePresence=recipient.presence.slice(firstPresence);
  report.idleRoutes=Object.fromEntries(Object.entries(routesCounted).map(([route,n])=>[route,n-(idleBaseline[route]??0)]).filter(([,n])=>n>0));
  report.metrics.idleRequests=count-idleStart;report.hostReadsThroughIdle={...routesCounted};
  if(idleQualification){
    const settled={...routesCounted},start=count,secondPresence=recipient.presence.length;
    await page.waitForTimeout(30000);
    report.secondIdleRequests=count-start;
    report.secondIdlePresence=recipient.presence.slice(secondPresence);
    report.secondIdleRoutes=Object.fromEntries(Object.entries(routesCounted).map(([route,n])=>[route,n-(settled[route]??0)]).filter(([,n])=>n>0));
  }
  if(inboxQualification){
    if([report.idleRoutes,report.secondIdleRoutes].every(window=>!window['/v1/notification-inbox']))
      report.passed.push('zero renderer follow-inbox requests across both idle windows');
    else report.failures.push({metric:'idle follow inbox',observed:[report.idleRoutes,report.secondIdleRoutes].map(window=>window['/v1/notification-inbox']??0),limit:0});
  }
  const cdp=await page.context().newCDPSession(page);
  async function listeners(){await cdp.send('HeapProfiler.collectGarbage');return (await cdp.send('Memory.getDOMCounters')).jsEventListeners;}
  await hub(recipient);await page.waitForTimeout(5000);
  report.metrics.listenersBefore=await listeners();
  for(let i=0;i<20;i++){await open(recipient);await hub(recipient);}
  await page.waitForTimeout(5000);report.metrics.listenersAfter=await listeners();report.metrics.pendingAfterNavigation=active.size;
  report.metrics.peakRequests=peak;
  if(channelQualification){
    report.memberCatalogPermissions=await verifyCatalogPermissions(recipient.client);
    assert.notEqual(report.memberCatalogPermissions,report.ownerCatalogPermissions);
    assert.equal(timeline.childCapabilitiesRequests,0);
    report.passed.push('owner and member catalog masks match individual authority reads; no child capability read while opening');
  }
  if(hostCatchup){
    // Measure individual host reads with a scope no renderer is watching.
    // The packaged recipient's navigation and permission checks finish above.
    const config=path.join(dir,'read-probe.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'read-probe'),local_token_stdin:true,
      allow_loopback_server_http:true,default_server_url:remote.origin}));
    const binary=path.join(path.dirname(executablePath),'resources/host/pulchra-host-v2.exe');
    const probe=await startCentralHost({binary,sha256:artifacts.host.sha256,config});
    const client=probe.client;
    try{
      await client.account.create({username:'fe11_probe',passphrase:'Desktop!21-'+randomBytes(16).toString('hex')});
      await client.server.enroll();
      const community=await client.community.create({requestId:newRequestId(),name:'Catch-up verification'});
      await client.message.sync(community.scopeId);
      const revision=Number((await client.roles.list(community.scopeId)).revision);
      const {scopeId}=await client.channel.create({parentScopeId:community.scopeId,parentRevision:revision,requestId:newRequestId(),name:'Policy check',private:true});
      let pages=0;
      observe=(_method,url)=>{if(url.startsWith('/v1/scopes/'+scopeId+'/events?'))pages++;};
      const [one,two,three]=await Promise.all(Array.from({length:3},()=>client.message.sync(scopeId)));
      report.concurrentSync={pages,cursors:[one.cursor,two.cursor,three.cursor]};
      assert.equal(pages,1);assert.deepEqual(one,two);assert.deepEqual(one,three);
      pages=0;
      const mode=await client.channel.postingMode(scopeId);
      report.currentPolicyReads={eventPages:pages,anonymousOnly:mode.anonymousOnly};
      assert.equal(mode.scopeId,scopeId);assert.equal(mode.anonymousOnly,false);assert.equal(pages,0);
      await client.channel.enableAnonymous({scopeId,requestId:newRequestId(),revision:Number(mode.scopeRevision)});
      pages=0;
      const updated=await client.channel.postingMode(scopeId);
      report.updatedPolicy={eventPages:pages,anonymousOnly:updated.anonymousOnly};
      assert.equal(updated.anonymousOnly,true);
      if(readCoverage){
        const reads={receipt:0,eventPages:0,session:0};
        observe=(method,path)=>{
          if(path.startsWith('/v1/scopes/'+scopeId+'/read-state?after='))reads.receipt++;
          if(path.startsWith('/v1/scopes/'+scopeId+'/events?'))reads.eventPages++;
          if(path==='/v1/session')reads.session++;
        };
        const state=await client.readState.get({scopeId});
        assert.equal(state.unreadState,'available');assert.equal(state.unreadCount,0);
        report.unreadRead=reads;
        assert.equal(reads.receipt,1);assert.equal(reads.eventPages,0);
        report.passed.push('current unread count with one authorized receipt and zero event pages');
      }
      observe=undefined;
      report.passed.push('signed policy update visible through authorized posting-mode read');
      report.passed.push('three concurrent authenticated syncs shared one upstream event page; verified current policy used zero event pages');
    }finally{
      observe=undefined;
      try{if((await client.account.session()).phase==='authenticated')await client.account.remove();}finally{await probe.stop();}
    }
  }
  if(streamQualification){
    recordBudgetResults();stage('stream measurements complete');assert.deepEqual(report.failures,[]);
    return;
  }
  stage('history workload and privacy');
  const client=recipient.client;
  for(let i=25;i<150;i++)await client.message.send({requestId:newRequestId(),scopeId:channel,text:'FE11 history '+i});
  await open(recipient);
  const oldest=page.locator('[data-message-id]').filter({hasText:/FE11 history 0(?:\D|$)/}).first();
  for(let step=0;step<6 && !await oldest.count();step++){
    const more=page.getByRole('button',{name:'Load older messages',exact:true});
    await more.click();await page.waitForTimeout(250);
  }
  await oldest.waitFor({state:'attached'});await Promise.all(historySamples);assert.ok(historyLimits.length>=2 && historyLimits.every(x=>Number.isInteger(x)&&x<=50));
  report.metrics.historyMax=Math.max(...historyLimits);report.passed.push('150-message history paginated to oldest fixture message');
  await client.account.lock();await page.waitForTimeout(5000);report.metrics.pendingAfterLock=active.size;
  for(const actor of actors){
    const log=await readFile(path.join(path.dirname(actor.root),'debug.log'),'utf8');
    assert.ok(!log.includes(marker)&&!log.includes(actor.password)&&!log.includes(actor.credential),'packaged log disclosed a fixture value');
  }
  report.passed.push('known content, password and local bearer absent from desktop diagnostics');
  recordBudgetResults();
  stage('completed measurements');
  assert.deepEqual(report.failures,[]);
});
