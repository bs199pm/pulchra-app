import {validateEmbedCanvasTree,type EmbedCanvas} from './bot-embed-canvas';
import {visibilityBytes, validateEmbedViewerState, type EmbedViewerState} from './bot-embed-visibility';
import policy from '../../../contracts/bot-embeds/policy.json';
import {validEmbedAsset, type BotEmbedAsset} from './bot-embed-assets';
import {isEmbedSvg, validEmbedSvgAttribute, validateEmbedSvgTree} from './bot-embed-svg';
import {validateEmbedScript, validateScriptTree, type BotEmbedScript} from './bot-embed-script';
import type {BotCommandArguments} from '../services/bot-commands.service';
import {isBotCommandPath} from './bot-command-path';
import {cssTokens, knownEmbedStyle} from './bot-embed-style';
import {embedCssContext} from './bot-embed-css-context';
import {validateCssMotion} from './bot-embed-css-motion';
import {embedVariable} from './bot-embed-style';
import {localEmbedAttribute, embedClass} from './bot-embed-selectors';
import {validateEmbedPresentation, type EmbedMotion, type EmbedPresentation} from './bot-embed-presentation';

export const BOT_EMBED_POLICY = policy;
export interface BotEmbedNode {
  visibility?: unknown;
  viewer_state?: EmbedViewerState;
  canvas?: EmbedCanvas;
  script?: BotEmbedScript;
  /** Native projection metadata; source markup cannot grant execution. */
  script_authorized?: boolean;
  image?: {attachment_id: string; alt: string} | {asset:BotEmbedAsset; alt:string};
  presentation?: EmbedPresentation;
  motion?: EmbedMotion;
  id?: string;
  events?: Record<string, {id: string; required_permissions: string}>;
  attributes?: Record<string, string>;
  value_revision?: string;
  tag: string;
  text: string;
  styles: Record<string, string>;
  command: string | null;
  arguments: BotCommandArguments;
  children: BotEmbedNode[];
  field?: BotEmbedField;
  action?: {id: string; required_permissions: string};
  revision?: string;
}
export interface BotEmbedField {
  name: string; label: string; kind?: 'text' | 'number' | 'checkbox' | 'decimal' | 'range' | 'date'; required?: boolean;
  value?: string | number | boolean; max_length?: number; min?: number; max?: number; step?: number;
  options?: {value: string; label: string}[];
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const safeName = (v: string) => /^[a-z0-9_]{1,32}$/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);
const bytes = (s: string) => new TextEncoder().encode(s).length;
const label = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && bytes(s) <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(s);
export function validBotEmbedValue(tag: string, field: BotEmbedField, value: unknown): boolean {
  if (value === undefined) return !field.required;
  switch (field.kind ?? tag) {
    case 'textarea':
    case 'text': return typeof value === 'string' && (!field.required || value.length>0) && !value.includes('\0') && bytes(value) <= (field.max_length ?? 256);
    case 'number': return typeof value === 'number' && Number.isSafeInteger(value) && value >= (field.min ?? -Number.MAX_SAFE_INTEGER) && value <= (field.max ?? Number.MAX_SAFE_INTEGER);
    case 'checkbox': return typeof value === 'boolean';
    case 'decimal': case 'range': return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER
      && value >= (field.min ?? 0) && value <= (field.max ?? 100) && validStep(value, field);
    case 'date': return typeof value === 'string' && validDate(value);
    case 'radio-group':
    case 'select': return typeof value === 'string' && !!field.options?.some(o => o.value === value);
    case 'channel-picker': return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    default: return false;
  }
}
function validStep(value: number, field: BotEmbedField): boolean {
  const steps = (value - (field.min ?? 0)) / (field.step ?? (field.kind === 'range' ? 1 : 0.01));
  return Math.abs(steps - Math.round(steps)) <= 1e-7;
}
function validDate(value: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function validateField(value: unknown, tag: string): BotEmbedField {
  const fail = (): never => {throw new Error('Unsupported embed field.');};
  if (!record(value) || Object.keys(value).some(k => !['name', 'label', 'kind', 'required', 'value', 'max_length', 'min', 'max', 'step', 'options'].includes(k))
    || typeof value['name'] !== 'string' || !safeName(value['name']) || !label(value['label'])
    || value['required'] !== undefined && typeof value['required'] !== 'boolean') return fail();
  const kind = value['kind'] ?? tag;
  if (tag === 'input' ? !['text', 'number', 'checkbox', 'decimal', 'range', 'date'].includes(String(kind)) : value['kind'] !== undefined) return fail();
  if (value['max_length'] !== undefined && (!['text', 'textarea'].includes(String(kind)) || !Number.isInteger(value['max_length']) || Number(value['max_length']) < 1 || Number(value['max_length']) > policy.maxBytes)) return fail();
  for (const key of ['min', 'max']) if (value[key] !== undefined && (!['number', 'decimal', 'range'].includes(String(kind)) || typeof value[key] !== 'number' || !Number.isFinite(value[key]) || Math.abs(value[key] as number) > Number.MAX_SAFE_INTEGER || kind === 'number' && !Number.isSafeInteger(value[key]))) return fail();
  if (value['step'] !== undefined && (!['decimal', 'range'].includes(String(kind)) || typeof value['step'] !== 'number' || !Number.isFinite(value['step']) || value['step'] < 0.0001 || value['step'] > Number.MAX_SAFE_INTEGER)) return fail();
  if (Number(value['min']) > Number(value['max'])) return fail();
  const options = value['options'] ?? [];
  if (!Array.isArray(options) || (['select', 'radio-group'].includes(String(kind)) ? options.length < 1 : options.length !== 0)) return fail();
  const choices = new Set<string>();
  for (const option of options) {
    if (!record(option) || Object.keys(option).sort().join(',') !== 'label,value' || !label(option['label'])
      || typeof option['value'] !== 'string' || !option['value'] || bytes(option['value']) > 256 || option['value'].includes('\0') || choices.has(option['value'])) return fail();
    choices.add(option['value']);
  }
  const field = {...value} as unknown as BotEmbedField;
  if (value['value'] !== undefined && !validBotEmbedValue(tag, field, value['value'])) return fail();
  return field;
}
export function botEmbedControls(root: BotEmbedNode): {fields: BotEmbedNode[]; buttons: BotEmbedNode[]} {
  const fields: BotEmbedNode[] = [], buttons: BotEmbedNode[] = [];
  const visit = (node: BotEmbedNode) => {if (node.field) fields.push(node); if (node.tag === 'button') buttons.push(node); node.children.forEach(visit);};
  visit(root);
  return {fields, buttons};
}

/** Recheck current ancestry at dispatch time, including queued callbacks. */
export function embedNodeInert(root: BotEmbedNode | undefined, target: BotEmbedNode): boolean {
  const find = (node: BotEmbedNode, inert: boolean): boolean | undefined => {
    inert ||= node.attributes?.['inert'] === 'inert';
    if (node === target || target.id && node.id === target.id) return inert;
    for (const child of node.children) {const found = find(child, inert); if (found !== undefined) return found;}
    return undefined;
  };
  return !root || (find(root, false) ?? true);
}

/** Defence in depth: only this checked tree can reach DOM construction. */
export function validateBotEmbed(value: unknown): BotEmbedNode {
  const viewerState = record(value) ? value['viewer_state'] : undefined;
  if (viewerState !== undefined) {
    if (!validateEmbedViewerState(viewerState)) throw new Error('Invalid viewer state.');
    const {viewer_state: _, ...shared} = value as Record<string, unknown>;
    return {...validateBotEmbed(shared), viewer_state: viewerState as EmbedViewerState};
  }
  if (bytes(JSON.stringify(value) ?? '') > policy.maxBytes) throw new Error('Embed exceeds its size limit.');
  let textBytes = 0, ruleBytes = 0;
  const ids = new Set<string>();
  let hasEvents = false;
  const script = record(value) && value['script'] !== undefined ? validateEmbedScript(value['script']) : undefined;
  const fail = (): never => {throw new Error('Unsupported bot embed.');};
  const visit = (v: unknown, depth: number, parent?: string, index = 0): BotEmbedNode => {
    if (!record(v) || Object.keys(v).some(k => !['arguments', 'children', 'command', 'styles', 'tag', 'text', 'field', 'action', 'revision', 'id', 'events', 'attributes', 'value_revision', 'presentation', 'motion', 'image', 'script', 'script_authorized', 'canvas', 'visibility'].includes(k))
      || typeof v['tag'] !== 'string' || typeof v['text'] !== 'string'
      || !record(v['styles']) || !record(v['arguments']) || !Array.isArray(v['children'])) return fail();
    const tag = v['tag'], text = v['text'], children = v['children'];
    if (tag === 'member-name') {
      const member = record(v['attributes']) ? v['attributes']['data-member-id'] : undefined;
      if (typeof member !== 'string' || !/^(?:profile05_)?[a-f0-9]{64}$/.test(member)
        || /^(?:profile05_)?0{64}$/.test(member) || children.length) return fail();
    }
    if (v['visibility'] !== undefined && (tag === 'text' || (ruleBytes += visibilityBytes(v['visibility'])) > policy.visibility.maxTotalBytes)) return fail();
    if (parent && v['script'] !== undefined) return fail();
    if (v['script_authorized'] !== undefined && (parent || !script || typeof v['script_authorized'] !== 'boolean')) return fail();
    const image = v['image'];
    if (tag === 'img') {
      if (!record(image) || !(Object.keys(image).sort().join(',') === 'alt,attachment_id' && typeof image['attachment_id'] === 'string'
        && /^[a-f0-9]{64}$/.test(image['attachment_id']) && !/^0+$/.test(image['attachment_id'])
        || Object.keys(image).sort().join(',') === 'alt,asset' && validEmbedAsset(image['asset'])) || typeof image['alt'] !== 'string'
        || !image['alt'].trim() || bytes(image['alt']) > 256 || /[\u0000-\u001f\u007f-\u009f]/.test(image['alt'])
        || children.length) return fail();
    } else if (image !== undefined) return fail();

    const id = v['id'], events = v['events'], attributes = v['attributes'], valueRevision = v['value_revision'];
    if (id !== undefined && (tag === 'text' || typeof id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(id) || ids.has(id))) return fail();
    if (typeof id === 'string') ids.add(id);
    if (valueRevision !== undefined && (typeof valueRevision !== 'string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(valueRevision))) return fail();
    if (attributes !== undefined) {
      if (!record(attributes) || tag === 'text') return fail();
      for (const [key, val] of Object.entries(attributes)) {
        if (typeof val !== 'string' || !(
          validEmbedSvgAttribute(tag,key,val)
          || key === 'class' && val.split(' ').every(embedClass)
          || localEmbedAttribute(key) && !['type','disabled','open','class','aria-describedby','aria-labelledby'].includes(key) && bytes(val) <= 256 && !/[\u0000-\u001f\u007f-\u009f]/.test(val)
          || ['title', 'aria-label'].includes(key) && bytes(val) <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(val)
          || key === 'disabled' && ['input', 'textarea', 'radio-group', 'select', 'channel-picker', 'button'].includes(tag) && val === 'disabled'
          || key === 'inert' && tag === 'div' && val === 'inert'
          || key === 'readonly' && ['input', 'textarea'].includes(tag) && val === 'readonly'
          || key === 'placeholder' && ['input', 'textarea'].includes(tag) && bytes(val) <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(val)
          || ['aria-describedby', 'aria-labelledby'].includes(key) && val.split(' ').every(id => /^[a-zA-Z0-9_.:-]{1,64}$/.test(id))
          || key === 'aria-description' && bytes(val) <= 256 && !/[\u0000-\u001f\u007f-\u009f]/.test(val)
          || key === 'open' && tag === 'details' && val === 'open')) return fail();
      }
    }
    if (events !== undefined) {
      if (!id || !record(events) || !Object.keys(events).length || tag === 'text' || v['command'] !== null || v['action'] !== undefined) return fail();
      for (const [event, binding] of Object.entries(events)) {
        const tags = (policy.events as Record<string, string[]>)[event];
        if (!tags?.some(t => t === '*' || t === tag) || !record(binding) || Object.keys(binding).sort().join(',') !== 'id,required_permissions'
          || typeof binding['id'] !== 'string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(binding['id'])
          || typeof binding['required_permissions'] !== 'string' || !/^(0|[1-9][0-9]{0,38})$/.test(binding['required_permissions'])) return fail();
      }
      hasEvents = true;
    }
    const control = ['input', 'textarea', 'radio-group', 'select', 'channel-picker'].includes(tag);
    if (!control && v['field'] !== undefined || control && children.length) return fail();
    const field = control ? validateField(v['field'], tag) : undefined;
    textBytes += bytes(text);
    if (textBytes > policy.maxBytes || text.includes('\0')) return fail();
    if (tag === 'text') {
      if (!parent || children.length || Object.keys(v['styles']).length || Object.keys(v['arguments']).length || v['command'] !== null) return fail();
    } else {
      if (depth > policy.maxDepth || !(policy.tags.includes(tag) || isEmbedSvg(tag)) || text !== '' || !parent && tag !== 'div'
        || ['formatted-message', 'button', 'summary', 'br', 'img', 'input', 'textarea', 'radio-group', 'select', 'channel-picker'].includes(parent ?? '') || tag === 'summary' && (parent !== 'details' || index !== 0)) return fail();
    }
    const styles: Record<string, string> = {};
    for (const [name, val] of Object.entries(v['styles'])) {
      if (typeof val !== 'string') return fail();
      if (!knownEmbedStyle(name) || !cssTokens(val) || !embedVariable(name) && !cssTokens(val)!.length) return fail();
      styles[name] = val;
    }
    const command = v['command'];
    const action = v['action'], revision = v['revision'];
    if (revision !== undefined && (parent || typeof revision !== 'string' || !(/^[a-f0-9]{64}$/.test(revision)||/^[1-9][0-9]?$/.test(revision)))) return fail();
    if (action !== undefined && (tag !== 'button' || command !== null || !record(action)
      || Object.keys(action).sort().join(',') !== 'id,required_permissions' || typeof action['id'] !== 'string'
      || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(action['id']) || typeof action['required_permissions'] !== 'string'
      || !/^(0|[1-9][0-9]{0,38})$/.test(action['required_permissions']))) return fail();
    const localButton = command === null && action === undefined && typeof id === 'string' && script?.events[id]?.includes('click');
    if (tag === 'button' ? !localButton && events === undefined && action === undefined && (!isBotCommandPath(command) || !command.split(' ').every(safeName)) : command !== null) return fail();
    const args = Object.entries(v['arguments']);
    if (tag !== 'button' && args.length) return fail();
    for (const [name, arg] of args) {
      if (!safeName(name) || !(typeof arg === 'boolean' || typeof arg === 'string' && bytes(arg) <= 256
        || typeof arg === 'number' && Number.isSafeInteger(arg))) return fail();
    }
    const checked = children.map((child, i) => visit(child, depth + 1, tag, i));
    if (tag === 'br' && children.length || tag === 'details' && checked[0]?.tag !== 'summary') return fail();
    if (tag === 'button' || tag === 'summary') {
      const label = checked.map(n => n.text).join('');
      if (!label.trim() || bytes(label) > 128) return fail();
    }
    return {...(v['canvas'] !== undefined ? {canvas: v['canvas'] as EmbedCanvas} : {}), ...(image ? {image: image as BotEmbedNode['image']} : {}), ...(v['presentation'] !== undefined ? {presentation: v['presentation'] as EmbedPresentation} : {}), ...(v['motion'] !== undefined ? {motion: v['motion'] as EmbedMotion} : {}), tag, text, styles, command: command as string | null, arguments: {...v['arguments']} as BotCommandArguments, children: checked, ...(field ? {field} : {}), ...(action ? {action: action as BotEmbedNode['action']} : {}), ...(revision ? {revision: revision as string} : {}),
      ...(v['visibility'] !== undefined ? {visibility: v['visibility']} : {}), ...(id ? {id: id as string} : {}), ...(events ? {events: events as BotEmbedNode['events']} : {}), ...(attributes ? {attributes: attributes as BotEmbedNode['attributes']} : {}), ...(valueRevision ? {value_revision: valueRevision as string} : {})};
  };
  const root = visit(value, 1), {fields, buttons} = botEmbedControls(root);
  if (script) {root.script = script; root.script_authorized = (value as Record<string, unknown>)['script_authorized'] === true; validateScriptTree(root);}
  const names = new Set(fields.map(n => n.field!.name));
  if (names.size !== fields.length || buttons.some(b => Object.keys(b.arguments).some(k => names.has(k)))) return fail();
  const references = (n: BotEmbedNode) => {
    for (const key of ['aria-labelledby', 'aria-describedby']) if (n.attributes?.[key]?.split(' ').some(id => !ids.has(id))) return fail();
    n.children.forEach(references);
  };
  references(root);
  validateEmbedSvgTree(root);
  validateEmbedCanvasTree(root);
  validateEmbedPresentation(root);
  const context = embedCssContext(root);
  validateCssMotion(root, context.expand);
  if ((hasEvents || buttons.some(b => b.action)) && !root.revision) return fail();
  return root;
}
