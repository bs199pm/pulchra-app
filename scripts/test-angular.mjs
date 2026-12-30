import {createPostVideo} from './post-video-fixture.mjs';
import {spawn} from 'node:child_process';
import {existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync} from 'node:fs';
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
// The live acceptance harness supplies a browser and disposable host fixtures.
// Keep those specs out of unfiltered unit runs, but allow explicit selections.
const fullSuite = !forwarded.some(arg => arg === '--include' || arg.startsWith('--include='));
if (fullSuite) forwarded.push('--exclude=src/acceptance/**');
if (!forwarded.some((argument) => argument.startsWith('--watch'))) {
  forwarded.push('--watch=false');
}

// Layout, canvas, overlays and pointer events require a real browser.
// Host session tests need fresh pages without pre-existing account watchers.
const browserSpecs = [
  'src/**/central-account-lifecycle.spec.ts',
  'src/**/channel-capture.directive.spec.ts',
  'src/**/community-insights.component.spec.ts',
  'src/**/discord-message-format.component.spec.ts',
  'src/**/gradient-editor.component.spec.ts',
  'src/**/header-upload.spec.ts',
  'src/**/insights-chart.component.spec.ts',
  'src/**/member-role-dialog.spec.ts',
  'src/**/my-feed.component.spec.ts',
  'src/**/post-feed.spec.ts',
  'src/**/post-poster.spec.ts',
  'src/**/profile-posts.spec.ts',
  'src/**/profile-transition.spec.ts',
  'src/**/progressive-video.spec.ts',
  'src/**/security-settings.component.spec.ts',
  'src/**/seek-live.spec.ts',
  'src/**/send-message.component.spec.ts',
  'src/**/send-message.spec.ts',
  'src/**/sidebar-unread.spec.ts',
  'src/**/standard-library-events.spec.ts',
  'src/**/user-display-presence.spec.ts',
  'src/**/user-display.component.spec.ts',
  'src/**/user-profile.spec.ts',
  'src/**/user-settings.spec.ts',
  'src/**/user.service.spec.ts',
];

async function run(args) {
  const browser = args.some(arg => arg.startsWith('--browsers') || arg.includes('angular-browser.config.mjs'));
  const needsClip = browser && args.some(arg => arg.endsWith('/profile-posts.spec.ts'));
  if (!needsClip || process.env.VITE_POST_VIDEO) return runTests(args);

  const parent = path.join(projectRoot, 'test-results');
  mkdirSync(parent, {recursive: true});
  const directory = mkdtempSync(path.join(parent, 'post-video-'));
  try {
    const clip = path.join(directory, 'clip.mp4');
    createPostVideo(clip);
    return await runTests(args, {VITE_POST_VIDEO: clip});
  } finally {
    rmSync(directory, {recursive: true, force: true, maxRetries: 3});
  }
}

async function runTests(args, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [cli, 'test', ...args], {
      cwd: projectRoot,
      env: {...process.env, ...env, CI: 'true'},
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let completed = false;
    const timeout = setTimeout(() => {
      if (!completed) {
        process.stderr.write('\nAngular test wrapper timed out; terminating the lingering runner.\n');
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 2_000).unref();
      }
    }, ['baseline','mixed'].includes(process.env.MORSBOT_PING_ENDURANCE) ? 3700000 : fullSuite ? 600_000 : env?.VITE_POST_VIDEO ? 240_000 : process.env.PULCHRA_FE_VOICE_HISTORY === '1' ? 300_000 : (process.env.PULCHRA_FE_MANAGEMENT_UNLOCK === '1' || process.env.PULCHRA_FE_REPORT_APPEAL === '1' || process.env.MORSBOT_MUSIC_RENDERED === '1') ? 240_000 : ((process.env.PULCHRA_FE_POSTS === '1' && process.env.PULCHRA_FE_PROFILE_CONTROLS === '1') || process.env.PULCHRA_FE_MESSAGES_ROUTE === '1' || process.env.PULCHRA_FE_HISTORY_PAGES === '1' || (process.env.PULCHRA_FE_ATTACHMENT_LARGE === '1' || process.env.PULCHRA_FE_LARGE_IMAGE === '1')) ? 180_000 : 120_000);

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
      resolve(code ?? 1);
    });
  });
}

const batch = forwarded.find(arg => arg.startsWith('--release-batch='));
if (batch) {
  const match = /^--release-batch=(browser|unit)-(\d+)-of-(\d+)$/.exec(batch);
  if (!match) throw Error('Invalid Angular release batch');
  const browser = match[1] === 'browser';
  // Release workers share Windows with packaging and other test processes.
  // Avoid running a separate jsdom application on every available core.
  if (!browser && process.platform === 'win32') process.env.VITEST_MAX_WORKERS ??= '3';
  const selected = globSync('src/**/*.spec.ts', {cwd: projectRoot, withFileTypes: true})
    .filter(entry => entry.isFile())
    .map(entry => path.relative(projectRoot, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .filter(file => !file.startsWith('src/acceptance/') && browserSpecs.some(pattern => path.matchesGlob(file, pattern)) === browser)
    .sort();
  // Keep the generated video fixture on the local Windows worker.
  const video = selected.findIndex(file => file.endsWith('/profile-posts.spec.ts'));
  if (video >= 0) selected.unshift(...selected.splice(video, 1));
  const files = selected.filter((_, i) => i % Number(match[3]) === Number(match[2]) - 1);
  if (!files.length) throw Error('Empty Angular release batch');
  const report = 'test-results/' + batch.split('=')[1] + '.json';
  rmSync(path.join(projectRoot, report), {force:true});
  process.exitCode = await run(['--watch=false','--reporters=default','--reporters=json','--output-file='+report,
    browser ? '--runner-config=scripts/angular-browser.config.mjs' : '--runner-config=scripts/angular-unit.config.mjs',
    ...files.map(file => '--include='+file)]);
  if (!process.exitCode) {
    const results = JSON.parse(readFileSync(path.join(projectRoot, report), 'utf8'));
    const actual = results.testResults.map(test => path.relative(projectRoot, test.name).replaceAll('\\', '/'));
    if (!results.success || !isDeepStrictEqual(actual.sort(), files.sort()))
      throw Error('Angular release batch failed or ran a different set of files than requested');
    console.log('Angular passed ' + results.numPassedTests + ' tests in ' + files.length + ' files');
  }
} else if (fullSuite && !forwarded.some(arg => /^--(?:runner-config|browsers)(?:=|$)/.test(arg))) {
  const unit = await run([...forwarded, ...browserSpecs.map(file => '--exclude=' + file)]);
  // Keep separate reports when a caller requests file output.
  const browserArgs = forwarded.map((arg, index) =>
    arg.startsWith('--output-file=') || forwarded[index - 1] === '--output-file'
      ? arg.replace(/(\.[^./\\]+)?$/, '.browser$1') : arg);
  const browser = await run([...browserArgs, '--runner-config=scripts/angular-browser.config.mjs',
    ...browserSpecs.map(file => '--include=' + file)]);
  process.exitCode = unit || browser;
} else {
  process.exitCode = await run(forwarded);
}
