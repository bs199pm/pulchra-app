import {reportError} from '@core/services/report-error';
import type {EmbedCanvasPointer} from './bot-embed-canvas-pointer';
import type {BotEmbedNode} from './bot-embed';
import {embedNodeInert} from './bot-embed';
import {createEmbedAnimationWaits, type EmbedAnimationNotice} from './bot-embed-animations';
import {applyScriptResult, continuesCanvasScript} from './bot-embed-script';
import {createEmbedScriptRunner} from './bot-embed-script-runner';

export type EmbedScriptFailure = 'startup' | 'policy' | 'load' | 'timeout' | 'initialization' | 'execution' | 'update' | 'callback' | 'render' | 'input';
const startupFailures: Record<string, EmbedScriptFailure> = {
  'Sandbox policy unavailable.': 'policy', 'Worker failed to load.': 'load',
  'Worker startup timed out.': 'timeout', 'Sandbox initialization timed out.': 'timeout',
  'Script startup failed.': 'initialization',
  'Script initialization timed out.': 'initialization',
};
export function createEmbedScriptController(host: HTMLElement, initial: BotEmbedNode, options: {
  tree(): BotEmbedNode | undefined;
  values(): Record<string, string | number | boolean>;
  isVisible?(node: BotEmbedNode): boolean;
  element?(id: string): Element | undefined;
  apply(tree: BotEmbedNode): void;
  error(reason: EmbedScriptFailure): void;
}) {
  let runner: ReturnType<typeof createEmbedScriptRunner> | undefined;
  let dead = false, visible = false, fault = false, generation = 0, draining = false;
  type Pending = {revision?: string; pointer?: EmbedCanvasPointer; id: string | null; type: string; values: Record<string, string | number | boolean>; submit?: (optimistic?: BotEmbedNode) => void; notice?: EmbedAnimationNotice};
  let queue: Pending[] = [];
  let animations: ReturnType<typeof createEmbedAnimationWaits> | undefined;
  const stop = () => {++generation; animations?.dispose(); animations = undefined; runner?.dispose(); runner = undefined; queue = []; draining = false;};
  const fail = (reason: EmbedScriptFailure) => {fault = true; stop(); options.error(reason);};
  const drain = async () => {
    if (draining || !runner || dead) return;
    draining = true;
    const current = runner, stamp = generation;
    let stage: EmbedScriptFailure = 'startup';
    try {
      await current.ready;
      while (queue.length && runner === current && stamp === generation && !dead) {
        stage = 'execution';
        const pending = queue.shift()!;
        const before = options.tree();
        if (!before || before.script_authorized !== true || before.revision !== initial.revision && !continuesCanvasScript(initial, before)) {stop(); return;}
        if (pending.revision !== before.revision) continue;
        if (!pending.notice && pending.id) {
          const find = (node: BotEmbedNode): BotEmbedNode | undefined => node.id === pending.id ? node : node.children.map(find).find(Boolean);
          const tree = options.tree(), node = tree && find(tree);
          if (!node || options.isVisible?.(node) === false || embedNodeInert(tree, node)) continue;
        }
        const json = await current.run({id: pending.id, type: pending.type, values: pending.values, ...(pending.pointer ? {pointer:pending.pointer} : {}), ...pending.notice});
        const tree = options.tree();
        if (dead || stamp !== generation || !tree || tree.script_authorized !== true) return;
        // Discard old-revision work and its callback authority, while retaining
        // the interpreter's stroke state for input on the new signed frame.
        if (tree.revision !== before.revision) continue;
        stage = 'update';
        const result = applyScriptResult(tree, json);
        stage = 'callback';
        if (result.submit && !pending.submit) throw new Error('Script cannot submit without a user interaction.');
        stage = 'render';
        options.apply(result.tree);
        animations?.wait(result.waitAnimations);
        if (result.submit) pending.submit!(result.optimistic);
      }
    } catch (error) {reportError(error,'bot-embed-script-controller.ts:63');if (!dead && stamp === generation) {
      // Startup errors originate in the trusted runner; guest exceptions have
      // already been replaced with fixed messages by the worker boundary.
      if (stage === 'startup') console.warn('Bot embed sandbox startup failed:', error instanceof Error ? error.message.slice(0, 200) : 'Unknown startup failure');
      fail(stage === 'startup' && error instanceof Error ? startupFailures[error.message] ?? stage : stage);
    }}
    finally {if (stamp === generation) draining = false;}
  };
  const refresh = () => {
    if (dead || fault) return;
    if (!visible || document.hidden || !document.hasFocus() || options.tree()?.script_authorized !== true) {stop(); return;}
    if (runner) return;
    try {
      runner = createEmbedScriptRunner(initial.script!);
      const stamp = generation;
      animations = createEmbedAnimationWaits(host, id => options.element?.(id), notice => {
        if (dead || fault || stamp !== generation || !runner) return;
        try {
          if (queue.length >= 16) {fail('input'); return;}
          queue.push({revision: options.tree()?.revision, id: notice.id, type: notice.type, values: options.values(), notice});
          void drain();
        } catch (caughtError) {reportError(caughtError,'bot-embed-script-controller.ts:84');fail('input');}
      });
      queue.push({revision: options.tree()?.revision, id: null, type: 'mount', values: options.values()});
      void drain();
    } catch (caughtError) {reportError(caughtError,'bot-embed-script-controller.ts:88');fail('input');}
  };
  const observer = new IntersectionObserver(entries => {visible = entries.some(e => e.isIntersecting); refresh();});
  observer.observe(host);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  window.addEventListener('blur', stop);
  return {
    dispatch(node: BotEmbedNode, type: string, trusted: boolean, submit?: (optimistic?: BotEmbedNode) => void, pointer?: EmbedCanvasPointer) {
      if (!node.id || !initial.script?.events[node.id]?.includes(type)) return false;
      if ((!trusted && type !== 'pointercancel') || dead || fault || !runner || !document.hasFocus() || options.isVisible?.(node) === false || embedNodeInert(options.tree(), node)) return true;
      try {
        const pending = {revision: options.tree()?.revision, id: node.id, type, values: options.values(), submit:trusted?submit:undefined, pointer};
        if ((type === 'input' || type === 'pointermove') && queue.at(-1)?.id === node.id && queue.at(-1)?.type === type) queue.pop();
        if (queue.length >= 16) {fail('input'); return true;}
        queue.push(pending); void drain();
      } catch (caughtError) {reportError(caughtError,'bot-embed-script-controller.ts:104');fail('input');}
      return true;
    },
    dispose() {
      dead = true; stop(); observer.disconnect();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh); window.removeEventListener('blur', stop);
    },
  };
}
