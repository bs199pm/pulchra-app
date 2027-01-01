// Validate the installed central SDK; do not regenerate obsolete protocol contracts.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {connectCentralHost} from '@pulchra/standard-library/browser';
const entry=new URL(import.meta.resolve('@pulchra/standard-library/browser'));
const metadata=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',entry),'utf8'));
const source=await readFile(new URL('central.mjs',entry));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
const expectedVersion=lock.packages['node_modules/@pulchra/standard-library'].version;
const legacy = /^0\.2\.28[0-6]$/.test(expectedVersion);
// Native qualification can advance the SDK patch without changing the browser bindings.
const previousBindings = /^0\.2\.(?:28[7-9]|29[0-2])$/.test(expectedVersion);
const sdkPatch = Number(/^0\.2\.(\d+)$/.exec(expectedVersion)?.[1]);
const currentBindings = sdkPatch >= 301;
const vaultBindings = sdkPatch >= 314;
const expectedContract=sdkPatch >= 334 ? 'cf82c3987975191e0230f8aed2b709a024f56bc6002e1a2e97ba4ade7c630e32' : sdkPatch >= 332 ? '6d95192986986d238bd4c3f34ea76b1718b9e76714134ca40ae4e53b38704be3' : sdkPatch >= 331 ? 'c8019d484ff9f9eb0663c21b54763e203a0344fbf92c97930cb2879a8f2ecc39' : sdkPatch >= 323 ? 'f75d027ee26ece3e780453f2b1292fe8c84a5c5a968cf09ff26b8b7436fcbd15' : sdkPatch >= 322 ? 'dd5703fd607a3ff736e6ab5a570e281298c1a3c9fb392280368d30bd0b875cd8' :
  sdkPatch >= 321 ? 'f3ac29dee10e86fff0eaf03740be916ba730b71c64348b26d3bf023ac05838bf' :
  sdkPatch >= 320 ? 'cd2bc2b64dd2d7517c21577bf06cec34c4c116c6c3bf4542d0e087819abfd64c' : sdkPatch >= 319 ? '38b9fa339c8e50ac625e1317c28659e68423f00f7f5297fa73b428238c5e9e88' : sdkPatch >= 317 ? '072dbf1df7a813bbb639e44505ce8616e43aaa3edee6243c356f77d95a591205' : sdkPatch >= 316 ? '7fcad772383bca99bb6aa698ffdf0897cdbc1fd89209cf27f757790f725ed4b0' : sdkPatch >= 315 ? 'f0cc635f4a852878f90be157ca683bc00f461cf99156b17f0f6cfcdd45e22ed8' : vaultBindings ? '13f0a18986cac2f4fe6f88151a41c93100b759002102e20bf79bd0740bdc181d' : Number(expectedVersion.split('.')[2]) >= 310 ? '26209be5d0ed5f96ded65628e19cbbcc4acc12101cd4643570cfd59da75e8bdc' : Number(expectedVersion.split('.')[2]) >= 308 ? 'ce95e3ff744501c13336f0758029541bdebf7fdbe2a15b43b464c5e40a688668' : Number(expectedVersion.split('.')[2]) >= 305 ? '90ef3bcd7c8d786406d4ea7973d7dbbc3d7555d816fd2a9de88c84fd883b40f0' : currentBindings ? '8804fa47ddf1ccc7897bf653009be69146bfde7ff217cdc9841de2de5a130866' : ['0.2.280','0.2.281'].includes(expectedVersion)
  ? 'f12f661a357f310839e25c30b7ce927da65dd78ae20aa515ce47fa2f798b5564'
  : ['0.2.282','0.2.283'].includes(expectedVersion) ? '00e124a393ed7f4c888d87e17452cd994647124419552afa0342a01964c7f847'
  : legacy ? 'd47ad37fe4be77a253d0404ee774e41714e8774fe3112fd72840570dac75de63'
  : previousBindings ? '0cdbee3b47d1207c11b186d46500791bde1715f5f772665efcab4f4d1662a711'
  : ['0.2.293','0.2.294'].includes(expectedVersion) ? '20479fb27bbde85f033eb861ef9f6fe7c7aecee0a793ab11ab8ad34529e58ce5'
  : /^0\.2\.29[5-7]$/.test(expectedVersion) ? 'bbe3d85f226b6116db169be3dde5fce135895c8dc8203d288d3fdbc179ab15b6'
  : expectedVersion==='0.2.298' ? '7a91fb67c1d7249484111094797a04739904b9b3f7ff06a08b6bef2ff758997c'
  : '289683f693a953cd73c5fe63ca87c7f7ad6f56b59f5116d5a002bde84df6a6cf';
if(metadata.version!==expectedVersion)throw Error(`Expected SDK ${expectedVersion}, installed ${metadata.version}.`);
if(metadata.hostLocalContractSha256!==expectedContract)throw Error(`SDK ${metadata.version} host contract mismatch. Expected ${expectedContract}, found ${metadata.hostLocalContractSha256}.`);
// Story change notifications shipped with the 0.2.311 bindings. Patch-only
// releases must keep matching this source pin until the bindings change.
const storyBindings = sdkPatch >= 311;
const expectedSource = sdkPatch >= 337 ? '66b4b74de22bf863e5f6a3f460ab6ae33dba1c7ad87bfdd4a24baf870be86932' : sdkPatch >= 323 ? 'aa011195edfdd7113759b6e2d8e56728e40d3d815f089e167c6aa7400965bbec' : sdkPatch >= 322 ? 'd5848133b5c618b506d0561d340059dc7e8e278050422de39893d35e219e3fdd' :
  sdkPatch >= 321 ? '4bc08890662510268336e6beb7c47875d78a44283e6734feb236f39b797c5338' :
  sdkPatch >= 319 ? '14d486eadec709119267d5a581cf7b4e8b0915e9276aa913536bfd6e4e66151a' : vaultBindings ? 'c8ab64cbd337c1f0899197ed8f2fb3b6b428d0af4b6648a3e937cdb2f03583f1' : storyBindings ? '564dd5f166a02bde0a8ef91804291b161adf722ca2d9079d12e736d26e2946c5' : currentBindings ? 'cb908682288d3aba9fa2818ffae2dc7f7aa517e645f3be202dca4d89e82b96dc' : expectedVersion === '0.2.280'
  ? '6fb1189f4206246e1004daa94cd5f2fa683d711508ab093a00d8734452805589'
  : legacy ? '3532b0a3b21b3d7f8d9cff723731b230e2beb69a8e5758b96563fc3c25ae40c3'
  : previousBindings ? 'd24785a26eb2d0927ec2b6ae2e0c46353fd13e1d354ec10ca9ac2f125e10a8c6'
  : /^0\.2\.29[5-7]$/.test(expectedVersion) ? '5646abce3cdfd25834fa379a062033396be8558a159c6d02810182134cc4d9d1'
  : '316f53827d97f864e2ea06a65070650b797fa416ffaf17a7f0c1f34409f05345';
const actualSource = createHash('sha256').update(source).digest('hex');
if(actualSource!==expectedSource)throw Error(`SDK ${metadata.version} central.mjs checksum mismatch. Expected ${expectedSource}, found ${actualSource}.`);
if(typeof connectCentralHost!=='function')throw Error(`SDK ${metadata.version} is missing the connectCentralHost browser export.`);
console.log(`Installed central SDK ${metadata.version} and pinned local contract verified.`);
