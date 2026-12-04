import {parseProfileColor} from './profile-color';

export const NAME_GRADIENT_BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion',
  'hue', 'saturation', 'color', 'luminosity'] as const;
export type NameGradientBlendMode = typeof NAME_GRADIENT_BLEND_MODES[number];

export interface NameGradientStop { color: string; position: number; }
export interface NameGradientLayer {
  type: 'linear' | 'radial' | 'conic';
  angle: number;
  repeating: boolean;
  /** 0 is static. Missing values inherit the saved whole-gradient speed. */
  animationSpeed?: number;
  /** Missing values keep the existing continuous motion. */
  motion?: 'continuous' | 'bounce';
  /** Blends this layer with the layers below it; omitted means normal. */
  blendMode?: NameGradientBlendMode;
  /** Zero fills the name; positive values repeat a square tile in CSS pixels. */
  size: number;
  x: number;
  y: number;
  stops: NameGradientStop[];
}

export const MAX_GRADIENT_LAYERS = 5;
export const MAX_GRADIENT_STOPS = 10;

export function defaultNameGradient(): NameGradientLayer {
  return {type: 'linear', angle: 90, repeating: false, size: 0, x: 0, y: 0,
    stops: [{color: '#eeaeca', position: 0}, {color: '#dccdb5', position: 57}, {color: '#94bbe9', position: 100}]};
}

/** Validate untrusted profile data before interpolating any values into CSS. */
export function parseNameGradientLayers(value: unknown): NameGradientLayer[] {
  const fail = (): never => { throw new Error('Invalid display name gradient layers.'); };
  const number = (v: unknown, min: number, max: number): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fail();
  const object = (v: unknown): Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : fail();
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_GRADIENT_LAYERS) return fail();
  return value.map(raw => {
    const layer = object(raw);
    if (Object.keys(layer).some(key => !['type','angle','repeating','animationSpeed','motion','blendMode','size','x','y','stops'].includes(key))
      || !['linear','radial','conic'].includes(String(layer['type'])) || typeof layer['repeating'] !== 'boolean'
      || !Array.isArray(layer['stops']) || layer['stops'].length < 2 || layer['stops'].length > MAX_GRADIENT_STOPS) return fail();
    const stops = layer['stops'].map(rawStop => {
      const stop = object(rawStop);
      if (Object.keys(stop).some(key => !['color','position'].includes(key)) || typeof stop['color'] !== 'string') return fail();
      const color = parseProfileColor(stop['color']);
      if (!color) return fail();
      return {color, position: number(stop['position'], 0, 100)};
    });
    if (layer['repeating'] && Math.max(...stops.map(s => s.position)) === Math.min(...stops.map(s => s.position))) return fail();
    if (Object.hasOwn(layer, 'blendMode') && !NAME_GRADIENT_BLEND_MODES.includes(layer['blendMode'] as NameGradientBlendMode)) return fail();
    if (Object.hasOwn(layer, 'motion') && layer['motion'] !== 'continuous' && layer['motion'] !== 'bounce') return fail();
    return {type: layer['type'] as NameGradientLayer['type'], angle: number(layer['angle'], 0, 360),
      repeating: layer['repeating'],
      ...(Object.hasOwn(layer, 'animationSpeed') ? {animationSpeed: number(layer['animationSpeed'], -10, 10)} : {}),
      ...(Object.hasOwn(layer, 'motion') ? {motion: layer['motion'] as NameGradientLayer['motion']} : {}),
      ...(Object.hasOwn(layer, 'blendMode') ? {blendMode: layer['blendMode'] as NameGradientBlendMode} : {}),
      size: number(layer['size'], 0, 256), x: number(layer['x'], -256, 256),
      y: number(layer['y'], -256, 256), stops};
  });
}

export function nameGradientImage(layer: NameGradientLayer, phase?: string): string {
  const sorted = [...layer.stops].sort((a, b) => a.position - b.position);
  // Repeating gradients wrap over their stop span, which need not be 100%.
  // Move exactly one period so the animation's end matches its beginning.
  const shift = phase && (layer.repeating
    ? `var(${phase}) * ${(sorted[sorted.length - 1].position - sorted[0].position) / 100}`
    : `var(${phase})`);
  const stops = sorted
    .map(stop => `${parseProfileColor(stop.color) ?? '#000000'} ${phase
      ? `calc(${shift} + ${stop.position}%)` : `${stop.position}%`}`).join(', ');
  const prefix = layer.repeating ? 'repeating-' : '';
  const direction = layer.type === 'linear' ? `${layer.angle}deg` : layer.type === 'conic' ? `from ${layer.angle}deg` : 'circle';
  return `${prefix}${layer.type}-gradient(${direction}, ${stops})`;
}

export function nameGradientBackground(layers: NameGradientLayer[], inheritedSpeed?: number): Record<string, string> {
  return {
    'background-image': layers.map((layer, index) => nameGradientImage(layer,
      inheritedSpeed !== undefined && (layer.animationSpeed ?? inheritedSpeed) !== 0
        ? `--display-name-gradient-phase-${index}` : undefined)).join(', '),
    'background-size': layers.map(layer => layer.size ? `${layer.size}px ${layer.size}px` : '100% 100%').join(', '),
    'background-position': layers.map(layer => `${layer.x}px ${layer.y}px`).join(', '),
    'background-repeat': layers.map(layer => layer.size ? 'repeat' : 'no-repeat').join(', '),
    'background-blend-mode': layers.map(layer => layer.blendMode ?? 'normal').join(', '),
  };
}

/** Shared timing for the display name and the editor's combined preview. */
export function nameGradientAnimation(layers: NameGradientLayer[], inheritedSpeed = 0): string {
  return layers.flatMap((layer, index) => {
    const speed = layer.animationSpeed ?? inheritedSpeed;
    const direction = layer.motion === 'bounce' ? (speed < 0 ? ' alternate-reverse' : ' alternate') : (speed < 0 ? ' reverse' : '');
    return speed !== 0 ? [`display-name-gradient-loop-${index} ${12 - Math.abs(speed)}s linear infinite${direction}`] : [];
  }).join(', ') || 'none';
}
