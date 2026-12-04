import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import axe from 'axe-core';
import {routes} from './app.routes';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {FixturePresentationClient} from '@core/services/fixture-client';

describe('production UI routes', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({providers: [
      provideRouter(routes),
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
    ]});
  });

  it('lazy-loads every titled product route with native keyboard controls and landmarks', async () => {
    const harness = await RouterTestingHarness.create();
    for (const [path, title] of [
      ['/status', 'What this device can truthfully report'],
      ['/message-boards', 'Message boards'],
      ['/administration', 'Administration'],
      ['/network', 'Network'],
      ['/community-hub', 'Community Hub'],
    ] as const) {
      await harness.navigateByUrl(path);
      await harness.fixture.whenStable();
      const root = harness.routeNativeElement as HTMLElement;
      expect(root.querySelector('h1')?.textContent).toContain(title);
      expect(root.querySelectorAll('button').length).toBeGreaterThan(0);
      expect(Array.from(root.querySelectorAll('button')).every((button) => button.type === 'button' || button.type === 'submit')).toBe(true);
      const nonSpartanButtons = Array.from(root.querySelectorAll('button')).filter(
        (button) =>
          !(
            [
              'alert-dialog-action',
              'alert-dialog-cancel',
              'button',
              'collapsible-trigger',
              'dropdown-menu-item',
              'sidebar-group-label',
              'sidebar-menu-button',
              'sidebar-trigger',
              'sidebar-rail',
              'tabs-trigger',
            ].includes(
              button.getAttribute('data-slot') ?? '',
            ) ||
            (button.getAttribute('role') === 'checkbox' &&
              button.closest('hlm-checkbox')?.getAttribute('data-slot') === 'checkbox') ||
            (button.getAttribute('role') === 'switch' &&
              button.closest('hlm-switch')?.getAttribute('data-slot') === 'switch') ||
            button.matches('.call-focus-target, .call-popout-preview')
          ),
      );
      expect(nonSpartanButtons.map((button) => button.outerHTML)).toEqual([]);
      expect(
        Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea'))
          .every((field) => (field.labels?.length ?? 0) > 0),
      ).toBe(true);
      expect(
        Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea'))
          .every((field) =>
            ['input', 'input-group-control', 'native-select', 'textarea'].includes(
              field.getAttribute('data-slot') ?? '',
            ),
          ),
      ).toBe(true);
    }
  });

  it('passes automated accessibility checks on every loaded route', async () => {
    const getContext = mockCanvasForAxe();
    const harness = await RouterTestingHarness.create();
    for (const path of ['/status', '/message-boards', '/administration', '/network', '/community-hub']) {
      await harness.navigateByUrl(path);
      await harness.fixture.whenStable();
      const result = await axe.run(harness.routeNativeElement as HTMLElement);
      expect(result.violations).toEqual([]);
    }
    getContext.mockRestore();
  });

  it('redirects the legacy content URL to message boards', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/content');
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/message-boards');
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Message boards');
  });

  it('does not render raw secret, key, receipt, ciphertext, or filesystem-path fields', async () => {
    const harness = await RouterTestingHarness.create();
    for (const path of ['/message-boards', '/administration', '/network', '/community-hub']) {
      await harness.navigateByUrl(path);
      await harness.fixture.whenStable();
      const root = harness.routeNativeElement as HTMLElement;
      const text = (root.textContent ?? '').toLowerCase();
      expect(text).not.toContain('private key');
      expect(text).not.toContain('raw receipt');
      expect(text).not.toContain('ciphertext');
      expect(text).not.toContain('filesystem path input');
      expect(root.querySelector('input[type="file"]')).toBeNull();
      expect(root.querySelector('input[type="password"]')).toBeNull();
    }
  });

  it('disables every rendered membership and governance mutation while last-common reads remain available', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/administration');
    await harness.fixture.whenStable();
    const root = harness.routeNativeElement as HTMLElement;
    for (const copy of [
      'Create invitation',
      'Accept invitation',
      'Create proposal',
      'Confirm proposal approval',
      'Confirm device enrollment',
      'Confirm device revocation',
      'Confirm recovery',
      'Choose destination and confirm export',
    ]) {
      expect(findButton(root, copy).disabled).toBe(true);
    }
    expect(findButton(root, 'Refresh view').disabled).toBe(false);
  });
});

function findButton(root: HTMLElement, copy: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.includes(copy));
  if (button === undefined) throw new Error(`Missing button: ${copy}`);
  return button;
}

function mockCanvasForAxe() {
  const canvas = document.createElement('canvas');
  const pixels = new Uint8ClampedArray(4 * 30 * 30).fill(255);
  const context = {
    canvas,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
    measureText: (text: string) => ({width: Math.max(20, text.length * 20)}),
    fillText: () => undefined,
    clearRect: () => undefined,
    getImageData: () => ({data: pixels}),
  } as unknown as CanvasRenderingContext2D;
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
}
