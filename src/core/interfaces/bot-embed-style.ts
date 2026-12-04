import grammarData from '../../../contracts/bot-embeds/css-grammar.json';

type Grammar = string | {or?: Grammar[]; seq?: Grammar[]; unordered?: Grammar[]; optional?: Grammar;
  list?: Grammar; min?: number; max?: number; sep?: string; fn?: string; body?: Grammar;
  number?: number[]; units?: string[]; calc?: boolean; zero?: boolean; integer?: boolean;
  hex?: boolean; ident?: boolean; string?: boolean; font?: boolean; shadow?: boolean;
  gradient?: boolean; transition?: boolean; animation?: boolean};
const grammar = grammarData as {definitions: Record<string, Grammar>; properties: Record<string, Grammar>};
export const EMBED_ANIMATABLE = ['color', 'background-color', 'border-color', 'box-shadow', 'opacity', 'transform', 'translate', 'scale', 'rotate', 'filter', 'backdrop-filter'];
export const embedIdent = (s: string) => /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(s);
export const embedVariable = (s: string) => /^--[a-zA-Z_][a-zA-Z0-9_-]{0,61}$/.test(s);

/** Balanced CSS component values. No escapes, comments or browser recovery. */
export function cssTokens(source: string): string[] | undefined {
  if (new TextEncoder().encode(source).length > 4096 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\\]/.test(source)) return undefined;
  const tokens: string[] = []; let token = '', depth = 0, quote = '';
  for (const c of source) {
    if (quote) {token += c; if (c === quote) quote = ''; continue;}
    if (c === '"' || c === "'") {quote = c; token += c; continue;}
    if (';{}!@'.includes(c)) return undefined;
    if (c === '(') {const name = /([a-zA-Z_-][a-zA-Z0-9_-]*)$/.exec(token)?.[1]; if (name && !grammarData.functions.includes(name)) return undefined;}
    if (c === '(' && ++depth > 16 || c === ')' && --depth < 0) return undefined;
    if (!depth && ' ,/'.includes(c)) {
      if (token) {tokens.push(token); token = '';}
      if (c !== ' ') tokens.push(c);
    } else token += c;
  }
  if (depth || quote) return undefined;
  if (token) tokens.push(token);
  return tokens.length <= 128 ? tokens : undefined;
}
export function cssSplit(source: string, separator: string): string[] | undefined {
  const tokens = cssTokens(source); if (!tokens) return undefined;
  if (separator === ' ') return tokens;
  const parts: string[] = [''];
  for (const t of tokens) {if (t === separator) parts.push(''); else parts[parts.length - 1] += `${parts.at(-1) ? ' ' : ''}${t}`;}
  return parts;
}
const functionBody = (s: string, name: string) => s.startsWith(`${name}(`) && s.endsWith(')') ? s.slice(name.length + 1, -1) : undefined;
const scalar = (s: string): [number, string] | undefined => {
  const m = /^([+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+))(px|rem|em|%|fr|ms|s|deg)?$/.exec(s);
  return m && Number.isFinite(Number(m[1])) ? [Number(m[1]), m[2] ?? ''] : undefined;
};
type Quantity = {n: number; dimension: string};
function quantity(s: string, units: string[], reference: number, depth = 0): Quantity | undefined {
  if (depth > 16) return undefined;
  const simple = scalar(s);
  if (simple) {
    let [n, unit] = simple;
    if (unit && !units.includes(unit)) return undefined;
    if (unit === 's') n *= 1000;
    if (unit === 'em' || unit === 'rem') n *= 16;
    if (unit === '%') n *= reference / 100;
    return {n, dimension: ['px','em','rem','%'].includes(unit) ? 'length' : ['ms','s'].includes(unit) ? 'time' : unit};
  }
  for (const name of ['calc', 'min', 'max', 'clamp']) {
    const body = functionBody(s, name); if (body === undefined) continue;
    const parts = cssSplit(body, ','); if (!parts || parts.some(p => !p)) return undefined;
    const values = parts.map(p => expression(p, units, reference, depth + 1));
    if (values.some(v => !v) || values.some(v => v!.dimension !== values[0]!.dimension)) return undefined;
    const nums = values.map(v => v!.n);
    if (name === 'calc' && nums.length !== 1 || name === 'clamp' && nums.length !== 3) return undefined;
    return {n: name === 'calc' ? nums[0] : name === 'min' ? Math.min(...nums) : name === 'max' ? Math.max(...nums) : Math.max(nums[0], Math.min(nums[1], nums[2])), dimension: values[0]!.dimension};
  }
  if (s.startsWith('(') && s.endsWith(')')) return expression(s.slice(1,-1), units, reference, depth + 1);
  return undefined;
}
function expression(s: string, units: string[], reference: number, depth: number): Quantity | undefined {
  if (depth > 16) return undefined;
  for (const operators of ['+-', '*/']) {
    let nesting = 0;
    for (let i = s.length - 1; i >= 0; i--) {
      if (s[i] === ')') nesting++; else if (s[i] === '(') nesting--;
      if (nesting || !operators.includes(s[i]) || i === 0) continue;
      if ('+-'.includes(s[i]) && (s[i-1] !== ' ' || s[i+1] !== ' ')) continue;
      const a = expression(s.slice(0,i).trim(), units, reference, depth + 1), b = expression(s.slice(i+1).trim(), units, reference, depth + 1);
      if (!a || !b) return undefined;
      if ('+-'.includes(s[i])) return a.dimension === b.dimension ? {n: a.n + (s[i] === '+' ? b.n : -b.n), dimension: a.dimension} : undefined;
      if (s[i] === '/') return !b.dimension && b.n !== 0 ? {n: a.n / b.n, dimension: a.dimension} : undefined;
      return a.dimension && b.dimension ? undefined : {n: a.n * b.n, dimension: a.dimension || b.dimension};
    }
  }
  return quantity(s, units, reference, depth + 1);
}
function numeric(s: string, rule: Exclude<Grammar, string>): boolean {
  const [min, max] = rule.number!, units = rule.units!;
  const simple = scalar(s);
  if (simple) {
    const [n, unit] = simple;
    if (rule.zero && n === 0 && !unit) return true;
    if (!units.includes(unit) || rule.integer && !Number.isInteger(n)) return false;
    const scaled = n * (unit === 's' ? 1000 : ['em','rem'].includes(unit) ? 16 : 1);
    return unit === '%' && rule.calc ? n >= (min < 0 ? -100 : 0) && n <= 100 : scaled >= min && scaled <= max;
  }
  if (!rule.calc) return false;
  const q = quantity(s, units, max);
  return !!q && !!q.dimension && Number.isFinite(q.n) && q.n >= min && q.n <= max;
}

