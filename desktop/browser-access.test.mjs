import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {testDirectory,onCleanup} from '../acceptance/test-workspace.mjs';
import {listenBrowser} from '../acceptance/fixtures/legacy-browser-access.mjs';

test('an occupied saved browser port falls back atomically and the selected port is reusable',async t=>{
  const directory=await testDirectory(t,'browser-port-'),servers=[];
  onCleanup(t,async attempt=>{for(const server of servers)await attempt(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));});
  const occupied=createServer();servers.push(occupied);
  await new Promise(resolve=>occupied.listen(0,'127.0.0.1',resolve));
  const browser={directory,port:occupied.address().port};
  const server=createServer();servers.push(server);
  await listenBrowser(server,browser);
  assert.notEqual(browser.port,occupied.address().port);
  assert.equal(browser.origin,`https://pulchra.mors:${browser.port}`);
  assert.equal(Number(await readFile(path.join(directory,'port'),'utf8')),browser.port);
  await new Promise(resolve=>server.close(resolve));
  const restarted=createServer();servers.push(restarted);
  const previous=browser.port;await listenBrowser(restarted,browser);
  assert.equal(browser.port,previous);
});
