import type {DisplayNameStyle} from '../services/user.service';
import type {NameGradientLayer} from './name-gradient';

const MAX_STYLE_BYTES = 16384;
// Wire order is fixed for pns3. Changing these tables requires a new version.
const TYPES = ['linear', 'radial', 'conic'] as const;
const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge',
  'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'] as const;
const FIELDS = ['angle', 'size', 'x', 'y', 'animationSpeed'] as const;
const OFFSETS = ['glowOffsetX', 'glowOffsetY', 'outlineOffsetX', 'outlineOffsetY'] as const;
const DEFAULTS = [90, 0, 0, 0, 0];

class Writer {
  bytes: number[] = [];
  byte(value: number) { this.bytes.push(value); }
  number(value: number) {
    if (!Number.isFinite(value)) throw new Error('Invalid style number');
    if (Number.isInteger(value) && value >= 0 && value < 254) this.byte(value);
    else {
      const integer = Number.isInteger(value) && value >= -32768 && value <= 32767;
      this.byte(integer ? 254 : 255);
      const buffer = new ArrayBuffer(integer ? 2 : 8);
      const view = new DataView(buffer);
      if (integer) view.setInt16(0, value); else view.setFloat64(0, value);
      this.bytes.push(...new Uint8Array(buffer));
    }
  }
  color(value: string) {
    if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) {
      this.byte((value.length - 1) / 2);
      for (let i = 1; i < value.length; i += 2) this.byte(parseInt(value.slice(i, i + 2), 16));
    } else if (/^var\(--[a-z0-9-]{1,64}\)$/.test(value)) {
      const bytes = new TextEncoder().encode(value.slice(6, -1));
      this.byte(0); this.byte(bytes.length); this.bytes.push(...bytes);
    } else throw new Error('Invalid style color');
  }
}

class Reader {
  offset = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  byte(): number {
    if (this.offset >= this.bytes.length) throw new Error('Truncated style');
    return this.bytes[this.offset++];
  }
  number(): number {
    const tag = this.byte();
    if (tag < 254) return tag;
    const bytes = Uint8Array.from({length: tag === 254 ? 2 : 8}, () => this.byte());
    const view = new DataView(bytes.buffer);
    const value = tag === 254 ? view.getInt16(0) : view.getFloat64(0);
    if (!Number.isFinite(value)) throw new Error('Invalid style number');
    return value;
  }
  color(): string {
    const tag = this.byte();
    if (tag === 3 || tag === 4) return '#' + Array.from({length: tag}, () => this.byte().toString(16).padStart(2, '0')).join('');
    if (tag !== 0) throw new Error('Invalid style color');
    const length = this.byte();
    if (length < 1 || length > 64) throw new Error('Invalid color variable');
    const name = String.fromCharCode(...Array.from({length}, () => this.byte()));
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error('Invalid color variable');
    return `var(--${name})`;
  }
}

