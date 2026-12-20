import {TestBed} from '@angular/core/testing';
import {ServerSettingsPage} from './server-settings';
import {ServerStatuses} from './server-status';

describe('Server settings', () => {
  it('keeps identity management separate from editing through the nickname', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'pulchraDesktop');
    const entry = {url: 'https://primary.example', nickname: 'Pulchra', mirrors: ['https://mirror.example']};
    const calls: string[][] = [];
    Object.defineProperty(window, 'pulchraDesktop', {configurable: true, value: {
      serverList: async () => [entry],
      serverStatus: async () => ({status: 'Reachable'}),
      serverChange: async (action: string, url: string) => {
        calls.push([action, url]);
        return [entry];
      },
    }});
    try {
      TestBed.configureTestingModule({imports: [ServerSettingsPage], providers: [ServerStatuses]});
      const fixture = TestBed.createComponent(ServerSettingsPage);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const button = fixture.nativeElement.querySelector('button[aria-label="Server identity"]');
      expect(fixture.nativeElement.querySelector('button[aria-label="Edit"]')).toBeNull();
      expect(button.querySelector('ng-icon')).toBeTruthy();
      button.click();
      await fixture.whenStable();
      expect(calls).toEqual([['identity', entry.url]]);
      const nickname = fixture.nativeElement.querySelector('article button[aria-haspopup="dialog"]');
      expect(nickname.textContent.trim()).toBe(entry.nickname);
      nickname.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.querySelector<HTMLInputElement>('#server-nickname')?.value).toBe(entry.nickname);
      expect(document.querySelector<HTMLInputElement>('#server-address')?.value).toBe(entry.url);
      const mirror = document.querySelector<HTMLInputElement>('#server-mirror-0')!;
      const controls = mirror.parentElement!.querySelectorAll('button');
      expect(controls[0].getAttribute('aria-label')).toBe('Show mirror URL 1');
      expect(controls[1].getAttribute('aria-label')).toBe('Remove mirror 1');
      controls[0].click();
      fixture.detectChanges();
      expect(mirror.type).toBe('url');
      controls[1].click();
      fixture.detectChanges();
      expect(document.querySelector('#server-mirror-0')).toBeNull();
      fixture.destroy();
    } finally {
      if (previous) Object.defineProperty(window, 'pulchraDesktop', previous);
      else Reflect.deleteProperty(window, 'pulchraDesktop');
    }
  });

  it('keeps the editor open and identifies the rejected mirror', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'pulchraDesktop');
    Object.defineProperty(window, 'pulchraDesktop', {configurable: true, value: {
      serverList: async () => [],
      serverChange: async () => {
        throw Error("Error invoking remote method 'desktop:server-change': Mirror 1 failed server identity verification.");
      },
    }});
    try {
      TestBed.configureTestingModule({imports: [ServerSettingsPage], providers: [ServerStatuses]});
      const fixture = TestBed.createComponent(ServerSettingsPage);
      const page = fixture.componentInstance;
      page.editorOpen.set(true);
      page.mirrors.set([{url: 'https://other.example', visible: false}]);
      await page.change('save', 'https://primary.example', 'Primary');
      expect(page.editorOpen()).toBe(true);
      expect(page.saveError()).toBe('Mirror 1 failed server identity verification.');
      expect(page.entries()).toEqual([]);
      fixture.destroy();
    } finally {
      if (previous) Object.defineProperty(window, 'pulchraDesktop', previous);
      else Reflect.deleteProperty(window, 'pulchraDesktop');
    }
  });
});
