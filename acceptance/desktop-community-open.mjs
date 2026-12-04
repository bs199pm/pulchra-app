import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {cp, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {_electron as electron} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {currentBuild} from '../scripts/release-files.mjs';
import {debugRequest, debugResult} from '../desktop/debug-log.mjs';
import {launchBackground} from './background-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {populateModerateCommunity} from './moderate-community-fixture.mjs';

async function closeDesktop(app) {
  if (!app) return;
  const child = app.process();
  const deadline = new AbortController();
  try {
    const closed = await Promise.race([
      app.close().then(() => true, () => false),
      delay(5000, false, {signal: deadline.signal}),
    ]);
    // This child handle belongs to this test's launch, never a process lookup
    // by app name. Kill its tree only if graceful shutdown did not finish.
    if (!closed && child.exitCode === null && child.signalCode === null) {
      await promisify(execFile)('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    }
  } finally { deadline.abort(); }
}

test('desktop opens a moderate existing community within five seconds after sign-in', {timeout: 3600000}, async t => {
  // Opt-in reuse avoids reseeding 49 real admissions for each startup diagnosis.
  // This directory contains only generated test credentials and stays git-ignored.
  const retained = process.env.PULCHRA_STARTUP_KEEP === '1' || !!process.env.PULCHRA_STARTUP_REUSE;
  await mkdir('.acceptance-data', {recursive: true});
  const root = process.env.PULCHRA_STARTUP_REUSE
    ? path.resolve(process.env.PULCHRA_STARTUP_REUSE)
    : retained ? await mkdtemp(path.resolve('.acceptance-data/desktop-community-open-'))
      : await testDirectory(t, 'desktop-community-open-');
  assert.equal(path.dirname(root), path.resolve('.acceptance-data'));
  const saved = process.env.PULCHRA_STARTUP_REUSE
    ? JSON.parse(await readFile(path.join(root, 'startup-fixture.json'), 'utf8')) : null;
  const credentialService = saved?.credentialService ?? `pulchra-account-acceptance-${randomUUID()}`;
  const dataRoot = path.join(root, 'account');
  const built = await currentBuild(process.cwd());
  assert.ok(built, 'A packaged desktop is required');
  const desktopSource = process.env.PULCHRA_STARTUP_DESKTOP
    ? path.resolve(process.env.PULCHRA_STARTUP_DESKTOP) : path.join(built.directory, 'win-unpacked');
  let executablePath = path.join(desktopSource, 'Pulchra Desktop.exe');
  const binary = process.env.PULCHRA_STARTUP_HOST;
  const passphrase = saved?.passphrase ?? `Acceptance!7${randomBytes(24).toString('hex')}`;
  let host, background, desktop, page;
  const requests = [], starts = new WeakMap();
  const runId = Date.now();
  const reportPath = `test-results/desktop-community-open-${runId}.json`;
  const profileDirectory = path.resolve(`test-results/startup-profiles-${runId}`);
  const trials = [];
  let readyMs, loginStarted, renderer;
  onCleanup(t, async attempt => {
    await attempt(async () => {
      if (page && !page.isClosed()) {
        renderer = await page.evaluate(() => ({...window.startupTrace, body: document.body.innerText.slice(0, 12000)}));
        await page.screenshot({path: `test-results/desktop-community-open-${runId}.png`});
      }
    });
    await attempt(async () => {
      await mkdir('test-results', {recursive: true});
      await writeFile(reportPath, JSON.stringify({version: built.manifest.version, desktopSource, profileDirectory, trials, readyMs, requests, renderer}, null, 2));
    });
    await attempt(() => closeDesktop(desktop));
    await attempt(() => closeDesktop(background));
    await attempt(() => host?.stop());
    if (!retained) await attempt(() => cleanupCredentials(credentialService));
  });
  if (binary) {
    const desktopRoot = path.join(root, 'desktop');
    await cp(desktopSource, desktopRoot, {recursive: true});
    await cp(path.resolve(binary), path.join(desktopRoot, 'resources', 'host', 'pulchra-host.exe'));
    executablePath = path.join(desktopRoot, 'Pulchra Desktop.exe');
  }
  if (!saved?.ready) {
  if (retained) {
    await writeFile(path.join(root, 'startup-fixture.json'), JSON.stringify({credentialService, passphrase, ready: false}));
    console.log(`Retained diagnostic fixture: ${root}`);
  }
  host = await startAccountHost({consent: true}, {dataRoot, credentialService, listenerPort: 58845, binary, signal: t.signal});
  if (saved) await host.request('account.authenticate', {username: 'StartupAcceptance', passphrase, mfa_code: null});
  else {
    await host.request('account.enroll', {username: 'StartupAcceptance', passphrase, enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    await host.request('community.create', {display_name: 'Startup community'});
  }
  try { await populateModerateCommunity(t, host, root, binary); }
  catch (error) { console.error(`Fixture failed before timing: ${error.stack}`); throw error; }
  if (retained) await writeFile(path.join(root, 'startup-fixture.json'), JSON.stringify({credentialService, passphrase, ready: true}));
  await host.stop(); host = undefined;
  }
  if (retained) console.log(`Reusable startup fixture: ${root}`);
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT: dataRoot,
    PULCHRA_DESKTOP_CREDENTIAL_SERVICE: credentialService, PULCHRA_DESKTOP_LISTENER_PORT: '58845',
    PULCHRA_PROFILE_DIR: profileDirectory};
  delete env.ELECTRON_RUN_AS_NODE;
  for (let trial = 1; trial <= Number(process.env.PULCHRA_STARTUP_TRIALS ?? 5); trial++) {
  requests.length = 0;
  background = await launchBackground({executablePath, env, readyTimeoutMs: 90000});
  desktop = await electron.launch({executablePath, env});
  page = await desktop.firstWindow();
  page.setDefaultTimeout(20000);
  page.on('request', request => starts.set(request, performance.now()));
  page.on('requestfinished', async request => {
    const pathname = new URL(request.url()).pathname;
    const body = pathname === '/api/invoke' ? request.postDataJSON() : null;
    const entry = {...(body ? debugRequest(body.command, body.request) : {path: pathname}), startedMs: starts.get(request) - loginStarted, durationMs: performance.now() - starts.get(request)};
    requests.push(entry);
    if (body) {
      try {
        const response = await request.response();
        entry.status = response.status();
        const value = await response.json();
        entry.result = debugResult(value.value ?? value.result ?? value.error ?? value);
      } catch { /* A closing test can interrupt diagnostic body reads. */ }
    }
  });
  await page.getByLabel('Username', {exact: true}).fill('StartupAcceptance');
  await page.getByLabel('Password', {exact: true}).fill(passphrase);
  await page.evaluate(() => {
    window.startupTrace = {started: performance.now(), changes: [], tasks: []};
    const record = () => {
      const loading = document.body.innerText.includes('Reading the local protocol view.');
      const composer = !!document.querySelector('[aria-label="New message text"]');
      const state = `${location.pathname}:${loading}:${composer}:${document.visibilityState}`;
      if (window.startupTrace.changes.at(-1)?.state !== state)
        window.startupTrace.changes.push({ms: performance.now() - window.startupTrace.started, state});
    };
    new MutationObserver(record).observe(document.body, {subtree: true, childList: true});
    new PerformanceObserver(list => window.startupTrace.tasks.push(...list.getEntries().map(e => ({start: e.startTime - window.startupTrace.started, duration: e.duration})))).observe({type: 'longtask'});
    record();
  });
  const started = performance.now();
  loginStarted = started;
  await page.getByRole('button', {name: 'Login', exact: true}).click();
  await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
  await page.locator('user-message').filter({hasText: 'Persisted startup message'}).first().waitFor();
  await page.getByRole('textbox', {name: 'New message text', exact: true}).fill('Startup readiness check');
  assert.equal(await page.getByRole('button', {name: 'Send message', exact: true}).isEnabled(), true);
  readyMs = Math.round(performance.now() - started);
  renderer = await page.evaluate(() => window.startupTrace);
  trials.push({trial, readyMs, requests: [...requests], renderer});
  t.diagnostic(`Packaged desktop ${built.manifest.version}, trial ${trial}: sign-in to composer ${readyMs} ms`);
  assert.ok(readyMs < 5000, `Sign-in to composer took ${readyMs} ms`);
  await closeDesktop(desktop); desktop = undefined;
  await closeDesktop(background); background = undefined;
  }
});
