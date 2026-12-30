import {authenticateUpdate} from '../desktop/update-release.mjs';
import {createHash} from 'node:crypto';
import {release as osRelease} from 'node:os';
import {assetName} from '../desktop/update-metadata.mjs';
import {releaseAssets} from './release-files.mjs';
import {mkdir, readFile, readdir, writeFile, cp, stat, open, unlink} from 'node:fs/promises';
import {spawn, spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {installerExtractor} from './installer-extractor.mjs';
import {hostFilePins} from '@pulchra/standard-library/host-files';
import {repository, versionPattern, nextVersion, expiredReleases, expiredTags, generatedPath,
  removeGenerated, currentBuild, promoteBuild, sha256} from './release-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function run(command, args, {capture = false, env = {}} = {}) {
  const result = spawnSync(command, args, {cwd: root, windowsHide: true, encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', env: {...process.env, ...env}, maxBuffer: 16 * 1024 * 1024});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed (${result.status}); release stopped.`);
  return result.stdout?.trim();
}
// Keep the release lock until every started child has settled, including on failure.
async function parallel(jobs, limit = jobs.length) {
  const queue = jobs.values();
  let failure;
  async function worker() {
    for (const job of queue) {
      if (failure) return;
      try { await job(); }
      catch (error) { failure ??= error; return; }
    }
  }
  await Promise.all(Array.from({length: Math.min(limit, jobs.length)}, worker));
  if (failure) throw failure;
}

const {runTests}=process.env.PULCHRA_TEST_PROGRESS ?
  await import(pathToFileURL(process.env.PULCHRA_TEST_PROGRESS)) : {};
function child(command, args, env = {}, group) {
  if(runTests && group)
    return runTests(command,args,{...process.env,...env},group,
      {'Installer tests':3,'Uninstaller tests':2,'Verify installer':1,recovery:8}[group],root);
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {cwd: root, windowsHide: true, stdio: 'inherit', env: {...process.env, ...env}});
    proc.once('error', reject);
    proc.once('close', code => code === 0 ? resolve() : reject(Error(`${command} ${args.slice(0,3).join(' ')} failed (${code})`)));
  });
}
export async function upload(...args) {
  const route = process.env.PULCHRA_UPLOAD_COMMAND;
  if (!route || (await stat(args[3])).size < 32_000_000) {
    console.log('GitHub sending Local');
    try { return await child('gh',args); }
    finally { console.log('GitHub finished Local'); }
  }
  const [command,...prefix] = JSON.parse(route);
  try {
    await child(command,[...prefix,...args]);
  } catch (error) {
    // Let the existing inventory check reconcile an uncertain upload first.
    delete process.env.PULCHRA_UPLOAD_COMMAND;
    throw error;
  }
}
const git = (...args) => run('git', args, {capture: true});
const gh = (...args) => run('gh', args, {capture: true});
const api = endpoint => JSON.parse(gh('api', `repos/${repository}/${endpoint}`));
function findRelease(tag) {
  const [owner, name] = repository.split('/');
  const query = 'query($owner:String!,$name:String!,$tag:String!){repository(owner:$owner,name:$name){release(tagName:$tag){databaseId}}}';
  const result = JSON.parse(gh('api', 'graphql', '-f', `query=${query}`,
    '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `tag=${tag}`));
  const release = result.data.repository.release;
  return release ? api(`releases/${release.databaseId}`) : null;
}
function inventory(endpoint) {
  const pages = JSON.parse(gh('api', `repos/${repository}/${endpoint}?per_page=100`, '--paginate', '--slurp'));
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error('Invalid paginated GitHub inventory.');
  return pages.flat();
}
function publishPreflight(revision) {
  if (git('status', '--porcelain')) throw new Error('Commit and push frontend changes before publishing.');
  const remote = git('remote', 'get-url', 'origin');
  if (![ `https://github.com/${repository}.git`, `https://github.com/${repository}`, `git@github.com:${repository}.git` ].includes(remote)) {
    throw new Error('origin does not match the frontend release repository.');
  }
  const repo = JSON.parse(gh('api', `repos/${repository}`));
  if (repo.full_name?.toLowerCase() !== repository.toLowerCase()) throw new Error('Unexpected frontend release repository.');
  if (api(`commits/${revision}`).sha !== revision) throw new Error('Source commit is not available on GitHub.');
}
async function checkSignature(directory,version,target,asset,key){
    const name=assetName(version,target);
    authenticateUpdate({version:version,size:asset.bytes,sha256:asset.sha256,
      downloadUrl:`https://github.com/${repository}/releases/download/v${version}/${name}`,
      signature:(await readFile(path.join(directory,name+'.sig'))).toString('base64')},target,key);
}

export function platformFiles(version,target){
  const name=assetName(version,target);
  const names=[name,name+'.sig',name+'.blockmap'];
  if(target==='darwin-arm64')names.push(name.replace(/\.zip$/,'.dmg'));
  if(target==='linux-x64')names.push(name.replace(/\.AppImage$/,'.deb'));
  return names;
}

export function frontendDraft(queue,directory,version,sourceRevision,github=githubClient,key) {
  const pending=queue.draftQueue(directory,(assets,report)=>
    transfer(directory,{version,sourceRevision},assets,github,{...queue,report}),queue.scan);
  return {
    add(target){
      const names=platformFiles(version,target);
      pending.add(target,async()=>{
        const assets=await Promise.all(names.map(async name=>{
          const file=path.join(directory,name);
          return {name,bytes:(await stat(file)).size,sha256:await sha256(file)};
        }));
        await checkSignature(directory,version,target,assets[0],key);
        return assets;
      });
    },
    finish:pending.finish
  };
}

export async function verifyAssets(directory, manifest, key) {
  if(manifest.offline)throw new Error('Offline builds have not passed release acceptance. Run the full release workflow before publishing.');
  if (!manifest.verified?.includes('angular-tests')) throw Error('Angular tests have not been verified. Rebuild before publishing.');
  if (manifest.repository !== repository || !versionPattern.test(manifest.version)
    || !/^[a-f0-9]{40}$/.test(manifest.sourceRevision) || typeof manifest.sourceDirty !== 'boolean') throw new Error('Invalid release manifest.');
  const expected = releaseAssets(manifest.version);
  if (!Array.isArray(manifest.assets) || manifest.assets.length !== expected.length
    || expected.some(name => !manifest.assets.some(asset => asset.name === name))) throw new Error('Incomplete release assets.');
  for (const asset of manifest.assets) {
    const file = path.join(directory, asset.name);
    if (!/^[a-f0-9]{64}$/.test(asset.sha256) || (await stat(file)).size !== asset.bytes || await sha256(file) !== asset.sha256) {
      throw new Error(`Release asset changed: ${asset.name}`);
    }
  }
  for(const target of ['win32-x64','darwin-arm64','linux-x64']){
    const asset=manifest.assets.find(a=>a.name===assetName(manifest.version,target));
    await checkSignature(directory,manifest.version,target,asset,key);
  }
  const manifestAsset = {name: 'release.json', sha256: await sha256(path.join(directory, 'release.json'))};
  const assets = [...manifest.assets, manifestAsset];
  const checksums = assets.map(a => `${a.sha256}  ${a.name}\n`).join('');
  if (await readFile(path.join(directory, 'SHA256SUMS'), 'utf8') !== checksums) throw new Error('Release checksums changed.');
  return [...assets, {name: 'SHA256SUMS', sha256: await sha256(path.join(directory, 'SHA256SUMS'))}];
}
// gh is injected only for failure/retention tests; production uses the CLI above.
const githubClient = {gh, upload, api, inventory, findRelease, log: console.log, progress: console.log};
export async function publishBuild(directory, manifest, github = githubClient, key) {
  if (manifest.sourceDirty) throw new Error('A build from uncommitted source cannot be published.');
  const assets = await verifyAssets(directory, manifest,key);
  await transfer(directory,manifest,assets,github);
}

async function transfer(directory,manifest,assets,github,stage) {
  const tag = `v${manifest.version}`;
  const download = `https://github.com/${repository}/releases/download/${tag}/Pulchra-Desktop-${manifest.version}-`;
  // GitHub's list endpoints can briefly lag successful create/upload/edit calls.
  // Wait for verification before publishing or pruning.
  async function settled(read, ready, message) {
    let cause;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {const value = read(); if (ready(value)) return value;} catch (error) {cause = error;}
      if (attempt < 5) await (github.pause ?? delay)(1000);
    }
    throw new Error(message, {cause});
  }
  let release = github.findRelease(tag);
  if (!release) {
    github.gh('release', 'create', tag, '--repo', repository, '--target', manifest.sourceRevision,
      '--draft', '--title', `Pulchra Desktop ${tag}`, '--notes',
      [
        `[Download for Windows](${download}Windows-x64-Setup.exe). Open the x64 installer.`,
        `[Download for Mac](${download}macOS-arm64.dmg) (Apple silicon). Quit Pulchra Desktop and open **Pulchra Setup** from the disk image. If an older version fails to restart after downloading an update, choose **Apply changes** in Setup.`,
        `[Download for Linux](${download}Linux-x64.deb) (64-bit Intel/AMD Ubuntu, Debian or Linux Mint). Open the package, select Install, then launch Pulchra Desktop from the applications menu.`,
        `[Portable Linux AppImage](${download}Linux-x64.AppImage) for other x64 distributions. Make it executable before opening.`,
        `Updates use ML-DSA-65. Includes the shared browser interface. Checksums and dependency versions are attached. Source commit ${manifest.sourceRevision}.`,
        ...(stage ? [stage.marker] : []),
      ].join('\n\n'));
  }
  // GitHub may not create a draft's Git tag until publication.
  release = await settled(() => github.findRelease(tag), Boolean,
    'Draft release did not become visible; retry npm run publish.');
  if (release.target_commitish !== manifest.sourceRevision) throw new Error('Release target points to different source.');
  if (github.inventory('tags').some(t => t.name === tag)
    && github.api(`commits/${tag}`).sha !== manifest.sourceRevision) throw new Error('Existing release tag points to different source.');
  if(stage && !stage.resumable(release,manifest.sourceRevision))
    throw Error('Refusing to stage files in an unrelated or completed release.');
  const allowed = stage ? releaseAssets(manifest.version) : assets.map(a=>a.name);
  const uploaded = github.inventory(`releases/${release.id}/assets`);
  if (uploaded.some(remote => !allowed.includes(remote.name))) throw new Error('Release contains unexpected assets.');
  // A starter can advertise its final size before the upload finishes.
  const ready = new Set(assets.filter(a => uploaded.some(r => r.name === a.name && r.digest === 'sha256:'+a.sha256)));
  const sizes = await Promise.all(assets.map(async a => a.bytes ?? (await stat(path.join(directory,a.name))).size));
  const total = sizes.reduce((sum,size) => sum+size,0);
  function report(){
    const bytes = assets.reduce((sum,a,i) => sum+(ready.has(a)?sizes[i]:0),0);
    if(stage)return stage.report(ready.size,assets.length,bytes,total);
    github.progress?.(`GitHub assets: ${ready.size}/${assets.length} ${bytes}/${total}`);
  }
  report();
  await parallel(assets.map(asset => async () => {
    if(ready.has(asset))return;
    let existing = uploaded.find(remote => remote.name === asset.name);
    for (let attempt = 1; ; attempt++) {
      if (existing?.digest === `sha256:${asset.sha256}`) break;
      if (!release.draft) throw new Error('Published release is incomplete or differs from local assets.');
      if (existing) {
        const replace = stage && existing.state==='uploaded' && /^sha256:[a-f0-9]{64}$/.test(existing.digest);
        if ((!replace && (existing.state !== 'starter' || existing.digest)) || !Number.isSafeInteger(existing.id) || existing.id < 1) {
          throw new Error(`Existing uploaded asset differs: ${asset.name}`);
        }
        github.gh('api', '--method', 'DELETE', `repos/${repository}/releases/assets/${existing.id}`);
      }
      try {
        await (github.upload ?? github.gh)('release', 'upload', tag, path.join(directory, asset.name), '--repo', repository);
        break;
      } catch (error) {
        await (github.pause ?? delay)(1000 * 2 ** (attempt - 1));
        existing = github.inventory(`releases/${release.id}/assets`).find(remote => remote.name === asset.name);
        if (existing?.digest === `sha256:${asset.sha256}`) break;
        if (attempt >= 4) throw error;
        github.log?.(`Retrying upload of ${asset.name} (attempt ${attempt + 1}/4).`);
      }
    }
    ready.add(asset);
    report();
  }), 3);
  await settled(() => github.inventory(`releases/${release.id}/assets`),
    verified => (stage || verified.length === assets.length) && assets.every(asset => verified.some(remote => remote.name === asset.name && remote.digest === `sha256:${asset.sha256}`)),
    'Uploaded checksums do not match; draft retained and older releases preserved.');
  if (stage) return;
  if (release.draft) github.gh('release', 'edit', tag, '--repo', repository, '--draft=false', '--latest');
  await settled(() => github.api(`commits/${tag}`), commit => commit.sha === manifest.sourceRevision,
    'Published tag does not match source; cleanup stopped.');
  await settled(() => github.findRelease(tag), current => current?.id === release.id
    && current.tag_name === tag && current.draft === false && current.target_commitish === manifest.sourceRevision,
    'Publication not confirmed; retry npm run publish.');
  github.log?.(`Published: https://github.com/${repository}/releases/tag/${tag}`);
  let published;
  try {
    published = await settled(() => github.inventory('releases'), rows => rows.some(r => r.id === release.id && r.tag_name === tag && r.draft === false),
      'Published release not yet visible in the release list.');
  } catch {
    // Publication is verified directly above. A stale inventory must neither
    // trigger destructive retention nor make the caller rebuild this release.
    github.log?.('Retention deferred: release inventory is unavailable or stale. Publication succeeded; older releases are preserved. Retry npm run publish later to finish retention.');
    return;
  }
  const tagsToDelete = expiredTags(published, github.inventory('tags'), tag);
  for (const old of expiredReleases(published, tag)) {
    github.gh('api', '--method', 'DELETE', `repos/${repository}/releases/${old.id}`);
    github.log?.(`Pruned release ${old.tag_name}.`);
  }
  for (const oldTag of tagsToDelete) {
    github.gh('api', '--method', 'DELETE', `repos/${repository}/git/refs/tags/${oldTag}`);
    github.log?.(`Pruned tag ${oldTag}.`);
  }
}
// The synthetic upgrade uses a prepackaged fixture, independent of UI and host binaries.
// Carry its stress result forward only from a completed build with identical inputs.
export async function upgradeCheck(directory, previous) {
  const files = ['acceptance/installer-ui.mjs', 'acceptance/test-workspace.mjs',
    'acceptance/InstallerEngineFixture.cs', 'acceptance/InstallerUi.cs', 'public/favicon.ico',
    'public/logo-colorized.png', 'scripts/installer-progress.mjs', 'scripts/custom-installer.mjs',
    'scripts/installer-extractor.mjs', 'scripts/package-desktop.mjs', 'scripts/nsis-build.mjs',
    ...(await readdir(path.join(directory,'installer'), {recursive:true,withFileTypes:true}))
      .filter(entry=>!entry.isDirectory()).map(entry=>path.relative(directory,path.join(entry.parentPath,entry.name)))];
  const {packages} = JSON.parse(await readFile(path.join(directory,'package-lock.json'),'utf8'));
  // Changing only the pinned host SDK doesn't change electron-builder or this fixture.
  delete packages['node_modules/@pulchra/standard-library'];
  delete packages[''].dependencies['@pulchra/standard-library'];
  const hash = createHash('sha256').update(JSON.stringify([process.version,osRelease(),process.arch,packages]));
  for (const file of files.sort()) hash.update(JSON.stringify([file,await sha256(path.join(directory,file))]));
  const inputs = hash.digest('hex');
  return {inputs, reused: previous?.inputs === inputs};
}

export async function angularChecks(run, queuePath = process.env.PULCHRA_TEST_QUEUE, uiReady, cache) {
  if (!queuePath) {
    await uiReady;
    console.log('Local starting Angular tests');
    await run([]);
    console.log('Local completed Angular tests');
    return;
  }
  const {frontendAngular} = await import(pathToFileURL(queuePath));
  await frontendAngular(batch => run(['--', '--release-batch=' + batch]), uiReady, cache);
}

async function build(version, revision, dirty, previous) {
  const browserCheck = process.env.PULCHRA_VERIFY_BROWSER_ACCESS;
  if (browserCheck !== undefined && !['0', '1'].includes(browserCheck)) throw new Error('PULCHRA_VERIFY_BROWSER_ACCESS must be 0 or 1.');
  const verifyBrowserAccess = browserCheck === '1';
  const browserChecks = verifyBrowserAccess ? ['background-browser', 'browser-access-options'] : [];
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Use npm run package or npm run release.');
  const task = (name, env = {}) => child(process.execPath, [npm, 'run', name], env,
    {test:'Unit tests','test:release':'Release tests'}[name]);
  async function local(name,run){
    console.log('Local starting '+name);
    await run();
    console.log('Local completed '+name);
  }
  await removeGenerated(root, '.package-work');
  await mkdir(await generatedPath(root, '.package-work'), {recursive: true});
  await task('sdk:check');
  const cache=process.env.PULCHRA_CHECKPOINTS && !dirty && process.argv[2]==='--prepare-release'
    ? (await import(process.env.PULCHRA_CHECKPOINTS)).checkpoints('pulchra-app',version) : null;
  const step=cache?.run ?? ((name,work)=>work());
  const installerStress = await upgradeCheck(root, previous?.installerStress);
  // Stage remote tests immediately, but avoid two concurrent local Angular
  // compilations and video fixture generation during production packaging.
  const uiReady = step('Build UI',()=>local('Build UI',()=>task('package:ui', {PULCHRA_PACKAGE_VERSION: version})),
    ['.package-work/ui','.package-work/ui-manifest.json'],'product');
  await parallel([
    ()=>uiReady,
    ()=>step('Type check',()=>local('Type check',()=>task('typecheck'))),
    ()=>step('Angular tests',()=>angularChecks(args=>child(process.execPath,[npm,'run','test:angular',...args]),process.env.PULCHRA_TEST_QUEUE,uiReady,cache)),
    ()=>step('Unit tests',async()=>{
      if(!process.env.PULCHRA_TEST_QUEUE)return local('Unit tests',()=>task('test'));
      const {frontendUnits}=await import(pathToFileURL(process.env.PULCHRA_TEST_QUEUE));
      await frontendUnits(child,cache);
    }),
    ()=>step('Release tests',()=>local('Release tests',()=>task('test:release'))),
    async()=>{
      console.log(installerStress.reused ? 'Reusing 4096-icon stress result. Running upgrade with 129 icons.' :
        'Running full 4096-icon installer upgrade test.');
      await step('Installer tests',()=>local('Installer tests',()=>child(process.execPath, ['--test', 'acceptance/installer-ui.mjs'],
        {PULCHRA_SMALL_INSTALL_TEST: installerStress.reused ? '1' : ''},'Installer tests')),
        ['test-results/installer-ui.json'],'test',installerStress);
      await step('Uninstaller tests',()=>local('Uninstaller tests',()=>child(process.execPath, ['--test', 'acceptance/uninstall-data.mjs', 'acceptance/uninstall-ui.mjs'],{},'Uninstaller tests')),
        ['test-results/uninstall-data.json','test-results/uninstall-ui.json']);
    },
  ]);
  // Full packaging competes with the large incremental-install fixture for disk I/O.
  await task('package:desktop', {PULCHRA_PACKAGE_VERSION: version, PULCHRA_RELEASE_CHECKS:'1',
    PULCHRA_DRAFT_REVISION: !dirty && process.argv[2]==='--prepare-release' ? revision : ''});
  const output = await generatedPath(root, '.package-work/output');
  const installer = `Pulchra-Desktop-${version}-Windows-x64-Setup.exe`;
  const env = {PULCHRA_DESKTOP_EXECUTABLE: path.join(output, 'win-unpacked', 'Pulchra Desktop.exe'),
    PULCHRA_INSTALLER_FILE: path.join(output, installer), PULCHRA_DESKTOP_DIRECTORY: path.join(output, 'win-unpacked'),
    PULCHRA_7ZIP: await installerExtractor()};
  for (const check of browserChecks) await step('test:'+check,()=>task('test:'+check, env),
    ['test-results/'+check+'.json'],'test',cache && await sha256(env.PULCHRA_INSTALLER_FILE));
  if (!verifyBrowserAccess) console.log('Interactive browser/certificate checks omitted. Set PULCHRA_VERIFY_BROWSER_ACCESS=1 to include them.');
  await step('Verify installer',()=>local('Verify installer',()=>child(process.execPath, ['--test', 'acceptance/installer-artifact.mjs'],env,'Verify installer')),
    ['test-results/installer-artifact.json'],'test',cache && await sha256(env.PULCHRA_INSTALLER_FILE));
  if (git('rev-parse', 'HEAD') !== revision || (!dirty && git('status', '--porcelain'))) throw new Error('Source changed during packaging.');
  await cp(path.join(root, '.package-work', 'ui-manifest.json'), path.join(output, 'ui-manifest.json'));
  await mkdir(path.join(output, 'verification'));
  for (const name of ['desktop-acceptance.json', 'desktop-updates.json', ...browserChecks.map(check => `${check}.json`), 'installer-artifact.json', 'installer-ui.json', 'uninstall-data.json', 'uninstall-ui.json']) {
    await cp(path.join(root, 'test-results', name), path.join(output, 'verification', name));
  }
  const assets = [];
  for (const name of releaseAssets(version)) {
    const file = path.join(output, name);
    assets.push({name, bytes: (await stat(file)).size, sha256: await sha256(file)});
  }
  const sdk = JSON.parse(await readFile(path.join(root, 'node_modules/@pulchra/standard-library/package.json'), 'utf8'));
  const compatibility = JSON.parse(await readFile(path.join(root, 'node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json'), 'utf8'));
  const host = {sha256:await sha256(path.join(output,'win-unpacked/resources/host/pulchra-host-v2.exe')),localContractSha256:compatibility.hostLocalContractSha256};
  if(host.sha256!==hostFilePins('win32-x64')['pulchra-host-v2.exe'])throw Error('Packaged host does not match the qualified standalone executable.');
  const manifest = {version, repository, sourceRevision: revision, sourceDirty: dirty, builtAt: new Date().toISOString(), installerStress,
    platforms: ['win32-x64','darwin-arm64','linux-x64'], updateSignature: 'ML-DSA-65', sdkVersion: sdk.version, host, assets,
    verified: ['sdk-binding', 'typecheck', 'angular-tests', 'runtime-tests', 'update-tests', 'release-tests', 'packaged-desktop', 'desktop-host-lifecycle', 'desktop-logging', 'desktop-updates', 'mac-signed-upgrade', ...browserChecks, 'installer-payload', 'installer-guided-ui', 'uninstall-options', 'uninstall-data'],
    skipped: verifyBrowserAccess ? [] : ['background-browser', 'browser-access-options']};
  await writeFile(path.join(output, 'release.json'), JSON.stringify(manifest, null, 2) + '\n');
  const sums = [...assets, {name: 'release.json', sha256: await sha256(path.join(output, 'release.json'))}];
  await writeFile(path.join(output, 'SHA256SUMS'), sums.map(a => `${a.sha256}  ${a.name}\n`).join(''));
  await verifyAssets(output, manifest);
  const directory = await promoteBuild(root, version);
  cache?.record('Verified draft',manifest);
  console.log(`Verified build ready: ${directory}`);
  return {directory, manifest};
}
export function canResumeDraft(manifest, revision, cache, diff=git, lookup=findRelease) {
  if (!manifest?.verified?.includes('angular-tests') || manifest.offline || manifest.sourceDirty || !versionPattern.test(manifest.version)
      || !/^[a-f0-9]{40}$/.test(manifest.sourceRevision)) return false;
  if (cache && !cache.hit('Verified draft',manifest)) return false;
  const changed = diff('diff', '--name-only', manifest.sourceRevision, revision, '--', '.',
    ':(exclude)scripts/release.mjs', ':(exclude)scripts/release.test.mjs');
  if (changed) return false;
  const draft = lookup(`v${manifest.version}`);
  return draft?.draft && draft.target_commitish === manifest.sourceRevision;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length === 1 && !['--package-only', '--publish-only', '--prepare-release'].includes(args[0])) {
    throw new Error('Use npm run package, npm run release, or npm run publish.');
  }
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Desktop releases require Windows x64.');
  const lockPath = path.join(root, '.frontend-package.lock');
  const lock = await open(lockPath, 'wx').catch(error => {if (error.code === 'EEXIST') throw new Error('Another package/release is running (.frontend-package.lock).'); throw error;});
  try {
    await lock.writeFile(`${process.pid}\n`);
    const local = await currentBuild(root);
    const previousChecks = args[0]==='--prepare-release' && local && process.env.PULCHRA_CHECKPOINTS
      ? (await import(process.env.PULCHRA_CHECKPOINTS)).checkpoints('pulchra-app',local.manifest.version) : null;
    const revision = git('rev-parse', 'HEAD');
    const packageOnly = args[0] === '--package-only';
    if (!packageOnly) publishPreflight(args[0] === '--publish-only' && local ? local.manifest.sourceRevision : revision);
    let result;
    if (args[0] === '--publish-only') {
      if (!local) throw new Error('No completed build. Run npm run package or npm run release first.');
      result = local;
    } else if (!packageOnly && canResumeDraft(local?.manifest, revision, previousChecks)) {
      await verifyAssets(local.directory, local.manifest);
      console.log(`Resuming verified Pulchra Desktop draft v${local.manifest.version}.`);
      result = local;
    } else {
      const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
      const versions = [pkg.version, ...(local ? [local.manifest.version] : [])];
      if (!packageOnly) {
        const queue=args[0]==='--prepare-release' && process.env.PULCHRA_DRAFT_QUEUE
          ? await import(pathToFileURL(process.env.PULCHRA_DRAFT_QUEUE)) : null;
        versions.push(...inventory('releases').filter(r=>!queue?.resumable(r,revision)).map(r=>r.tag_name),
          ...inventory('tags').map(t=>t.name));
      }
      const version = nextVersion(versions);
      console.log('Building release v' + version);
      result = await build(version, revision, Boolean(git('status', '--porcelain')), local?.manifest);
    }
    // The workspace release driver scans the finished assets before publishing.
    if (!packageOnly && args[0] !== '--prepare-release') await publishBuild(result.directory, result.manifest);
  } finally {await lock.close(); await unlink(lockPath);}
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {console.error(error.message); process.exitCode = 1;});
}
