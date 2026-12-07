import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
console.log('Angular development server. For browser sign-in, open the host-served UI at https://pulchra.mors/.');
const angular=spawn(process.execPath,[path.join(root,'node_modules/@angular/cli/bin/ng.js'),'serve'],{
  cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,NG_CLI_ANALYTICS:'false'},
});
process.on('SIGINT',()=>angular.kill());
process.on('SIGTERM',()=>angular.kill());
angular.on('error',error=>{console.error(error);process.exitCode=1;});
angular.on('exit',code=>{process.exitCode=code??1;});
