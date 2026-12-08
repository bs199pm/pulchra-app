// Validate the installed central SDK; do not regenerate obsolete protocol contracts.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {connectCentralHost} from '@pulchra/standard-library/browser';
const entry=new URL(import.meta.resolve('@pulchra/standard-library/browser'));
const metadata=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',entry),'utf8'));
const source=await readFile(new URL('central.mjs',entry));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
if(metadata.version!==lock.packages['node_modules/@pulchra/standard-library'].version || metadata.hostLocalContractSha256!=='d27b2f1339bc1059206da396e4e9dda2c733d982acf3489c3455c29e631b061c'
 || createHash('sha256').update(source).digest('hex')!=='5e7336541bb014591d48879ca2780851fb6b4e34418c5fe0a226534705a3b9b3'
 || typeof connectCentralHost!=='function')throw Error('Frontend SDK differs from its qualified central dependency.');
console.log(`Installed central SDK ${metadata.version} and pinned local contract verified.`);
