import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';

test('an open idle community does not poll lists or notifications', {timeout:180000}, async t=>{
  const hostArtifact=process.env.PULCHRA_TEST_HOST ? {path:process.env.PULCHRA_TEST_HOST,sha256:process.env.PULCHRA_TEST_HOST_SHA256} : undefined;
  const serverArtifact=process.env.PULCHRA_TEST_SERVER_SHA256 ? {path:process.env.PULCHRA_SERVER_BINARY,sha256:process.env.PULCHRA_TEST_SERVER_SHA256} : undefined;
  const desktop=await packagedDesktop(t,'idle-community-',{withServer:true,hostArtifact,serverArtifact});
  const page=await desktop.launch();
  await desktop.enroll();
  await desktop.community();
  await desktop.openBoard();
  await delay(8000);
  const calls=new Map();
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(!path.startsWith('/v1/') || request.method()==='OPTIONS')return;
    const body=path==='/v1/signals/list'||path==='/v1/signals/publish'?request.postDataJSON():undefined;
    const key=body ? path+' '+body.kind+(body.after?' continuation':'') : path;
    calls.set(key,(calls.get(key)??0)+1);
  });
  await delay(32000);
  t.diagnostic(JSON.stringify(Object.fromEntries(calls)));
  const presence='/v1/signals/list presence';
  assert.deepEqual([...calls.keys()].filter(key=>key!==presence && (key.includes('/list') || key.includes('notification'))),[]);
  assert.ok((calls.get(presence)??0)<=(calls.get('/v1/signals/publish presence')??0)+1,'Presence reads must track lease changes');
});
