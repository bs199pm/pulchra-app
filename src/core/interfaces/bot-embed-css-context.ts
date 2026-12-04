import type {BotEmbedNode} from './bot-embed';
import {cssTokens, embedVariable, knownEmbedStyle, validBotEmbedStyle} from './bot-embed-style';

/** Find var() outside strings; never interpret literal generated content. */
function reference(value: string): {start: number; end: number; name: string; fallback?: string} | undefined {
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    if (quote) {if (value[i] === quote) quote = ''; continue;}
    if (value[i] === '"' || value[i] === "'") {quote = value[i]; continue;}
    if (!value.startsWith('var(', i)) continue;
    let depth = 1, comma = -1, end = i + 4;
    for (; end < value.length && depth; end++) {
      const c = value[end];
      if (quote) {if (c === quote) quote = ''; continue;}
      if (c === '"' || c === "'") quote = c;
      else if (c === '(') depth++; else if (c === ')') depth--;
      else if (c === ',' && depth === 1 && comma === -1) comma = end;
    }
    if (depth) throw new Error('Unbalanced embed variable.');
    const name = value.slice(i + 4, comma === -1 ? end - 1 : comma).trim();
    if (!embedVariable(name)) throw new Error('Invalid embed variable.');
    return {start:i, end, name, ...(comma === -1 ? {} : {fallback: value.slice(comma+1,end-1).trim()})};
  }
  return undefined;
}
export function embedStyleSets(root: BotEmbedNode): Record<string,string>[] {
  const sets: Record<string,string>[] = [];
  const visit = (n: BotEmbedNode) => {sets.push(n.styles); n.children.forEach(visit);}; visit(root);
  for (const r of root.presentation?.rules ?? []) sets.push(r.styles);
  for (const frames of Object.values(root.presentation?.keyframes ?? {})) for (const f of frames) sets.push(f.styles);
  return sets;
}
export function embedCssContext(root: BotEmbedNode) {
  const sets = embedStyleSets(root), definitions = new Map<string, string[]>(), referenced = new Set<string>();
  for (const styles of sets) for (const [k,v] of Object.entries(styles)) {
    if (!knownEmbedStyle(k) || typeof v !== 'string' || (!cssTokens(v) || !embedVariable(k) && !cssTokens(v)!.length)) throw new Error('Unsupported embed CSS.');
    if (embedVariable(k) && ['inherit','initial','unset'].includes(v.trim())) throw new Error('Embed tokens cannot import host values.');
    if (embedVariable(k)) definitions.set(k, [...definitions.get(k) ?? [], v]);
  }
  let work = 0;
  const expand = (value: string, path: string[] = []): string[] => {
    if (++work > 100000 || new TextEncoder().encode(value).length > 4096 || path.length > 16) throw new Error('Embed variable expansion limit.');
    const r = reference(value); if (!r) return [value];
    referenced.add(r.name);
    if (path.includes(r.name)) throw new Error('Cyclic embed variable.');
    const choices = [...definitions.get(r.name) ?? [], ...(r.fallback === undefined ? [] : [r.fallback])];
    if (!choices.length) throw new Error('Undefined embed variable.');
    const out: string[] = [];
    for (const choice of choices) for (const expanded of expand(choice, [...path,r.name])) {
      out.push(...expand(value.slice(0,r.start) + expanded + value.slice(r.end), path));
      if (out.length > 256) throw new Error('Embed variable expansion limit.');
    }
    return [...new Set(out)];
  };
  // Check every possible local assignment, including state and container rules.
  // This deliberately rejects tokens whose types vary incompatibly by state.
  for (const styles of sets) for (const [k,v] of Object.entries(styles)) {
    const values = expand(v, embedVariable(k) ? [k] : []);
    if (!embedVariable(k) && values.some(v => !validBotEmbedStyle(k,v))) throw new Error(`Unsupported embed CSS: ${k}`);
  }
  return {expand, variables: [...new Set([...definitions.keys(), ...referenced])]};
}
