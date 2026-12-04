import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {communityOperations, controlOperations} from '../acceptance/fixtures/legacy-http/sdk-dispatch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const inventory = new Map();
function walk(directory) {
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {walk(file); continue;}
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) continue;
    const text = readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (!ts.isCallExpression(node) || !node.arguments[0] || !ts.isStringLiteral(node.arguments[0]) ||
          !/(?:invoke|call|standardLibraryRequest)$/.test(node.expression.getText(source))) {
        ts.forEachChild(node, visit); return;
      }
      const command = node.arguments[0].text;
      if (!command.includes('.')) {ts.forEachChild(node, visit); return;}
      const row = inventory.get(command) ?? {command,
        status: communityOperations.has(command) || controlOperations.has(command) ? 'exposed_requires_live_acceptance' : 'integration_missing', references: []};
      const reference = path.relative(root, file).replaceAll('\\', '/');
      if (!row.references.includes(reference)) row.references.push(reference);
      inventory.set(command, row);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
walk(path.join(root, 'src'));
const rows = [...inventory.values()].sort((a, b) => a.command.localeCompare(b.command));
console.log(JSON.stringify(rows, null, 2));
console.error(`${rows.filter(row => row.status.startsWith('exposed')).length} SDK operations exposed; ${rows.filter(row => row.status === 'integration_missing').length} missing.`);
