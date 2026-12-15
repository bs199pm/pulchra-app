import {Component, input, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {UserDisplay} from '../user-display/user-display.component';
import type {AnonymousPost} from '@core/services/anonymous-board.service';
import {AnonymousBoardService} from '@core/services/anonymous-board.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {LoginService} from '@core/services/login.service';
import {AnonymousMessages} from './anonymous-messages';

@Component({selector: 'user-display', template: '{{ showDisplayName() ? "My styled name" : "My avatar" }}'})
class LocalProfileStub {
  readonly userID = input<string>();
  readonly userSnapshot = input<unknown>();
  readonly showDisplayName = input(true);
  readonly showUsername = input(true);
  readonly showProfilePicture = input(true);
  readonly showActivityStatus = input(true);
  readonly profilePictureSize = input(40);
}

describe('Anonymous channel presentation', () => {
  async function setup(unreadCount = 0) {
    const state = signal({can_post: true, keys_ready: true, posts: [] as AnonymousPost[]});
    const create = vi.fn().mockResolvedValue(undefined);
    const revise = vi.fn().mockResolvedValue(undefined);
    const markChannelRead = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({providers: [
      {provide: LoginService, useValue: {shielded: () => false}},
      {provide: MessageBoardService, useValue: {currentUser: () => ({userID: 'local-user'}), messages: () => [], pinEvents: () => [], unreadCountForChannel: () => unreadCount, markChannelRead, selectedChannel: () => ({channelID: 'anon', name: 'Anon Vent'})}},
      {provide: AnonymousBoardService, useValue: {state, unavailable: () => false, status: () => 'Waiting for anonymous delivery.', create, revise}},
    ]});
    TestBed.overrideComponent(AnonymousMessages, {remove: {imports: [UserDisplay]}, add: {imports: [LocalProfileStub]}});
    const fixture = TestBed.createComponent(AnonymousMessages);
    await fixture.whenStable();
    return {fixture, state, create, revise, markChannelRead, element: fixture.nativeElement as HTMLElement};
  }

  it('acknowledges the newest visible anonymous post', async () => {
    let intersection: ((visible: boolean) => void) | undefined;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: (entries: {isIntersecting: boolean}[]) => void) {}
      observe(row: HTMLElement) {
        if (row.id === 'received') intersection = visible => this.callback([{isIntersecting: visible}]);
      }
      disconnect() {}
    });
    try {
      const {fixture, state, markChannelRead, element} = await setup(1);
      state.update(value => ({...value, posts: [
        {id: 'received', own: false, text: 'Unread post', pending: false, reply_to: null, revision: '1'},
      ]}));
      await fixture.whenStable();
      expect(element.querySelector('#received')?.textContent).toContain('Unread post');
      expect(intersection).toBeDefined();
      intersection!(false);
      expect(markChannelRead).not.toHaveBeenCalled();
      intersection!(true);
      expect(markChannelRead).toHaveBeenCalledWith('anon', 'received');
    } finally { vi.unstubAllGlobals(); }
  });

  it('uses shared rows with local profile styling only for owned posts', async () => {
    const {fixture, state, element} = await setup();
    state.update(value => ({...value, posts: [
      {id: 'mine', own: true, text: '**My message**', sent_at_ms: new Date(2026, 9, 26, 9, 5).getTime(), pending: false, reply_to: null, revision: '1'},
      {id: 'theirs', own: false, text: 'Their message', sent_at_ms: new Date(2026, 9, 27, 10, 6).getTime(), pending: false, reply_to: null, revision: '1'},
    ]}));
    await fixture.whenStable();
    const mine = element.querySelector('#mine')!;
    const theirs = element.querySelector('#theirs')!;
    expect(mine.querySelector('[messageRow]')).not.toBeNull();
    expect(mine.textContent).toContain('My styled name');
    expect(mine.textContent).toContain('My avatar');
    expect(mine.querySelector('markdown-renderer strong')?.textContent).toBe('My message');
    expect(mine.querySelector('.message-self-label')).toBeNull();
    expect(theirs.querySelector('.message-identity-label')?.textContent).toBe('Anonymous');
    expect(theirs.querySelector('.message-identity-avatar')).not.toBeNull();
    expect(theirs.querySelector('user-display')).toBeNull();
    expect(mine.querySelector('time')?.getAttribute('datetime')).toBe(new Date(2026, 9, 26, 9, 5).toISOString());
    expect(theirs.querySelector('time')?.getAttribute('datetime')).toBe(new Date(2026, 9, 27, 10, 6).toISOString());
    expect(element.querySelector('channel-event')).not.toBeNull();
    expect(mine.querySelector('[aria-label="Edit message"]')).not.toBeNull();
    expect(theirs.querySelector('[aria-label="Edit message"]')).toBeNull();
    (theirs.querySelector('[aria-label="Reply"]') as HTMLButtonElement).click();
    expect(fixture.componentInstance.reply()?.id).toBe('theirs');
  });

  it('dims queued message text and restores it when delivery completes', async () => {
    const {fixture, state, element} = await setup();
    state.update(value => ({...value, posts: [
      {id: 'queued', own: true, text: 'Waiting to send', pending: true, reply_to: null, revision: '1'},
    ]}));
    await fixture.whenStable();
    const text = element.querySelector('#queued .message-body')!;
    expect(getComputedStyle(text).opacity).toBe('0.6');
    expect(getComputedStyle(text).filter).toBe('grayscale(1)');
    expect(element.querySelector('#queued [message-state]')?.textContent).toContain('Awaiting delivery');
    expect(element.querySelector('#queued message-actions')).toBeNull();
    state.update(value => ({...value, posts: value.posts.map(post => ({...post, pending: false}))}));
    await fixture.whenStable();
    expect(text.classList.contains('awaiting-replication')).toBe(false);
    expect(getComputedStyle(text).opacity).not.toBe('0.6');
    expect(getComputedStyle(text).filter).not.toBe('grayscale(1)');
    expect(element.querySelector('#queued [message-state]')).toBeNull();
    expect(element.querySelector('#queued message-actions')).not.toBeNull();
  });

  it('uses the channel empty state and a separate bottom composer', async () => {
    const {element} = await setup();
    expect(element.querySelector('.channel-empty-state h2')?.textContent).toContain('Start the conversation in Anon Vent');
    expect(element.querySelector('.channel-message-area form')).toBeNull();
    expect(element.querySelector('.send-message-area message-composer message-text-editor')).not.toBeNull();
    expect(element.querySelector('textarea')).toBeNull();
    expect(element.querySelector('[aria-label="Insert emoji"]')).not.toBeNull();
    expect(element.querySelector('[aria-label="Show formatting toolbar"]')).not.toBeNull();
  });

  it('sends through anonymous delivery and clears the composer', async () => {
    const {fixture, element, create} = await setup();
    const textarea = element.querySelector<HTMLElement>('[role="textbox"]')!;
    textarea.textContent = 'A private thought';
    textarea.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    await fixture.whenStable();
    expect(create).toHaveBeenCalledWith('A private thought', null, expect.any(String));
    expect(textarea.textContent).toBe('');
  });

  it('keeps Shift+Enter for newlines and sends on Enter', async () => {
    const {fixture, element, create} = await setup();
    fixture.componentInstance.text.set('A private thought');
    await fixture.whenStable();
    const textarea = element.querySelector<HTMLElement>('[role="textbox"]')!;
    textarea.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', shiftKey: true, cancelable: true}));
    expect(create).not.toHaveBeenCalled();
    textarea.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', isComposing: true, cancelable: true}));
    expect(create).not.toHaveBeenCalled();
    textarea.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', cancelable: true}));
    await fixture.whenStable();
    expect(create).toHaveBeenCalledOnce();
  });

  it('blocks sending when anonymous posting keys are unavailable', async () => {
    const {fixture, state, element, create} = await setup();
    state.update(value => ({...value, keys_ready: false}));
    fixture.componentInstance.text.set('Keep this draft');
    await fixture.whenStable();
    expect(element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.disabled).toBe(true);
    element.querySelector('[role="textbox"]')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', cancelable: true}));
    await fixture.whenStable();
    expect(create).not.toHaveBeenCalled();
    expect(fixture.componentInstance.text()).toBe('Keep this draft');
  });
  it('uses shared reply and edit controls with the anonymous transport', async () => {
    const {fixture, element, create, revise} = await setup();
    const post = {id: 'post-1', revision: '1', own: true, text: 'Original', pending: false, reply_to: null};
    fixture.componentInstance.beginReply(post);
    fixture.componentInstance.text.set('Reply');
    await fixture.whenStable();
    expect(element.querySelector('.reply-to-area')?.textContent).toContain('Anonymous');
    element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    await fixture.whenStable();
    expect(create).toHaveBeenCalledWith('Reply', 'post-1', expect.any(String));
    fixture.componentInstance.beginEdit(post);
    fixture.componentInstance.text.set('x'.repeat(5000));
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[aria-label="Save changes"]')!.click();
    await fixture.whenStable();
    expect(revise).toHaveBeenCalledWith(post, 'x'.repeat(5000));
    expect(fixture.componentInstance.text()).toBe('');
  });

  it('keeps failed drafts and rejects text over the anonymous byte limit', async () => {
    const {fixture, element, create} = await setup();
    create.mockRejectedValueOnce(new Error('Queue unavailable'));
    fixture.componentInstance.text.set('Keep me');
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.text()).toBe('Keep me');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Queue unavailable');
    fixture.componentInstance.text.set('\u{1f600}'.repeat(3000));
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    await fixture.whenStable();
    expect(create).toHaveBeenCalledTimes(1);
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('8 KB');
  });

});
