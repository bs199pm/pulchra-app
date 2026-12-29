import test from 'node:test';
import assert from 'node:assert/strict';
import {cp, mkdtemp, mkdir, writeFile, readFile, readdir, rm, realpath, symlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {nextVersion, expiredReleases, expiredTags, generatedPath, promoteBuild, sha256, repository,verifyDesktopUi} from './release-files.mjs';
import {hostFilePins,stageHostFiles} from '@pulchra/standard-library/host-files';
import {publishBuild as publish, verifyAssets as verify, upgradeCheck, frontendDraft, angularChecks} from './release.mjs';
import {pathToFileURL} from 'node:url';
import {releaseAssets} from './release-files.mjs';
import {signatureMessage} from '../desktop/update-metadata.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';
const {publicKey,privateKey}=generateKeyPairSync('ml-dsa-65');
const verifyAssets=(directory,manifest)=>verify(directory,manifest,publicKey);
const publishBuild=(directory,manifest,github)=>publish(directory,manifest,github,publicKey);

test('Angular release gate runs the full suite offline and propagates failures', async t => {
  // The release dashboard reads this test's stdout as live worker events.
  const log = t.mock.method(console, 'log', () => {});
  const calls = [];
  await assert.rejects(angularChecks(async args => {
    calls.push(args);
    throw Error('Angular test failure');
  }, ''), /Angular test failure/);
  assert.deepEqual(calls, [[]]);
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [['Local starting Angular tests']]);
});

test('Angular release gate awaits the distributed batches and propagates a failed batch', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'angular-queue-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const queue = path.join(dir, 'queue.mjs');
  await writeFile(queue, "export const frontendAngular = run => run('unit-2-of-4');");
  await assert.rejects(angularChecks(async args => {
    assert.deepEqual(args, ['--', '--release-batch=unit-2-of-4']);
    throw Error('Failed batch');
  }, queue), /Failed batch/);
});

async function temporary(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pulchra-release-test-')));
  t.after(async () => {
    assert.equal(await realpath(root), root);
    assert.match(path.basename(root), /^pulchra-release-test-/);
    await rm(root, {recursive: true, force: true, maxRetries: 3});
  });
  return root;
}
const release = (number, extra = {}) => ({id: number, tag_name: `v0.1.${number}`, draft: false, prerelease: false, ...extra});

test('repeat upgrade tests reuse only matching installer and toolchain inputs', async t=>{
  const root=await temporary(t);
  for(const name of ['installer','scripts','acceptance/installer-ui.mjs','acceptance/test-workspace.mjs',
    'acceptance/InstallerEngineFixture.cs','acceptance/InstallerUi.cs','public/favicon.ico','public/logo-colorized.png',
    'package-lock.json']) {
    await cp(new URL('../'+name,import.meta.url),path.join(root,name),{recursive:true});
  }
  const full=await upgradeCheck(root);
  assert.equal(full.reused,false);
  const repeat=await upgradeCheck(root,JSON.parse(JSON.stringify(full)));
  assert.equal(repeat.reused,true);
  const lock=JSON.parse(await readFile(path.join(root,'package-lock.json'),'utf8'));
  lock.packages['node_modules/@pulchra/standard-library'].version='0.0.1';
  await writeFile(path.join(root,'package-lock.json'),JSON.stringify(lock));
  assert.equal((await upgradeCheck(root,repeat)).reused,true);
  lock.packages['node_modules/electron-builder'].version='0.0.1';
  await writeFile(path.join(root,'package-lock.json'),JSON.stringify(lock));
  const tools=await upgradeCheck(root,repeat);
  assert.equal(tools.reused,false);
  await writeFile(path.join(root,'installer/UpdateFiles.cs'),'changed');
  assert.equal((await upgradeCheck(root,tools)).reused,false);
});

