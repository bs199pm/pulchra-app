import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {testDirectory} from '../acceptance/test-workspace.mjs';
const execute=promisify(execFile);

test('a desktop update with the managed address already configured skips the elevation prompt',async t=>{
  const directory=await testDirectory(t,'browser-update-');
  const etc=path.join(directory,'System32','drivers','etc');
  await mkdir(etc,{recursive:true});
  const hosts=path.join(etc,'hosts');
  const original='127.0.0.1 pulchra.mors # Pulchra browser access\r\n192.0.2.4 another.example\r\n';
  await writeFile(hosts,original);
  // Stop at the next installer stage, before any certificate or registry changes.
  await writeFile(path.join(directory,'tls.json'),'{}');
  await writeFile(path.join(directory,'server.pfx'),'invalid test certificate');
  const command=`
    $env:SystemRoot=$env:TEST_INSTALL_ROOT
    function Start-Process { throw 'Unexpected request for elevation' }
    & ./installer/setup.ps1 -Action Install -Executable ./installer/setup.ps1 -StateDirectory $env:TEST_INSTALL_ROOT
  `;
  await assert.rejects(execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],
    {windowsHide:true,env:{...process.env,TEST_INSTALL_ROOT:directory,PULCHRA_SETUP_ERROR_FILE:path.join(directory,'error.txt'),PULCHRA_SETUP_PROGRESS_FILE:''}}));
  assert.match(await readFile(path.join(directory,'error.txt'),'utf8'),/while checking the browser security certificate/);
  assert.equal(await readFile(hosts,'utf8'),original);
});

test('installer address setup is idempotent, preserves other entries and rejects conflicts',async t=>{
  const directory=await testDirectory(t,'browser-install-'),hosts=path.join(directory,'hosts'),errorFile=path.join(directory,'error.txt');
  const original='127.0.0.1 localhost\r\n192.0.2.4 another.example # keep\r\n';
  const run=(action,...options)=>execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve('installer/hosts.ps1'),'-Action',action,'-HostsPath',hosts,'-ErrorFile',errorFile,...options],{windowsHide:true});
  await writeFile(hosts,original);
  assert.equal((await run('Install','-CheckOnly')).stdout.trim(),'True');
  assert.equal(await readFile(hosts,'utf8'),original);
  await run('Install');await run('Install');
  assert.equal(await readFile(hosts,'utf8'),original+'127.0.0.1 pulchra.mors # Pulchra browser access\r\n');
  await run('Remove');assert.equal(await readFile(hosts,'utf8'),original);
  await writeFile(hosts,original+'192.0.2.3 pulchra.mors\r\n');
  await assert.rejects(run('Install'),/already\s+has\s+a\s+hosts\s+entry/);
  assert.match(await readFile(errorFile,'utf8'),/pulchra.mors already has a hosts entry/);
  assert.equal(await readFile(hosts,'utf8'),original+'192.0.2.3 pulchra.mors\r\n');
});
