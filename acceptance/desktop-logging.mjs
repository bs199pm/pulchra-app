import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile,appendFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';

test('desktop records actions and renderer errors, protects private values and resets its log on restart',{timeout:150000},async t=>{
  const fixture=await packagedDesktop(t,'logging-',{withServer:true});
  const page=await fixture.launch();
  await fixture.enroll();
  await fixture.community();
  await fixture.openBoard();
  const message='Private message '+randomUUID();
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill(message);
  const [response]=await Promise.all([
    page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/messages' && response.request().method()==='POST'),
    page.getByRole('button',{name:'Send message',exact:true}).click(),
  ]);
  assert.equal(response.status(),200,'The local host must accept the send');
  // The visible row can still have its local request ID while the timeline refreshes.
  await page.locator('[data-message-id]:visible').filter({hasText:message}).first().waitFor();
  // Electron can discard the response body after navigation. Check the committed message through the host.
  const {scopeId}=response.request().postDataJSON();
  await fixture.client.message.sync(scopeId);
  const history=await fixture.client.message.read(scopeId);
  const saved=history.messages.find(row=>row.text===message);
  assert.ok(saved && BigInt(saved.sequence)>0n,'The test message must have a server sequence');
  const marker='Private console '+randomUUID();
  const token=await page.evaluate(()=>window.pulchraDesktop.hostToken);
  const filename=path.join(fixture.directory,'debug.log');
  const count=text=>text.split('renderer_console').length-1;
  const before=count(await readFile(filename,'utf8'));
  await page.evaluate(value=>console.error(value),marker);
  const deadline=Date.now()+5000;
  while(count(await readFile(filename,'utf8'))<=before){
    assert.ok(Date.now()<deadline,'Renderer error did not reach the desktop log');await delay(50);
  }
  await assert.rejects(fixture.client.message.history({scopeId:'scope_'+'a'.repeat(52)}),{status:403});
  await fixture.close();
  const content=await readFile(filename,'utf8');
  for(const value of [fixture.password,message,marker,token])assert.ok(!content.includes(value),'Private fixture value in desktop log');
  assert.match(content,/renderer_console .*"level":"error"/);
  assert.match(content,/application_start/);
  assert.match(content,/action .*"action":"Send message"/);
  assert.match(content,/navigation .*message-boards/);
  await appendFile(filename,'\nPREVIOUS_SESSION_SENTINEL\n');
  await fixture.launch();
  const reset=await readFile(filename,'utf8');
  assert.match(reset,/application_start/);assert.doesNotMatch(reset,/PREVIOUS_SESSION_SENTINEL/);
});
