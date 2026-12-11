// Validate the installed central SDK; do not regenerate obsolete protocol contracts.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {connectCentralHost} from '@pulchra/standard-library/browser';
const entry=new URL(import.meta.resolve('@pulchra/standard-library/browser'));
const metadata=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',entry),'utf8'));
const source=await readFile(new URL('central.mjs',entry));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
if(metadata.version!==lock.packages['node_modules/@pulchra/standard-library'].version || metadata.hostLocalContractSha256!=='d183233a95acd900de8fc69a9b5eebe4059a8228bd13e22d2850780f44fb44cd'
 || createHash('sha256').update(source).digest('hex')!=='33897755cc4026724f64f5744c1f935d22c9cfc683f7d9cf190208bcf2ee4254'
 || typeof connectCentralHost!=='function')throw Error('Frontend SDK differs from its qualified central dependency.');
console.log(`Installed central SDK ${metadata.version} and pinned local contract verified.`);
