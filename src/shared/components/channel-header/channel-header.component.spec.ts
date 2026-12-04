import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {HlmTabsImports} from '@spartan-ng/helm/tabs';
import axe from 'axe-core';
import {ChannelHeader} from './channel-header.component';
import {CHANNEL_PAGES, type ChannelPage} from './channel-pages';

@Component({
  imports: [ChannelHeader, HlmTabsImports],
  template: `
    <div hlmTabs [tab]="page()">
      <channel-header [activePage]="page()" [pages]="pages" (pageChange)="page.set($event)">
        <span>Conversation</span>
        <button channelTrailingAction type="button">Channel notifications</button>
      </channel-header>
      @for (option of pages; track option.id) {
        @if (option.isEnabled()) {
          <div [hlmTabsContent]="option.id">{{ option.label }}</div>
        }
      }
    </div>`,
})
class ConversationHost {
  readonly page = signal<ChannelPage>('messages');
  readonly calling = signal(false);
  readonly pages = CHANNEL_PAGES.map(page => ({...page, isEnabled: () => page.id !== 'vc' || this.calling()}));
}

describe('shared conversation header', () => {
  it('connects board-style tabs to the parent conversation and reacts to capabilities', async () => {
    const fixture = TestBed.createComponent(ConversationHost);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[role="tablist"]')?.getAttribute('data-variant')).toBe('line');
    const notificationAction = root.querySelector('[channelTrailingAction]')!;
    expect(notificationAction.closest('.channel-header-actions')).not.toBeNull();
    expect(notificationAction.closest('[role="tablist"]')).toBeNull();
    expect(root.querySelector('[role="tab"][aria-label="Voice Chat"]')).toBeNull();
    const pins = root.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Pinned Messages"]')!;
    pins.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.page()).toBe('pins');
    expect(pins.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('[role="tabpanel"]:not([hidden])')?.textContent).toContain('Pinned Messages');
    fixture.componentInstance.calling.set(true);
    await fixture.whenStable();
    expect(root.querySelector('[role="tab"][aria-label="Voice Chat"]')).not.toBeNull();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });

  it('uses the same enabled pages and selection from the compact menu', async () => {
    const fixture = TestBed.createComponent(ConversationHost);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('[aria-label="Open channel views menu"]').click();
    await fixture.whenStable();
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.textContent).not.toContain('Voice Chat');
    const media = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find(button => button.textContent?.includes('Channel Media'))!;
    media.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.page()).toBe('media');
    expect(fixture.nativeElement.querySelector('[role="tab"][aria-selected="true"]').getAttribute('aria-label')).toBe('Channel Media');
  });
});
