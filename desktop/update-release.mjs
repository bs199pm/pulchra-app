export const repository = 'matthewMelang/pulchra-frontend';
export const releaseEndpoint = `https://api.github.com/repos/${repository}/releases/latest`;
import {compareVersions} from './update-monitor.mjs';

export function validateUpdate(value) {
  compareVersions(value?.version, value?.version);
  const downloadUrl = `https://github.com/${repository}/releases/download/v${value.version}/Pulchra-Desktop-${value.version}-Windows-x64-Setup.exe`;
  if (value.downloadUrl !== downloadUrl) throw new Error('Invalid update download.');
  return {version: value.version, downloadUrl};
}

export async function loadLatestRelease({signal}, fetcher = fetch) {
  const response = await fetcher(releaseEndpoint, {signal, cache: 'no-store',
    headers: {Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}});
  if (!response.ok) throw new Error('Update feed unavailable.');
  const release = await response.json();
  if (release.draft !== false || release.prerelease !== false || !/^v/.test(release.tag_name)) {
    throw new Error('Not a stable release.');
  }
  const version = release.tag_name.slice(1);
  const name = `Pulchra-Desktop-${version}-Windows-x64-Setup.exe`;
  const asset = release.assets?.find(asset => asset.name === name && asset.state === 'uploaded' && asset.size > 0);
  return validateUpdate({version, downloadUrl: asset?.browser_download_url});
}