export function matchEmbedCss(rule: Grammar, value: string): boolean {
  let work = 0;
  const match = (rule: Grammar | undefined, s: string, depth = 0): boolean => {
    if (!rule || ++work > 20000 || depth > 48) return false;
    if (typeof rule === 'string') return rule.startsWith('$') ? match(grammar.definitions[rule.slice(1)], s, depth + 1) : s === rule;
    if (rule.or) return rule.or.some(r => match(r, s, depth + 1));
    if (rule.optional) return !s || match(rule.optional, s, depth + 1);
    if (rule.number) return numeric(s, rule);
    if (rule.hex) return /^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/.test(s);
    if (rule.ident) return embedIdent(s) && !['inherit','initial','unset','none'].includes(s);
    if (rule.string) return /^(?:"[^"\\]*"|'[^'\\]*')$/.test(s);
    if (rule.font) return match('$string', s, depth + 1) || !!s && s.split(' ').every(embedIdent);
    if (rule.fn) {const body = functionBody(s, rule.fn); return body !== undefined && match(rule.body, body, depth + 1);}
    if (rule.list) {const p = cssSplit(s, rule.sep!); return !!p && p.length >= rule.min! && p.length <= rule.max! && p.every(v => !!v && match(rule.list, v, depth + 1));}
    const tokens = cssTokens(s); if (!tokens) return false;
    if (rule.seq) {
      const sequence = (index: number, start: number): boolean => {
        if (++work > 20000) return false;
        if (index === rule.seq!.length) return start === tokens.length;
        for (let end = start; end <= tokens.length; end++) if (match(rule.seq![index], tokens.slice(start,end).join(' '), depth + 1) && sequence(index + 1, end)) return true;
        return false;
      }; return sequence(0, 0);
    }
    if (rule.unordered) {
      const order = (start: number, used: number): boolean => {
        if (++work > 20000) return false;
        if (start === tokens.length) return used !== 0;
        for (let i = 0; i < rule.unordered!.length; i++) if (!(used & 1 << i)) {
          for (let end = start + 1; end <= tokens.length; end++) if (match(rule.unordered![i], tokens.slice(start,end).join(' '), depth + 1) && order(end, used | 1 << i)) return true;
        } return false;
      }; return order(0, 0);
    }
    if (rule.shadow) {
      let inset = false, color = false; const lengths: string[] = [];
      for (const t of tokens) {
        if (t === 'inset' && !inset) inset = true;
        else if (!color && match('$color', t, depth + 1)) color = true;
        else lengths.push(t);
      }
      return lengths.length >= 2 && lengths.length <= 4 && lengths.every((v,i) => numeric(v, {number: [i === 2 ? 0 : -64,64], units: ['px','rem','em'], zero: true, calc: true}));
    }
    if (rule.gradient) {
      const body = functionBody(s, 'linear-gradient'), parts = body === undefined ? undefined : cssSplit(body, ',');
      if (!parts || parts.length < 3 || parts.length > 9 || !match('$rotation', parts[0], depth + 1)) return false;
      let last = -1;
      return parts.slice(1).every(stop => {const p = cssTokens(stop); if (!p || p.length !== 2 || !match('$color', p[0], depth+1) || !match('$percent',p[1],depth+1)) return false;
        const n = Number(p[1].slice(0,-1)); if (n < last) return false; last = n; return true;});
    }
    if (rule.transition || rule.animation) return !!parseEmbedMotionItem(s, !!rule.animation, (r,v) => match(r,v,depth+1));
    return false;
  };
  return match(rule, value);
}
export interface CssMotionItem {name: string; duration: number; delay: number; iterations: number | 'infinite'}
export function parseEmbedMotionItem(s: string, animation: boolean, match = matchEmbedCss): CssMotionItem | undefined {
  const tokens = cssTokens(s); if (!tokens?.length) return undefined;
  const result: CssMotionItem = {name: animation ? 'none' : 'all', duration: 0, delay: 0, iterations: 1};
  const seen = new Set<string>(); let times = 0;
  for (const t of tokens) {
    const q = scalar(t);
    if (q && ['ms','s'].includes(q[1])) {
      if (times === 2 || !match(times ? '$delay' : '$time', t)) return undefined;
      result[times++ ? 'delay' : 'duration'] = q[0] * (q[1] === 's' ? 1000 : 1); continue;
    }
    let category = '';
    if (match('$easing',t)) category = 'easing';
    else if (animation && (t === 'infinite' || match({number:[1,100],units:['']},t))) {category = 'iterations'; result.iterations = t === 'infinite' ? t : Number(t);}
    else if (animation && ['normal','reverse','alternate','alternate-reverse'].includes(t)) category = 'direction';
    else if (animation && ['forwards','backwards','both'].includes(t)) category = 'fill';
    else if (animation && ['running','paused'].includes(t)) category = 'state';
    else if ((animation ? embedIdent(t) : t === 'all' || t === 'none' || EMBED_ANIMATABLE.includes(t)) && !seen.has('name')) {category = 'name'; result.name = t;}
    if (!category || seen.has(category)) return undefined;
    seen.add(category);
  }
  return result;
}
export function knownEmbedStyle(name: string): boolean {return Object.hasOwn(grammar.properties, name) || embedVariable(name);}
/** Variables require document context and cannot be accepted as opaque text. */
export function validBotEmbedStyle(name: string, value: string): boolean {
  if (!value || !cssTokens(value)?.length || !Object.hasOwn(grammar.properties, name)) return false;
  return ['inherit','initial','unset'].includes(value.trim()) || matchEmbedCss(grammar.properties[name], value.trim());
}
