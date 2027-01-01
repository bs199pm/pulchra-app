import {TestBed} from '@angular/core/testing';
import {expect, it} from 'vitest';
import {defaultNameGradient, nameGradientBackground} from '@core/utils/name-gradient';
import {displayNameStyleLayers} from './display-name-style';
import {NameFill} from './name-fill';

it('blends the same swatch as the editor before masking and clears it on style changes', () => {
  const layers = (['color-dodge', 'multiply', 'luminosity'] as const).map((blendMode, i) =>
    ({...defaultNameGradient(), blendMode, animationSpeed: [10, 7, -10][i]}));
  const style = displayNameStyleLayers({effect: 'gradient', type: 'horizontal', layers, animated: true,
    colorStop1: '#ffd500', colorStop2: '#ff00a2', animationSpeed: 10, letterSpacing: -2}, true)!;
  expect(style.composite).toMatchObject(nameGradientBackground(layers, 0));
  expect(style.composite).not.toHaveProperty('background-clip');
  const fixture = TestBed.createComponent(NameFill);
  fixture.componentRef.setInput('nameText', '_APPLES_');
  fixture.componentRef.setInput('nameFill', style);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  expect(root.textContent).toBe('_APPLES_');
  expect(root.querySelector('.planes')?.getAttribute('data-name')).toBe('_APPLES_');
  expect(root.querySelector('feComposite')?.getAttribute('in2')).toBe('SourceAlpha');
  expect(root.querySelector<HTMLElement>('.paint')?.style.backgroundBlendMode).toBe('color-dodge, multiply, luminosity');
  fixture.componentRef.setInput('nameFill', null);
  fixture.detectChanges();
  expect(root.querySelector('.planes')).toBeNull();
  expect(root.classList.contains('composite-name')).toBe(false);
});
