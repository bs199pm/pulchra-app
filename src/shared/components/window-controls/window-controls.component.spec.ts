import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {DesktopWindowService} from '@core/services/desktop-window.service';
import {WindowControls} from './window-controls.component';

@Component({imports: [WindowControls], template: '<header><window-controls /></header>'})
class ChromeHost {}

describe('native chrome interaction boundary', () => {
  it('closes on primary press before focus restoration can replace the titlebar, with keyboard support', async () => {
    const act = vi.fn();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    TestBed.configureTestingModule({providers: [
      {provide: DesktopWindowService, useValue: {pending: signal(false), maximized: signal(false), act}},
    ]});
    const fixture = TestBed.createComponent(ChromeHost);
    await fixture.whenStable();
    try {
      const button = fixture.nativeElement.querySelector('[data-window-action="close"]') as HTMLButtonElement;
      button.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, button:2}));
      expect(act).not.toHaveBeenCalled();
      button.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, button:0}));
      expect(act).toHaveBeenCalledExactlyOnceWith('close');
      button.dispatchEvent(new MouseEvent('click', {bubbles:true, detail:1}));
      expect(act).toHaveBeenCalledTimes(1);
      button.click();
      expect(act).toHaveBeenCalledTimes(2);
      fixture.destroy();
    } finally {
      TestBed.resetTestingModule(); vi.unstubAllGlobals();
    }
  });

  it('keeps the replacement title bar height when the previous controls are destroyed', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({height: 40} as DOMRect);
    TestBed.configureTestingModule({providers: [
      {provide: DesktopWindowService, useValue: {pending: signal(false), maximized: signal(false), act: vi.fn()}},
    ]});
    const previous = TestBed.createComponent(ChromeHost);
    const replacement = TestBed.createComponent(ChromeHost);
    try {
      previous.detectChanges(); await previous.whenStable();
      replacement.detectChanges(); await replacement.whenStable();
      previous.destroy();
      expect(document.documentElement.style.getPropertyValue('--desktop-titlebar-height')).toBe('40px');
      replacement.destroy();
      expect(document.documentElement.style.getPropertyValue('--desktop-titlebar-height')).toBe('');
    } finally {
      TestBed.resetTestingModule(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    }
  });

  it('handles window actions without outside-click dismissal and cleans up its listeners', async () => {
    const act = vi.fn();
    const pending = signal(false);
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect = disconnect; });
    TestBed.configureTestingModule({providers: [
      {provide: DesktopWindowService, useValue: {pending, maximized: signal(false), act}},
    ]});
    const fixture = TestBed.createComponent(ChromeHost);
    fixture.detectChanges();
    await fixture.whenStable();
    const outsideClick = vi.fn();
    document.body.addEventListener('click', outsideClick, true);
    try {
      const button = fixture.nativeElement.querySelector('[data-window-action="minimize"]') as HTMLButtonElement;
      button.click();
      expect(act).toHaveBeenCalledExactlyOnceWith('minimize');
      expect(outsideClick).not.toHaveBeenCalled();
      const pointer = new Event('pointerdown', {bubbles: true, cancelable: true});
      expect(button.dispatchEvent(pointer)).toBe(false);
      pending.set(true);
      fixture.detectChanges();
      button.click();
      expect(act).toHaveBeenCalledTimes(1);
      // Normal app clicks still reach overlay listeners, including backdrop dismissal.
      document.body.click();
      expect(outsideClick).toHaveBeenCalledOnce();
      fixture.destroy();
      expect(disconnect).toHaveBeenCalledOnce();
      expect(document.documentElement.style.getPropertyValue('--desktop-titlebar-height')).toBe('');
    } finally {
      document.body.removeEventListener('click', outsideClick, true);
      TestBed.resetTestingModule();
      vi.unstubAllGlobals();
    }
  });
});
