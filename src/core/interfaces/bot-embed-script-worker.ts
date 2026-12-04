import {reportError} from '@core/services/report-error';
import {createEmbedScriptEngine, loadEmbedScriptEngine} from './bot-embed-script-engine';

// Only this trusted bundle runs as browser JavaScript. CSP on the worker response
// denies network, imported scripts and subworkers. The single-file engine never
// fetches Wasm or exposes the worker global to guest code.
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(value: unknown): void;
  close(): void;
};
let engine: Awaited<ReturnType<typeof createEmbedScriptEngine>> | undefined;
let module: Awaited<ReturnType<typeof loadEmbedScriptEngine>> | undefined;
// Compile only trusted bundled code before accepting any bot source.
void loadEmbedScriptEngine().then(value => {
  module = value; scope.postMessage({sequence: 0, loaded: true});
}).catch((caughtError) => {reportError(caughtError,'bot-embed-script-worker.ts:14');scope.postMessage({sequence: 0, error: true, stage: 'startup'}); scope.close();});
let started = false, sequence = 0, busy = false;
scope.onmessage = async ({data}: MessageEvent<unknown>) => {
  try {
    if (!data || typeof data !== 'object' || busy) throw new Error();
    const request = data as Record<string, unknown>;
    if (!Number.isSafeInteger(request['sequence']) || request['sequence'] !== ++sequence) throw new Error();
    busy = true;
    if (!started) {
      if (Object.keys(request).sort().join(',') !== 'sequence,source' || typeof request['source'] !== 'string') throw new Error();
      started = true;
      if (!module) throw new Error('Engine not ready.');
      engine = createEmbedScriptEngine(request['source'], module);
      scope.postMessage({sequence, ready: true});
    } else {
      if (!engine || Object.keys(request).sort().join(',') !== 'event,sequence' || typeof request['event'] !== 'string') throw new Error();
      scope.postMessage({sequence, result: engine.run(request['event'])});
    }
    busy = false;
  } catch (error) {reportError(error,'bot-embed-script-worker.ts:35');
    // Guest exceptions are replaced by the engine's fixed error messages.
    // Bounded wrapper diagnostics help distinguish CSP/startup from execution
    // failures without sending guest values or source into application logs.
    scope.postMessage({sequence, error: true, stage: engine ? 'event' : 'startup',
      reason: error instanceof Error ? error.message.slice(0, 160) : 'Sandbox failure.'});
    // Do not run potentially expensive finalizers after a malicious fault.
    scope.close();
  }
};
