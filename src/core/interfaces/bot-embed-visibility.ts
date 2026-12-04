import {reportError} from '@core/services/report-error';
import policy from '../../../contracts/bot-embeds/policy.json';
import type {BotEmbedNode} from './bot-embed';

export interface EmbedViewer {member_id: string; role_ids: readonly string[]; permissions: string}
export interface EmbedViewerState {version: number; values: Readonly<Record<string, string | number | boolean>>}
export function validateEmbedViewerState(value: unknown): EmbedViewerState | undefined {
  if (!object(value) || !keys(value, ['version', 'values']) || !Number.isSafeInteger(value['version']) || Number(value['version']) < 0
    || !object(value['values']) || Object.keys(value['values']).length > 64
    || new TextEncoder().encode(JSON.stringify(value['values'])).length > 4096) return undefined;
  for (const [key, v] of Object.entries(value['values'])) {
    if (!/^[a-z0-9_]{1,32}$/.test(key) || ['__proto__', 'prototype', 'constructor'].includes(key)
      || !(typeof v === 'boolean' || typeof v === 'number' && Number.isSafeInteger(v)
        || typeof v === 'string' && !v.includes('\0') && new TextEncoder().encode(v).length <= 1024)) return undefined;
  }
  return value as unknown as EmbedViewerState;
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const mask = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]{0,38})$/.test(v) && BigInt(v) < (1n << 128n);
const keys = (v: Record<string, unknown>, names: string[]) => Object.keys(v).sort().join(',') === names.sort().join(',');

/** Unknown syntax is retained for forward compatibility, within strict JSON limits. */
export function visibilityBytes(value: unknown): number {
  const size = new TextEncoder().encode(JSON.stringify(value)).length;
  let nodes = 0;
  const visit = (v: unknown, depth: number): boolean => ++nodes <= policy.visibility.maxNodes && depth <= policy.visibility.maxDepth
    && (v === null || ['string', 'boolean'].includes(typeof v) || typeof v === 'number' && Number.isFinite(v)
      || Array.isArray(v) && v.every(child => visit(child, depth + 1))
      || object(v) && Object.values(v).every(child => visit(child, depth + 1)));
  if (size > policy.visibility.maxBytes || !visit(value, 1)) throw new Error('Visibility rule exceeds its limits.');
  return size;
}

export function validateEmbedViewer(value: unknown): EmbedViewer | null {
  return object(value) && keys(value, ['member_id', 'role_ids', 'permissions']) && id(value['member_id'])
    && Array.isArray(value['role_ids']) && value['role_ids'].length <= 33 && value['role_ids'].every(id) && mask(value['permissions'])
    ? {member_id: value['member_id'], role_ids: value['role_ids'], permissions: value['permissions']} : null;
}

/** Unknown is never negated into visible, nor masked by a true sibling in `any`. */
export function embedVisible(rule: unknown, viewer: EmbedViewer | null, state?: EmbedViewerState): boolean {
  if (rule === undefined) return true;
  try {visibilityBytes(rule);} catch (caughtError) {reportError(caughtError,'bot-embed-visibility.ts:44');return false;}
  if (!object(rule) || !keys(rule, ['version', 'condition']) || rule['version'] !== 1) return false;
  const evaluate = (condition: unknown): boolean | undefined => {
    if (!object(condition)) return undefined;
    switch (condition['op']) {
      case 'state': {
        if (!keys(condition, ['op', 'key', 'equals']) || typeof condition['key'] !== 'string'
          || !/^[a-z0-9_]{1,32}$/.test(condition['key']) || ['__proto__', 'prototype', 'constructor'].includes(condition['key'])
          || !['string', 'number', 'boolean'].includes(typeof condition['equals']) || !state) return undefined;
        return Object.hasOwn(state.values, condition['key']) && state.values[condition['key']] === condition['equals'];
      }
      // Signed viewer state is already authorized by native status. Only
      // identity/permission predicates need the separately refreshed snapshot.
      case 'member': return keys(condition, ['op', 'id']) && id(condition['id']) && viewer ? viewer.member_id === condition['id'] : undefined;
      case 'role': return keys(condition, ['op', 'id']) && id(condition['id']) && viewer ? viewer.role_ids.includes(condition['id']) : undefined;
      case 'permission': return keys(condition, ['op', 'bits']) && mask(condition['bits']) && viewer
        ? (BigInt(viewer.permissions) & BigInt(condition['bits'])) === BigInt(condition['bits']) : undefined;
      case 'not': {
        if (!keys(condition, ['op', 'condition'])) return undefined;
        const result = evaluate(condition['condition']); return result === undefined ? undefined : !result;
      }
      case 'all': case 'any': {
        if (!keys(condition, ['op', 'conditions']) || !Array.isArray(condition['conditions']) || !condition['conditions'].length) return undefined;
        const results = condition['conditions'].map(evaluate);
        if (results.includes(undefined)) return undefined;
        return condition['op'] === 'all' ? results.every(Boolean) : results.some(Boolean);
      }
      default: return undefined;
    }
  };
  return evaluate(rule['condition']) === true;
}

export function hasEmbedVisibility(node: BotEmbedNode): boolean {
  return node.visibility !== undefined || node.children.some(hasEmbedVisibility);
}