test('offline promotion replaces the stale dist installer and keeps packaging caches',async t=>{
  const root=await temporary(t);
  await mkdir(path.join(root,'dist/v0.1.1'),{recursive:true});
  await mkdir(path.join(root,'.package-work/output-0.1.2'),{recursive:true});
  await writeFile(path.join(root,'.package-work/output-0.1.2','setup.exe'),'current installer');
  await writeFile(path.join(root,'.package-work','cached-tool'),'keep');
  const final=await promoteBuild(root,'0.1.2',{stagedDirectory:'.package-work/output-0.1.2',cleanupWork:false});
  assert.deepEqual(await readdir(path.join(root,'dist')),['v0.1.2']);
  assert.equal(await readFile(path.join(final,'setup.exe'),'utf8'),'current installer');
  assert.equal(await readFile(path.join(root,'.package-work','cached-tool'),'utf8'),'keep');
});

test('offline build cannot be mistaken for a release-verified artifact',async()=>{
  await assert.rejects(verifyAssets('unused',{offline:true}),/Offline builds have not passed release acceptance/);
});

test('desktop UI payload rejects missing, modified and unlisted files',async t=>{
  const root=await temporary(t),ui=path.join(root,'browser'),manifest=path.join(root,'ui-manifest.json');
  await mkdir(ui);
  const index=path.join(ui,'index.html');
  await writeFile(index,'original');
  await writeFile(manifest,JSON.stringify([{path:'index.html',bytes:8,sha256:await sha256(index)}]));
  await verifyDesktopUi(ui,manifest);
  await writeFile(path.join(ui,'extra.js'),'extra');
  await assert.rejects(verifyDesktopUi(ui,manifest),/Unexpected or modified/);
  await rm(path.join(ui,'extra.js'));
  await writeFile(index,'modified');
  await assert.rejects(verifyDesktopUi(ui,manifest),/Unexpected or modified/);
  await rm(index);
  await assert.rejects(verifyDesktopUi(ui,manifest),/missing/);
});

test('release checks the installed central SDK and rejects a modified client', async t => {
  const root = await temporary(t);
  const sdk = path.join(root,'node_modules/@pulchra/standard-library');
  await mkdir(path.join(root,'scripts'));
  await cp(new URL('../package-lock.json',import.meta.url),path.join(root,'package-lock.json'));
  await cp(new URL('./sdk-binding.mjs',import.meta.url),path.join(root,'scripts/sdk-binding.mjs'));
  await cp(new URL('../node_modules/@pulchra/standard-library',import.meta.url),sdk,{recursive:true});
  const check = () => spawnSync(process.execPath,['scripts/sdk-binding.mjs','--check'],{cwd:root,encoding:'utf8'});
  const accepted=check();
  assert.equal(accepted.status,0,accepted.stderr);
  const metadata=path.join(sdk,'SDK_COMPATIBILITY.json');
  const original=await readFile(metadata,'utf8');
  await writeFile(metadata,JSON.stringify({...JSON.parse(original),hostLocalContractSha256:'0'.repeat(64)}));
  const mismatch=check();
  assert.equal(mismatch.status,1,mismatch.stderr);
  assert.match(mismatch.stderr,/^Error: SDK \S+ host contract mismatch\./m);
  await writeFile(metadata,original);
  const client=path.join(sdk,'src/central.mjs');
  const expectedHash=await sha256(client);
  await writeFile(client,(await readFile(client,'utf8'))+'\n// modified artifact\n');
  const modifiedHash=await sha256(client);
  const rejected = check();
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.equal(rejected.stderr.split(/\r?\n/).find(line=>line.startsWith('Error: SDK ')),
    `Error: SDK ${JSON.parse(original).version} central.mjs checksum mismatch. Expected ${expectedHash}, found ${modifiedHash}.`);
});
test('desktop packaging requires the exact separately supplied host', async t => {
  const file = path.join(await temporary(t),'pulchra-host-v2.exe');
  await writeFile(file,'fixture executable');
  const dest = path.join(path.dirname(file),'stage');
  assert.deepEqual(Object.keys(hostFilePins('win32-x64')),['pulchra-host-v2.exe']);
  assert.deepEqual(Object.keys(hostFilePins('darwin-arm64')),['pulchra-host-v2','pulchra-lifecycle']);
  await assert.rejects(stageHostFiles('win32-x64','pulchra-host-v2.exe',dest),/absolute/);
  await assert.rejects(stageHostFiles('win32-x64',file,dest),/Unqualified/);
  await assert.rejects(stageHostFiles('darwin-x64',file,dest),/No qualified/);
});

