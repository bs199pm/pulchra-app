import {assetName} from '../desktop/update-metadata.mjs';
import {mkdir, readdir, readFile, realpath, lstat, rm, rename} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';

export const repository = 'bs199pm/pulchra-app';
export const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function releaseAssets(version){
  const win=assetName(version,'win32-x64'), mac=assetName(version,'darwin-arm64');
  const linux=assetName(version,'linux-x64');
  return [win,win+'.blockmap',mac,linux,win+'.sig',mac+'.sig',linux+'.sig','ui-manifest.json',mac.replace(/\.zip$/,'.dmg'),linux.replace(/\.AppImage$/,'.deb'),mac+'.blockmap',linux+'.blockmap'];
}

export async function verifyDesktopMedia(directory) {
  if (!directory || !path.isAbsolute(directory)) throw new Error('Set PULCHRA_MEDIA_TOOLS to the standalone media-tools directory.');
  const {source, licenseSha256} = JSON.parse(await readFile(new URL('../contracts/desktop-media-tools.json', import.meta.url), 'utf8'));
  const hashes = {'ffmpeg.exe':source.ffmpegSha256, 'ffprobe.exe':source.ffprobeSha256, 'LICENSE.txt':licenseSha256};
  for (const [name, expected] of Object.entries(hashes)) {
    if (await sha256(path.join(directory, name)) !== expected) throw new Error('Unqualified desktop media file: ' + name);
  }
  const provenance = JSON.parse(await readFile(path.join(directory, 'SOURCE.json'), 'utf8'));
  if (Object.keys(provenance).length !== Object.keys(source).length ||
      Object.entries(source).some(([key,value]) => provenance[key] !== value)) throw new Error('Desktop media provenance mismatch.');
  return [...Object.keys(hashes), 'SOURCE.json'];
}
// Enumerate the actual payload. A manifest entry never supplies a filesystem path to open.
export async function verifyDesktopUi(directory, manifestFile) {
  const rows=JSON.parse(await readFile(manifestFile,'utf8'));
  if (!Array.isArray(rows)) throw new Error('Invalid UI manifest.');
  const expected=new Map(rows.map(row=>[row.path.replaceAll('\\','/'),row]));
  if (expected.size!==rows.length || !expected.has('index.html')) throw new Error('Incomplete UI manifest.');
  async function visit(folder) {
    for (const entry of await readdir(folder,{withFileTypes:true})) {
      const file=path.join(folder,entry.name);
      if (entry.isDirectory()) { await visit(file); continue; }
      const name=path.relative(directory,file).split(path.sep).join('/');
      const row=expected.get(name);
      if (!entry.isFile() || !row || await sha256(file)!==row.sha256 || (await lstat(file)).size!==row.bytes)
        throw new Error('Unexpected or modified UI asset: '+name);
      expected.delete(name);
    }
  }
  await visit(directory);
  if (expected.size) throw new Error('UI assets missing from payload.');
}
export function compareVersions(a, b) {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}
export function nextVersion(versions) {
  const valid = versions.map(v => v.replace(/^v/, '')).filter(v => versionPattern.test(v));
  if (!valid.length) throw new Error('No release version baseline.');
  const parts = valid.sort(compareVersions).at(-1).split('.').map(Number);
  if (!parts.every(Number.isSafeInteger) || !Number.isSafeInteger(parts[2] + 1)) throw new Error('Invalid version.');
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}
export function expiredReleases(releases, publishedTag) {
  if (!Array.isArray(releases) || releases.some(r => !r || !Number.isSafeInteger(r.id) || r.id < 1
    || typeof r.tag_name !== 'string' || typeof r.draft !== 'boolean' || typeof r.prerelease !== 'boolean')) {
    throw new Error('Invalid release inventory; refusing cleanup.');
  }
  const published = releases.filter(r => !r.draft && !r.prerelease && /^v/.test(r.tag_name)
    && versionPattern.test(r.tag_name.slice(1)))
    .sort((a, b) => compareVersions(b.tag_name.slice(1), a.tag_name.slice(1)));
  if (!published.slice(0, 5).some(r => r.tag_name === publishedTag)) throw new Error('New release missing from newest five; refusing cleanup.');
  return published.slice(5);
}

