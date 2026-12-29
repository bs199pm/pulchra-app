import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {MessageBoardService} from '@core/services/message-board.service';
import type {BoardMessage} from '@core/interfaces/message-board';
import {ChannelMediaTab} from './channel-media-tab.component';
import {UserDisplay} from '@shared/components/user-display/user-display.component';

@Component({selector:'user-display', template:'', inputs:['userID', 'userSnapshot', 'showDisplayName', 'showUsername', 'showActivityStatus', 'profilePictureSize']})
class UploaderStub {}

describe('channel media mosaic', () => {
  beforeEach(() => TestBed.overrideComponent(ChannelMediaTab, {remove:{imports:[UserDisplay]}, add:{imports:[UploaderStub]}}));
  afterEach(() => { TestBed.resetTestingModule(); vi.unstubAllGlobals(); });

  it('excludes audio and documents from gallery content while retaining images and videos', async () => {
    const types: Record<string, string> = {audio: 'audio/webm', document: 'application/pdf', image: 'image/png', video: 'video/webm'};
    const messages = signal([{messageID:'post', channelID:'channel', userID:'author', attachmentIDs:Object.keys(types)}]);
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = () => 'blob:gallery';
      static override revokeObjectURL = vi.fn();
    });
    vi.stubGlobal('Image', class { src = ''; naturalWidth = 100; naturalHeight = 100; decode = async () => {}; });
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      messages, connected:signal(true), userByID:() => null,
      loadMedia:vi.fn(async (_channel: string, id: string) => ({bytes:new Uint8Array([1]), presentation:{media_type:types[id], display_name:id}})),
    }}]});
    const fixture = TestBed.createComponent(ChannelMediaTab);
    fixture.componentRef.setInput('channelID', 'channel');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('media-display.media-nonvisual')).toHaveLength(2);
    expect(root.querySelectorAll('media-display:not(.media-nonvisual)')).toHaveLength(2);
    expect(root.querySelector('audio, .audio-player, .media-download')).toBeNull();
    expect(fixture.componentInstance.hasGalleryItems()).toBe(true);
    messages.set([{messageID:'post', channelID:'channel', userID:'author', attachmentIDs:['audio', 'document']}]);
    await fixture.whenStable();
    expect(fixture.componentInstance.hasGalleryItems()).toBe(false);
    expect(root.textContent).toContain('No media yet');
  });

  it('excludes saved and newly received preview thumbnails while retaining user attachments', async () => {
    const post: BoardMessage = {
      messageID: 'post', channelID: 'channel', userID: 'author', message: 'https://example.org',
      state: 'ready', validationState: null, isOwnMessage: false,
      attachmentIDs: ['photo', 'preview', 'gif'],
      linkPreview: {url: 'https://example.org', title: 'Website', description: '', image_attachment_index: 1},
    };
    const messages = signal([post]);
    const loadMedia = vi.fn(async () => null);
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      messages, connected: signal(true), loadMedia, userByID: () => ({displayName:'Author'}),
    }}]});
    const fixture = TestBed.createComponent(ChannelMediaTab);
    fixture.componentRef.setInput('channelID', 'channel');
    await fixture.whenStable();
    expect(fixture.componentInstance.mediaIDs()).toEqual(['photo', 'gif']);
    expect(loadMedia.mock.calls).toEqual([
      ['channel', 'photo', false, expect.any(Function), true, expect.any(Function), undefined], ['channel', 'gif', false, expect.any(Function), true, expect.any(Function), undefined],
    ]);
    expect(fixture.nativeElement.querySelectorAll('.channel-media-tile')).toHaveLength(2);
    expect(fixture.nativeElement.querySelectorAll('[aria-label="Uploaded by Author"]')).toHaveLength(2);
    expect(fixture.componentInstance.uploaders().get('photo')).toBe('author');
    // A subsequent preview-only post must not add a gallery tile or request its image.
    const previewOnly = {...post, messageID: 'preview-only', attachmentIDs: ['new-preview'],
      linkPreview: {...post.linkPreview!, image_attachment_index: 0}};
    messages.set([post, previewOnly]);
    await fixture.whenStable();
    expect(fixture.componentInstance.mediaIDs()).toEqual(['photo', 'gif']);
    expect(loadMedia).toHaveBeenCalledTimes(2);
    messages.set([previewOnly]);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.channel-media-mosaic')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('No media yet');
    expect(previewOnly.attachmentIDs).toEqual(['new-preview']);
    fixture.destroy();
  });

  it('waits for every attachment size, including a square, before revealing the mosaic', async () => {
    const pending = new Map<string, (ratio: number) => void>();
    const loadMedia = vi.fn((_channel: string, id: string, _avatar: boolean, size: (ratio: number) => void) => {
      pending.set(id, size);
      return new Promise<null>(() => {});
    });
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      messages: signal([{messageID: 'post', channelID: 'channel', userID: 'author', attachmentIDs: ['portrait', 'square']}]),
      connected: signal(true), loadMedia, userByID: () => null,
    }}]});
    const fixture = TestBed.createComponent(ChannelMediaTab);
    fixture.componentRef.setInput('channelID', 'channel');
    await fixture.whenStable();
    expect(fixture.componentInstance.layoutReady()).toBe(false);
    pending.get('portrait')!(0.5);
    await fixture.whenStable();
    expect(fixture.componentInstance.layoutReady()).toBe(false);
    pending.get('square')!(1);
    await fixture.whenStable();
    expect(fixture.componentInstance.layoutReady()).toBe(true);
    expect(fixture.nativeElement.querySelector('.media-sizing')).toBeNull();
    fixture.destroy();
  });

  it('uses natural-size media tiles, retains spoilers, and resets sizing when media fails', async () => {
    const message: BoardMessage = {
      messageID: 'post', channelID: 'channel', userID: 'author', message: '',
      state: 'ready', validationState: null, isOwnMessage: false,
      attachmentIDs: ['portrait', 'landscape', 'hidden'], spoilerAttachmentIDs: ['hidden'],
    };
    const loadMedia = vi.fn(async (_channel: string, id: string) => ({
      // PNG header declares a 320 x 640 canvas, without any image pixels.
      bytes: id === 'hidden' ? new Uint8Array([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
        0, 0, 1, 64, 0, 0, 2, 128,
      ]) : new Uint8Array([1]),
      thumbnailUrl: id==='landscape'?'blob:video-poster':undefined,
      presentation: {media_type: id === 'landscape' ? 'video/webm' : 'image/png', display_name: id},
    }));
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = () => 'blob:mosaic';
      static override revokeObjectURL = vi.fn();
    });
    vi.stubGlobal('Image', class {
      src = ''; naturalWidth = 320; naturalHeight = 640;
      decode = async () => {};
    });
    const messages = signal([message]);
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      messages, connected: signal(true), loadMedia, userByID: () => ({displayName:'Author'}),
    }}]});
    const fixture = TestBed.createComponent(ChannelMediaTab);
    fixture.componentRef.setInput('channelID', 'channel');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const tiles = root.querySelectorAll<HTMLElement>('.channel-media-tile media-display');
    expect(tiles).toHaveLength(3);
    expect([...tiles].every(tile => tile.classList.contains('media-natural-size'))).toBe(true);
    expect(loadMedia).toHaveBeenCalledTimes(3);
    expect(tiles[2].querySelector('img, video')).toBeNull();
    expect(tiles[2].style.getPropertyValue('--media-aspect-ratio')).toBe('0.5');
    const image = tiles[0].querySelector('img')!;
    const video = tiles[1].querySelector('img')!;
    image.dispatchEvent(new Event('load'));
    video.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    expect(tiles[0].classList.contains('media-awaiting-size')).toBe(false);
    expect(tiles[1].classList.contains('media-awaiting-size')).toBe(false);
    expect(tiles[2].classList.contains('media-awaiting-size')).toBe(true);
    expect(tiles[0].querySelector('button[aria-label="View portrait full size"]')).not.toBeNull();
    expect(tiles[1].querySelector('button[aria-label="View video: landscape full size"]')).not.toBeNull();
    image.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(tiles[0].classList.contains('media-awaiting-size')).toBe(true);
    expect(tiles[0].textContent).toContain('Retry media');
    tiles[2].querySelector<HTMLButtonElement>('.media-spoiler')!.click();
    await fixture.whenStable();
    expect(tiles[2].querySelector('img')).not.toBeNull();
    expect(loadMedia).toHaveBeenCalledTimes(3);
    tiles[2].querySelector('img')!.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    tiles[2].querySelector<HTMLButtonElement>('.media-hide-spoiler')!.click();
    await fixture.whenStable();
    expect(tiles[2].querySelector('img')).toBeNull();
    expect(tiles[2].style.getPropertyValue('--media-aspect-ratio')).toBe('0.5');
    messages.set([]);
    await fixture.whenStable();
    expect(root.querySelector('.channel-media-mosaic')).toBeNull();
    expect(root.textContent).toContain('No media yet');
    fixture.destroy();
  });
});