test('patch version advances beyond local, remote tags, drafts and package baseline', () => {
  assert.equal(nextVersion(['0.1.0', 'v0.1.9', 'v0.1.10', 'other', 'v0.1.11-beta']), '0.1.11');
  assert.equal(nextVersion(['0.1.100', 'v1.0.0']), '1.0.1');
});
test('retention keeps newest five stable releases, all drafts/prereleases and unrelated releases', () => {
  const inventory = [1,2,3,4,5,6,7].map(n => release(n));
  inventory.push(release(20, {draft: true}), release(21, {prerelease: true}), release(22, {tag_name: 'special'}));
  assert.deepEqual(expiredReleases(inventory, 'v0.1.7').map(r => r.id), [2,1]);
  assert.throws(() => expiredReleases(inventory, 'v0.1.8'), /missing/);
  assert.throws(() => expiredReleases([...inventory, {id: 'bad'}], 'v0.1.7'), /Invalid/);
});
test('tag cleanup includes orphans but preserves retained releases, drafts, prereleases and unrelated tags', () => {
  const releases = [3,4,5,6,7].map(n => release(n));
  releases.push(release(1, {draft: true}), release(2, {prerelease: true}));
  const tags = ['v0.1.0', 'v0.1.1', 'v0.1.2', 'v0.1.3', 'v0.1.7', 'v0.1.8', 'special'].map(name => ({name}));
  assert.deepEqual(expiredTags(releases, tags, 'v0.1.7'), ['v0.1.0']);
  assert.throws(() => expiredTags(releases, [{}], 'v0.1.7'), /Invalid tag/);
});

