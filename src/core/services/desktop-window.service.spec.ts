import {TestBed} from '@angular/core/testing';
import {DESKTOP_WINDOW, DesktopWindowService} from './desktop-window.service';

describe('desktop window chrome', () => {
  const flush = async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); };
  const stop = vi.fn();
  let resized: () => void;
  const native = {
    isDecorated: vi.fn(async () => false),
    isMaximized: vi.fn(async () => false),
    onResized: vi.fn(async (callback: () => void) => { resized = callback; return stop; }),
    minimize: vi.fn(async () => {}), toggleMaximize: vi.fn(async () => {}), close: vi.fn(async () => {}),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    native.isDecorated.mockResolvedValue(false);
    native.isMaximized.mockResolvedValue(false);
    TestBed.configureTestingModule({providers: [{provide: DESKTOP_WINDOW, useValue: native}]});
  });
  afterEach(() => TestBed.resetTestingModule());

  it('tracks native maximize changes and releases the resize listener', async () => {
    const service = TestBed.inject(DesktopWindowService); await flush();
    expect(service.enabled()).toBe(true);
    expect(service.maximized()).toBe(false);
    native.isMaximized.mockResolvedValue(true); resized(); await flush();
    expect(service.maximized()).toBe(true);
    await service.act('toggleMaximize');
    await service.act('minimize');
    await service.act('close');
    expect(native.toggleMaximize).toHaveBeenCalledOnce();
    expect(native.minimize).toHaveBeenCalledOnce();
    expect(native.close).toHaveBeenCalledOnce();
    expect(service.pending()).toBe(false);
    TestBed.resetTestingModule(); expect(stop).toHaveBeenCalledOnce();
  });

  it('keeps decorated windows and browser previews free of duplicate controls', async () => {
    native.isDecorated.mockResolvedValue(true);
    const decorated = TestBed.inject(DesktopWindowService); await flush();
    expect(decorated.enabled()).toBe(false);
    await decorated.act('close'); expect(native.close).not.toHaveBeenCalled();
    expect(native.onResized).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({providers: [{provide: DESKTOP_WINDOW, useValue: null}]});
    expect(TestBed.inject(DesktopWindowService).enabled()).toBe(false);
  });
});
