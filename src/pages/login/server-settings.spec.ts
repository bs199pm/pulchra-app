import {TestBed} from '@angular/core/testing';
import {ServerSettingsPage} from './server-settings';
import {ServerStatuses} from './server-status';

describe('Server settings', () => {
  it('copies only the selected server name and ordered route origins beside Delete', async () => {
    const entries = [
      {nickname: 'Other', url: 'https://other.example'},
      {nickname: 'Caf? ??', url: 'https://user:pass@primary.example:8443', token: 'private',
        mirrors: ['https://z.example/?token=private', 'https://a.example/#private']},
    ];
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('pulchraDesktop', {serverList: async () => entries, serverStatus: async () => ({status: 'Reachable'})});
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
      TestBed.configureTestingModule({providers: [ServerStatuses]});
      const fixture = TestBed.createComponent(ServerSettingsPage);
      await fixture.whenStable();
      const buttons = fixture.nativeElement.querySelectorAll('article button[aria-label="Copy configuration"]');
      expect(buttons.length).toBe(2);
      expect(buttons[1].nextElementSibling.getAttribute('aria-label')).toBe('Delete');
      buttons[1].click();
      await fixture.whenStable();
      expect(writeText).toHaveBeenCalledOnce();
      expect(buttons[1].classList.contains('copied')).toBe(true);
      expect(buttons[0].classList.contains('copied')).toBe(false);
      expect(buttons[1].querySelector('[role="status"]').textContent).toContain('Server configuration copied.');
      await vi.waitFor(() => expect(buttons[1].classList.contains('copied')).toBe(false), {timeout: 2500});
      const link = writeText.mock.calls[0][0];
      expect(link).toMatch(/^https:\/\/pulchra\.mors\/servers\/#[A-Za-z0-9_-]+$/);
      const encoded = new URL(link).hash.slice(1).replaceAll('-', '+').replaceAll('_', '/');
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual({
        version: 1, name: 'Caf? ??', routes: ['https://primary.example:8443', 'https://z.example', 'https://a.example'],
      });
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else Reflect.deleteProperty(navigator, 'clipboard');
      vi.unstubAllGlobals();
    }
  });

  it('shows the version and saved fingerprint when editing without changing trust', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'pulchraDesktop');
    const entry = {url: 'https://primary.example', nickname: 'Pulchra', mirrors: ['https://mirror.example']};
    const calls: string[][] = [];
    Object.defineProperty(window, 'pulchraDesktop', {configurable: true, value: {
      serverList: async () => [entry],
      serverStatus: async () => ({status: 'Reachable', serverVersion: '0.1.36'}),
      serverFingerprint: async () => 'abcd'.repeat(16),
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
      expect(fixture.nativeElement.querySelector('.server-info,button[aria-label="Server identity"]')).toBeNull();
      const nickname = fixture.nativeElement.querySelector('article button[aria-haspopup="dialog"]');
      expect(nickname.textContent.trim()).toBe(entry.nickname);
      nickname.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.querySelector<HTMLInputElement>('#server-nickname')?.value).toBe(entry.nickname);
      expect(document.querySelector<HTMLInputElement>('#server-address')?.value).toBe(entry.url);
      expect(document.querySelector<HTMLInputElement>('#server-address')?.type).toBe('password');
      await vi.waitFor(() => {
        TestBed.tick();
        expect(document.querySelector('hlm-dialog-content')?.textContent).toContain('Version 0.1.36');
        expect(document.querySelector('.fingerprint code')?.textContent).toBe(Array(16).fill('ABCD').join(' '));
      });
      expect(calls).toEqual([]);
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
