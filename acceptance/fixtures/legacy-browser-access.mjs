import {readFile,writeFile,rename} from 'node:fs/promises';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';

const execute=promisify(execFile);
const browserOrigin=port=>'https://pulchra.mors'+(port===443?'':`:${port}`);
const availablePortError=error=>['EADDRINUSE','EACCES'].includes(error.code);
function listen(server,port) {
  return new Promise((resolve,reject)=>{
    const failed=error=>{server.off('listening',ready);reject(error);};
    const ready=()=>{server.off('error',failed);resolve();};
    server.once('error',failed);server.once('listening',ready);server.listen(port,'127.0.0.1');
  });
}
export async function listenBrowser(server,browser) {
  try {await listen(server,browser.port);} catch(error) {
    if(!availablePortError(error))throw error;
    // Port zero lets Windows allocate and reserve an available port atomically.
    await listen(server,0);
  }
  browser.port=server.address().port;browser.origin=browserOrigin(browser.port);
  const file=path.join(browser.directory,'port');
  await writeFile(file+'.tmp',String(browser.port));await rename(file+'.tmp',file);
}
export async function browserRedirect(browser,onUnavailable) {
  const server=createServer((request,response)=>{
    if(!['pulchra.mors','pulchra.mors:80'].includes(request.headers.host)){response.writeHead(403);response.end();return;}
    const url=new URL(request.url,browser.origin);
    response.writeHead(308,{Location:browser.origin+url.pathname+url.search});response.end();
  });
  try {await listen(server,80);return server;} catch(error) {
    server.close();
    if(!availablePortError(error))throw error;
    onUnavailable?.(error);
    return undefined;
  }
}
export async function browserAccess({script,isolated=false}) {
  const directory=process.env.PULCHRA_BROWSER_DIRECTORY ?? path.join(process.env.LOCALAPPDATA,'Pulchra','browser');
  if(isolated&&!process.env.PULCHRA_BROWSER_DIRECTORY)return undefined;
  const disabled=await readFile(path.join(directory,'disabled')).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(disabled)return undefined;
  // The installer provisions the address. Prepare only renews this user's
  // certificate; it never elevates or changes machine networking at startup.
  if(!isolated) await execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Action','Prepare'],{windowsHide:true,timeout:30000});
  const config=JSON.parse((await readFile(path.join(directory,'tls.json'),'utf8')).replace(/^\uFEFF/,''));
  if(config.hostname!=='pulchra.mors'||typeof config.password!=='string')throw new Error('Invalid browser certificate configuration.');
  const saved=await readFile(path.join(directory,'port'),'utf8').catch(error=>{if(error.code!=='ENOENT')throw error;return '443';});
  const port=Number(saved.trim());
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid saved browser port. Run the installer to repair browser access.');
  return {directory,port,origin:browserOrigin(port),tls:{pfx:await readFile(path.join(directory,'server.pfx')),passphrase:config.password,minVersion:'TLSv1.2'}};
}
