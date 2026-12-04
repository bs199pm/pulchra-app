import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {cp} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {connectHost} from '@pulchra/standard-library/browser';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
const execute=promisify(execFile);
test('Windows restarts a killed host without a desktop process',{timeout:150000},async t=>{
  const directory=await testDirectory(t,'host-supervision-');
  const binary=path.join(directory,'pulchra-host.exe');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const script=path.join(directory,'host-supervision.ps1');
  const ps=(...args)=>execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',...args],{windowsHide:true,timeout:30000});
  const action=kind=>ps('-File',script,'-Action',kind,'-Binary',binary,'-DataRoot',directory,
    '-CredentialService',service,'-ClientPort','58937','-ListenerPort','58936');
  const client=connectHost({endpoint:'http://127.0.0.1:58937'});
  onCleanup(t,async attempt=>{
    client.disconnect();await attempt(()=>action('Remove'));await attempt(()=>cleanupCredentials(service));
  });
  await cp('desktop/host-supervision.ps1',script);
  await cp('desktop/host-supervision.vbs',path.join(directory,'host-supervision.vbs'));
  await cp(process.env.PULCHRA_DIRECT_HOST_BINARY??'node_modules/@pulchra/standard-library/bin/pulchra-host.exe',binary);
  await action('Install');
  const taskAction=JSON.parse((await ps('-Command',`(Get-ScheduledTask -TaskName ('Pulchra Host '+[Security.Principal.WindowsIdentity]::GetCurrent().User.Value+' ${service}')).Actions | Select-Object Execute,Arguments | ConvertTo-Json`)).stdout);
  assert.equal(path.basename(taskAction.Execute).toLowerCase(),'wscript.exe','Scheduled checks must start through a console-free executable');
  assert.ok(taskAction.Arguments.includes('host-supervision.vbs'));
  const taskName=(await ps('-Command',`'Pulchra Host '+[Security.Principal.WindowsIdentity]::GetCurrent().User.Value+' ${service}'`)).stdout.trim();
  t.diagnostic((await ps('-File','acceptance/assert-hidden-task.ps1','-TaskName',taskName)).stdout.trim());
  const ready=async()=>{
    const deadline=Date.now()+85000;
    for(;;){try{await client.request('account.status',{}, {signal:AbortSignal.timeout(2000)});return;}
      catch(error){if(Date.now()>deadline)throw error;await delay(500);}}
  };
  const pid=async()=>Number((await ps('-Command',"(Get-NetTCPConnection -LocalPort 58937 -State Listen).OwningProcess")).stdout.trim());
  await ready();const first=await pid();assert.ok(first);
  const observers=(await ps('-Command',`Get-CimInstance Win32_Process -Filter "ParentProcessId=${first} AND Name='powershell.exe'" | Select-Object -ExpandProperty ProcessId`)).stdout.trim().split(/\s+/).filter(Boolean).map(Number);
  assert.ok(observers.length,'Host owns a Windows lifecycle monitor');
  process.kill(first);
  await delay(1000);
  await ready();const second=await pid();assert.ok(second);assert.notEqual(second,first);
  for(const observer of observers)assert.throws(()=>process.kill(observer,0),{code:'ESRCH'},'Killed host must not leave an orphaned monitor');
  t.diagnostic('Scheduled one-minute check restored the host after termination, with no desktop or persistent helper running.');
});
