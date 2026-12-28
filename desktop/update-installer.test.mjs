import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {assetName} from './update-metadata.mjs';
import {writeFile,readFile,readdir} from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import {testDirectory} from '../acceptance/test-workspace.mjs';
import {downloadInstaller,launchInstaller} from './update-installer.mjs';
import {repository} from './update-release.mjs';
import {signatureMessage} from './update-metadata.mjs';
const {publicKey:key,privateKey}=generateKeyPairSync('ml-dsa-65');
test('a host-only update reuses cached Electron and media bytes and verifies the entire installer',async t=>{
  const directory=await testDirectory(t,'desktop-delta-');
  const {buildBlockMap}=createRequire(import.meta.url)('app-builder-lib/out/targets/blockmap/blockmap.js');
  const runtime=randomBytes(2*1024**2),media=randomBytes(1024**2);
  const old=Buffer.concat([runtime,Buffer.from('old host'),media]);
  const next=Buffer.concat([runtime,randomBytes(72000),media]);
  const previous=path.join(directory,assetName('1.0.0')),target=path.join(directory,'target');
  const version='1.0.1',name=assetName(version),sha256=createHash('sha256').update(next).digest('hex');
  const candidate={version,sha256,size:next.length,downloadUrl:`https://github.com/${repository}/releases/download/v${version}/${name}`,
    signature:sign(null,signatureMessage(name,next.length,sha256),privateKey).toString('base64')};
  for(const [file,data] of [[previous,old],[target,next]]){
    await writeFile(file,data);
    await buildBlockMap(file,'gzip',file+'.blockmap');
  }
  let received=0,full=0,mode='normal';
  async function fetcher(url,{headers}){
    if(url.endsWith('.blockmap'))return new Response(await readFile((url.includes('/v1.0.0/')?previous:target)+'.blockmap'));
    assert.equal(url,candidate.downloadUrl);
    if(!headers?.Range){full++;return new Response(next);}
    if(mode==='ignored')return new Response(next);
    const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(headers.Range).map(Number);
    const data=Buffer.from(next.subarray(a,b+1));
    if(mode==='corrupt')data[0]^=1;
    received+=data.length;
    return new Response(data,{status:206,headers:{'Content-Range':`bytes ${a}-${b}/${next.length}`}});
  }
  const download=()=>downloadInstaller(candidate,{directory,key,currentVersion:'1.0.0',fetcher});
  const file=await download();
  assert.deepEqual(await readFile(file),next);
  assert.equal(full,0);
  assert.ok(received>0 && received<next.length/4);
  for(mode of ['corrupt','ignored']){
    await writeFile(file,'invalid');
    assert.deepEqual(await readFile(await download()),next);
  }
  assert.equal(full,2);
});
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
