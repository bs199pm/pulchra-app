import test from 'node:test';
import assert from 'node:assert/strict';
import {createUpdateMonitor} from './update-monitor.mjs';

test('an available update stays optional until download and explicit restart',async()=>{
  let downloads=0,installs=0;
  const monitor=createUpdateMonitor({currentVersion:'1.0.0',loadLatest:async()=>({version:'1.0.1'}),validate:v=>v,
    download:async(_release,{onProgress})=>{downloads++;onProgress(42);return 'verified-installer';},
    install:async()=>{installs++;}});
  await monitor.start();
  try {
    assert.equal(monitor.state().available,true);
    assert.equal(monitor.state().phase,'available');
    assert.equal(downloads,0);assert.equal(installs,0);
    await monitor.download();
    assert.equal(monitor.state().phase,'downloaded');
    assert.equal(installs,0);
    await monitor.restart();assert.equal(installs,1);
  } finally {monitor.stop();}
});

test('failed downloads can retry and concurrent clicks share one download',async()=>{
 let attempts=0,finish;
 const monitor=createUpdateMonitor({currentVersion:'1.0.0',validate:value=>value,loadLatest:async()=>({version:'1.0.1'}),
 download:()=>{if(++attempts===1)throw Error('Offline');return new Promise(resolve=>{finish=resolve;});},install:async()=>{throw Error('Installer unavailable');}});
 await monitor.start();
 try {
  await monitor.download();assert.equal(monitor.state().phase,'available');assert.ok(monitor.state().error);
  const first=monitor.download();assert.equal(monitor.download(),first);await Promise.resolve();finish('installer');await first;
  assert.equal(attempts,2);assert.equal(monitor.state().error,null);
  await assert.rejects(monitor.restart());assert.equal(monitor.state().phase,'downloaded');assert.ok(monitor.state().error);
 } finally {monitor.stop();}
});
