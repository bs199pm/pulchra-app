import {NAME_FONTS} from '@core/utils/name-fonts';
import {DISPLAY_NAME_STYLE_LIMITS} from '@core/services/user.service';
import {MAX_GRADIENT_LAYERS, MAX_GRADIENT_STOPS, NAME_GRADIENT_BLEND_MODES, type NameGradientLayer} from '@core/utils/name-gradient';

export const NAME_STYLE_PALETTE = ['#ffffff', '#111827', '#64748b', '#ef4444', '#f97316', '#f59e0b',
  '#facc15', '#a3e635', '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#38bdf8', '#3b82f6',
  '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#f9a8d4', '#c4b5fd'];

export const NAME_STYLE_FEATURES = ['font', 'fill', 'glow', 'outline', 'letter spacing'] as const;
export const EFFECT_FIELDS = {
  glow: ['glow color', 'glow size', 'glow intensity', 'glow horizontal offset', 'glow vertical offset'],
  outline: ['outline color', 'outline width', 'outline horizontal offset', 'outline vertical offset'],
} as const;
const FILL_TYPES = ['default', 'solid', 'gradient'] as const;
export type DisplayNameFillChoice = typeof FILL_TYPES[number];
export type NameStyleFeature = typeof NAME_STYLE_FEATURES[number] | 'fill type' | typeof EFFECT_FIELDS[keyof typeof EFFECT_FIELDS][number];

export function randomNameStyle(
  random = Math.random,
  locked: ReadonlySet<NameStyleFeature> = new Set(),
  currentFill?: DisplayNameFillChoice,
  layerCount?: number,
) {
  const integer = (min: number, max: number, step = 1) => min + Math.floor(random() * (Math.floor((max - min) / step) + 1)) * step;
  const pick = <T>(values: readonly T[]): T => values[integer(0, values.length - 1)];
  const color = () => pick(NAME_STYLE_PALETTE);
  const range = (limits: {min: number; max: number}, step = 1) => integer(limits.min, limits.max, step);
  const count = (min: number, max: number) => {
    let result = min;
    // Each successive addition has half the previous addition's probability.
    for (let chance = 0.5; result < max && random() < chance; chance /= 2) result++;
    return result;
  };
  const displayNameFill = locked.has('fill') ? undefined
    : locked.has('fill type') ? currentFill : pick(FILL_TYPES);
  const layers: NameGradientLayer[] | null = displayNameFill === 'gradient'
    ? Array.from({length: layerCount ?? count(1, MAX_GRADIENT_LAYERS)}, () => {
      const stops = Array.from({length: count(2, MAX_GRADIENT_STOPS)}, () => ({color: color(), position: integer(0, 100)}));
      const repeating = random() < 0.5;
      if (repeating && stops.every(stop => stop.position === stops[0].position)) {
        // A repeating gradient must have a nonzero period.
        stops[1].position = (stops[0].position + integer(1, 100)) % 101;
      }
      return {type: pick(['linear', 'radial', 'conic'] as const), angle: integer(0, 360), repeating,
        animationSpeed: integer(-10, 10), blendMode: pick(NAME_GRADIENT_BLEND_MODES),
        size: integer(0, 256), x: integer(-256, 256), y: integer(-256, 256),
        stops: stops.sort((a, b) => a.position - b.position)};
    }) : null;
  const rollEffect = (effect: keyof typeof EFFECT_FIELDS) => {
    if (locked.has(effect)) return undefined;
    return EFFECT_FIELDS[effect].some(field => locked.has(field)) || random() < 0.5;
  };
  const glowEnabled = rollEffect('glow');
  const outlineEnabled = rollEffect('outline');
  return {layers, values: {
    ...(displayNameFill !== undefined ? {displayNameFill} : {}),
    ...(displayNameFill === 'solid' ? {colorStop1: color()} : {}),
    ...(glowEnabled !== undefined ? {glowEnabled} : {}),
    ...(outlineEnabled !== undefined ? {outlineEnabled} : {}),
    ...(glowEnabled && !locked.has('glow color') ? {glowColor: color()} : {}),
    ...(glowEnabled && !locked.has('glow size') ? {glowRadius: range(DISPLAY_NAME_STYLE_LIMITS.glowRadius)} : {}),
    ...(glowEnabled && !locked.has('glow horizontal offset') ? {glowOffsetX: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
    ...(glowEnabled && !locked.has('glow vertical offset') ? {glowOffsetY: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
    ...(glowEnabled && !locked.has('glow intensity') ? {glowIntensity: range(DISPLAY_NAME_STYLE_LIMITS.glowIntensity, 5)} : {}),
    ...(outlineEnabled && !locked.has('outline horizontal offset') ? {outlineOffsetX: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
    ...(outlineEnabled && !locked.has('outline vertical offset') ? {outlineOffsetY: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset)} : {}),
    ...(outlineEnabled && !locked.has('outline color') ? {outlineColor: color()} : {}),
    ...(outlineEnabled && !locked.has('outline width') ? {outlineWidth: range(DISPLAY_NAME_STYLE_LIMITS.outlineWidth)} : {}),
    ...(!locked.has('letter spacing') ? {letterSpacing: range(DISPLAY_NAME_STYLE_LIMITS.letterSpacing)} : {}),
    ...(!locked.has('font') ? {nameFont: pick(NAME_FONTS).id} : {}),
  }};
}
