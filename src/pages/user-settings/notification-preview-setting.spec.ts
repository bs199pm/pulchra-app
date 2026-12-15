import {TestBed} from '@angular/core/testing';
import {afterEach, expect, it, vi} from 'vitest';
import {NotificationPreviewSetting} from './notification-preview-setting';

afterEach(() => { delete window.pulchraDesktop; vi.unstubAllGlobals(); });

it('enables message previews, retains mute policy, and restores the switch when settings reopen', async () => {
  let policy = {enabled: true, mutedScopes: ['scope_' + 'a'.repeat(52)], previews: false};
  Object.defineProperty(window, 'pulchraDesktop', {configurable:true, value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    expect(new URL(url).pathname).toBe('/v1/notifications/policy');
    if (init?.body) policy = JSON.parse(String(init.body));
    return new Response(JSON.stringify(policy), {headers:{'Content-Type':'application/json'}});
  }));
  async function open() {
    const fixture = TestBed.createComponent(NotificationPreviewSetting);
    await fixture.whenStable();
    await vi.waitFor(() => expect(fixture.componentInstance.enabled()).not.toBeNull());
    fixture.detectChanges();
    return {fixture, toggle: fixture.nativeElement.querySelector('[role="switch"]') as HTMLElement};
  }
  const first = await open();
  expect(first.toggle.getAttribute('aria-checked')).toBe('false');
  first.toggle.click();
  await vi.waitFor(() => expect(first.fixture.componentInstance.enabled()).toBe(true));
  expect(policy).toEqual({enabled:true, mutedScopes:['scope_' + 'a'.repeat(52)], previews:true});
  first.fixture.destroy();
  const reopened = await open();
  expect(reopened.toggle.getAttribute('aria-checked')).toBe('true');
  reopened.toggle.click();
  await vi.waitFor(() => expect(reopened.fixture.componentInstance.enabled()).toBe(false));
  expect(policy.previews).toBe(false);
});
