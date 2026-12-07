// Validate the installed central SDK; do not regenerate obsolete protocol contracts.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {connectCentralHost} from '@pulchra/standard-library/browser';
const entry=new URL(import.meta.resolve('@pulchra/standard-library/browser'));
const metadata=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',entry),'utf8'));
const source=await readFile(new URL('central.mjs',entry));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
if(metadata.version!==lock.packages['node_modules/@pulchra/standard-library'].version || metadata.hostLocalContractSha256!=='32e0a1e3afd453d8dbd2f592221bdde7bdb86e551e8c77ebf465865b56078a13'
 || createHash('sha256').update(source).digest('hex')!=='8607ac4f8d49d12feabf6f527facfe1e8edefa7e032c0ec250ff6cea7ebd2fb0'
 || typeof connectCentralHost!=='function')throw Error('Frontend SDK differs from its qualified central dependency.');
console.log(`Installed central SDK ${metadata.version} and pinned local contract verified.`);
