import {app,dialog,shell} from 'electron';
import {createInstallationLog} from './installation-log.mjs';

const attemptId=process.argv.find(value=>/^--setup-attempt=[a-f0-9]{32}$/.test(value))?.split('=')[1] ?? process.env.PULCHRA_SETUP_ATTEMPT;
delete process.env.PULCHRA_SETUP_ATTEMPT;
export const installation=createInstallationLog({attemptId,version:app.getVersion(),system:process.getSystemVersion(),dialog,shell});
app.on('will-quit',installation.quit);
app.on('child-process-gone',(_event,details)=>{
  if(!['clean-exit','normal-exit'].includes(details.reason))
    installation.failure(Object.assign(Error(details.reason),{exitCode:details.exitCode}),details.type+' process stopped');
});
