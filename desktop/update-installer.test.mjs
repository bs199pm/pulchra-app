import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {writeFile,readFile,readdir} from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import {testDirectory} from '../acceptance/test-workspace.mjs';
import {downloadInstaller,launchInstaller} from './update-installer.mjs';
import {repository} from './update-release.mjs';
import {signatureMessage} from './update-metadata.mjs';
const {publicKey:key,privateKey}=generateKeyPairSync('ml-dsa-65');
const engine=Buffer.from('verified native installer fixture'),footer=Buffer.alloc(56);
createHash('sha256').update(engine).digest().copy(footer);
footer.writeBigInt64LE(BigInt(engine.length),32);
footer.write('PULCHRA-SETUP-v1',40);
const bytes=Buffer.concat([Buffer.from('wrapper'),engine,footer]);
const release={version:'1.0.0',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),downloadUrl:`https://github.com/${repository}/releases/download/v1.0.0/Pulchra-Desktop-1.0.0-Windows-x64-Setup.exe`};
release.signature=sign(null,signatureMessage(release.downloadUrl.split('/').pop(),release.size,release.sha256),privateKey).toString('base64');
test('downloads and verifies installer, reuses verified cache and rechecks before launch',async t=>{
 const directory=await testDirectory(t,'installer-'),progress=[];
 const file=await downloadInstaller(release,{directory,key,fetcher:async()=>new Response(bytes),onProgress:value=>progress.push(value)});
 assert.deepEqual(await readFile(file),bytes);assert.equal(progress.at(-1),100);
 assert.deepEqual(await readFile(file+'.prepared'),engine);
 assert.equal(await downloadInstaller(release,{directory,key,fetcher:()=>{throw Error('cached');}}),file);
 let launched=false;
 await launchInstaller(file,release,{key,executable:'C:\\Apps\\Pulchra Desktop\\Pulchra Desktop.exe',spawnProcess:(file,args,options)=>{
  launched=true;assert.equal(args.at(-1),'/D=C:\\Apps\\Pulchra Desktop');assert.equal(options.windowsVerbatimArguments,true);
  const child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child;
 }});assert.equal(launched,true);
 await writeFile(file,Buffer.alloc(bytes.length));await assert.rejects(launchInstaller(file,release,{key}));
});
test('corrupt or oversized download never becomes installable',async t=>{
 const directory=await testDirectory(t,'bad-installer-');
 for(const data of [Buffer.alloc(bytes.length),Buffer.alloc(bytes.length+1)]){
  await assert.rejects(downloadInstaller(release,{directory,key,fetcher:async()=>new Response(data)}));
  assert.deepEqual(await readdir(directory),[]);
 }
});
