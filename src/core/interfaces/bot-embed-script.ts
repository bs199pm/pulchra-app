import {validateBotEmbed, validBotEmbedValue, type BotEmbedNode} from './bot-embed';
import {validateEmbedCanvas} from './bot-embed-canvas';
import {isEmbedSvg, validEmbedSvgAttribute} from './bot-embed-svg';
import type {EmbedAnimationWait} from './bot-embed-animations';

export interface BotEmbedScript {version: 1; source: string; events: Record<string, string[]>}

/** Frame/field/text responses must not interrupt an otherwise unchanged drawing. */
export function continuesCanvasScript(before: BotEmbedNode | undefined, after: BotEmbedNode): boolean {
  if (!before?.script || before.script_authorized !== true || after.script_authorized !== true
    || !Object.values(before.script.events).some(events => events.some(event => event.startsWith('pointer')))) return false;
  const contract = (node: BotEmbedNode): unknown => {
    const {text, revision, viewer_state, value_revision, canvas, field, children, ...rest} = node;
    return {...rest, canvas: canvas && {width: canvas.width, height: canvas.height},
      field: field && {...field, value: undefined}, children: children.map(contract)};
  };
  return JSON.stringify(contract(before)) === JSON.stringify(contract(after));
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (): never => {throw new Error('Unsupported embed script.');};
export function validateEmbedScript(value: unknown): BotEmbedScript {
  if (!record(value) || Object.keys(value).sort().join(',') !== 'events,source,version' || value['version'] !== 1
    || typeof value['source'] !== 'string' || !value['source'].trim() || value['source'].includes('\0')
    || new TextEncoder().encode(value['source']).length > 16384 || !record(value['events'])
    || Object.keys(value['events']).length > 64) return fail();
  for (const [id, events] of Object.entries(value['events'])) {
    if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(id) || ['__proto__', 'constructor', 'prototype'].includes(id)
      || !Array.isArray(events) || !events.length || events.length > 4 || new Set(events).size !== events.length
      || events.some(e => !['click', 'input', 'change', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel'].includes(e))) return fail();
  }
  return value as unknown as BotEmbedScript;
}
export function validateScriptTree(root: BotEmbedNode) {
  if (!root.script) return;
  if (!root.revision) return fail();
  const nodes = new Map<string, BotEmbedNode>();
  let count = 0;
  const visit = (n: BotEmbedNode) => {
    // Hiding a focused field can produce a browser-trusted blur event. A local
    // patch must not turn that automatic event into an unattended bot callback.
    if (++count > 512 || n.events?.['focus'] || n.events?.['blur']) fail();
    if (n.id) nodes.set(n.id, n); n.children.forEach(visit);
  };
  visit(root);
  for (const [id, events] of Object.entries(root.script.events)) {
    const node = nodes.get(id);
    if (!node || isEmbedSvg(node.tag) || events.some(e => e.startsWith('pointer') ? node.tag !== 'canvas'
      : node.tag === 'canvas' || e !== 'click' && !node.field)) fail();
  }
}

/** Local presentation only: no structural edits or authority fields. */
export function applyScriptResult(tree: BotEmbedNode, json: string): {tree: BotEmbedNode; submit: boolean; waitAnimations: EmbedAnimationWait[]; optimistic?: BotEmbedNode} {
  if (new TextEncoder().encode(json).length > 8192) return fail();
  const result: unknown = JSON.parse(json);
  const bounded = (v: unknown, depth = 0): void => {
    if (depth > 8) fail();
    if (v && typeof v === 'object') for (const [key, child] of Object.entries(v)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) fail(); bounded(child, depth + 1);
    }
  };
  bounded(result);
  if (!record(result) || Object.keys(result).some(k => !['patches', 'submit', 'waitAnimations', 'optimistic'].includes(k))
    || !Array.isArray(result['patches']) || result['patches'].length > 32
    || result['submit'] !== undefined && typeof result['submit'] !== 'boolean') return fail();
  const next: BotEmbedNode = JSON.parse(JSON.stringify(tree));
  const nodes = new Map<string, BotEmbedNode>();
  const collect = (node: BotEmbedNode) => {if (node.id) nodes.set(node.id, node); node.children.forEach(collect);};
  collect(next);
  const seen = new Set<string>();
  for (const patch of result['patches']) {
    if (!record(patch) || typeof patch['id'] !== 'string' || seen.has(patch['id'])
      || Object.keys(patch).some(k => !['id', 'text', 'styles', 'class', 'value', 'svg', 'canvas', 'inert'].includes(k))) return fail();
    seen.add(patch['id']);
    const node = nodes.get(patch['id']);
    if (!node) return fail();
    if (Object.hasOwn(patch, 'inert')) {
      if (typeof patch['inert'] !== 'boolean' || node.tag !== 'div') return fail();
      node.attributes = {...node.attributes};
      if (patch['inert']) node.attributes['inert'] = 'inert'; else delete node.attributes['inert'];
    }
    if (patch['canvas'] !== undefined) {
      if (node.tag !== 'canvas') return fail();
      node.canvas = validateEmbedCanvas(patch['canvas']);
    }
    if (patch['svg'] !== undefined) {
      if (!record(patch['svg']) || !isEmbedSvg(node.tag) || Object.entries(patch['svg']).some(([key,value]) =>
        typeof value !== 'string' || !validEmbedSvgAttribute(node.tag,key,value))) return fail();
      node.attributes = {...node.attributes,...patch['svg']} as Record<string,string>;
    }
    if (patch['text'] !== undefined) {
      if (typeof patch['text'] !== 'string' || node.field || ['img', 'br'].includes(node.tag)
        || node.children.some(child => child.tag !== 'text')) return fail();
      node.children = [{tag: 'text', text: patch['text'], styles: {}, command: null, arguments: {}, children: []}];
    }
    if (patch['styles'] !== undefined) {
      if (!record(patch['styles']) || Object.values(patch['styles']).some(v => typeof v !== 'string')) return fail();
      node.styles = {...node.styles, ...patch['styles']} as Record<string, string>;
    }
    if (patch['class'] !== undefined) {
      if (typeof patch['class'] !== 'string') return fail();
      node.attributes = {...node.attributes, class: patch['class']};
    }
    if (patch['value'] !== undefined) {
      if (!node.field) return fail();
      if (patch['value'] === '' && (node.field.kind === 'text' || node.tag === 'textarea')) {
        // A cleared draft uses the existing absent-default representation.
        // Required fields are still checked when values are submitted.
        delete node.field.value;
      } else {
        if (!validBotEmbedValue(node.tag, node.field, patch['value'])) return fail();
        node.field.value = patch['value'] as string | number | boolean;
      }
      // An explicit write must also replace a draft when its value equals the
      // previous default. Reuse the renderer's bounded reset marker locally.
      node.value_revision = node.value_revision === 'script-value-0' ? 'script-value-1' : 'script-value-0';
    }
  }
  const waits = result['waitAnimations'] ?? [];
  if (!Array.isArray(waits) || waits.length > 16) return fail();
  const targets = new Set<string>();
  for (const wait of waits) {
    if (!record(wait) || Object.keys(wait).sort().join(',') !== 'id,request'
      || typeof wait['id'] !== 'string' || targets.has(wait['id']) || !nodes.has(wait['id'])
      || typeof wait['request'] !== 'string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(wait['request'])) return fail();
    targets.add(wait['id']);
  }
  const checked = validateBotEmbed(next);
  if (result['optimistic'] !== undefined && (result['submit'] !== true || !Array.isArray(result['optimistic']))) return fail();
  const optimistic = result['optimistic'] === undefined ? undefined
    : applyScriptResult(checked, JSON.stringify({patches: result['optimistic']})).tree;
  return {tree: checked, submit: result['submit'] === true, waitAnimations: waits as EmbedAnimationWait[], ...(optimistic ? {optimistic} : {})};
}
