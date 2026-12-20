const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');

async function check() {
  const version = process.argv[2];
  const running = path.resolve(path.dirname(process.execPath), '../..');
  const installed = path.resolve('home/Applications/Pulchra Desktop.app');
  assert.equal(require('node:os').homedir(), path.resolve('home'));
  assert.ok(running.startsWith(path.resolve('AppTranslocation') + '/'));
  const resources = path.join(running, 'Contents/Resources/app.asar');
  assert.equal(require(path.join(resources, 'package.json')).version, '0.0.0');
  const moduleUrl = name => pathToFileURL(path.join(resources, 'desktop', name)).href;
  const {loadLatestRelease, releaseEndpoint} = await import(moduleUrl('update-release.mjs'));
  const {downloadInstaller, launchInstaller} = await import(moduleUrl('update-installer.mjs'));
  const name = 'Pulchra-Desktop-' + version + '-macOS-arm64.zip';
  const url = 'https://github.com/bs199pm/pulchra-app/releases/download/v' + version + '/' + name;
  const digest = createHash('sha256');
  for await (const chunk of fs.createReadStream('release.zip')) digest.update(chunk);
  const asset = {name, size: fs.statSync('release.zip').size, state: 'uploaded',
    digest: 'sha256:' + digest.digest('hex'), browser_download_url: url};
  let signature = Buffer.alloc(3309);
  const fetcher = async request => {
    if (request === releaseEndpoint) return Response.json({tag_name: 'v' + version, draft: false, prerelease: false, assets: [asset]});
    if (request === url + '.sig') return new Response(signature);
    assert.equal(request, url);
    return new Response(fs.createReadStream('release.zip'));
  };
  await assert.rejects(loadLatestRelease({}, fetcher), /Invalid ML-DSA-65/);
  signature = fs.readFileSync('release.sig');
  const release = await loadLatestRelease({}, fetcher);
  const file = await downloadInstaller(release, {directory: path.resolve('updates'), fetcher});
  const {macUpdateTarget, relaunchMacBundle} = await import(moduleUrl('update-mac.mjs'));
  assert.equal(await macUpdateTarget(running), installed);
  const updated = await launchInstaller(file, release);
  assert.equal(updated, installed);
  let launch;
  relaunchMacBundle({relaunch:options=>{launch=options;}}, updated);
  assert.deepEqual(launch, {execPath:'/usr/bin/open',args:[installed]});
}
check().catch(error => {console.error(error); process.exitCode = 1;});
