import {spawn} from 'node:child_process';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import path from 'node:path';
import ts from 'typescript';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(projectRoot, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');
const repositoryRoot = projectRoot;
const sourceRoot = path.join(projectRoot, 'src');
const requiredSourceDirectories = [
  'core/directives',
  'core/guards',
  'core/interfaces',
  'core/pipes',
  'core/providers',
  'core/services',
  'pages/login',
  'shared/components',
  'shared/layout',
];
for (const relativeDirectory of requiredSourceDirectories) {
  const directory = path.join(sourceRoot, ...relativeDirectory.split('/'));
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new Error(`Required Angular source directory is missing: src/${relativeDirectory}`);
  }
}
if (existsSync(path.join(sourceRoot, 'app'))) {
  throw new Error('Legacy Angular source directory src/app must not be recreated');
}
// Check the installed SDK binding instead of the superseded monorepo 0.2 snapshot.
process.argv.push('--check');
await import('./sdk-binding.mjs');
process.argv.pop();
function declarationName(node) { return node.text; }

function literalValue(node, source) {
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
    node = node.expression;
  }
  if (ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((element) => literalValue(element, source));
  if (ts.isObjectLiteralExpression(node)) {
    const value = {};
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) {
        throw new Error(`Fixture scenario contains non-literal property in ${source.fileName}`);
      }
      value[declarationName(property.name, source)] = literalValue(property.initializer, source);
    }
    return value;
  }
  throw new Error(`Fixture scenario contains non-literal ${ts.SyntaxKind[node.kind]} in ${source.fileName}`);
}

const authoritativeScenarios = JSON.parse(
  readFileSync(
    path.join(repositoryRoot, 'contracts', 'fixtures', 'scenarios.json'),
    'utf8',
  ),
);
const fixtureSource = readFileSync(
  path.join(projectRoot, 'src', 'core', 'services', 'fixture-client.ts'),
  'utf8',
);
const fixtureAst = ts.createSourceFile('src/core/services/fixture-client.ts', fixtureSource, ts.ScriptTarget.Latest, true);
const fixtureDeclaration = fixtureAst.statements
  .filter(ts.isVariableStatement)
  .flatMap((statement) => [...statement.declarationList.declarations])
  .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === 'FIXTURE_SCENARIOS');
if (!fixtureDeclaration?.initializer) throw new Error('Angular fixture presentation is missing FIXTURE_SCENARIOS');
const localScenarios = literalValue(fixtureDeclaration.initializer, fixtureAst);
if (!isDeepStrictEqual(localScenarios, authoritativeScenarios)) {
  throw new Error('Angular fixture scenarios differ structurally from the authoritative scenarios');
}

function productionSources(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return productionSources(entryPath);
    if (!/\.(ts|html)$/.test(entry.name) || entry.name.endsWith('.spec.ts')) return [];
    return [entryPath];
  });
}

function componentStyles(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return componentStyles(entryPath);
    if (!/\.(css|scss)$/.test(entry.name) || entryPath === path.join(sourceRoot, 'styles.scss')) {
      return [];
    }
    return [entryPath];
  });
}

const forbiddenProductionTokens = [
  ['innerHTML', /\binnerHTML\b/],
  ['bypassSecurityTrust', /\bbypassSecurityTrust\w*\b/],
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
];
for (const sourcePath of productionSources(path.join(projectRoot, 'src'))) {
  const source = readFileSync(sourcePath, 'utf8');
  for (const [label, pattern] of forbiddenProductionTokens) {
    if (pattern.test(source)) {
      throw new Error(`Forbidden production token ${label} found in ${path.relative(projectRoot, sourcePath)}`);
    }
  }
}

const componentColorLiteral =
  /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(|:\s*(?:black|white)(?:\s|;|,|!)/iu;
for (const sourcePath of [
  ...componentStyles(sourceRoot),
  ...componentStyles(path.join(projectRoot, 'libs', 'ui')),
]) {
  if (componentColorLiteral.test(readFileSync(sourcePath, 'utf8'))) {
    throw new Error(
      `Component stylesheet contains a color literal instead of a global theme token: ${path.relative(projectRoot, sourcePath)}`,
    );
  }
}

const forwarded = process.argv.slice(2).filter((argument) => argument !== '--watch=true');
if (!forwarded.some((argument) => argument.startsWith('--watch'))) {
  forwarded.push('--watch=false');
}

const child = spawn(process.execPath, [cli, 'test', ...forwarded], {
  cwd: projectRoot,
  env: {...process.env, CI: 'true'},
  stdio: ['ignore', 'pipe', 'pipe'],
});

let completed = false;
const timeout = setTimeout(() => {
  if (!completed) {
    process.stderr.write('\nAngular test wrapper timed out; terminating the lingering runner.\n');
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 2_000).unref();
  }
}, ['baseline','mixed'].includes(process.env.MORSBOT_PING_ENDURANCE) ? 3700000 : process.env.PULCHRA_FE_VOICE_HISTORY === '1' ? 300_000 : (process.env.PULCHRA_FE_MANAGEMENT_UNLOCK === '1' || process.env.PULCHRA_FE_REPORT_APPEAL === '1' || process.env.MORSBOT_MUSIC_RENDERED === '1') ? 240_000 : ((process.env.PULCHRA_FE_POSTS === '1' && process.env.PULCHRA_FE_PROFILE_CONTROLS === '1') || process.env.PULCHRA_FE_MESSAGES_ROUTE === '1' || process.env.PULCHRA_FE_HISTORY_PAGES === '1' || (process.env.PULCHRA_FE_ATTACHMENT_LARGE === '1' || process.env.PULCHRA_FE_LARGE_IMAGE === '1')) ? 180_000 : 120_000);

child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
child.on('error', (error) => {
  clearTimeout(timeout);
  process.stderr.write(`Unable to start Angular tests: ${error.message}\n`);
  process.exitCode = 1;
});
child.on('close', (code, signal) => {
  completed = true;
  clearTimeout(timeout);
  if (signal) {
    process.stderr.write(`Angular tests terminated by ${signal}.\n`);
  }
  process.exitCode = code ?? 1;
});
