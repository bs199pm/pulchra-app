import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';

test('frontend actions use themed confirmations, never native alert/confirm/prompt',()=>{
  const failures=[];
  function walk(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(dir+'/'+e.name):[dir+'/'+e.name]);}
  for(const file of walk('src').filter(f=>f.endsWith('.ts')&&!f.endsWith('.spec.ts'))){
    const ast=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
    function visit(node){
      if(ts.isCallExpression(node)){
        const e=node.expression;
        const name=ts.isIdentifier(e)?e.text:ts.isPropertyAccessExpression(e)?e.name.text:
          ts.isElementAccessExpression(e)&&ts.isStringLiteral(e.argumentExpression)?e.argumentExpression.text:null;
        const global=ts.isIdentifier(e)||((ts.isPropertyAccessExpression(e)||ts.isElementAccessExpression(e))&&['window','globalThis','self'].includes(e.expression.getText(ast)));
        if(global&&['alert','confirm','prompt'].includes(name))failures.push(`${file}:${ast.getLineAndCharacterOfPosition(node.pos).line+1}`);
      }
      ts.forEachChild(node,visit);
    }
    visit(ast);
  }
  assert.deepEqual(failures,[],'Use ConfirmationService and the shared themed dialogs.');
});