test('promotion retains one completed version and removes legacy output/staging only after success', async t => {
  const root = await temporary(t);
  for (const dir of ['dist/v0.1.1', 'dist/ui', 'installer-output', '.package-work/output']) await mkdir(path.join(root, dir), {recursive: true});
  await writeFile(path.join(root, '.package-work/output/new.exe'), 'accepted payload');
  await writeFile(path.join(root, 'source.txt'), 'keep source');
  const final = await promoteBuild(root, '0.1.2');
  assert.deepEqual(await readdir(path.join(root, 'dist')), ['v0.1.2']);
  assert.equal(await readFile(path.join(final, 'new.exe'), 'utf8'), 'accepted payload');
  assert.equal(await readFile(path.join(root, 'source.txt'), 'utf8'), 'keep source');
  assert.deepEqual((await readdir(root)).sort(), ['dist', 'source.txt']);
});
test('a missing new build or duplicate version never removes the previous build', async t => {
  const root = await temporary(t);
  await mkdir(path.join(root, 'dist/v0.1.1'), {recursive: true});
  await writeFile(path.join(root, 'dist/v0.1.1/old.exe'), 'previous');
  await assert.rejects(promoteBuild(root, '0.1.2'), /ENOENT/);
  await assert.rejects(promoteBuild(root, '0.1.1'), /existing/);
  assert.equal(await readFile(path.join(root, 'dist/v0.1.1/old.exe'), 'utf8'), 'previous');
});
test('cleanup rejects traversal and Windows junctions before removing any old output', async t => {
  const root = await temporary(t), outside = await temporary(t);
  await mkdir(path.join(root, '.package-work/output'), {recursive: true});
  await mkdir(path.join(root, 'dist'), {recursive: true});
  await writeFile(path.join(outside, 'keep.txt'), 'untouched');
  await symlink(outside, path.join(root, 'dist/linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(generatedPath(root, '../escape'), /outside/);
  await assert.rejects(promoteBuild(root, '0.1.2'), /Redirected/);
  assert.equal(await readFile(path.join(outside, 'keep.txt'), 'utf8'), 'untouched');
  assert.deepEqual(await readdir(path.join(root, 'dist')), ['linked']);
});
async function artifact(t) {
  const directory = await temporary(t), assets = [];
  for (const name of releaseAssets('0.1.7')) {
    const file=path.join(directory,name);
    let bytes=Buffer.from('verified');
    if(name.endsWith('.sig')){
      const artifact=name.slice(0,-4);
      bytes=sign(null,signatureMessage(artifact,8,await sha256(path.join(directory,artifact))),privateKey);
    }
    await writeFile(file,bytes);
    assets.push({name,bytes:bytes.length,sha256:await sha256(file)});
  }
  const manifest = {version: '0.1.7', repository, sourceRevision: 'a'.repeat(40), sourceDirty: false, verified:['angular-tests'], assets};
  await writeFile(path.join(directory, 'release.json'), JSON.stringify(manifest));
  const all = [...assets, {name: 'release.json', sha256: await sha256(path.join(directory, 'release.json'))}];
  await writeFile(path.join(directory, 'SHA256SUMS'), all.map(a => `${a.sha256}  ${a.name}\n`).join(''));
  return {directory, manifest};
}
test('publication blocks older artifacts without Angular verification before contacting GitHub', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest);
  delete manifest.verified;
  await assert.rejects(publishBuild(directory, manifest, github), /Angular tests have not been verified/);
  assert.deepEqual(calls, []);
});
function fakeGitHub(manifest, options = {}) {
  let created = false, published = false, uploaded = [];
  const calls = [], previous = [1,2,3,4,5,6].map(n => release(n));
  const github = {
    pause: async () => {},
    findRelease(tag) {
      assert.equal(tag, 'v0.1.7');
      if (created && options.draftDelay > 0) {options.draftDelay--; return null;}
      return created ? release(7, {draft: !published || Boolean(options.stayDraft), target_commitish: manifest.sourceRevision,
        body:calls.find(c=>c[1]==='create').at(-1),assets:uploaded}) : null;
    },
    gh(...args) {
      calls.push(args);
      if (args[1] === 'create') created = true;
      if (args[1] === 'upload') {
        if (options.failUpload) throw new Error('Upload interrupted');
        const name = path.basename(args[3]);
        const asset = options.assets.find(a => a.name === name);
        if (options.timeout === name) {options.timeout = null; throw new Error('HTTP 408');}
        uploaded.push({name, digest: `sha256:${options.badDigest ? '0'.repeat(64) : asset.sha256}`});
      }
      if (args[1] === 'edit') published = true;
    },
    api(endpoint) {
      assert.ok(published, 'A draft need not have a Git tag yet.');
      assert.ok(endpoint.startsWith('commits/'));
      return {sha: manifest.sourceRevision};
    },
    inventory(endpoint) {
      if (endpoint.endsWith('/assets')) {
        if (uploaded.length && options.assetDelay > 0) {options.assetDelay--; return [];}
        return uploaded;
      }
      if (endpoint === 'tags') return published ? [{name: 'v0.1.7'}, ...(options.oldTags ?? []).map(name => ({name}))] : [];
      if (!published && options.omitDraft) return previous;
      if (published && options.omitPublished) return previous;
      if (published && options.publishDelay > 0) {options.publishDelay--; return [...previous, release(7, {draft: true})];}
      return [...previous, ...(created ? [release(7, {draft: !published, target_commitish: manifest.sourceRevision})] : [])];
    },
  };
  return {github, calls};
}
test('changed local artifacts stop publishing before any GitHub mutation', async t => {
  const {directory, manifest} = await artifact(t);
  await writeFile(path.join(directory, manifest.assets[0].name), 'tampered');
  const {github, calls} = fakeGitHub(manifest);
  await assert.rejects(publishBuild(directory, manifest, github), /changed/);
  assert.equal(calls.length, 0);
});
test('uncommitted source cannot be published', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest);
  await assert.rejects(publishBuild(directory, {...manifest, sourceDirty: true}, github), /uncommitted/);
  assert.equal(calls.length, 0);
});
test('failed upload or remote digest mismatch leaves a draft and never prunes releases', async t => {
  for (const options of [{failUpload: true}, {badDigest: true}]) {
    const {directory, manifest} = await artifact(t);
    options.assets = await verifyAssets(directory, manifest);
    const {github, calls} = fakeGitHub(manifest, options);
    await assert.rejects(publishBuild(directory, manifest, github), /Upload interrupted|checksums do not match/);
    assert.equal(calls.some(c => c[1] === 'edit' || c.includes('DELETE')), false);
    assert.ok(await readFile(path.join(directory, manifest.assets[0].name)));
  }
});
test('verified upload publishes exact source, then prunes; retry does not recreate or upload', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest, {assets: await verifyAssets(directory, manifest)});
  await publishBuild(directory, manifest, github);
  const create = calls.find(c => c[1] === 'create');
  assert.equal(create[create.indexOf('--target') + 1], manifest.sourceRevision);
  const notes=create[create.indexOf('--notes')+1];
  assert.match(notes,/Pulchra Setup.*Apply changes/);
  for(const suffix of ['Windows-x64-Setup.exe','macOS-arm64.dmg','Linux-x64.deb','Linux-x64.AppImage']){
    assert.ok(notes.includes(`(https://github.com/${repository}/releases/download/v0.1.7/Pulchra-Desktop-0.1.7-${suffix})`));
  }
  assert.ok(calls.findIndex(c => c[1] === 'edit') < calls.findIndex(c => c.includes('DELETE')));
  assert.deepEqual(calls.filter(c => c.includes('DELETE')).map(c => c.at(-1)), [`repos/${repository}/releases/2`, `repos/${repository}/releases/1`]);
  const uploadCount = calls.filter(c => ['upload','create'].includes(c[1])).length;
  await publishBuild(directory, manifest, github);
  assert.equal(calls.filter(c => ['upload','create'].includes(c[1])).length, uploadCount);
});

