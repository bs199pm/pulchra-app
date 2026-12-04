import {reportError} from '@core/services/report-error';
import {newQuickJSWASMModuleFromVariant, newVariant, type QuickJSHandle} from 'quickjs-emscripten-core';
import ModuleLoader from '@jitl/quickjs-singlefile-browser-release-sync/emscripten-module';
import {QuickJSFFI} from '@jitl/quickjs-singlefile-browser-release-sync/ffi';

// No guest-to-host functions or host references are installed. Source and JSON
// are evaluated only by QuickJS, never by the browser's JavaScript engine.
export async function loadEmbedScriptEngine() {
  const memory = new WebAssembly.Memory({initial: 256, maximum: 1024});
  return newQuickJSWASMModuleFromVariant(newVariant({type: 'sync',
    importFFI: async () => QuickJSFFI, importModuleLoader: async () => ModuleLoader}, {wasmMemory: memory,
    emscriptenModule: {}}));
}
export function createEmbedScriptEngine(source: string, engine: Awaited<ReturnType<typeof loadEmbedScriptEngine>>) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > 16384) throw new Error('Script size limit.');
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(16 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  // Cold Wasm compilation/context creation has a separate bounded startup
  // allowance. Every subsequent guest event is independently bounded.
  let deadline = performance.now() + 100, stopped = false;
  runtime.setInterruptHandler(() => stopped || performance.now() > deadline);
  const vm = runtime.newContext();
  let handler: QuickJSHandle | undefined, encode: QuickJSHandle | undefined, decode: QuickJSHandle | undefined;
  const take = (result: ReturnType<typeof vm.evalCode>) => {
    if (result.error) {result.error.dispose(); throw new Error('Script execution failed or exceeded its limit.');}
    return result.value;
  };
  const dispose = () => {
    stopped = true;
    handler?.dispose(); encode?.dispose(); decode?.dispose(); vm.dispose(); runtime.dispose();
  };
  try {
    // Capture intrinsics before guest source can change them. Serialization and
    // hostile getters run inside the interrupted guest, with a bounded string
    // copied across the boundary. Promises are not scheduled by this API.
    encode = take(vm.evalCode(`(() => {const stringify=JSON.stringify; return value => {
      const text=stringify(value); if(typeof text!=="string" || text.length>8192) throw Error("Output limit"); return text;
    };})()`));
    decode = take(vm.evalCode('JSON.parse'));
    handler = take(vm.evalCode(`"use strict";(${source}\n)`, 'embed.js'));
    if (vm.typeof(handler) !== 'function') throw new Error('Script must be a function.');
  } catch (error) {reportError(error,'bot-embed-script-engine.ts:42');dispose(); throw error;}
  return {
    run(json: string): string {
      if (stopped || typeof json !== 'string' || new TextEncoder().encode(json).length > 8192) throw new Error('Input limit.');
      deadline = performance.now() + 50;
      const input = vm.newString(json);
      let event: QuickJSHandle | undefined, result: QuickJSHandle | undefined, output: QuickJSHandle | undefined;
      try {
        event = take(vm.callFunction(decode!, vm.undefined, input));
        result = take(vm.callFunction(handler!, vm.undefined, event));
        if (runtime.hasPendingJob()) throw new Error('Asynchronous scripts are unsupported.');
        output = take(vm.callFunction(encode!, vm.undefined, result));
        const text = vm.getString(output);
        if (new TextEncoder().encode(text).length > 8192 || performance.now() > deadline) throw new Error('Output or execution limit.');
        return text;
      } finally {output?.dispose(); result?.dispose(); event?.dispose(); input.dispose();}
    },
    dispose,
  };
}
