import {fork,execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {readFile,stat,readdir,writeFile,mkdir} from 'node:fs/promises';
import {generatedPath,versionPattern} from './release-files.mjs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);

const root=fileURLToPath(new URL('../',import.meta.url));
if(!process.argv.includes('--worker')) {
  const child=fork(fileURLToPath(import.meta.url),['--worker'],{cwd:root,stdio:'inherit',windowsHide:true,
    env:{...process.env,NG_CLI_ANALYTICS:'false'}});
  const timer=setTimeout(()=>{
    if(process.platform==='win32')execFile('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true},()=>{});
    else child.kill();
    console.error('Error: package:ui exceeded its five-minute bound.');process.exitCode=1;
  },300000);
  child.once('exit',code=>{clearTimeout(timer);process.exitCode=code??1;});
} else {
  try {
    await mkdir(await generatedPath(root,'.package-work'),{recursive:true});
    await generatedPath(root,'.package-work/ui');
    console.log('Loading Angular packaging tools.');
    const {workspaces,schema,logging}=require('@angular-devkit/core');
    const {NodeJsSyncHost}=require('@angular-devkit/core/node');
    const {Architect}=require('@angular-devkit/architect');
    const {WorkspaceNodeModulesArchitectHost}=require('@angular-devkit/architect/node');
    const {workspace}=await workspaces.readWorkspace(root,workspaces.createWorkspaceHost(new NodeJsSyncHost()));
    console.log('Scheduling packaged UI compilation.');
    const registry=new schema.CoreSchemaRegistry();registry.addPostTransform(schema.transforms.addUndefinedDefaults);
    const architect=new Architect(new WorkspaceNodeModulesArchitectHost(workspace,root),registry);
    const logger=new logging.Logger('package-ui');logger.subscribe(entry=>console.log(entry.message));
    const run=await architect.scheduleTarget({project:'desktop',target:'build',configuration:'production,desktop-release'},
      {outputPath:'.package-work/ui',watch:false,progress:false,deleteOutputPath:true,sourceMap:false}, {logger});
    console.log('Waiting for packaged UI output.');
    const result=await run.result;
    if(!result.success) throw new Error('UI compilation failed.');
    const output=path.join(root,'.package-work','ui','browser');
    const version=process.env.PULCHRA_PACKAGE_VERSION??JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
    if(!versionPattern.test(version))throw Error('Invalid UI package version.');
    await writeFile(path.join(output,'app-version.json'),JSON.stringify({version})+'\n');
    const index=await readFile(path.join(output,'index.html'),'utf8');
    if(/\son[a-z]+\s*=/i.test(index))throw new Error('Packaged index contains a CSP-incompatible inline event handler.');
    if(!/<script[^>]+src="[^"]+\.js"/.test(index) || !/<link[^>]+href="[^"]+\.css"/.test(index)) throw new Error('Missing UI script/style entry points.');
    const manifest=[];
    async function walk(dir) {
      for(const entry of await readdir(dir,{withFileTypes:true})) {
        const file=path.join(dir,entry.name);
        if(entry.isDirectory())await walk(file);
        else {const bytes=await readFile(file);manifest.push({path:path.relative(output,file),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}
      }
    }
    await walk(output);
    if(!(await stat(path.join(output,'favicon.ico'))).size)throw new Error('Missing application icon.');
    await writeFile(path.join(root,'.package-work','ui-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
    console.log(`Verified fresh packaged UI: ${manifest.length} files.`);
    await Promise.race([run.stop(),new Promise(resolve=>setTimeout(resolve,1000))]);
    process.exit(0);
  } catch(error) {console.error(error);process.exit(1);}
}
