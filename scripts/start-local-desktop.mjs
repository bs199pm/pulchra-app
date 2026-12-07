import {spawn} from 'node:child_process';
import {stat, readdir, mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const work = fileURLToPath(new URL('../.package-work/', import.meta.url));
const versions = (await readdir(work)).filter(name => /^output-\d+\.\d+\.\d+$/.test(name))
  .sort((a,b) => b.localeCompare(a, 'en', {numeric:true}));
let executable;
let newest=0;
for (const folder of [...versions, 'output']) {
  const candidate = path.join(work, folder, 'win-unpacked', 'Pulchra Desktop.exe');
  try { const built=(await stat(path.join(path.dirname(candidate),'resources','app.asar'))).mtimeMs; await stat(candidate); if(built>newest){executable=candidate;newest=built;} }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
if (!executable) throw Error('No unpacked desktop build found in .package-work.');
const profile = path.join(process.env.LOCALAPPDATA, 'Pulchra Desktop Dev', path.basename(path.dirname(path.dirname(executable))));
await mkdir(profile,{recursive:true});
const portFile=path.join(profile,'host-port');
let port;
try {port=Number(await readFile(portFile,'utf8'));}
catch(error){
  if(error.code!=='ENOENT')throw error;
  // Existing host configurations and bootstrap records already pin their port.
  const previous=await stat(path.join(profile,'central-v2')).catch(error=>{
    if(error.code!=='ENOENT')throw error;
  });
  port=14318;
  if(!previous){
    const listener=createServer();
    await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve));
    port=listener.address().port;
    await new Promise((resolve,reject)=>listener.close(error=>error?reject(error):resolve()));
  }
  try {await writeFile(portFile,String(port),{flag:'wx'});}
  catch(error){if(error.code!=='EEXIST')throw error;port=Number(await readFile(portFile,'utf8'));}
}
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid development host port.');
const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT:path.join(profile,'central-v2'),
  PULCHRA_HOST_ORIGIN:'http://127.0.0.1:'+port, PULCHRA_V2_BROWSER_DIRECTORY:path.join(profile,'browser')};
for (const key of ['PULCHRA_V2_CONFIG','PULCHRA_SERVER_URL','PULCHRA_V2_BINARY','PULCHRA_V2_SHA256','ELECTRON_RUN_AS_NODE']) delete env[key];
const child = spawn(executable, ['--user-data-dir='+profile], {env, detached:true, stdio:'ignore'});
child.once('spawn', () => {console.log('Opened '+executable); child.unref();});
