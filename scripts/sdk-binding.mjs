// Validate the installed central SDK; do not regenerate obsolete protocol contracts.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {connectCentralHost} from '@pulchra/standard-library/browser';
const entry=new URL(import.meta.resolve('@pulchra/standard-library/browser'));
const metadata=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',entry),'utf8'));
const source=await readFile(new URL('central.mjs',entry));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
const expectedVersion=lock.packages['node_modules/@pulchra/standard-library'].version;
const expectedContract='a14c5db4059f0396c8a1ac9565457e87579b3e8432235a2593f17ea2e2a526f6';
if(metadata.version!==expectedVersion)throw Error(`Expected SDK ${expectedVersion}, installed ${metadata.version}.`);
if(metadata.hostLocalContractSha256!==expectedContract)throw Error(`SDK ${metadata.version} host contract mismatch. Expected ${expectedContract}, found ${metadata.hostLocalContractSha256}.`);
if(createHash('sha256').update(source).digest('hex')!=='6fb1189f4206246e1004daa94cd5f2fa683d711508ab093a00d8734452805589')throw Error(`SDK ${metadata.version} central.mjs checksum mismatch.`);
if(typeof connectCentralHost!=='function')throw Error(`SDK ${metadata.version} is missing the connectCentralHost browser export.`);
console.log(`Installed central SDK ${metadata.version} and pinned local contract verified.`);