test('publication deletes old remote tags after release cleanup, including orphaned tags', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest, {assets: await verifyAssets(directory, manifest), oldTags: ['v0.1.0', 'v0.1.1', 'v0.1.2', 'v0.1.3']});
  await publishBuild(directory, manifest, github);
  assert.deepEqual(calls.filter(c => c.includes('DELETE')).map(c => c.at(-1)), [
    `repos/${repository}/releases/2`, `repos/${repository}/releases/1`,
    ...[0,1,2].map(n => `repos/${repository}/git/refs/tags/v0.1.${n}`),
  ]);
});
test('brief GitHub draft, upload and publication visibility delays settle without duplicate mutations', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest, {assets: await verifyAssets(directory, manifest), draftDelay: 1, assetDelay: 1, publishDelay: 1});
  await publishBuild(directory, manifest, github);
  assert.equal(calls.filter(c => c[1] === 'upload').length, (await verifyAssets(directory, manifest)).length);
  for (const operation of ['create', 'edit']) assert.equal(calls.filter(c => c[1] === operation).length, 1);
  assert.equal(calls.filter(c => c.includes('DELETE')).length, 2);
});

test('publishing finds a draft directly when the release list omits it', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest, {assets: await verifyAssets(directory, manifest), omitDraft: true});
  await publishBuild(directory, manifest, github);
  assert.equal(calls.filter(c => c[1] === 'create').length, 1);
  assert.equal(calls.filter(c => c[1] === 'edit').length, 1);
});

