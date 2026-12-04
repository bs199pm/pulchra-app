import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {createHash,createHmac} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {testDirectory,onCleanup} from './test-workspace.mjs';
const exec=promisify(execFile);
test('FE-P01 exact SDK exposes first production bootstrap incompatibilities',{timeout:90000},async t=>{
 const directory=await testDirectory(t,'fe-central-');
 const report={package:'FE-P01',status:'FAIL',limits:'Production import/bootstrap reproduction only; not rendered acceptance or real server delivery.'};
 onCleanup(t,async attempt=>{await attempt(async()=>{
  await mkdir('test-results',{recursive:true});
  report.cleanup??='No host, server or account created; temporary consumer owned by testDirectory';
  await writeFile('test-results/fe-p01-baseline.json',JSON.stringify(report,null,2)+'\n');
 });});
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.0.tgz');
 report.sdkSha256=createHash('sha256').update(await readFile(archive)).digest('hex');
 assert.equal(report.sdkSha256,'074bc53b883a27d9b593c4b585c04ef1e6eb2d4aa9e369517ee9b352c32eb69b');
 await writeFile(path.join(directory,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:directory,windowsHide:true,timeout:60000});
 await mkdir(path.join(directory,'scripts'));
 await copyFile('acceptance/fixtures/fe-p01-sdk-binding.mjs',path.join(directory,'scripts/sdk-binding.mjs'));
 let failure;
 try{await exec(process.execPath,['scripts/sdk-binding.mjs'],{cwd:directory,windowsHide:true,timeout:10000});}catch(error){failure=error.stderr;}
 assert.match(failure??'',/ERR_PACKAGE_PATH_NOT_EXPORTED/);assert.match(failure,/app-api.schema.json/);
 report.prestartFailure='ERR_PACKAGE_PATH_NOT_EXPORTED: app-api.schema.json';
 try{
  const installed=createRequire(path.join(directory,'package.json'));
  await build({entryPoints:['src/core/runtime/client.mjs'],bundle:true,write:false,platform:'browser',format:'esm',logLevel:'silent',alias:{'@pulchra/standard-library/browser':installed.resolve('@pulchra/standard-library/browser')}});
  assert.fail('Legacy production runtime unexpectedly linked');
 }catch(error){
  report.runtimeFailures=error.errors?.map(e=>e.text)??[error.message];
  assert.ok(error.errors?.some(e=>e.text.includes('connectHost')));
  assert.ok(error.errors?.some(e=>e.text.includes('applicationClient')));
  report.runtimeFailures=error.errors.map(e=>e.text);
 }
 // Local custody reproduction through installed SDK, not rendered acceptance.
 const manifest=JSON.parse(await readFile('../pulchra-host-v2/test-results/sdk-authority/artifacts.json','utf8'));
 const host={...manifest.artifacts.host,path:path.resolve('../pulchra-host-v2/test-results/desktop-origin/prior-host.exe')};
 assert.equal(createHash('sha256').update(await readFile(host.path)).digest('hex'),host.sha256);
 const cfg=path.join(directory,'host.json');
 await writeFile(cfg,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,'host-data'),local_token_stdin:true}));
 const installed=createRequire(path.join(directory,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 let session,created=false,secret;
 const password='Frontend-Acceptance-42!'+crypto.randomUUID();
 const code=()=>{let bits='';for(const c of secret)bits+='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0');const key=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2))),at=Buffer.alloc(8);at.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const d=createHmac('sha256',key).update(at).digest(),offset=d.at(-1)&15;return String((d.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');};
 onCleanup(t,async attempt=>{
  if(created)await attempt(async()=>{await session.client.account.unlock({passphrase:password,code:code()});await session.client.account.remove();});
  await attempt(()=>session?.stop());
 });
 session=await startCentralHost({binary:host.path,sha256:host.sha256,config:cfg});
 const setup=await session.client.account.create({username:'frontend_mfa',passphrase:password,mfa:true});secret=setup.secret;
 await session.client.account.confirmMfa({code:code()});created=true;
 await session.client.account.lock();
 const rejected=[];
 for(const input of [{passphrase:password},{passphrase:'Incorrect-Password-42!',code:code()}]){
  await assert.rejects(session.client.account.unlock(input),e=>{rejected.push({code:e.code,status:e.status,uncertain:e.uncertain});return e.status===403;});
 }
 assert.deepEqual(rejected[0],rejected[1]);assert.equal(session.client.account.authenticate,undefined);
 report.mfaGap={hostSha256:host.sha256,observed:rejected,missingMethod:'account.authenticate',result:'Cannot distinguish the existing MFA challenge from wrong credentials through exported unlock method'};
 report.cleanup='SDK removes disposable MFA account and stops owned host; testDirectory removes installed consumer and protected storage';
 report.status='FIRST_FAILURE_REPRODUCED';
 t.diagnostic('Actual prestart and browser runtime reject installed SDK0.2; no UI success claimed.');
});