export function expiredTags(releases, tags, publishedTag) {
  const expired = new Set(expiredReleases(releases, publishedTag).map(r => r.tag_name));
  if (!Array.isArray(tags) || tags.some(t => typeof t?.name !== 'string')) throw new Error('Invalid tag inventory; refusing cleanup.');
  const protectedTags = new Set(releases.filter(r => !expired.has(r.tag_name)).map(r => r.tag_name));
  const kept = releases.filter(r => !r.draft && !r.prerelease && !expired.has(r.tag_name)
    && r.tag_name.startsWith('v') && versionPattern.test(r.tag_name.slice(1)));
  const cutoff = kept.map(r => r.tag_name.slice(1)).sort(compareVersions)[0];
  return tags.map(t => t.name).filter(tag => !protectedTags.has(tag) && tag.startsWith('v')
    && versionPattern.test(tag.slice(1)) && compareVersions(tag.slice(1), cutoff) < 0);
}

// Only known generated locations may be cleaned. Resolve every ancestor before
// recursive removal or moving, so Windows junctions cannot redirect operations.
export async function generatedPath(root, relative) {
  const resolvedRoot = await realpath(root);
  const target = path.resolve(resolvedRoot, relative);
  const parts = path.relative(resolvedRoot, target).split(path.sep);
  if (!['dist', '.package-work', 'installer-output'].includes(parts[0]) || parts.includes('..')) {
    throw new Error('Cleanup target is outside generated output.');
  }
  let current = resolvedRoot;
  for (const part of parts) {
    current = path.join(current, part);
    const info = await lstat(current).catch(error => {if (error.code === 'ENOENT') return null; throw error;});
    if (!info) break;
    if (info.isSymbolicLink() || await realpath(current) !== current) throw new Error('Redirected generated output is not permitted.');
  }
  return target;
}
export async function removeGenerated(root, relative) {
  const target = await generatedPath(root, relative);
  try {
    await rm(target, {recursive: true, force: true, maxRetries: 3});
  } catch (error) {
    if (error.code !== 'EBUSY') throw error;
    throw new Error(`Cannot clean generated output: ${error.path ?? target} is locked by another process. `
      + 'Close applications using this output. If VS Code inspected app.asar, restart VS Code to release its archive handle, '
      + 'then rerun the release.', {cause: error});
  }
}
export async function currentBuild(root) {
  const dist = await generatedPath(root, 'dist');
  const entries = await readdir(dist).catch(error => {if (error.code === 'ENOENT') return []; throw error;});
  const versions = entries.filter(name => /^v/.test(name) && versionPattern.test(name.slice(1)));
  if (versions.length > 1) throw new Error('Multiple completed builds in dist; inspect before continuing.');
  if (!versions.length) return null;
  const directory = await generatedPath(root, path.join('dist', versions[0]));
  const manifest = JSON.parse(await readFile(path.join(directory, 'release.json'), 'utf8'));
  if (`v${manifest.version}` !== versions[0]) throw new Error('Build directory/version mismatch.');
  return {directory, manifest};
}
export async function promoteBuild(root, version, {stagedDirectory='.package-work/output', cleanupWork=true}={}) {
  if (!versionPattern.test(version)) throw new Error('Invalid build version.');
  const staged = await generatedPath(root, stagedDirectory);
  const dist = await generatedPath(root, 'dist');
  await mkdir(dist, {recursive: true});
  const destination = await generatedPath(root, `dist/v${version}`);
  if (await lstat(destination).catch(error => {if (error.code === 'ENOENT') return null; throw error;})) {
    throw new Error('Refusing to replace an existing completed version.');
  }
  const old = await readdir(dist);
  // Audit every target before making any destructive changes.
  for (const name of old) await generatedPath(root, path.join('dist', name));
  await generatedPath(root, 'installer-output');
  await rename(staged, destination);
  for (const name of old) await removeGenerated(root, path.join('dist', name));
  await removeGenerated(root, 'installer-output');
  if(cleanupWork)await removeGenerated(root, '.package-work');
  return destination;
}
export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