test('confirmed publication succeeds without pruning when the release list stays stale', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest, {assets: await verifyAssets(directory, manifest), omitPublished: true});
  const messages = [];
  github.log = message => messages.push(message);
  await publishBuild(directory, manifest, github);
  assert.ok(messages.some(message => message.includes('Retention deferred')));
  assert.equal(calls.some(c => c.includes('DELETE')), false);
  const mutations = calls.length;
  await publishBuild(directory, manifest, github);
  assert.equal(calls.length, mutations, 'retry must not recreate, upload or publish again');
});

test('a release still reported as draft cannot complete publication or prune', async t => {
  const {directory, manifest} = await artifact(t);
  const {github, calls} = fakeGitHub(manifest, {assets: await verifyAssets(directory, manifest), stayDraft: true});
  await assert.rejects(publishBuild(directory, manifest, github), /Publication not confirmed/);
  assert.equal(calls.some(c => c.includes('DELETE')), false);
});

test('stage checked desktop packages while other tests run, resume and publish only after verification',
  {skip:!process.env.PULCHRA_DRAFT_QUEUE},async t=>{
  t.mock.method(console,'log',()=>{});
  const queue=await import(pathToFileURL(process.env.PULCHRA_DRAFT_QUEUE));
  const {directory,manifest}=await artifact(t);
  const assets=await verifyAssets(directory,manifest);
  const {github,calls}=fakeGitHub(manifest,{assets});
  const start=scan=>frontendDraft({...queue,scan},directory,manifest.version,manifest.sourceRevision,github,publicKey);
  const blocked=start(async()=>{throw Error('privacy rejected');});
  blocked.add('win32-x64');
  await assert.rejects(blocked.finish(),/privacy rejected/);
  assert.equal(calls.length,0);
  const first=start(sha256);
  const test=Promise.withResolvers();
  const checks=test.promise.then(()=>publishBuild(directory,manifest,github));
  first.add('win32-x64');
  await first.finish();
  assert.equal(calls.filter(c=>c[1]==='upload').length,3);
  test.reject(Error('desktop test failed'));
  await assert.rejects(checks,/desktop test failed/);
  assert.ok(!calls.some(c=>c[1]==='edit'));
  const next=start(sha256);
  for(const target of ['win32-x64','darwin-arm64','linux-x64'])next.add(target);
  await next.finish();
  assert.equal(calls.filter(c=>c[1]==='create').length,1);
  assert.equal(calls.filter(c=>c[1]==='upload').length,11);
  assert.ok(!calls.some(c=>c[1]==='edit'));
  await publishBuild(directory,manifest,github);
  assert.equal(calls.filter(c=>c[1]==='upload').length,assets.length);
  assert.equal(calls.filter(c=>c[1]==='edit').length,1);
});

test('retries only the timed-out AppImage upload', async t => {
  const {directory, manifest} = await artifact(t);
  const assets = await verifyAssets(directory, manifest);
  const name = assets.find(a => a.name.endsWith('.AppImage')).name;
  const {github, calls} = fakeGitHub(manifest, {assets, timeout:name});
  const progress = [];
  github.progress = value => progress.push(value);
  await publishBuild(directory, manifest, github);
  const bytes = (await Promise.all(assets.map(async a => (await readFile(path.join(directory,a.name))).length)))
    .reduce((sum,n) => sum+n,0);
  assert.equal(progress.length,assets.length+1);
  assert.equal(progress[0],`GitHub assets: 0/${assets.length} 0/${bytes}`);
  assert.equal(progress.at(-1),`GitHub assets: ${assets.length}/${assets.length} ${bytes}/${bytes}`);
  const uploads = calls.filter(c => c[1] === 'upload');
  assert.equal(uploads.length, assets.length + 1);
  assert.equal(uploads.filter(c => path.basename(c[3]) === name).length, 2);
});
