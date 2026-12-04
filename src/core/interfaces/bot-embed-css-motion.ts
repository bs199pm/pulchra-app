import type {BotEmbedNode} from './bot-embed';
import {cssSplit, cssTokens, EMBED_ANIMATABLE, parseEmbedMotionItem} from './bot-embed-style';
import {embedStyleSets} from './bot-embed-css-context';

export function validateCssMotion(root: BotEmbedNode, expand: (v: string) => string[]): void {
  const names = new Set<string>(), durations = new Set<number>(), iterations = new Set<number | 'infinite'>();
  const fail = (): never => {throw new Error('Unsupported embed CSS motion.');};
  for (const styles of embedStyleSets(root)) for (const [name,value] of Object.entries(styles)) {
    if (!name.startsWith('animation') && !name.startsWith('transition')) continue;
    for (const v of expand(value)) {
      if (['inherit','initial','unset'].includes(v)) {if (v !== 'initial') fail(); continue;}
      for (const item of cssSplit(v, ',') ?? []) {
        if (name === 'transition' || name === 'animation') {
          if (item === 'none') continue;
          const m = parseEmbedMotionItem(item, name === 'animation'); if (!m) return fail();
          if (m.duration > 0 && m.duration < 100) fail();
          if (name === 'animation') {names.add(m.name); durations.add(m.duration); iterations.add(m.iterations);}
        } else if (name.endsWith('-duration')) {
          const ms = Number.parseFloat(item) * (item.endsWith('ms') ? 1 : 1000);
          if (ms > 0 && ms < 100) fail();
          if (name === 'animation-duration') durations.add(ms);
        } else if (name === 'animation-name') names.add(item);
        else if (name === 'animation-iteration-count') iterations.add(item === 'infinite' ? item : Number(item));
      }
    }
  }
  const repeated = [...iterations].some(n => n !== 1);
  for (const name of names) {
    if (name === 'none') continue;
    const frames = root.presentation?.keyframes[name]; if (!frames) return fail();
    const appearance = frames.some(f => Object.keys(f.styles).some(k => !['transform','translate','scale','rotate'].includes(k)));
    if (appearance && (repeated || frames.length !== 2)) fail();
    for (const duration of durations) if (duration > 0 && (repeated && duration < 1000 || frames.some((f,i) => i > 0 && (f.offset-frames[i-1].offset)*duration < 10000))) fail();
  }
}

/** Keyframe names never bind to an outside animation; transition all is finite. */
export function renderedEmbedStyle(name: string, value: string): string {
  if (name === 'transition-property') return (cssSplit(value, ',') ?? []).flatMap(p => p === 'all' ? EMBED_ANIMATABLE : [p]).join(',');
  if (name === 'transition') return (cssSplit(value, ',') ?? []).flatMap(item => {
    if (['none','initial'].includes(item)) return [item];
    const m = parseEmbedMotionItem(item, false); if (m?.name !== 'all' && !cssTokens(item)?.includes('all')) return [item];
    const rest = (cssTokens(item) ?? []).filter(t => t !== 'all').join(' ');
    return EMBED_ANIMATABLE.map(p => `${p} ${rest}`);
  }).join(',');
  return value;
}
