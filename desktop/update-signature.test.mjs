import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {assetName,signatureMessage} from './update-metadata.mjs';
import {authenticateUpdate,loadLatestRelease,repository} from './update-release.mjs';

test('each desktop requires its own signed package, including when using remembered metadata',async()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ml-dsa-65');
  const version='1.2.3',hash='a'.repeat(64);
  const assets=['win32-x64','darwin-arm64','linux-x64'].map(target=>{
    const name=assetName(version,target);
    return {name,size:4,state:'uploaded',digest:'sha256:'+hash,
      browser_download_url:`https://github.com/${repository}/releases/download/v${version}/${name}`};
  });
  const response={tag_name:'v'+version,draft:false,prerelease:false,assets};
  for(const [index,target] of ['win32-x64','darwin-arm64','linux-x64'].entries()){
    const signature=name=>sign(null,signatureMessage(name,4,hash),privateKey);
    let bytes=signature(assets[index].name);
    const fetcher=async url=>url.endsWith('.sig')?new Response(bytes):Response.json(response);
    const accepted=await loadLatestRelease({},fetcher,target,publicKey);
    assert.equal(accepted.downloadUrl,assets[index].browser_download_url);
    for(const changes of [{signature:undefined},{size:5},{sha256:'b'.repeat(64)}])
      assert.throws(()=>authenticateUpdate({...accepted,...changes},target,publicKey),/signature/);
    bytes=signature(assets[(index+1)%assets.length].name);
    await assert.rejects(loadLatestRelease({},fetcher,target,publicKey),/signature/);
  }
});
