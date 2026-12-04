import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {appendFileSync} from 'node:fs';
import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {extractAll} from '@electron/asar';
import {currentBuild} from '../scripts/release-files.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';

// Explicit opt-in: configure the SSH identity and known-host pin in OpenSSH config.
test(process.env.PULCHRA_LAN_DIAGNOSTIC==='native-only' ? 'measure native delivery with chat pages inactive' :
  'messages render on the other LAN computer within one second', {timeout:360000}, async t => {
  assert.equal(process.env.PULCHRA_LAN_TEST,'1');
  const root = await testDirectory(t,'lan-message-bundle-');
  const app = path.join(root,'app');
  const taskName = `Pulchra-${path.basename(root)}`;
  const target = process.env.PULCHRA_LAN_TARGET ?? '';
  const options = ['-o','IdentitiesOnly=yes',
    '-o','StrictHostKeyChecking=yes',
    '-o','BatchMode=yes','-o','ConnectTimeout=10'];
  const shell = script => execFileSync('ssh',[...options,target,'powershell','-NoProfile','-EncodedCommand',
    Buffer.from("$ProgressPreference='SilentlyContinue';"+script,'utf16le').toString('base64')],{windowsHide:true,timeout:60000,encoding:'utf8'});
  assert.ok(target, 'Set PULCHRA_LAN_TARGET to an SSH target');
  const remoteBase = shell('[IO.Path]::GetTempPath()').trim().replaceAll('\\', '/').replace(/\/$/, '');
  assert.match(remoteBase, /^[A-Z]:\/[a-z0-9_ ./-]+$/i);
  const remote = `${remoteBase}/${path.basename(root)}`;
  const workers = [], report = {samples:[],clocks:[]};
  let remoteCreated = false, taskCreated = false, firewallCreated = false;
  await mkdir('test-results',{recursive:true});
  onCleanup(t,async attempt => {
    for (const worker of workers) await attempt(() => worker.call('stop'));
    for (const worker of workers) await attempt(() => worker.closed);
    if(taskCreated) {
      await attempt(() => execFileSync('scp',[...options,`${target}:${remote}/test-results/lan-visible.png`,'test-results/lan-visible-computer2.png'],{windowsHide:true,timeout:15000}));
      await attempt(() => shell(`Unregister-ScheduledTask -TaskName '${taskName}' -Confirm:$false`));
      await attempt(() => execFileSync('scp',[...options,`${target}:${remote}/worker.log`,'test-results/lan-message-computer2-native.log'],{windowsHide:true,timeout:15000}));
      await attempt(() => execFileSync('scp',[...options,'-r',`${target}:${remote}/test-results/native-profile`,'test-results/lan-profile-computer2'],{windowsHide:true,timeout:30000}));
    }
    await attempt(() => cp(path.join(app,'test-results/lan-visible.png'),'test-results/lan-visible-computer1.png'));
    await attempt(() => cp(path.join(app,'test-results/native-profile'),'test-results/lan-profile-computer1',{recursive:true}));
    if (firewallCreated) await attempt(() => shell(`Remove-NetFirewallRule -Name '${taskName}' -ErrorAction Stop`));
    if (remoteCreated) await attempt(() => shell(`$p=[IO.Path]::GetFullPath('${remote}'); if ([IO.Path]::GetDirectoryName($p) -ne [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\\') -or [IO.Path]::GetFileName($p) -notlike 'lan-message-bundle-*') {throw 'Unsafe cleanup'}; Remove-Item -LiteralPath $p -Recurse -Force`));
    await attempt(() => writeFile('test-results/lan-message-latency.json',JSON.stringify(report,null,2)));
  });
  extractAll(path.join((await currentBuild(process.cwd())).directory,'win-unpacked/resources/app.asar'),app);
  await cp('acceptance/fixtures',path.join(app,'acceptance/fixtures'),{recursive:true});
  await cp('src/core/runtime',path.join(app,'src/core/runtime'),{recursive:true});
  await cp('desktop/debug-log.mjs',path.join(app,'desktop/debug-log.mjs'));
  if(process.env.PULCHRA_LAN_UI) await cp(path.resolve(process.env.PULCHRA_LAN_UI),path.join(app,'ui'),{recursive:true});
  await cp('node_modules/@pulchra/standard-library',path.join(app,'node_modules/@pulchra/standard-library'),{recursive:true});
  if(process.env.PULCHRA_TEST_HOST) await cp(process.env.PULCHRA_TEST_HOST,path.join(app,'node_modules/@pulchra/standard-library/bin/pulchra-host.exe'));
  report.runtime={hostSha256:createHash('sha256').update(await readFile(path.join(app,'node_modules/@pulchra/standard-library/bin/pulchra-host.exe'))).digest('hex'),
    accountEventsSha256:createHash('sha256').update(await readFile(path.join(app,'acceptance/fixtures/legacy-runtime/account-events.mjs'))).digest('hex'),
    fixtureSha256:createHash('sha256').update(await readFile(path.join(app,'acceptance/fixtures/sdk-http-fixture.mjs'))).digest('hex'),
    sdkMessageSha256:createHash('sha256').update(await readFile(path.join(app,'node_modules/@pulchra/standard-library/src/message.mjs'))).digest('hex'),
    hostOverride:process.env.PULCHRA_TEST_HOST??null,uiOverride:process.env.PULCHRA_LAN_UI??null};
  await cp('node_modules/playwright-core',path.join(app,'node_modules/playwright-core'),{recursive:true});
  for (const name of ['ipaddr.js','parse5','entities'])
    await cp(`node_modules/${name}`,path.join(app,'node_modules',name),{recursive:true});
  await mkdir(path.join(app,'acceptance'),{recursive:true});
  for (const file of ['lan-message-worker.mjs','lan-message-proxy.mjs','test-workspace.mjs','cleanup-credentials.mjs'])
    await cp(path.join('acceptance',file),path.join(app,'acceptance',file));
  await writeFile(path.join(app,'acceptance','launch-lan.ps1'),`Start-Process -FilePath 'C:/Program Files/nodejs/node.exe' -ArgumentList 'acceptance/lan-message-worker.mjs','--socket' -WorkingDirectory '${remote}' -WindowStyle Hidden -Wait -RedirectStandardError '${remote}/worker.log' -RedirectStandardOutput '${remote}/worker-out.log'`);
  execFileSync('tar',['-cf',path.join(root,'bundle.tar'),'--exclude=media-tools','-C',app,
    'acceptance','bridge','ui','node_modules'],{windowsHide:true,timeout:60000});
  shell(`New-Item -ItemType Directory -Path '${remote}' -ErrorAction Stop | Out-Null`); remoteCreated = true;
  execFileSync('scp',[...options,path.join(root,'bundle.tar'),`${target}:${remote}/bundle.tar`],{windowsHide:true,timeout:60000});
  shell(`tar -xf '${remote}/bundle.tar' -C '${remote}'`);
  shell(`New-NetFirewallRule -Name '${taskName}' -DisplayName '${taskName}' -Direction Inbound -Action Allow -Protocol UDP -RemoteAddress 192.168.1.50 -Program ([IO.Path]::GetFullPath('${remote}/node_modules/@pulchra/standard-library/bin/pulchra-host.exe')) -ErrorAction Stop | Out-Null`);
  firewallCreated=true;
  shell(`$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ${remote}/acceptance/launch-lan.ps1'; $principal=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited; Register-ScheduledTask -TaskName '${taskName}' -Action $action -Principal $principal -ErrorAction Stop | Out-Null; Start-ScheduledTask -TaskName '${taskName}'`);
  taskCreated=true;
  const worker = (name, command, args, cwd) => {
    const child = spawn(command,args,{cwd,windowsHide:true,stdio:['pipe','pipe','pipe']});
    let seq=0, exited=false; const pending=new Map(); const logs=[];
    child.stderr.on('data',bytes=>{logs.push(bytes.toString());appendFileSync(`test-results/lan-message-${name}.log`,bytes);});
    const lines=createInterface({input:child.stdout});
    lines.on('line',line=>{
      let value;try {value=JSON.parse(line);} catch {logs.push(line);return;}
      const item=pending.get(value.id);if(!item)return;pending.delete(value.id);
      value.error?item.reject(new Error(`${name}: ${value.error}`)):item.resolve(value.value);
    });
    const closed=new Promise(resolve=>child.on('close',async code=>{
      exited=true;
      for(const item of pending.values())item.reject(new Error(`${name} exited ${code}: ${logs.join('').slice(-3000)}`));
      await writeFile(`test-results/lan-message-${name}.log`,logs.join(''));resolve();
    }));
    const call=(op,args)=>new Promise((resolve,reject)=>{
      if(exited){if(op==='stop')resolve();else reject(new Error(`${name} already exited`));return;}
      const id=++seq; const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`${name} ${op} timed out`));child.kill();},90000);
      console.log(`${name}: ${op}`);
      pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
      child.stdin.write(JSON.stringify({id,op,args})+'\n');
    });
    const value={call,closed};workers.push(value);return value;
  };
  const a=worker('computer1',process.execPath,['acceptance/lan-message-worker.mjs'],app);
  const b=worker('computer2','ssh',[...options,target,`cd /d ${remote} && node acceptance/lan-message-proxy.mjs`]);
  await Promise.all([a.call('open',{name:'LanSender',port:58981}),b.call('open',{name:'LanReceiver',port:58982})]);
  t.diagnostic('Two isolated browser accounts enrolled');
  const invite=await a.call('create');
  try {
    await b.call('join',{invite});await a.call('approve',{name:'LanReceiver'});
    await b.call('ready');
  } catch(error) {
    report.connectionDiagnostics=await Promise.all([a.call('diagnostics'),b.call('diagnostics')]);
    throw error;
  }
  t.diagnostic('Fresh test community joined on computer 2');
  const diagnostic=process.env.PULCHRA_LAN_DIAGNOSTIC==='native-only';
  report.nativeOnlyDiagnostic=diagnostic;
  if(diagnostic)await Promise.all([a.call('quiet'),b.call('quiet')]);
  const calibrate=async peer=>{
    const samples=[];
    for(let i=0;i<7;i++){const start=Date.now();const remoteTime=await peer.call('clock');const end=Date.now();samples.push({offset:remoteTime-(start+end)/2,rtt:end-start});}
    return samples.sort((x,y)=>x.rtt-y.rtt)[0];
  };
  const clocks=await Promise.all([calibrate(a),calibrate(b)]);report.clocks=clocks;
  for(let i=0;i<(diagnostic?4:13);i++){
    // Keep the continuous conversation samples and also distinguish startup /
    // preceding-message work from delivery after an idle interval.
    if(i===12)await new Promise(resolve=>setTimeout(resolve,10000));
    const from=i%2,to=1-from;const sender=[a,b][from],receiver=[a,b][to];
    const body=`LAN latency ${i} ${crypto.randomUUID()}`;
    await receiver.call(diagnostic?'watchSdk':'watch',{body});const start=Date.now();
    const sent=await sender.call(diagnostic?'sendSdk':'send',{body});const received=await receiver.call(diagnostic?'receivedSdk':'received');
    const sample={direction:`${from+1}->${to+1}`,scenario:i===12?'after-10s-idle':'continuous',sentAt:sent-clocks[from].offset,receivedAt:received-clocks[to].offset,[diagnostic?'requestToObservedMs':'enterToRenderMs']:received-clocks[to].offset-(sent-clocks[from].offset),
      controllerUpperBoundMs:Date.now()-start,clockUncertaintyMs:(clocks[from].rtt+clocks[to].rtt)/2};
    report.samples.push(sample);t.diagnostic(JSON.stringify(sample));
    await writeFile('test-results/lan-message-latency.json',JSON.stringify(report,null,2));
  }
  if(!diagnostic)assert(report.samples.every(row=>row.enterToRenderMs+row.clockUncertaintyMs<1000),'Cross-computer rendered delivery exceeded one second');
});
