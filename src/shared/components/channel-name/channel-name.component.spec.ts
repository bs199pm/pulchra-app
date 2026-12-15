import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import type {BoardChannel} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {VISIBLE_CHANNEL_AT_LATEST} from '../channel-display/message-viewport';
import {ChannelName} from './channel-name.component';

describe('channel icon playback', () => {
  it.each([false, true])('reuses a mounted sidebar still after simultaneous load=%s', async simultaneous => {
    const channel: BoardChannel = {channelID: 'channel', kind: 'board', name: 'Fitness', description: '', nsfw: false,
      mediaID: 'animation' as never, stillMediaID: 'still' as never};
    const loaded = {bytes: new Uint8Array([1]), presentation: {media_type: 'image/png', display_name: 'icon'}};
    const loadMedia = vi.fn().mockResolvedValueOnce(loaded).mockImplementation(() => new Promise(() => {}));
    if (simultaneous) loadMedia.mockResolvedValueOnce(loaded);
    const selectedChannel = signal<BoardChannel | null>(null);
    const revoke = vi.fn();
    let sequence = 0;
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn(() => `blob:shared-still-${++sequence}`);
      static override revokeObjectURL = revoke;
    });
    try {
      TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
        boardChannels: signal([channel]), selectedChannel, connected: signal(true), loadMedia, unreadCountForChannel: () => 0,
      }}]});
      const sidebar = TestBed.createComponent(ChannelName);
      sidebar.componentRef.setInput('channelID', 'channel');
      const previousHeader = simultaneous ? TestBed.createComponent(ChannelName) : null;
      previousHeader?.componentRef.setInput('channelID', 'channel');
      await sidebar.whenStable();
      await previousHeader?.whenStable();
      await vi.waitFor(() => { sidebar.detectChanges(); expect(sidebar.nativeElement.querySelector('.channel-icon-still img')).not.toBeNull(); });
      const source = sidebar.nativeElement.querySelector('.channel-icon-still img').src;
      if (previousHeader) {
        await vi.waitFor(() => { previousHeader.detectChanges(); expect(previousHeader.nativeElement.querySelector('.channel-icon-still img')).not.toBeNull(); });
        previousHeader.destroy();
        expect(revoke).not.toHaveBeenCalledWith(source);
        revoke.mockClear();
      }
      selectedChannel.set(channel);
      const header = TestBed.createComponent(ChannelName);
      header.componentRef.setInput('channelID', 'channel');
      await header.whenStable();
      await vi.waitFor(() => { header.detectChanges(); expect(header.nativeElement.querySelector('.channel-icon-still img')?.src).toBe(source); });
      expect(loadMedia.mock.calls.filter(call => call[1] === 'still')).toHaveLength(simultaneous ? 2 : 1);
      sidebar.destroy();
      expect(revoke).not.toHaveBeenCalledWith(source);
      header.destroy();
      expect(revoke).toHaveBeenCalledExactlyOnceWith(source);
      const reopened = TestBed.createComponent(ChannelName);
      reopened.componentRef.setInput('channelID', 'channel');
      await reopened.whenStable();
      expect(loadMedia.mock.calls.filter(call => call[1] === 'still')).toHaveLength(simultaneous ? 3 : 2);
      expect(reopened.nativeElement.querySelector('.channel-icon-still img')).toBeNull();
      reopened.destroy();
    } finally { TestBed.resetTestingModule(); vi.unstubAllGlobals(); }
  });
  it('highlights sidebar channels only when they have visible unread messages', async () => {
    const channel: BoardChannel = {channelID: 'channel', kind: 'board', name: 'General', description: '', nsfw: false};
    const unread = signal<number | null>(null);
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      boardChannels: signal([channel]), selectedChannel: signal(channel),
      unreadCountForChannel: () => unread() ?? 0,
    }}]});
    const fixture = TestBed.createComponent(ChannelName);
    fixture.componentRef.setInput('channelID', 'channel');
    fixture.componentRef.setInput('muteWhenRead', true);
    await fixture.whenStable();
    const title = fixture.nativeElement.querySelector('.channel-title') as HTMLElement;
    expect(title.classList.contains('channel-title-read')).toBe(true);
    unread.set(0); await fixture.whenStable();
    expect(title.classList.contains('channel-title-read')).toBe(true);
    unread.set(2); await fixture.whenStable();
    expect(title.classList.contains('channel-title-read')).toBe(false);
    const visibleAtLatest = TestBed.inject(VISIBLE_CHANNEL_AT_LATEST);
    visibleAtLatest.set(channel.channelID); await fixture.whenStable();
    expect(title.classList.contains('channel-title-read')).toBe(true);
    visibleAtLatest.set(null); await fixture.whenStable();
    expect(title.classList.contains('channel-title-read')).toBe(false);
    unread.set(0); await fixture.whenStable();
    expect(title.classList.contains('channel-title-read')).toBe(true);
    fixture.componentRef.setInput('muteWhenRead', false); await fixture.whenStable();
    expect(title.classList.contains('channel-title-read')).toBe(false);
  });

  it('loads only the still asset until selected, and returns to it when leaving', async () => {
    const channel: BoardChannel = {channelID: 'channel', kind: 'board', name: 'Animated', description: '', nsfw: false,
      mediaID: 'animation' as never, stillMediaID: 'still' as never};
    const selectedChannel = signal<BoardChannel | null>(null);
    const loadMedia = vi.fn(async () => null);
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      boardChannels: signal([channel]), selectedChannel, connected: signal(true), loadMedia, unreadCountForChannel: () => 0,
    }}]});
    const fixture = TestBed.createComponent(ChannelName);
    fixture.componentRef.setInput('channelID', 'channel');
    await fixture.whenStable();
    expect(loadMedia).toHaveBeenCalledExactlyOnceWith('channel', 'still', false, undefined, false, expect.any(Function), undefined);
    selectedChannel.set(channel);
    await fixture.whenStable();
    expect(loadMedia).toHaveBeenLastCalledWith('channel', 'animation', false, undefined, false, expect.any(Function), undefined);
    selectedChannel.set(null);
    await fixture.whenStable();
    expect(loadMedia).toHaveBeenCalledTimes(2);
  });

  it('keeps the still image mounted until the animation loads, then restores it without fetching again', async () => {
    const channel: BoardChannel = {channelID: 'channel', kind: 'board', name: 'Animated', description: '', nsfw: false,
      mediaID: 'animation' as never, stillMediaID: 'still' as never};
    const selectedChannel = signal<BoardChannel | null>(null);
    const loaded = {bytes: new Uint8Array([1]), presentation: {media_type: 'image/png', display_name: 'icon'}};
    let finishAnimation!: (value: typeof loaded) => void;
    const pending = new Promise<typeof loaded>(resolve => { finishAnimation = resolve; });
    const loadMedia = vi.fn(async (_channel: string, id: string) => id === 'still' ? loaded : await pending);
    const revoke = vi.fn();
    let sequence = 0;
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn(() => `blob:icon-${++sequence}`);
      static override revokeObjectURL = revoke;
    });
    try {
      TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
        boardChannels: signal([channel]), selectedChannel, connected: signal(true), loadMedia, unreadCountForChannel: () => 0,
      }}]});
      const fixture = TestBed.createComponent(ChannelName);
      fixture.componentRef.setInput('channelID', 'channel');
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      await vi.waitFor(() => { fixture.detectChanges(); expect(root.querySelector('.channel-icon-still img')).not.toBeNull(); });
      const still = root.querySelector('.channel-icon-still img')!;
      still.dispatchEvent(new Event('load')); await fixture.whenStable();
      selectedChannel.set(channel); await fixture.whenStable();
      expect(root.querySelector('.channel-icon-still img')).toBe(still);
      expect(root.querySelector('.channel-icon-still')?.classList.contains('channel-icon-hidden')).toBe(false);
      expect(revoke).not.toHaveBeenCalled();
      finishAnimation(loaded); await fixture.whenStable();
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(root.querySelector('.channel-icon-animated img')).not.toBeNull();
      });
      // Receiving bytes is not enough: keep the still visible until image load.
      expect(root.querySelector('.channel-icon-still')?.classList.contains('channel-icon-hidden')).toBe(false);
      root.querySelector('.channel-icon-animated img')!.dispatchEvent(new Event('load'));
      await fixture.whenStable();
      expect(root.querySelector('.channel-icon-animated')?.classList.contains('channel-icon-hidden')).toBe(false);
      expect(root.querySelector('.channel-icon-still')?.classList.contains('channel-icon-hidden')).toBe(true);
      root.querySelector('.channel-icon-animated img')!.dispatchEvent(new Event('error'));
      await fixture.whenStable();
      expect(root.querySelector('.channel-icon-still')?.classList.contains('channel-icon-hidden')).toBe(false);
      selectedChannel.set(null); await fixture.whenStable();
      expect(root.querySelector('.channel-icon-animated')).toBeNull();
      expect(root.querySelector('.channel-icon-still img')).toBe(still);
      expect(root.querySelector('.channel-icon-still')?.classList.contains('channel-icon-hidden')).toBe(false);
      expect(loadMedia).toHaveBeenCalledTimes(2);
      expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:icon-2');
      // Rapidly leave again while the next animation is loading.
      selectedChannel.set(channel); fixture.detectChanges();
      selectedChannel.set(null); await fixture.whenStable();
      expect(root.querySelector('.channel-icon-animated')).toBeNull();
      expect(root.querySelector('.channel-icon-still img')).toBe(still);
      fixture.destroy();
      expect(revoke).toHaveBeenCalledWith('blob:icon-1');
    } finally { TestBed.resetTestingModule(); vi.unstubAllGlobals(); }
  });
});
