import {app,dialog} from 'electron';
import path from 'node:path';
import {installationPaths,firstLaunch,packageManaged} from './setup/install.mjs';
import {exists} from './setup/browser.mjs';

const unix=app.isPackaged && ['linux','darwin'].includes(process.platform);
const paths=unix?installationPaths():null;
if(unix){
  process.env.PULCHRA_V2_BROWSER_DIRECTORY??=path.join(path.dirname(paths.state),'browser');
  process.env.PULCHRA_V2_BROWSER_TLS_PORT??='8443';
  process.env.PULCHRA_V2_BROWSER_HTTP_PORT??='0';
}
if(unix && (firstLaunch(paths,process.argv) ||
  (!process.argv.includes('--portable') && !process.argv.includes('--background-host') && await packageManaged(paths) && !await exists(paths.state)))){
  if(!app.requestSingleInstanceLock()){
    dialog.showErrorBox('Pulchra Desktop Setup','Quit the running Pulchra Desktop instance, then open setup again.');app.quit();
  }else{
    void app.whenReady().then(async()=>{
      const {openSetup}=await import('./setup/window.mjs');
      await openSetup();
    }).catch(error=>{dialog.showErrorBox('Could not open Pulchra setup',error.message);app.exit(1);});
  }
}else await import('./main.mjs');
