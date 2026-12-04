import {defaultNameGradient, NAME_GRADIENT_BLEND_MODES, nameGradientAnimation, nameGradientBackground, nameGradientImage, parseNameGradientLayers} from './name-gradient';

describe('display name gradient layers', () => {
  it('validates motion and preserves speed-controlled stillness and starting direction', () => {
    for (const motion of ['continuous', 'bounce'] as const) {
      const layer = {...defaultNameGradient(), motion};
      expect(parseNameGradientLayers([layer])).toEqual([layer]);
      expect(nameGradientAnimation([{...layer, animationSpeed:0}])).toBe('none');
      expect(nameGradientAnimation([{...layer, animationSpeed:10}])).toContain(motion === 'bounce' ? 'infinite alternate' : 'linear infinite');
      expect(nameGradientAnimation([{...layer, animationSpeed:-10}])).toContain(motion === 'bounce' ? 'alternate-reverse' : 'infinite reverse');
    }
    for (const motion of ['alternate', 'bounce; color:red', null, 1]) {
      expect(() => parseNameGradientLayers([{...defaultNameGradient(), motion}])).toThrow();
    }
  });
  it('preserves per-layer blending, defaults older layers to normal, and rejects CSS injection', () => {
    const layers = [{...defaultNameGradient(), blendMode: 'multiply' as const},
      {...defaultNameGradient(), blendMode: 'screen' as const}, defaultNameGradient()];
    expect(parseNameGradientLayers(layers)).toEqual(layers);
    expect(nameGradientBackground(layers)['background-blend-mode']).toBe('multiply, screen, normal');
    for (const blendMode of NAME_GRADIENT_BLEND_MODES) {
      expect(parseNameGradientLayers([{...defaultNameGradient(), blendMode}])[0].blendMode).toBe(blendMode);
    }
    for (const blendMode of ['unknown', 'inherit', 'multiply; color:red', 'url(https://example.com)', null, 1]) {
      expect(() => parseNameGradientLayers([{...defaultNameGradient(), blendMode}])).toThrow();
    }
  });
  it('preserves optional per-layer speeds and rejects invalid values', () => {
    const layers = [defaultNameGradient(), ...[-10, 0, 2, 10].map(animationSpeed => ({...defaultNameGradient(), animationSpeed}))];
    expect(parseNameGradientLayers(layers)).toEqual(layers);
    for (const animationSpeed of [-11, 11, NaN, Infinity, '5', null, undefined]) {
      expect(() => parseNameGradientLayers([{...defaultNameGradient(), animationSpeed}])).toThrow();
    }
  });
  it('keeps exact positions, angles, transparency, and equal-position hard edges', () => {
    const layer = {...defaultNameGradient(), angle: 17, stops: [
      {color: '#94bbe9', position: 100}, {color: '#eeaeca80', position: 57}, {color: '#dccdb5', position: 57}]};
    expect(nameGradientImage(layer)).toBe('linear-gradient(17deg, #eeaeca80 57%, #dccdb5 57%, #94bbe9 100%)');
    expect(layer.stops[0].position).toBe(100);
    expect(parseNameGradientLayers([layer])[0]).toEqual(layer);
  });

  it('supports tiled layered patterns and rejects values outside the wire contract', () => {
    const layers = [24, 24, 12, 12, 0].map(size => ({...defaultNameGradient(), size}));
    expect(parseNameGradientLayers(layers)).toEqual(layers);
    expect(nameGradientBackground(layers)['background-size']).toBe('24px 24px, 24px 24px, 12px 12px, 12px 12px, 100% 100%');
    const ten = {...defaultNameGradient(), stops: Array.from({length:10}, (_,i)=>({color:'#ffffff',position:i*10}))};
    expect(parseNameGradientLayers([ten])[0].stops).toHaveLength(10);
    for (const bad of [[], [...layers, layers[0]], [{...ten, stops:[...ten.stops,ten.stops[0]]}],
      [{...ten, angle:361}], [{...ten, x:NaN}], [{...ten, size:Infinity}],
      [{...ten, stops:[{color:'url(https://example.com)',position:0},ten.stops[1]]}],
      [{...ten, repeating:true, stops:[{color:'#fff',position:50},{color:'#000',position:50}]}]]) {
      expect(()=>parseNameGradientLayers(bad)).toThrow();
    }
  });
});
