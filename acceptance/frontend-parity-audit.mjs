import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const root=fileURLToPath(new URL('../',import.meta.url));
const local=file=>path.relative(root,file).split(path.sep).join('/');
const config=ts.readConfigFile(path.join(root,'tsconfig.app.json'),ts.sys.readFile);
const options=ts.parseJsonConfigFileContent(config.config,ts.sys,root).options;
const baseline=JSON.parse(await readFile(path.join(root,'test-results/fe-ui-baseline.json'),'utf8')).files;
const resources={};
for(const [file,original] of Object.entries(baseline)){
  const bytes=await readFile(path.join(root,file)).catch(e=>{if(e.code!=='ENOENT')throw e;});
  resources[file]=!bytes?'removed':createHash('sha256').update(bytes).digest('hex')===original?'unchanged':'edited';
}

const entries=new Set([path.join(root,'src/main.ts')]);
const imports=new Set(),routes=[],unsupported=[];
for(const file of entries){
  const source=await readFile(file,'utf8');
  const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);
  const bridgeFields=new Set();
  function visit(node){
    if(ts.isPropertyDeclaration(node)&&node.initializer?.getText(ast).includes('inject(SDK_REQUEST)'))bridgeFields.add(node.name.getText(ast));
    if(ts.isPropertyAssignment(node)&&node.name.getText(ast)==='path'&&ts.isStringLiteral(node.initializer)&&file.endsWith('routes.ts'))
      routes.push({file:local(file),path:node.initializer.text});
    let target;
    if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&!node.isTypeOnly&&!node.importClause?.isTypeOnly)target=node.moduleSpecifier;
    if(ts.isCallExpression(node)){
      if(node.expression.kind===ts.SyntaxKind.ImportKeyword)target=node.arguments[0];
      const expr=node.expression.getText(ast);
      if(bridgeFields.has(expr.replace(/^this\./,''))||expr==='standardLibraryRequest'||expr==='this.call'&&file.endsWith('sdk-prototype-client.ts')||expr==='this.injector.get'&&node.arguments[0]?.getText(ast)==='SDK_REQUEST'){
        let parent=node.parent;
        while(parent&&!ts.isMethodDeclaration(parent))parent=parent.parent;
        unsupported.push({file:local(file),line:ast.getLineAndCharacterOfPosition(node.getStart()).line+1,caller:parent?.name?.getText(ast),operation:node.arguments[0]?.getText(ast).slice(0,100)});
      }
    }
    if(target&&ts.isStringLiteral(target)){
      const name=target.text;
      if(name.startsWith('@pulchra/standard-library'))imports.add(name);
      if(name.startsWith('.')||/^@(core|pages|shared)\//.test(name)){
        const resolved=ts.resolveModuleName(name,file,options,ts.sys).resolvedModule;
        if(resolved){
          let dep=resolved.resolvedFileName;
          if(name.endsWith('.mjs')&&dep.endsWith('.d.mts'))dep=dep.slice(0,-6)+'.mjs';
          if(local(dep).startsWith('src/')&&!dep.endsWith('.d.ts')&&!dep.endsWith('.d.mts'))entries.add(path.normalize(dep));
        }
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(ast);
}
const files=[...entries].map(local).sort();
assert.ok(routes.some(r=>r.path==='network')&&routes.some(r=>r.path==='reports/:reportId'),'router traversal incomplete');
assert.ok(files.includes('src/core/runtime/central-host.mjs'),'missing real SDK entry');
assert.ok(files.every(f=>!f.includes('/testing/')&&!f.includes('sdk-message-board-client')&&!f.includes('/legacy-runtime/')&&!f.endsWith('/community-storage-client.ts')&&!f.endsWith('/community-replication-client.ts')),'retired transport imported in production');
assert.ok([...imports].every(i=>['@pulchra/standard-library','@pulchra/standard-library/browser','@pulchra/standard-library/central'].includes(i)),'unreviewed SDK export');
const report={entry:'src/main.ts',limits:'Source imports including lazy routes and baseline resource hashes. Generic call sites require manual reachability review. Source coverage does not establish rendered behavior.',routes,installedSdkImports:[...imports].sort(),files,resources,unsupported};
await writeFile(path.join(root,'test-results/fe-p10-source-audit.json'),JSON.stringify(report,null,2)+'\n');
console.log(files.length+' frontend source files, '+routes.length+' route declarations, '+Object.keys(resources).length+' baseline resources, '+unsupported.length+' generic call sites');
