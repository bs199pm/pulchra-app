import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {DESKTOP_WINDOW} from '../services/desktop-window.service';
import {CaptureProtectionService} from '../services/capture-protection.service';
import {CaptureProtectionDirective} from './capture-protection.directive';
import {CaptureRegion} from '../../shared/components/capture-region/capture-region';

@Component({
  imports: [CaptureRegion],
  template: '<span>Public</span><capture-region><strong>Private</strong></capture-region>',
})
class RegionHost {}

@Component({
  imports: [CaptureProtectionDirective],
  template: `
    @if (first()) { <section *captureProtection>First</section> }
    @if (second()) { <aside *captureProtection="true; else unavailable">Second</aside> }
    <ng-template #unavailable>Unavailable</ng-template>
  `,
})
class Host {
  readonly first = signal(true);
  readonly second = signal(true);
}

describe('capture protection', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('moves only the selected content and closes its child window on teardown', async () => {
    const doc = document.implementation.createHTMLDocument();
    const child = {document:doc, closed:false};
    const popup = vi.spyOn(window, 'open').mockReturnValue(child as unknown as Window);
    const captureRegion = {create: async () => 'test', bounds: async () => true, close: vi.fn(async () => {})};
    const setCaptureProtection = vi.fn();
    TestBed.configureTestingModule({providers: [{provide: DESKTOP_WINDOW, useValue: {captureRegion, setCaptureProtection}}]});
    try {
      const fixture = TestBed.createComponent(RegionHost);
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1);
      expect(fixture.nativeElement.textContent).toBe('Public');
      expect(doc.body.textContent).toBe('Private');
      expect(setCaptureProtection).not.toHaveBeenCalled();
      fixture.destroy();
      expect(captureRegion.close).toHaveBeenCalledWith('test');
    } finally { popup.mockRestore(); }
  });

  it('keeps region content inline on unsupported platforms', async () => {
    TestBed.configureTestingModule({providers: [{provide: DESKTOP_WINDOW, useValue: null}]});
    const fixture = TestBed.createComponent(RegionHost);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toBe('PublicPrivate');
  });

  it('reveals both sections after activation and restores capture after the last removal', async () => {
    const setCaptureProtection = vi.fn(async (enabled: boolean) => enabled);
    TestBed.configureTestingModule({providers: [{provide: DESKTOP_WINDOW, useValue: {setCaptureProtection}}]});
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent.trim()).toBe('');
    await vi.advanceTimersByTimeAsync(50);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent.trim()).toBe('FirstSecond');
    fixture.componentInstance.first.set(false);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(50);
    expect(setCaptureProtection.mock.calls).toEqual([[true]]);
    fixture.destroy();
    await vi.advanceTimersByTimeAsync(50);
    expect(setCaptureProtection.mock.calls).toEqual([[true], [false]]);
  });

  it('never creates private views in an unsupported browser', async () => {
    TestBed.configureTestingModule({providers: [{provide: DESKTOP_WINDOW, useValue: null}]});
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(50);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent.trim()).toBe('Unavailable');
  });

  it('ignores a cancelled activation and keeps protection across a quick handoff', async () => {
    const setCaptureProtection = vi.fn(async (enabled: boolean) => enabled);
    TestBed.configureTestingModule({providers: [{provide: DESKTOP_WINDOW, useValue: {setCaptureProtection}}]});
    const protection = TestBed.inject(CaptureProtectionService);
    const first = protection.acquire();
    first.release();
    first.release();
    const second = protection.acquire();
    await vi.advanceTimersByTimeAsync(100);
    expect(await first.ready).toBe(false);
    expect(await second.ready).toBe(true);
    expect(setCaptureProtection.mock.calls).toEqual([[true]]);
    second.release();
    await vi.advanceTimersByTimeAsync(50);
    expect(setCaptureProtection.mock.calls).toEqual([[true], [false]]);
  });
});
