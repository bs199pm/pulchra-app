import {app} from 'electron';
import {installation} from './installation.mjs';
import path from 'node:path';
const background=process.argv.includes('--background-host');
installation.step('Starting Pulchra',{packaged:app.isPackaged,background,afterSetup:process.argv.includes('--apply-setup'),
  translated:app.runningUnderARM64Translation,fromDiskImage:process.execPath.startsWith('/Volumes/'),
  translocated:process.execPath.includes('/AppTranslocation/')});
process.on('uncaughtExceptionMonitor',error=>installation.failure(error,'Uncaught desktop exception'));
try {
  const {installationPaths,firstLaunch,packageManaged}=await import('./setup/install.mjs');
  const {exists}=await import('./setup/browser.mjs');

  const unix=app.isPackaged && ['linux','darwin'].includes(process.platform);
  const paths=unix?installationPaths():null;
  if(unix){
    process.env.PULCHRA_V2_BROWSER_DIRECTORY??=path.join(path.dirname(paths.state),'browser');
    process.env.PULCHRA_V2_BROWSER_HTTP_PORT??='0';
  }
  if(unix && (firstLaunch(paths,process.argv) ||
    (!process.argv.includes('--portable') && !process.argv.includes('--background-host') && await packageManaged(paths) && !await exists(paths.state)))){
    installation.step('Opening setup');
    if(!app.requestSingleInstanceLock()){
      installation.report('Pulchra Desktop Setup',Error('Quit the running Pulchra Desktop instance, then open setup again.'));app.quit();
    }else{
      void app.whenReady().then(async()=>{
        const {openSetup}=await import('./setup/window.mjs');
        await openSetup();
      }).catch(error=>{installation.report('Could not open Pulchra setup',error);app.exit(1);});
    }
  }else await import('./main.mjs');
}catch(error){
  installation.report('Pulchra could not start',error,{silent:background});
  app.exit(1);
}
