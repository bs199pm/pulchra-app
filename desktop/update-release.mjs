import {createPublicKey,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {compareVersions} from './update-monitor.mjs';
import {assetName,signatureMessage} from './update-metadata.mjs';

export const repository='bs199pm/pulchra-app';
export const releaseEndpoint='https://api.github.com/repos/'+repository+'/releases/latest';
const pinnedKey=createPublicKey(readFileSync(new URL('./update-ml-dsa-65.pub',import.meta.url)));

export function validateUpdate(value,target) {
  compareVersions(value?.version,value?.version);
  const name=assetName(value.version,target);
  const downloadUrl=`https://github.com/${repository}/releases/download/v${value.version}/${name}`;
  if(value.downloadUrl!==downloadUrl)throw Error('Invalid update download.');
  const sha256=value.sha256?.toLowerCase();
  signatureMessage(name,value.size,sha256);
  const publishedAt=typeof value.publishedAt==='string' && Number.isFinite(Date.parse(value.publishedAt))
    ?new Date(value.publishedAt).toISOString():null;
  return {version:value.version,downloadUrl,sha256,size:value.size,publishedAt,...(value.signature?{signature:value.signature}:{})};
}
export function authenticateUpdate(value,target,key=pinnedKey) {
  const release=validateUpdate(value,target);
  const message=signatureMessage(assetName(release.version,target),release.size,release.sha256);
  if(key.asymmetricKeyType!=='ml-dsa-65' || typeof release.signature!=='string' ||
     !/^[A-Za-z0-9+/]{4412}$/.test(release.signature) || !verify(null,message,key,Buffer.from(release.signature,'base64')))
    throw Error('Invalid ML-DSA-65 desktop update signature');
  return release;
}

export async function loadLatestRelease({signal},fetcher=fetch,target,key=pinnedKey) {
  const response=await fetcher(releaseEndpoint,{signal,cache:'no-store',
    headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});
  if(!response.ok)throw Error('Update feed unavailable.');
  const release=await response.json();
  if(release.draft!==false || release.prerelease!==false || !/^v/.test(release.tag_name))throw Error('Not a stable release.');
  const version=release.tag_name.slice(1),name=assetName(version,target);
  const assets=release.assets?.filter(asset=>asset.name===name && asset.state==='uploaded');
  if(assets?.length!==1)throw Error('Desktop package unavailable');
  const asset=assets[0];
  const candidate=validateUpdate({version,publishedAt:release.published_at,downloadUrl:asset.browser_download_url,
    sha256:asset.digest?.replace(/^sha256:/,''),size:asset.size},target);
  const signature=await fetcher(candidate.downloadUrl+'.sig',{signal,cache:'no-store'});
  if(!signature.ok || !signature.body)throw Error('Desktop signature unavailable');
  const chunks=[];
  let size=0;
  for await(const chunk of signature.body){
    size+=chunk.length;if(size>3309)throw Error('Invalid desktop signature size');
    chunks.push(chunk);
  }
  return authenticateUpdate({...candidate,signature:Buffer.concat(chunks).toString('base64')},target,key);
}
