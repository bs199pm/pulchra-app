import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPairSync,sign} from 'node:crypto';
import {signatureMessage} from './update-metadata.mjs';
import {createUpdateMonitor,compareVersions,UPDATE_INTERVAL_MS} from './update-monitor.mjs';
import {loadLatestRelease,validateUpdate,repository} from './update-release.mjs';
const update=version=>({version,sha256:'a'.repeat(64),size:1,downloadUrl:`https://github.com/${repository}/releases/download/v${version}/Pulchra-Desktop-${version}-Windows-x64-Setup.exe`});

test('stable numeric versions and trusted installer URLs only',async()=>{
  assert.ok(compareVersions('0.1.10','0.1.9')>0);
  for(const version of ['v1.0.0','1.0.0-beta','01.0.0','1.0','9007199254740992.0.0']) assert.throws(()=>compareVersions(version,'1.0.0'));
  assert.throws(()=>validateUpdate({...update('1.0.0'),downloadUrl:'https://evil.example/setup.exe'}));
  const release={tag_name:'v1.0.0',draft:false,prerelease:false,assets:[{name:'Pulchra-Desktop-1.0.0-Windows-x64-Setup.exe',state:'uploaded',size:1,digest:'sha256:'+'a'.repeat(64),browser_download_url:update('1.0.0').downloadUrl}]};
  release.published_at='2026-12-08T12:00:00Z';
  const {privateKey,publicKey}=generateKeyPairSync('ml-dsa-65');
  const signature=sign(null,signatureMessage(release.assets[0].name,1,'a'.repeat(64)),privateKey);
  const fetcher=async url=>url.endsWith('.sig')?new Response(signature):Response.json(release);
  assert.deepEqual(await loadLatestRelease({},fetcher,'win32-x64',publicKey),{...update('1.0.0'),signature:signature.toString('base64'),publishedAt:'2026-12-08T12:00:00.000Z'});
  signature[0]^=1;
  await assert.rejects(loadLatestRelease({},fetcher,'win32-x64',publicKey),/signature/);
  for(const invalid of [{...release,prerelease:true},{...release,draft:true},{...release,assets:[]}]) {
    await assert.rejects(loadLatestRelease({},async()=>Response.json(invalid)));
  }
  await assert.rejects(loadLatestRelease({},async()=>new Response('',{status:404})));
});

test('startup and periodic check offer an update; offline and older feeds cannot undo it',async()=>{
  let next=update('0.1.9'),tick,remembered,cancelled=false;
  const monitor=createUpdateMonitor({currentVersion:'0.1.9',validate:validateUpdate,loadLatest:async()=>{
    if(next instanceof Error)throw next;return next;
  },remember:async value=>{remembered=value;},
  schedule:(callback,interval)=>{assert.equal(interval,UPDATE_INTERVAL_MS);tick=callback;return 1;},cancel:()=>{cancelled=true;}});
  await monitor.start();assert.equal(monitor.state().available,false);
  next=update('0.1.10');tick();await monitor.check();
  assert.equal(monitor.state().available,true);assert.equal(remembered.version,'0.1.10');
  next=new Error('Offline');await monitor.check();assert.equal(monitor.state().available,true);
  next=update('0.1.8');await monitor.check();assert.equal(monitor.state().latestVersion,'0.1.10');
  monitor.stop();assert.equal(cancelled,true);
});

test('manual checks distinguish current, offline and available without starting a download',async()=>{
  let next=update('1.0.0');
  const monitor=createUpdateMonitor({currentVersion:'1.0.0',validate:validateUpdate,loadLatest:async()=>{
    if(next instanceof Error)throw next;
    return next;
  }});
  assert.equal(monitor.state().checkResult,null);
  const pending=monitor.check();
  assert.equal(monitor.state().checking,true);
  assert.equal(monitor.check(),pending);
  assert.equal((await pending).checkResult,'success');
  next=new Error('Offline');
  assert.equal((await monitor.check()).checkResult,'failed');
  next=update('1.0.1');
  const result=await monitor.check();
  assert.equal(result.checkResult,'success');
  assert.equal(result.phase,'available');
  assert.equal(result.currentVersion,'1.0.0');
  assert.equal(result.latestVersion,'1.0.1');
  monitor.stop();
});

test('remembered update survives unavailable feed; installed version clears it',async()=>{
  for(const currentVersion of ['0.1.9','0.1.10']) {
    const monitor=createUpdateMonitor({currentVersion,validate:validateUpdate,readRemembered:async()=>update('0.1.10'),
      loadLatest:async()=>{throw new Error('Offline');}});
    await monitor.start();assert.equal(monitor.state().available,currentVersion==='0.1.9');monitor.stop();
  }
});

test('the next normal check fills the release date of a cached update',async()=>{
  const release=update('0.1.10'),publishedAt='2026-12-08T12:00:00.000Z';
  let saved;
  const monitor=createUpdateMonitor({currentVersion:'0.1.9',validate:validateUpdate,readRemembered:async()=>release,
    loadLatest:async()=>({...release,publishedAt}),remember:async value=>{saved=value;}});
  try {
    await monitor.start();
    assert.equal(monitor.state().publishedAt,publishedAt);
    assert.equal(saved.publishedAt,publishedAt);
  } finally {monitor.stop();}
});

test('bounded checks coalesce, recover from synchronous failures and stop in-flight work',async()=>{
  let calls=0,mode='throw',resolve;
  const monitor=createUpdateMonitor({currentVersion:'0.1.0',validate:validateUpdate,timeoutMs:15,loadLatest:()=>{
    calls++;if(mode==='throw')throw new Error('Synchronous failure');return new Promise(done=>{resolve=done;});
  }});
  await monitor.check();await monitor.check();assert.equal(calls,2);
  mode='pending';const first=monitor.check();assert.equal(monitor.check(),first);await first;
  assert.equal(monitor.state().available,false);assert.equal(monitor.state().checking,false);
  const last=monitor.check();await Promise.resolve();monitor.stop();resolve(update('1.0.0'));await last;
  assert.equal(monitor.state().available,false);
});

test('ambiguous Mac installation gives setup instructions instead of a retry loop',async()=>{
  const failure=Object.assign(Error('missing installation'),{code:'MAC_INSTALL_LOCATION'});
  const monitor=createUpdateMonitor({currentVersion:'0.1.60',validate:validateUpdate,
    loadLatest:async()=>update('0.1.63'),download:async()=>'verified.zip',install:async()=>{throw failure;}});
  await monitor.check();
  await monitor.download();
  await assert.rejects(monitor.restart(),failure);
  assert.match(monitor.state().error,/Pulchra Setup/);
  monitor.stop();
});
