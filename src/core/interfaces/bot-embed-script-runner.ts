import {reportError} from '@core/services/report-error';
import type {BotEmbedScript} from './bot-embed-script';
import type {} from './desktop';

let active = 0;
let windowStart = 0, globalEvents = 0;

/** One independent worker per active card, with no global message listener. */
export function createEmbedScriptRunner(script: BotEmbedScript) {
  if (active >= 4) throw new Error('Too many active scripted cards.');
  ++active;
  let worker: Worker | undefined, dead = false, sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectPending: ((reason: Error) => void) | undefined;
  let cardStart = performance.now(), events = 0;
  const dispose = (reason = new Error('Script stopped.')) => {
    if (dead) return;
    dead = true; --active; worker?.terminate(); clearTimeout(timer);
    rejectPending?.(reason); rejectPending = undefined;
  };
  const exchange = (request: Record<string, unknown> | undefined, ms: number) => new Promise<Record<string, unknown>>((resolve, reject) => {
    if (dead || !worker || rejectPending) {reject(new Error('Script unavailable.')); return;}
    const expected = request ? ++sequence : 0;
    rejectPending = reject;
    const finish = () => {clearTimeout(timer); rejectPending = undefined;};
    worker.onmessage = ({data}: MessageEvent<unknown>) => {
      if (dead) return;
      if (!data || typeof data !== 'object' || (data as Record<string, unknown>)['sequence'] !== expected) {dispose(); return;}
      const reply = data as Record<string, unknown>;
      if (reply['error']) {dispose(new Error(reply['stage'] === 'startup' ? 'Script startup failed.' : 'Script event failed.')); return;}
      finish(); resolve(reply);
    };
    worker.onerror = () => dispose(new Error('Worker failed to load.'));
    worker.onmessageerror = () => dispose();
    timer = setTimeout(() => dispose(new Error(!request ? 'Worker startup timed out.' : request['source'] !== undefined ? 'Script initialization timed out.' : 'Worker event timed out.')), ms);
    if (request) worker.postMessage({...request, sequence: expected});
  });
  const ready = (async () => {
    // Only the packaged desktop asset handler supplies this worker and its CSP.
    // Development/remote origins fail closed. Do not fetch the entire worker
    // separately: that duplicate request contends with native replication.
    // Source is sent only after trusted engine loading. Guest initialization
    // has its own 500 ms hard watchdog and 100 ms interpreter deadline.
    const started = performance.now();
    const url = new URL('/bot-embed-sandbox/worker.js', location.href);
    if (window.pulchraDesktop?.sandboxOrigin !== 'pulchra-ui://app' || url.href !== 'pulchra-ui://app/bot-embed-sandbox/worker.js') throw new Error('Sandbox policy unavailable.');
    worker = new Worker(url, {name: 'pulchra-embed'});
    const boot = await exchange(undefined, 5000);
    if (boot['loaded'] !== true) throw new Error('Sandbox initialization failed.');
    const loaded = performance.now();
    const reply = await exchange({source: script.source}, 500);
    if (reply['ready'] !== true) throw new Error('Sandbox initialization failed.');
    // Keep one bounded, value-free diagnostic for startup profiling.
    performance.clearMeasures?.('pulchra.embed.script.startup');
    performance.measure?.('pulchra.embed.script.startup', {start: started, end: performance.now(), detail: {asset_ms: loaded - started, initialization_ms: performance.now() - loaded}});
  })().catch(error => {reportError(error,'bot-embed-script-runner.ts:37');dispose(); throw error;});
  // A disposed offscreen card can cancel initialization before its next event.
  void ready.catch((caughtError) => {reportError(caughtError,'bot-embed-script-runner.ts:57');});
  return {
    ready,
    async run(event: {type: string; id: string | null; values: Record<string, string | number | boolean>}) {
      await ready;
      const now = performance.now();
      if (now - windowStart >= 1000) {windowStart = now; globalEvents = 0;}
      if (now - cardStart >= 1000) {cardStart = now; events = 0;}
      if (++globalEvents > 120 || ++events > 30) {dispose(); throw new Error('Script event limit.');}
      const json = JSON.stringify(event);
      if (new TextEncoder().encode(json).length > 8192) {dispose(); throw new Error('Script input limit.');}
      const reply = await exchange({event: json}, 250);
      if (typeof reply['result'] !== 'string' || reply['result'].length > 8192) {dispose(); throw new Error('Invalid script output.');}
      return reply['result'];
    },
    dispose,
  };
}
