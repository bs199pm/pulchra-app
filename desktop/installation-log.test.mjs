import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createInstallationLog,installationDirectory} from './installation-log.mjs';

test('installation failures survive retries and keep causes without credentials',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'setup-log-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const log=createInstallationLog({directory,version:'1.2.3'});
  log.step('Installing application files');
  log.failure(new Error('token=PrivateValue https://private.test/sensitive',{cause:Object.assign(Error('Permission denied'),{code:'EACCES',syscall:'rename'})}));
  log.step('Retry');
  log.report('Failed',Object.assign(Error('Host stopped'),{signal:'SIGKILL',reason:'a'.repeat(64)}),{silent:true});
  const raw=await readFile(log.file,'utf8');
  assert.doesNotMatch(raw,/PrivateValue|private.test|a{64}/);
  const events=raw.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(events.length,4);
  assert.equal(events[1].error.cause.syscall,'rename');
  assert.equal(events[1].error.cause.code,'EACCES');
  assert.equal(events[3].signal,'SIGKILL');
  assert.equal(events[3].stage,'Retry');
  assert.equal(installationDirectory('darwin',directory),path.join(directory,'Library','Logs','Pulchra'));
});

test('unwritable log location redirects the dialog to a private temporary report',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'setup-log-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const blocked=path.join(directory,'file');
  await writeFile(blocked,'test');
  let prompt;
  const log=createInstallationLog({directory:blocked,version:'1',dialog:{showMessageBoxSync:options=>{prompt=options;}}});
  log.report('Setup failed',Error('Disk full'));
  assert.match(prompt.detail,/Disk full/);
  assert.ok(prompt.detail.includes(log.file));
  assert.deepEqual(prompt.buttons,['Close','Show Log File','Export diagnostics ZIP']);
  assert.equal(path.dirname(path.dirname(log.file)),path.resolve(tmpdir()));
  assert.match(path.basename(path.dirname(log.file)),/^Pulchra-setup-/);
  t.after(()=>rm(path.dirname(log.file),{recursive:true,force:true}));
  const saved=JSON.parse(await readFile(log.file,'utf8'));
  assert.equal(saved.error.message,'Disk full');
  assert.ok(saved.primaryLogError);
});

test('interrupted setup is detected after hard termination and export isolates the current attempt',async t=>{
  const {spawnSync}=await import('node:child_process');
  const {setTimeout:wait}=await import('node:timers/promises');
  const directory=await mkdtemp(path.join(tmpdir(),'interrupted-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const child=spawnSync(process.execPath,['--input-type=module','-e',
    `import {createInstallationLog} from '${new URL('./installation-log.mjs',import.meta.url)}';
     const log=createInstallationLog({directory:process.argv[1],version:'1.0.0'});
     log.step('Copying files',{extra:'unrelated-attempt'});process.exit(27);`,directory],{windowsHide:true});
  assert.equal(child.status,27);
  let zip;
  const log=createInstallationLog({directory,version:'1.0.1',slowMs:10,dialog:{showMessageBoxSync:()=>2},shell:{showItemInFolder:file=>zip=file}});
  log.step('Retrying');
  log.preflight(directory,{mode:'upgrade'});
  await wait(40);
  log.step('Opening browser');
  log.report('Error',Error('Authorization: Bearer FAKE_CREDENTIAL'));
  const data=await readFile(zip);
  const offset=30+data.readUInt16LE(26);
  const text=data.subarray(offset,offset+data.readUInt32LE(18)).toString();
  assert.doesNotMatch(text,/FAKE_CREDENTIAL|unrelated-attempt/);
  const rows=text.trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(rows.every(row=>row.attemptId===log.attemptId));
  assert.equal(rows.find(row=>row.event==='interrupted').priorStage,'Copying files');
  assert.equal(rows.find(row=>row.event==='preflight').destination.writable,true);
  assert.ok(rows.find(row=>row.event==='slow'));
  assert.ok(rows.find(row=>row.stage==='Opening browser').elapsedMs>=25);
  assert.equal(rows.at(-1).event,'failure');
});

test('packaged helper verification identifies damaged and missing files',async t=>{
  const {verifyRuntime}=await import('./installation-log.mjs');
  const directory=await mkdtemp(path.join(tmpdir(),'helpers-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const check=()=>verifyRuntime(directory,{'pulchra-lifecycle':'0'.repeat(64)});
  await assert.rejects(check(),{code:'ENOENT'});
  await writeFile(path.join(directory,'pulchra-lifecycle'),'changed',{mode:0o700});
  await assert.rejects(check(),/integrity check failed: pulchra-lifecycle/);
});

test('a setup handoff carries the attempt into startup and retries split the reports',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'handoff-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const setup=createInstallationLog({directory,version:'1.0.1'});
  setup.step('Installing app');
  setup.handoff();
  setup.quit();
  const desktop=createInstallationLog({directory,version:'1.0.1',attemptId:setup.attemptId});
  desktop.step('Starting desktop');
  desktop.complete('Ready');
  const log=await readFile(desktop.file,'utf8');
  assert.match(log,/"event":"handoff"/);
  assert.doesNotMatch(log,/"event":"interrupted"/);
  desktop.retry();
  assert.notEqual(desktop.attemptId,setup.attemptId);
  desktop.step('Retry');
  desktop.report('Failed',Error('api_key=JWT_SECRET user@private.example'),{silent:true});
  const archive=await readFile(desktop.exportReport());
  assert.ok(!archive.includes('JWT_SECRET') && !archive.includes('private.example') && !archive.includes('Installing app'));
});
