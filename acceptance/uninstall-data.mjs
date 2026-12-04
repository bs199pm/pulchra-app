import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,access,symlink,unlink} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
const execute=promisify(execFile);

test('normal uninstall preserves accounts; full uninstall removes only owned data and credentials',async t=>{
  const root=await testDirectory(t,'uninstall-data-');
  const roaming=path.join(root,'roaming'),local=path.join(root,'local');
  const account=path.join(roaming,'pulchra-desktop','account'),browser=path.join(local,'Pulchra','browser');
  const service='pulchra-account-acceptance-'+randomUUID(),other='pulchra-account-acceptance-'+randomUUID();
  onCleanup(t,async attempt=>{await attempt(()=>cleanupCredentials(service));await attempt(()=>cleanupCredentials(other));});
  for(const dir of [account,browser,path.join(roaming,'unrelated')])await mkdir(dir,{recursive:true});
  await writeFile(path.join(account,'account-key'),'disposable key');await writeFile(path.join(browser,'tls.json'),'{}');
  await writeFile(path.join(roaming,'unrelated','keep'),'keep');
  for(const name of [service,other])await execute('cmdkey.exe',[`/generic:fixture.${name}`,'/user:fixture','/pass:disposable-test-value'],{windowsHide:true});
  const primary=path.join(roaming,'pulchra-desktop','central-v2','vault','endpoints','a'.repeat(64),'account');
  const vaults=[primary,path.join(primary,'accounts','b'.repeat(64)),path.join(root,'independent-host')];
  const credentials=vaults.map(dir=>createHash('sha256').update('pulchra:host-v2:vault:path:v1'+path.toNamespacedPath(dir)).digest('hex')+'.Pulchra.HostV2.Vault.v1');
  for(const [i,dir] of vaults.entries()){
    await mkdir(dir,{recursive:true});
    await execute('cmdkey.exe',[`/generic:${credentials[i]}`,'/user:fixture','/pass:disposable-test-value'],{windowsHide:true});
    onCleanup(t,async attempt=>attempt(async()=>{
      if((await execute('cmdkey.exe',['/list'])).stdout.includes(credentials[i]))await execute('cmdkey.exe',['/delete:'+credentials[i]]);
    }));
  }
  const run=full=>execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve('installer/uninstall-data.ps1'),
    '-RoamingRoot',roaming,'-LocalRoot',local,'-CredentialService',service,...(full?['-Full']:[])],{windowsHide:true});
  await run(false);
  for(const name of credentials)assert.ok((await execute('cmdkey.exe',['/list'])).stdout.includes(name));
  assert.equal(await readFile(path.join(account,'account-key'),'utf8'),'disposable key');
  assert.match((await execute('cmdkey.exe',['/list'],{windowsHide:true})).stdout,new RegExp(service));
  // A redirected descendant must be refused before any credentials or files are removed.
  const link=path.join(account,'linked');await symlink(path.join(roaming,'unrelated'),link,'junction');
  await assert.rejects(run(true),/redirected Pulchra data/);
  assert.equal(await readFile(path.join(account,'account-key'),'utf8'),'disposable key');
  assert.match((await execute('cmdkey.exe',['/list'],{windowsHide:true})).stdout,new RegExp(service));
  await unlink(link);
  await run(true);await run(true);
  await assert.rejects(access(path.join(roaming,'pulchra-desktop')));
  await assert.rejects(access(path.join(local,'Pulchra')));
  assert.equal(await readFile(path.join(roaming,'unrelated','keep'),'utf8'),'keep');
  const names=(await execute('cmdkey.exe',['/list'],{windowsHide:true})).stdout;
  assert.ok(!names.includes(service));assert.ok(names.includes(other));
  assert.ok(!names.includes(credentials[0])&&!names.includes(credentials[1])&&names.includes(credentials[2]));
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/uninstall-data.json',JSON.stringify({normalPreservesAccount:true,fullRemovesAccount:true,
    fullRemovesOwnedCredentials:true,unrelatedDataPreserved:true,junctionRejected:true,disposableDataOnly:true},null,2));
});
