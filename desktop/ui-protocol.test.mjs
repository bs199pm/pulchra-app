import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {installUiProtocol} from './ui-protocol.mjs';
import {uiOrigin} from './origin.mjs';
import {testDirectory} from '../acceptance/test-workspace.mjs';

test('desktop resources load locally with SPA routes and bounded file access',async t=>{
  const root=await testDirectory(t,'ui-protocol-');
  await writeFile(path.join(root,'index.html'),'<title>Pulchra</title>');
  await writeFile(path.join(root,'main.js'),'export const app=true;');
  let handle;
  installUiProtocol({root,getHostOrigin:()=>'http://127.0.0.1:4318',protocol:{handle:(scheme,callback)=>{assert.equal(scheme,'pulchra-ui');handle=callback;}}});
  const response=await handle(new Request('pulchra-ui://app/message-boards'));
  assert.equal(await response.text(),'<title>Pulchra</title>');
  assert.match(response.headers.get('Content-Security-Policy'),/img-src [^;]*https:\/\/static\.klipy\.com https:\/\/static1\.klipy\.com https:\/\/static2\.klipy\.com;/);
  assert.match(response.headers.get('Content-Security-Policy'),/connect-src 'self' http:\/\/127.0.0.1:4318/);
  assert.match((await handle(new Request('pulchra-ui://app/main.js'))).headers.get('Content-Type'),/javascript/);
  assert.equal((await handle(new Request('pulchra-ui://app/missing.js'))).status,404);
  await mkdir(path.join(root,'call-activity'));
  await writeFile(path.join(root,'call-activity','index.html'),'<title>Activity</title>');
  const activity=await handle(new Request('pulchra-ui://app/call-activity/index.html'));
  assert.equal(activity.status,200);
  const policy=activity.headers.get('Content-Security-Policy');
  assert.match(policy,/connect-src blob:/);
  assert.match(policy,/frame-ancestors 'self'/);
  assert.ok(!policy.includes('4318'),'Activities have no direct host API access');
  assert.equal((await handle(new Request('pulchra-ui://other/main.js'))).status,403);
  assert.equal((await handle(new Request('pulchra-ui://app/%2e%2e%5coutside'))).status,400);
});

test('native permissions recognize the packaged UI origin without accepting lookalikes',()=>{
  assert.equal(uiOrigin('pulchra-ui://app/message-boards'),'pulchra-ui://app');
  for(const value of ['pulchra-ui://app.evil/','pulchra-ui://user@app/','pulchra-ui://app:123/','https://app/']) {
    assert.notEqual(uiOrigin(value),'pulchra-ui://app');
  }
});
