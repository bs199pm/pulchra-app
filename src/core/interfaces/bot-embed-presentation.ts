import policy from '../../../contracts/bot-embeds/policy.json';
import type {BotEmbedNode} from './bot-embed';
import {cssTokens, embedVariable, knownEmbedStyle, EMBED_ANIMATABLE, matchEmbedCss} from './bot-embed-style';
import {embedCssContext} from './bot-embed-css-context';
import {embedSelector, embedContainerCondition, embedContainerMatches} from './bot-embed-selectors';
import {renderedEmbedStyle} from './bot-embed-css-motion';

export interface EmbedTiming {duration_ms: number; easing: string}
export interface EmbedMotion {
  transition?: EmbedTiming & {properties: string[]};
  animation?: EmbedTiming & {name: string; iterations: number | 'infinite'};
}
export interface EmbedPresentation {
  rules: {selector: string; styles: Record<string, string>; max_width?: number; min_width?: number; reduced_motion?: boolean; container?: string}[];
  keyframes: Record<string, {offset: number; styles: Record<string, string>}[]>;
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(k => allowed.includes(k));
const animatable = EMBED_ANIMATABLE;
const easing = (s: unknown) => typeof s === 'string' && matchEmbedCss('$easing', s);
const timing = (v: Record<string, unknown>) => Number.isInteger(v['duration_ms']) && Number(v['duration_ms']) >= policy.motion.minDurationMs
  && Number(v['duration_ms']) <= policy.motion.maxDurationMs && easing(v['easing']);
const declarations = (v: unknown, animated = false): v is Record<string, string> => record(v) && Object.keys(v).length > 0
  && Object.entries(v).every(([k, v]) => typeof v === 'string' && (!animated || animatable.includes(k)) && knownEmbedStyle(k) && !!cssTokens(v) && (embedVariable(k) || !!cssTokens(v)!.length));

/** Validate scoped selectors and motion before generating any stylesheet text. */
export function validateEmbedPresentation(root: BotEmbedNode): void {
  const fail = (): never => {throw new Error('Unsupported embed presentation.');};
  const nodes: BotEmbedNode[] = [];
  const visit = (n: BotEmbedNode) => {nodes.push(n); n.children.forEach(visit);}; visit(root);
  const p = root.presentation;
  if (p !== undefined) {
    if (!record(p) || !keys(p, ['rules', 'keyframes']) || !Array.isArray(p.rules) || !record(p.keyframes)) return fail();
    let frames = 0;
    for (const [name, values] of Object.entries(p.keyframes)) {
      if (!matchEmbedCss('$ident', name) || !Array.isArray(values) || values.length < 2) return fail();
      frames += values.length;
      if (frames > policy.motion.maxKeyframes || values[0].offset !== 0 || values.at(-1)!.offset !== 100) return fail();
      let last = -1;
      for (const frame of values) {
        if (!record(frame) || !keys(frame, ['offset', 'styles']) || !Number.isInteger(frame.offset) || frame.offset <= last || frame.offset > 100 || !declarations(frame.styles, true)) return fail();
        last = frame.offset;
      }
    }
    for (const rule of p.rules) {
      if (!record(rule) || !keys(rule, ['selector', 'styles', 'max_width', 'min_width', 'reduced_motion', 'container']) || typeof rule.selector !== 'string' || !declarations(rule.styles)) return fail();
      if (rule.max_width !== undefined && (!Number.isInteger(rule.max_width) || rule.max_width < 1 || rule.max_width > policy.maxWidth)) return fail();
      if (rule.min_width !== undefined && (!Number.isInteger(rule.min_width) || rule.min_width < 1 || rule.min_width > policy.maxWidth)) return fail();
      if (rule.reduced_motion !== undefined && rule.reduced_motion !== true) return fail();
      if (!embedSelector(rule.selector) || rule.container !== undefined && (typeof rule.container !== 'string' || !embedContainerCondition(rule.container))) return fail();
    }
  }
  let moving = 0;
  for (const node of nodes) {
    if (node !== root && node.presentation !== undefined) return fail();
    const m = node.motion;
    if (m === undefined) continue;
    if (!node.id || node.tag === 'text' || !record(m) || !keys(m, ['transition', 'animation']) || ++moving > policy.motion.maxAnimatedElements) return fail();
    if (m['transition'] !== undefined) {
      const t = m['transition'];
      if (!record(t) || !keys(t, ['duration_ms', 'easing', 'properties']) || !timing(t) || !Array.isArray(t['properties']) || !t['properties'].length
        || new Set(t['properties']).size !== t['properties'].length || !t['properties'].every(v => animatable.includes(v))) return fail();
    }
    if (m['animation'] !== undefined) {
      const a = m['animation'];
      if (!record(a) || !keys(a, ['duration_ms', 'easing', 'name', 'iterations']) || !timing(a) || typeof a['name'] !== 'string' || !p || !Object.hasOwn(p.keyframes, a['name'])
        || !(a['iterations'] === 'infinite' || typeof a['iterations'] === 'number' && Number.isInteger(a['iterations']) && a['iterations'] >= 1 && a['iterations'] <= policy.motion.maxIterations)) return fail();
      const frames = p.keyframes[a['name']];
      const changesAppearance = frames.some(frame => Object.keys(frame.styles).some(k => k !== 'transform'));
      // A one-shot fade cannot hide an oscillating flash sequence in its frames.
      if (changesAppearance && (a['iterations'] !== 1 || frames.length !== 2)) return fail();
      if (a['iterations'] !== 1 && Number(a['duration_ms']) < policy.motion.minRepeatedDurationMs) return fail();
      if (frames.some((frame, i) => i > 0 && (frame.offset - frames[i - 1].offset) * Number(a['duration_ms']) < policy.motion.minKeyframeIntervalMs * 100)) return fail();
    }
  }
}

export function createEmbedPresentation(host: HTMLElement, scope: ShadowRoot) {
  const style = host.ownerDocument.createElement('style'), prefix = '';
  let visible = false, disposed = false;
  const sync = () => host.toggleAttribute('data-embed-paused', !visible || host.ownerDocument.hidden);
  const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {visible = entries.some(e => e.isIntersecting); sync();});
  observer?.observe(host); host.ownerDocument.addEventListener('visibilitychange', sync); scope.append(style); sync();
  const guardMotion = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest('[data-embed-root]')) return;
    // A property supplied through var() can resolve to `all` only at computed
    // value time. Cancel unsupported transitions at their start, including
    // pseudo-element transitions, and share the element budget with metadata.
    const animations = scope.getAnimations();
    const targets = [...new Set(animations.map(a => (a.effect as KeyframeEffect | null)?.target).filter(Boolean))];
    for (const animation of target.getAnimations()) {
      const property = (animation as Animation & {transitionProperty?: string}).transitionProperty;
      if (property && !EMBED_ANIMATABLE.includes(property) || targets.indexOf(target) >= policy.motion.maxAnimatedElements) animation.cancel();
    }
  };
  scope.addEventListener('transitionrun', guardMotion); scope.addEventListener('animationstart', guardMotion);
  const declarations = (values: Record<string, string>) => Object.entries(values).map(([k, v]) => `${k}:${renderedEmbedStyle(k,v)}`).join(';');
  let lastRoot: BotEmbedNode | undefined;
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {if(lastRoot) controller.update(lastRoot);});
  resize?.observe(host);
  const controller = {
    update(root: BotEmbedNode) {
      lastRoot = root;
      if (disposed) return;
      const css: string[] = [];
      for (const [name, frames] of Object.entries(root.presentation?.keyframes ?? {})) css.push(`@keyframes ${prefix}${name}{${frames.map(f => `${f.offset}%{${declarations(f.styles)}}`).join('')}}`);
      const context = embedCssContext(root);
      css.push(`@layer embed-defaults{[data-embed-root]{${context.variables.map(k => `${k}:initial`).join(';')}}}`);
      for (const rule of root.presentation?.rules ?? []) {
        if (rule.container && !embedContainerMatches(rule.container, host)) continue;
        const selector = embedSelector(rule.selector)!;
        // The shadow root confines selector traversal; the subject restriction
        // also protects renderer-owned status and reveal controls in that root.
        const scoped = splitSelectorList(selector).map(s => s.replace(/(::(?:before|after|placeholder|selection))?$/, ':where([data-embed-root],[data-embed-root] *)$1')).join(',');
        const customFocus = /:focus(?:-visible)?(?![a-z-])/.test(rule.selector)
          && Object.entries(rule.styles).some(([k,v]) => /^(?:outline(?:-(?:color|style|width))?|box-shadow|border(?:-(?:color|style|width))?)$/.test(k) && !['none','transparent','0','0px'].includes(v));
        let text = `${customFocus ? `@layer embed-defaults{${scoped}{outline:none;box-shadow:none}}` : ''}${scoped}{${declarations(rule.styles)}}`;
        if (rule.max_width) text = `@container embed (max-width:${rule.max_width}px){${text}}`;
        if (rule.min_width) text = `@container embed (min-width:${rule.min_width}px){${text}}`;
        if (rule.reduced_motion) text = `@media(prefers-reduced-motion:reduce){${text}}`;
        css.push(text);
      }
      const visit = (n: BotEmbedNode) => {
        if (n.motion) {
          const m = n.motion, values: string[] = [];
          if (m.transition) values.push(`transition:${m.transition.properties.map(p => `${p} ${m.transition!.duration_ms}ms ${m.transition!.easing}`).join(',')}`);
          if (m.animation) values.push(`animation:${prefix}${m.animation.name} ${m.animation.duration_ms}ms ${m.animation.easing} ${m.animation.iterations}`);
          css.push(`[data-embed-id="${n.id}"]{${values.join(';')}}`);
        }
        n.children.forEach(visit);
      }; visit(root);
      css.push(':host([data-embed-paused]) *,:host([data-embed-paused]) *::before,:host([data-embed-paused]) *::after{animation-play-state:paused!important;transition:none!important}',
        '@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}');
      const text = css.join('\n'); if (style.textContent !== text) style.textContent = text;
    },
    dispose() {disposed = true; resize?.disconnect(); observer?.disconnect(); scope.removeEventListener('transitionrun', guardMotion); scope.removeEventListener('animationstart', guardMotion); host.ownerDocument.removeEventListener('visibilitychange', sync); style.remove();},
  };
  return controller;
}

function splitSelectorList(source: string): string[] {
  const parts: string[] = []; let depth=0, quote='', start=0;
  for(let i=0;i<source.length;i++) {
    const c=source[i]; if(quote){if(c===quote)quote='';continue;}
    if(c==='"'||c==="'"){quote=c;continue;}
    if(c==='('||c==='[')depth++;else if(c===')'||c===']')depth--;
    else if(c===','&&!depth){parts.push(source.slice(start,i).trim());start=i+1;}
  }
  parts.push(source.slice(start).trim());return parts;
}
