export function assetName(version,target=process.platform+'-'+process.arch){
  const suffix={'win32-x64':'Windows-x64-Setup.exe','darwin-arm64':'macOS-arm64.zip','linux-x64':'Linux-x64.AppImage'}[target];
  if(!suffix)throw Error('Unsupported desktop update platform');
  return 'Pulchra-Desktop-'+version+'-'+suffix;
}
export function signatureMessage(name,size,sha256){
  if(!/^Pulchra-Desktop-(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}-(?:Windows-x64-Setup\.exe|macOS-arm64\.zip|Linux-x64\.AppImage)$/.test(name) ||
     !Number.isSafeInteger(size)||size<=0||size>=2**31||!/^[0-9a-f]{64}$/.test(sha256))
    throw Error('Invalid signed update metadata');
  return Buffer.from(JSON.stringify(['pulchra.desktop.update.v1',name,size,sha256]));
}