/** pns3: fixed-order binary, optional default fields, RGB(A) bytes, optional raw DEFLATE. */
export async function encodeNameStyleCode(style: DisplayNameStyle | null): Promise<string> {
  const w = new Writer();
  if (!style) w.byte(0);
  else {
    const offsetMask = OFFSETS.reduce((mask, field, i) => mask | (style[field] !== undefined ? 1 << i : 0), 0);
    w.byte((style.effect === 'solid' ? 1 : 2) | (style.glowColor ? 4 : 0) |
      (style.outlineColor ? 8 : 0) | (style.letterSpacing ? 16 : 0) | (style.font ? 32 : 0) | (offsetMask ? 64 : 0));
    if (style.font) {
      if (!/^[a-z0-9-]{1,64}$/.test(style.font)) throw new Error('Invalid font ID');
      w.byte(style.font.length);
      for (const char of style.font) w.byte(char.charCodeAt(0));
    }
    if (style.letterSpacing) w.number(style.letterSpacing);
    if (style.glowColor) { w.color(style.glowColor); w.number(style.glowRadius!); w.number(style.glowIntensity!); }
    if (style.outlineColor) { w.color(style.outlineColor); w.number(style.outlineWidth!); }
    if (offsetMask) {
      w.byte(offsetMask);
      OFFSETS.forEach((field, i) => { if (offsetMask & (1 << i)) w.number(style[field]!); });
    }
    if (style.effect === 'solid') w.color(style.colorStop1);
    else {
      // The settings editor always supplies layers; summary fields are derived on import.
      if (!style.layers?.length || style.layers.length > 5) throw new Error('Invalid gradient layers');
      w.byte(style.layers.length);
      for (const layer of style.layers) {
        const blend = BLENDS.indexOf(layer.blendMode ?? 'normal');
        const type = TYPES.indexOf(layer.type);
        if (blend < 0 || type < 0) throw new Error('Invalid gradient layer');
        w.byte(type | (layer.repeating ? 4 : 0) | (blend << 3));
        const values = FIELDS.map(field => field === 'animationSpeed'
          ? (layer.animationSpeed ?? (style.animated === false ? 0 : style.animationSpeed)) : layer[field]);
        if (layer.motion !== undefined && layer.motion !== 'continuous' && layer.motion !== 'bounce') throw new Error('Invalid gradient motion');
        // Reserved mask bits extend pns3 without changing existing field/table order.
        w.byte(values.reduce((mask, value, i) => mask | (value !== DEFAULTS[i] ? 1 << i : 0), 0)
          | (layer.motion !== undefined ? 32 : 0) | (layer.motion === 'bounce' ? 64 : 0));
        values.forEach((value, i) => { if (value !== DEFAULTS[i]) w.number(value); });
        if (layer.stops.length < 2 || layer.stops.length > 10) throw new Error('Invalid gradient stops');
        w.byte(layer.stops.length);
        for (const stop of layer.stops) { w.color(stop.color); w.number(stop.position); }
      }
    }
  }
  const raw = new Uint8Array(w.bytes);
  const compressed = new Uint8Array(await new Response(new Blob([raw]).stream()
    .pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const useCompression = compressed.length < raw.length;
  const bytes = [useCompression ? 1 : 0, ...(useCompression ? compressed : raw)];
  return 'pns3:' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeNameStyleCode(code: string): Promise<DisplayNameStyle | null> {
  if (code.length > MAX_STYLE_BYTES || !/^pns3:[A-Za-z0-9_-]+$/.test(code)) throw new Error('Unsupported style code');
  let bytes = Uint8Array.from(atob(code.slice(5).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const compression = bytes[0];
  bytes = bytes.slice(1);
  if (compression === 1) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const output: number[] = [];
    try {
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        if (output.length + value.length > MAX_STYLE_BYTES) throw new Error('Style data too large');
        output.push(...value);
      }
    } finally { await reader.cancel(); }
    bytes = new Uint8Array(output);
  } else if (compression !== 0) throw new Error('Invalid compression');
  const r = new Reader(bytes);
  const flags = r.byte();
  let style: DisplayNameStyle | null = null;
  if (flags !== 0) {
    if (flags > 127 || ![1, 2].includes(flags & 3)) throw new Error('Invalid style flags');
    let font: string | undefined;
    if (flags & 32) {
      const length = r.byte();
      if (length < 1 || length > 64) throw new Error('Invalid font ID');
      font = String.fromCharCode(...Array.from({length}, () => r.byte()));
      if (!/^[a-z0-9-]+$/.test(font)) throw new Error('Invalid font ID');
    }
    const decorations = {
      ...(font ? {font: font as NonNullable<DisplayNameStyle['font']>} : {}),
      letterSpacing: flags & 16 ? r.number() : 0,
      ...(flags & 4 ? {glowColor: r.color(), glowRadius: r.number(), glowIntensity: r.number()} : {}),
      ...(flags & 8 ? {outlineColor: r.color(), outlineWidth: r.number()} : {}),
    };
    if (flags & 64) {
      const mask = r.byte();
      if (mask < 1 || mask > 15) throw new Error('Invalid offset flags');
      OFFSETS.forEach((field, i) => { if (mask & (1 << i)) Object.assign(decorations, {[field]: r.number()}); });
    }
    if ((flags & 3) === 1) style = {effect: 'solid', colorStop1: r.color(), ...decorations};
    else {
      const count = r.byte();
      if (count < 1 || count > 5) throw new Error('Invalid layer count');
      const layers: NameGradientLayer[] = Array.from({length: count}, () => {
        const header = r.byte(), mask = r.byte();
        if (header > 126 || (header & 3) > 2 || mask > 127 || (mask & 64) && !(mask & 32)) throw new Error('Invalid layer flags');
        const values = DEFAULTS.map((value, i) => mask & (1 << i) ? r.number() : value);
        const stops = r.byte();
        if (stops < 2 || stops > 10) throw new Error('Invalid stop count');
        return {type: TYPES[header & 3], repeating: !!(header & 4), blendMode: BLENDS[header >> 3],
          angle: values[0], size: values[1], x: values[2], y: values[3], animationSpeed: values[4],
          ...(mask & 32 ? {motion: mask & 64 ? 'bounce' as const : 'continuous' as const} : {}),
          stops: Array.from({length: stops}, () => ({color: r.color(), position: r.number()}))};
      });
      style = {effect: 'gradient', type: 'horizontal', layers,
        animated: layers.some(layer => layer.animationSpeed! !== 0),
        animationSpeed: layers[0].animationSpeed!,
        colorStop1: layers[0].stops[0].color, colorStop2: layers[0].stops[1].color, ...decorations};
    }
  }
  if (r.offset !== bytes.length) throw new Error('Unexpected style data');
  return style;
}

