import {NAME_FONTS} from '@core/utils/name-fonts';
import {DISPLAY_NAME_STYLE_LIMITS} from '@core/services/user.service';
import {MAX_GRADIENT_LAYERS, MAX_GRADIENT_STOPS, NAME_GRADIENT_BLEND_MODES, type NameGradientLayer} from '@core/utils/name-gradient';

export const NAME_STYLE_PALETTE = ['#ffffff', '#111827', '#64748b', '#ef4444', '#f97316', '#f59e0b',
  '#facc15', '#a3e635', '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#38bdf8', '#3b82f6',
  '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#f9a8d4', '#c4b5fd'];

export function randomNameStyle(random = Math.random) {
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
  const displayNameFill = pick(['default', 'solid', 'gradient'] as const);
  const layers: NameGradientLayer[] | null = displayNameFill === 'gradient'
    ? Array.from({length: count(1, MAX_GRADIENT_LAYERS)}, () => {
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
  const glowEnabled = random() < 0.5;
  const outlineEnabled = random() < 0.5;
  return {layers, values: {displayNameFill,
    ...(displayNameFill === 'solid' ? {colorStop1: color()} : {}),
    glowEnabled, outlineEnabled,
    ...(glowEnabled ? {glowColor: color(), glowRadius: range(DISPLAY_NAME_STYLE_LIMITS.glowRadius),
      glowOffsetX: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset), glowOffsetY: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset),
      glowIntensity: range(DISPLAY_NAME_STYLE_LIMITS.glowIntensity, 5)} : {}),
    ...(outlineEnabled ? {outlineOffsetX: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset), outlineOffsetY: range(DISPLAY_NAME_STYLE_LIMITS.effectOffset), outlineColor: color(), outlineWidth: range(DISPLAY_NAME_STYLE_LIMITS.outlineWidth)} : {}),
    letterSpacing: range(DISPLAY_NAME_STYLE_LIMITS.letterSpacing),
    nameFont: pick(NAME_FONTS).id}};
}
