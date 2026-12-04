import {parseProfileColor} from './profile-color';

describe('profile color parsing', () => {
  it.each([
    ['#abc', '#aabbcc'],
    ['#abcd', '#aabbccdd'],
    ['#EC489980', '#ec489980'],
    [' ec4899 ', '#ec4899'],
    ['rgb(236, 72, 153)', '#ec4899'],
    ['RGB(236 72 153)', '#ec4899'],
    ['rgba(236, 72, 153, 0.5)', '#ec489980'],
    ['rgb(100% 0% 0% / 50%)', '#ff000080'],
    ['hsl(120, 100%, 50%)', '#00ff00'],
    ['hsla(120, 100%, 50%, 0.5)', '#00ff0080'],
    ['hsl(0.5turn 100% 50% / 25%)', '#00ffff40'],
    ['hwb(0 0% 0%)', '#ff0000'],
    ['lab(100% 0 0)', '#ffffff'],
    ['lch(100% 0 0)', '#ffffff'],
    ['oklab(100% 0 0)', '#ffffff'],
    ['oklch(1 0 0)', '#ffffff'],
    ['color(srgb 1 0 0 / 50%)', '#ff000080'],
    ['RebeccaPurple', '#663399'],
    ['transparent', '#00000000'],
    ['var(--foreground)', 'var(--foreground)'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(parseProfileColor(input)).toBe(expected);
    expect(parseProfileColor(expected)).toBe(expected);
  });

  it('maps wide-gamut colors to an API-compatible sRGB color and preserves alpha', () => {
    const result = parseProfileColor('color(display-p3 1 0 0 / 50%)');
    expect(result).toMatch(/^#[0-9a-f]{6}80$/);
    expect(parseProfileColor(result!)).toBe(result);
  });

  it.each(['', 'not a color', '#12', '#12345', 'rgb(1 2)', 'hsl(120)',
    'rgb(1, 2, 3) trailing', 'rgb(1e999 0 0)', 'url(https://example.com)',
    'red; background: blue', 'linear-gradient(red, blue)', 'inherit', 'currentColor',
    'var(--)', 'var(--foreground, red)', 'x'.repeat(257)])('rejects %s', input => {
    expect(parseProfileColor(input)).toBeNull();
  });
});
