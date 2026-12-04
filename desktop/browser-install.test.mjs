import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {testDirectory} from '../acceptance/test-workspace.mjs';
const execute=promisify(execFile);

test('installer address setup is idempotent, preserves other entries and rejects conflicts',async t=>{
  const directory=await testDirectory(t,'browser-install-'),hosts=path.join(directory,'hosts'),errorFile=path.join(directory,'error.txt');
  const original='127.0.0.1 localhost\r\n192.0.2.4 another.example # keep\r\n';
  const run=action=>execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve('installer/hosts.ps1'),'-Action',action,'-HostsPath',hosts,'-ErrorFile',errorFile],{windowsHide:true});
  await writeFile(hosts,original);
  await run('Install');await run('Install');
  assert.equal(await readFile(hosts,'utf8'),original+'127.0.0.1 pulchra.mors # Pulchra browser access\r\n');
  await run('Remove');assert.equal(await readFile(hosts,'utf8'),original);
  await writeFile(hosts,original+'192.0.2.3 pulchra.mors\r\n');
  await assert.rejects(run('Install'),/already\s+has\s+a\s+hosts\s+entry/);
  assert.match(await readFile(errorFile,'utf8'),/pulchra.mors already has a hosts entry/);
  assert.equal(await readFile(hosts,'utf8'),original+'192.0.2.3 pulchra.mors\r\n');
});
