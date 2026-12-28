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

function child(command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {cwd: root, windowsHide: true, stdio: 'inherit', env: {...process.env, ...env}});
    proc.once('error', reject);
    proc.once('close', code => code === 0 ? resolve() : reject(Error(`${command} ${args.slice(0,3).join(' ')} failed (${code})`)));
  });
}
const upload = (...args) => child('gh', args);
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
export async function verifyAssets(directory, manifest, key) {
  if(manifest.offline)throw new Error('Offline builds have not passed release acceptance. Run the full release workflow before publishing.');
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
    const name=assetName(manifest.version,target);
    const asset=manifest.assets.find(a=>a.name===name);
    authenticateUpdate({version:manifest.version,size:asset.bytes,sha256:asset.sha256,
      downloadUrl:`https://github.com/${repository}/releases/download/v${manifest.version}/${name}`,
      signature:(await readFile(path.join(directory,name+'.sig'))).toString('base64')},target,key);
  }
  const manifestAsset = {name: 'release.json', sha256: await sha256(path.join(directory, 'release.json'))};
  const assets = [...manifest.assets, manifestAsset];
  const checksums = assets.map(a => `${a.sha256}  ${a.name}\n`).join('');
  if (await readFile(path.join(directory, 'SHA256SUMS'), 'utf8') !== checksums) throw new Error('Release checksums changed.');
  return [...assets, {name: 'SHA256SUMS', sha256: await sha256(path.join(directory, 'SHA256SUMS'))}];
}
// gh is injected only for failure/retention tests; production uses the CLI above.
export async function publishBuild(directory, manifest, github = {gh, upload, api, inventory, findRelease, log: console.log}, key) {
  if (manifest.sourceDirty) throw new Error('A build from uncommitted source cannot be published.');
  const assets = await verifyAssets(directory, manifest,key);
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
      ].join('\n\n'));
  }
  // GitHub may not create a draft's Git tag until publication.
  release = await settled(() => github.findRelease(tag), Boolean,
    'Draft release did not become visible; retry npm run publish.');
  if (release.target_commitish !== manifest.sourceRevision) throw new Error('Release target points to different source.');
  if (github.inventory('tags').some(t => t.name === tag)
    && github.api(`commits/${tag}`).sha !== manifest.sourceRevision) throw new Error('Existing release tag points to different source.');
  const uploaded = github.inventory(`releases/${release.id}/assets`);
  if (uploaded.some(remote => !assets.some(asset => asset.name === remote.name))) throw new Error('Release contains unexpected assets.');
  await parallel(assets.map(asset => async () => {
    let existing = uploaded.find(remote => remote.name === asset.name);
    for (let attempt = 1; ; attempt++) {
      if (existing?.digest === `sha256:${asset.sha256}`) break;
      if (!release.draft) throw new Error('Published release is incomplete or differs from local assets.');
      if (existing) {
        if (existing.state !== 'starter' || existing.digest || !Number.isSafeInteger(existing.id) || existing.id < 1) {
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
  }), 3);
  await settled(() => github.inventory(`releases/${release.id}/assets`),
    verified => verified.length === assets.length && assets.every(asset => verified.some(remote => remote.name === asset.name && remote.digest === `sha256:${asset.sha256}`)),
    'Uploaded checksums do not match; draft retained and older releases preserved.');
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

async function build(version, revision, dirty, previous) {
  const browserCheck = process.env.PULCHRA_VERIFY_BROWSER_ACCESS;
  if (browserCheck !== undefined && !['0', '1'].includes(browserCheck)) throw new Error('PULCHRA_VERIFY_BROWSER_ACCESS must be 0 or 1.');
  const verifyBrowserAccess = browserCheck === '1';
  const browserChecks = verifyBrowserAccess ? ['background-browser', 'browser-access-options'] : [];
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Use npm run package or npm run release.');
  const task = (name, env = {}) => child(process.execPath, [npm, 'run', name], env);
  await removeGenerated(root, '.package-work');
  await mkdir(await generatedPath(root, '.package-work'), {recursive: true});
  await task('sdk:check');
  const installerStress = await upgradeCheck(root, previous?.installerStress);
  await parallel([
    ()=>task('package:ui', {PULCHRA_PACKAGE_VERSION: version}),
    ()=>task('typecheck'),
    async()=>{
      if(!process.env.PULCHRA_TEST_QUEUE)return task('test');
      const {frontendUnits}=await import(pathToFileURL(process.env.PULCHRA_TEST_QUEUE));
      await frontendUnits(child);
    },
    ()=>task('test:release'),
    async()=>{
      console.log(installerStress.reused ? 'Reusing 4096-icon stress result. Running upgrade with 129 icons.' :
        'Running full 4096-icon installer upgrade test.');
      await child(process.execPath, ['--test', 'acceptance/installer-ui.mjs'],
        {PULCHRA_SMALL_INSTALL_TEST: installerStress.reused ? '1' : ''});
      await child(process.execPath, ['--test', 'acceptance/uninstall-data.mjs', 'acceptance/uninstall-ui.mjs']);
    },
  ]);
  // Full packaging competes with the large incremental-install fixture for disk I/O.
  await task('package:desktop', {PULCHRA_PACKAGE_VERSION: version, PULCHRA_RELEASE_CHECKS:'1'});
  const output = await generatedPath(root, '.package-work/output');
  const installer = `Pulchra-Desktop-${version}-Windows-x64-Setup.exe`;
  const env = {PULCHRA_DESKTOP_EXECUTABLE: path.join(output, 'win-unpacked', 'Pulchra Desktop.exe'),
    PULCHRA_INSTALLER_FILE: path.join(output, installer), PULCHRA_DESKTOP_DIRECTORY: path.join(output, 'win-unpacked'),
    PULCHRA_7ZIP: await installerExtractor()};
  for (const check of browserChecks) await task(`test:${check}`, env);
  if (!verifyBrowserAccess) console.log('Interactive browser/certificate checks omitted. Set PULCHRA_VERIFY_BROWSER_ACCESS=1 to include them.');
  run(process.execPath, ['--test', 'acceptance/installer-artifact.mjs'], {env});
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
    verified: ['sdk-binding', 'typecheck', 'runtime-tests', 'update-tests', 'release-tests', 'packaged-desktop', 'desktop-host-lifecycle', 'desktop-logging', 'desktop-updates', 'mac-signed-upgrade', ...browserChecks, 'installer-payload', 'installer-guided-ui', 'uninstall-options', 'uninstall-data'],
    skipped: verifyBrowserAccess ? [] : ['background-browser', 'browser-access-options']};
  await writeFile(path.join(output, 'release.json'), JSON.stringify(manifest, null, 2) + '\n');
  const sums = [...assets, {name: 'release.json', sha256: await sha256(path.join(output, 'release.json'))}];
  await writeFile(path.join(output, 'SHA256SUMS'), sums.map(a => `${a.sha256}  ${a.name}\n`).join(''));
  await verifyAssets(output, manifest);
  const directory = await promoteBuild(root, version);
  console.log(`Verified build ready: ${directory}`);
  return {directory, manifest};
}
function canResumeDraft(manifest, revision) {
  if (!manifest || manifest.offline || manifest.sourceDirty || !versionPattern.test(manifest.version)
      || !/^[a-f0-9]{40}$/.test(manifest.sourceRevision)) return false;
  const changed = git('diff', '--name-only', manifest.sourceRevision, revision, '--', '.',
    ':(exclude)scripts/release.mjs', ':(exclude)scripts/release.test.mjs');
  if (changed) return false;
  const draft = findRelease(`v${manifest.version}`);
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
    const revision = git('rev-parse', 'HEAD');
    const packageOnly = args[0] === '--package-only';
    if (!packageOnly) publishPreflight(args[0] === '--publish-only' && local ? local.manifest.sourceRevision : revision);
    let result;
    if (args[0] === '--publish-only') {
      if (!local) throw new Error('No completed build. Run npm run package or npm run release first.');
      result = local;
    } else if (!packageOnly && canResumeDraft(local?.manifest, revision)) {
      await verifyAssets(local.directory, local.manifest);
      console.log(`Resuming verified Pulchra Desktop draft v${local.manifest.version}.`);
      result = local;
    } else {
      const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
      const versions = [pkg.version, ...(local ? [local.manifest.version] : [])];
      if (!packageOnly) versions.push(...inventory('releases').map(r => r.tag_name), ...inventory('tags').map(t => t.name));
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
