import { describe, expect, it } from 'vitest';

import { displayNameStyleLayers } from './display-name-style';
import {defaultNameGradient} from '@core/utils/name-gradient';

describe('displayNameStyleLayers', () => {
  it('applies the selected font to the shared fill and outline container with Noto fallback', () => {
    const layers = displayNameStyleLayers({effect:'solid', colorStop1:'#fff', letterSpacing:0,
      font:'permanent-marker', outlineColor:'#000', outlineWidth:2})!;
    expect(layers.container['font-family']).toBe("'Pulchra Permanent Marker', var(--font-sans)");
    expect(layers.container['font-weight']).toBe('400');
    expect(layers.outline).not.toBeNull();
  });

  it('keeps saved animated gradients static until explicitly enabled', () => {
    const style = {effect: 'gradient' as const, type: 'horizontal' as const,
      animationSpeed: 8, animated: true, colorStop1: '#fff', colorStop2: '#000', letterSpacing: 0,
      layers: [-10, 2, 0].map(animationSpeed => ({...defaultNameGradient(), animationSpeed, blendMode: 'multiply' as const}))};
    const fill = displayNameStyleLayers(style)!.fill;
    expect(fill['animation']).toBe('none');
    expect(fill['background-image']).not.toContain('--display-name-gradient-phase');
    expect(fill['background-blend-mode']).toBe('multiply, multiply, multiply');
    const {layers, ...legacy} = style;
    expect(displayNameStyleLayers(legacy)!.fill['animation']).toBe('none');
  });
  it('animates layers at independent speeds while leaving a zero-speed layer static', () => {
    const style = {effect: 'gradient' as const, type: 'horizontal' as const,
      animationSpeed: 7, animated: true, colorStop1: '#fff', colorStop2: '#000', letterSpacing: 0,
      layers: [-10, 2, 0].map(animationSpeed => ({...defaultNameGradient(), animationSpeed}))};
    const fill = displayNameStyleLayers(style, true)!.fill;
    expect(fill['animation']).toBe('display-name-gradient-loop-0 2s linear infinite reverse, display-name-gradient-loop-1 10s linear infinite');
    expect(fill['background-image']).toContain('var(--display-name-gradient-phase-0)');
    expect(fill['background-image']).toContain('var(--display-name-gradient-phase-1)');
    expect(fill['background-image']).not.toContain('var(--display-name-gradient-phase-2)');
    expect(displayNameStyleLayers({...style, layers: [style.layers[1], style.layers[0], style.layers[2]]}, true)!.fill['animation'])
      .toBe('display-name-gradient-loop-0 10s linear infinite, display-name-gradient-loop-1 2s linear infinite reverse');
  });

  it('uses the old shared speed only for layers without a speed', () => {
    const style = {effect: 'gradient' as const, type: 'horizontal' as const,
      animationSpeed: 7, animated: true, colorStop1: '#fff', colorStop2: '#000', letterSpacing: 0,
      layers: [defaultNameGradient(), {...defaultNameGradient(), animationSpeed: 0}]};
    expect(displayNameStyleLayers(style, true)!.fill['animation']).toBe('display-name-gradient-loop-0 5s linear infinite');
    expect(displayNameStyleLayers({...style, animated: false}, true)!.fill['animation']).toBe('none');
  });
  it('keeps the gradient fill above a separate outline layer', () => {
    const layers = displayNameStyleLayers({
      effect: 'gradient',
      type: 'horizontal',
      animationSpeed: 8,
      colorStop1: '#123456',
      colorStop2: '#abcdef',
      glowColor: '#fedcba',
      glowRadius: 20,
      glowIntensity: 60,
      outlineColor: '#112233',
      outlineWidth: 6,
      letterSpacing: 3,
    }, true);

    expect(layers?.fill).toEqual(
      expect.objectContaining({
        'background-image': 'repeating-linear-gradient(to right, #123456 calc(var(--display-name-gradient-phase) + 0%), #abcdef calc(var(--display-name-gradient-phase) + 50%), #123456 calc(var(--display-name-gradient-phase) + 100%))',
        animation: 'display-name-gradient-loop 4s linear infinite',
      }),
    );
    expect(layers?.outline).toEqual(
      expect.objectContaining({
        '-webkit-text-stroke': '0.375em #112233',
        '-webkit-text-fill-color': 'transparent',
      }),
    );
    expect(layers?.container).toEqual(
      expect.objectContaining({
        filter: expect.stringContaining('drop-shadow(0 0 0.5em'),
        'letter-spacing': '0.1875em',
        '--outline-width': '0.375em',
        '--effect-bleed': '1.25em',
      }),
    );
    expect(layers?.fill).not.toHaveProperty('-webkit-text-stroke');
    expect(
      displayNameStyleLayers({
        effect: 'gradient',
        type: 'horizontal',
        animationSpeed: 5,
        colorStop1: '#123456',
        colorStop2: '#abcdef',
        glowColor: '#fedcba',
        glowRadius: 14,
        glowIntensity: 75,
        letterSpacing: 0,
      })?.container,
    ).not.toHaveProperty('text-shadow');
  });

  it('keeps gradient styles independent of when they are computed or mounted', () => {
    const style = {
      effect: 'gradient' as const,
      type: 'horizontal' as const,
      animationSpeed: 8,
      colorStop1: '#123456',
      colorStop2: '#abcdef',
      letterSpacing: 0,
    };

    expect(displayNameStyleLayers(style, true)?.fill).not.toHaveProperty('animation-delay');
    expect(displayNameStyleLayers(style, true)).toEqual(displayNameStyleLayers({...style}, true));
  });
});

it('offsets effects without moving the fill, with room for shifted outlines', () => {
  const result = displayNameStyleLayers({effect:'solid',colorStop1:'#fff',letterSpacing:0,
    glowColor:'#f00',glowRadius:12,glowIntensity:50,glowOffsetX:-4,glowOffsetY:6,
    outlineColor:'#000',outlineWidth:8,outlineOffsetX:0,outlineOffsetY:6})!;
  expect(result.outline?.['transform']).toBe('translate(0em, 0.375em)');
  expect(result.fill).not.toHaveProperty('transform');
  expect(result.container['filter']).toBe('drop-shadow(-0.25em 0.375em 0.75em color-mix(in srgb, #f00 50%, transparent))');
  expect(result.container['--effect-bleed']).toBe('1.125em');
});
