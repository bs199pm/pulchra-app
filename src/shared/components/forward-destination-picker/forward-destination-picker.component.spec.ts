import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {MessageBoardService} from '@core/services/message-board.service';
import axe from 'axe-core';
import {ForwardDestinationPickerComponent} from './forward-destination-picker.component';

describe('forward destination search', () => {
  it('retains the channel icon, name, and NSFW badge after selection', async () => {
    const destination = {id: 'channel', name: 'Another channel', subtitle: 'Channel', communityChannel: true};
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      boardChannels: signal([{channelID: destination.id, name: destination.name, nsfw: true, mediaID: 'channel-icon'}]),
      selectedChannel: signal(null), connected: signal(true), unreadCountForChannel: () => 0,
      loadMedia: vi.fn(async () => null),
    }}]});
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.componentRef.setInput('destinations', [destination]);
    fixture.componentInstance.changeQuery('Another');
    await fixture.whenStable();
    const root = document.body;
    expect(root.querySelector('[role=option] channel-name media-display')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[role=option]')!.click();
    await fixture.whenStable();
    const selected = root.querySelector<HTMLElement>('.destination-trigger')!;
    expect(selected.querySelector('channel-name media-display')).not.toBeNull();
    expect(selected.querySelector('.channel-title')?.textContent).toBe(destination.name);
    expect(selected.querySelector('.nsfw-tag')?.textContent).toBe('NSFW');
    expect(selected.querySelector('ng-icon[name="lucideChevronDown"]')).not.toBeNull();
    expect(root.querySelector('[role=listbox]')).toBeNull();
    fixture.componentInstance.clear();
    await fixture.whenStable();
    expect(root.querySelector('.destination-trigger')?.textContent).toContain(destination.name);
    fixture.destroy();
  });
  it('matches names and usernames, not destination type labels', async () => {
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.componentRef.setInput('destinations', [
      {id:'general',name:'general',subtitle:'Channel'},
      {id:'anon',name:'Anon Channel',subtitle:'Channel'},
      {id:'another',name:'Another channel',subtitle:'Channel'},
      {id:'alice',name:'Alice',keywords:'alice123',subtitle:'Direct message'},
    ]);
    fixture.componentInstance.changeQuery('an');
    await fixture.whenStable();
    expect(fixture.componentInstance.results().map(item=>item.id)).toEqual(['anon','another']);
    fixture.componentInstance.changeQuery('direct');
    expect(fixture.componentInstance.results()).toEqual([]);
    fixture.componentInstance.changeQuery('@ALICE123');
    expect(fixture.componentInstance.results().map(item=>item.id)).toEqual(['alice']);
    fixture.destroy();
  });
  it('bounds suggestions, searches all names and usernames, and selects with the keyboard', async () => {
    const fixture = TestBed.createComponent(ForwardDestinationPickerComponent);
    fixture.nativeElement.setAttribute('role', 'dialog');
    fixture.nativeElement.setAttribute('aria-label', 'Forward message');
    fixture.componentRef.setInput('destinations', Array.from({length: 40}, (_, i) => ({id: String(i), name: `Conversation ${i}`, subtitle: 'Group DM', keywords: i === 39 ? 'alice' : ''})));
    await fixture.whenStable();
    const root: HTMLElement = document.body;
    expect(root.querySelector('input')).toBeNull();
    expect(root.querySelector('.destination-trigger')?.getAttribute('aria-expanded')).toBe('false');
    fixture.componentInstance.open(); await fixture.whenStable();
    const input = root.querySelector('input')!;
    input.value = '   '; input.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(root.querySelectorAll('[role=option]')).toHaveLength(12);
    expect(root.textContent).not.toContain('No matching destinations');
    input.value = 'Conversation'; input.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(root.querySelectorAll('[role=option]')).toHaveLength(12);
    input.value = 'alice'; input.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(root.querySelectorAll('[role=option]')).toHaveLength(1);
    // JSDOM has no layout/scroll implementation; the native WebView does.
    root.querySelector<HTMLElement>('[role=option]')!.scrollIntoView = vi.fn();
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown'})); await fixture.whenStable();
    expect(input.getAttribute('aria-activedescendant')).toBe(root.querySelector('[role=option]')!.id);
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'})); await fixture.whenStable();
    expect(fixture.componentInstance.selection()).toBe('39');
    expect(root.querySelector('.destination-trigger')?.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('.destination-trigger')?.textContent).toContain('Conversation 39');
    fixture.componentInstance.open(); await fixture.whenStable();
    fixture.componentInstance.changeQuery('different'); await fixture.whenStable();
    expect(fixture.componentInstance.selection()).toBe('39');
    expect(root.textContent).toContain('No matching destinations');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.destroy();
  });
});
