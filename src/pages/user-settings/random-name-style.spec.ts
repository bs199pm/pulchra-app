import {NAME_FONTS} from '@core/utils/name-fonts';
import {randomNameStyle, NAME_STYLE_PALETTE} from './random-name-style';
import {parseNameGradientLayers} from '@core/utils/name-gradient';

describe('name style randomization', () => {
  it('gives every registered font an equal interval, including default', () => {
    NAME_FONTS.forEach((font, index) => {
      for (const fraction of [0, 0.5, 0.999999]) {
        expect(randomNameStyle(() => (index + fraction) / NAME_FONTS.length).values.nameFont).toBe(font.id);
      }
    });
  });

  it.each([[0, 'default'], [1 / 3, 'solid'], [2 / 3, 'gradient']] as const)('uses equal fill intervals at %s', (value, fill) => {
    expect(randomNameStyle(() => value).values.displayNameFill).toBe(fill);
  });

  it('can reach maximum layer and stop counts and minimum values without invalid repeating stops', () => {
    let first = true;
    const result = randomNameStyle(() => { if (first) { first = false; return 0.9; } return 0; });
    expect(result.layers).toHaveLength(5);
    for (const layer of result.layers!) {
      expect(layer.stops).toHaveLength(10);
      expect(layer.animationSpeed).toBe(-10);
      expect(layer.x).toBe(-256);
      expect(layer.stops.every(stop => NAME_STYLE_PALETTE.includes(stop.color))).toBe(true);
    }
    expect(() => parseNameGradientLayers(result.layers)).not.toThrow();
    expect(result.values.glowEnabled).toBe(true);
    expect(result.values.outlineEnabled).toBe(true);
  });

  it('reaches maximum numeric values with minimum counts and effects off', () => {
    const result = randomNameStyle(() => 0.999999);
    expect(result.layers).toHaveLength(1);
    expect(result.layers![0]).toMatchObject({angle: 360, size: 256, x: 256, y: 256, animationSpeed: 10});
    expect(result.layers![0].stops).toHaveLength(2);
    expect(result.values).toMatchObject({glowEnabled: false, outlineEnabled: false, letterSpacing: 6});
    expect(() => parseNameGradientLayers(result.layers)).not.toThrow();
  });

  it('halves the conditional chance for each additional layer and stop', () => {
    let first = true;
    const result = randomNameStyle(() => { if (first) { first = false; return 0.9; } return 0.2; });
    expect(result.layers).toHaveLength(3);
    expect(result.layers!.every(layer => layer.stops.length === 4)).toBe(true);
  });
});

it('keeps randomized glow and outline offsets within -6 through 6', () => {
  for (let i = 0; i < 200; i++) {
    const {values} = randomNameStyle();
    for (const offset of [values.glowOffsetX, values.glowOffsetY, values.outlineOffsetX, values.outlineOffsetY]) {
      if (offset === undefined) continue;
      expect(offset).toBeGreaterThanOrEqual(-6);
      expect(offset).toBeLessThanOrEqual(6);
    }
  }
});
