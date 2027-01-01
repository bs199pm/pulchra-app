import {Subject} from 'rxjs';
import {ChannelCapture} from '@core/directives/channel-capture.directive';
import {CaptureProtectionService} from '@core/services/capture-protection.service';
import {NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {MessageBoardService} from '@core/services/message-board.service';
import {MediaDisplay} from './media-display.component';
import {OverlayHostComponent, OverlayService} from '../../overlay';
import {FullSizeMediaViewerComponent, type FullSizeMediaData} from './full-size-media-viewer';
import type {UUIDv4} from '@core/types/id.types';
import axe from 'axe-core';

let catalogChanges:Subject<readonly string[]|null>;
beforeEach(()=>{catalogChanges=new Subject();TestBed.configureTestingModule({providers:[{provide:NATIVE_CATALOG_CHANGES,useValue:catalogChanges}]});});

describe('message attachment viewer', () => {
  const viewerRoot = () => document.body.querySelector<HTMLElement>('.overlay-panel')!;
  it.each(['audio/wav', 'application/pdf', 'image/png', 'video/mp4'])('reserves the %s layout before authorization or bytes finish', async mediaType => {
    TestBed.overrideProvider(MessageBoardService, {useValue: {
      prototype:{activeCommunity:()=>({community_id:'community'})}, connected: signal(true), loadMedia: () => new Promise(() => {}),
    }});
    const fixture = TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID', 'channel');
    fixture.componentRef.setInput('mediaID', 'attachment');
    fixture.componentRef.setInput('mediaType', mediaType);
    await fixture.whenStable();
    expect(fixture.componentInstance.view().state).toBe('loading');
    expect(fixture.nativeElement.classList.contains('media-visual')).toBe(/^(image|video)\//.test(mediaType));
    expect(fixture.nativeElement.classList.contains('media-document')).toBe(mediaType === 'application/pdf');
    expect(fixture.nativeElement.classList.contains('media-audio')).toBe(mediaType === 'audio/wav');
  });

  it.each(['audio/wav', 'application/pdf', 'image/png'])('uses %s metadata before bytes finish downloading', async mediaType => {
    let type!: (value: string) => void;
    TestBed.overrideProvider(MessageBoardService, {useValue: {
      prototype:{activeCommunity:()=>({community_id:'community'})}, connected: signal(true), loadMedia: (_channel: string, _id: string, _embed: boolean, _ratio: unknown, _preview: boolean, receive: (value: string) => void) => {
        type = receive;
        return new Promise(() => {});
      },
    }});
    const fixture = TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID', 'channel');
    fixture.componentRef.setInput('mediaID', 'attachment');
    await fixture.whenStable();
    expect(fixture.nativeElement.classList.contains('media-visual')).toBe(false);
    expect(fixture.nativeElement.classList.contains('media-awaiting-type')).toBe(true);
    type(mediaType);
    await fixture.whenStable();
    expect(fixture.componentInstance.view().state).toBe('loading');
    expect(fixture.nativeElement.classList.contains('media-awaiting-type')).toBe(false);
    expect(fixture.nativeElement.classList.contains('media-visual')).toBe(mediaType === 'image/png');
    expect(fixture.nativeElement.classList.contains('media-nonvisual')).toBe(mediaType !== 'image/png');
    expect(fixture.nativeElement.classList.contains('media-document')).toBe(mediaType === 'application/pdf');
  });

  const loadMedia = vi.fn(async (_channel: string, id: string, _embed = false, _ratio?: unknown, preview = false) => ({
    ...(id === 'video' && preview ? {thumbnailUrl: 'data:image/webp;base64,dGVzdA=='} : {}),
    bytes: new Uint8Array([1, 2, 3]),
    presentation: {media_type: id === 'video' ? 'video/webm' : 'image/apng', display_name: `${id}.apng`},
  }));
  const revoke = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    let nextURL = 0;
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn(() => `blob:attachment-${++nextURL}`);
      static override revokeObjectURL = revoke;
    });
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
      prototype:{activeCommunity:()=>({community_id:'community'})}, connected: signal(true), loadMedia,
    }}]});
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  async function setup(id = 'image', spoilered = false) {
    const host = TestBed.createComponent(OverlayHostComponent);
    const fixture = TestBed.createComponent(MediaDisplay);
    document.body.append(host.nativeElement, fixture.nativeElement);
    fixture.componentRef.setInput('channelID', 'channel');
    fixture.componentRef.setInput('mediaID', id);
    fixture.componentRef.setInput('spoilered', spoilered);
    fixture.componentRef.setInput('galleryMediaIDs', [id, 'hidden']);
    fixture.componentRef.setInput('gallerySpoilerIDs', ['hidden']);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.media-open-button')).toBeNull();
    if (!spoilered) root.querySelector('img, video')!.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    return {host, fixture, root, overlays: TestBed.inject(OverlayService)};
  }

  it.each([false, true])('only freezes PNG channel icons containing animation metadata (animated=%s)', async animated => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='), c => c.charCodeAt(0));
    // The decoder is mocked. Insert an animation control chunk before IDAT.
    const icon = animated ? new Uint8Array([...bytes.slice(0,33), 0,0,0,8,97,99,84,76, ...new Uint8Array(12), ...bytes.slice(33)]) : bytes;
    loadMedia.mockResolvedValueOnce({bytes:icon, presentation:{media_type:'image/png',display_name:'icon.png'}});
    const decode = vi.fn(async () => ({width:1,height:1,close:vi.fn()}));
    vi.stubGlobal('createImageBitmap', decode);
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return {drawImage: vi.fn()}; }
      async convertToBlob() { return new Blob(['still']); }
    });
    const fixture = TestBed.createComponent(MediaDisplay);
    for (const [key,value] of Object.entries({channelID:'channel',mediaID:'icon',interactive:false,channelIcon:true,animate:false})) {
      fixture.componentRef.setInput(key,value);
    }
    await fixture.whenStable();
    await vi.waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    expect(decode).toHaveBeenCalledTimes(animated ? 1 : 0);
  });

  it('limits simultaneous icon reads and skips unmounted queued icons', async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; })
      .then(() => ({bytes: new Uint8Array([1]), presentation: {media_type: 'image/png', display_name: 'icon.png'}}));
    for (let i = 0; i < 4; i++) loadMedia.mockReturnValueOnce(pending);
    const fixtures = Array.from({length: 6}, (_, index) => {
      const fixture = TestBed.createComponent(MediaDisplay);
      fixture.componentRef.setInput('channelID', 'channel');
      fixture.componentRef.setInput('mediaID', 'icon' + index);
      fixture.componentRef.setInput('interactive', false);
      fixture.componentRef.setInput('channelIcon', true);
      fixture.detectChanges();
      return fixture;
    });
    fixtures[4].destroy();
    try {
      expect(loadMedia).toHaveBeenCalledTimes(4);
    } finally {
      release();
      for (const fixture of fixtures.slice(0, 4)) fixture.destroy();
    }
    await vi.waitFor(() => expect(loadMedia).toHaveBeenCalledTimes(5));
    expect(loadMedia.mock.calls[4][1]).toBe('icon5');
    fixtures[5].destroy();
  });

  it('recovers a failed channel icon without an event and stays quiet after success', async () => {
    vi.useFakeTimers();
    const loaded = {bytes:new Uint8Array([1]), presentation:{media_type:'image/png', display_name:'icon.png'}};
    loadMedia.mockResolvedValueOnce(null as never).mockResolvedValueOnce(loaded);
    const fixture = TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID', 'channel');
    fixture.componentRef.setInput('mediaID', 'icon');
    fixture.componentRef.setInput('interactive', false);
    fixture.componentRef.setInput('channelIcon', true);
    fixture.detectChanges();
    await Promise.resolve(); await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect(loadMedia).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300000);
    fixture.detectChanges();
    expect(loadMedia).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.querySelector('img')).not.toBeNull();
    fixture.destroy(); vi.useRealTimers();
  });

  it('retains an icon update arriving before a failed read finishes',async()=>{
    let finish!:(value:any)=>void;
    loadMedia.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const fixture=TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID','channel');fixture.componentRef.setInput('mediaID','icon');fixture.componentRef.setInput('channelIcon',true);
    fixture.detectChanges();await Promise.resolve();
    catalogChanges.next(['channel']);finish(null);
    await vi.waitFor(()=>{fixture.detectChanges();expect(loadMedia).toHaveBeenCalledTimes(2);});
    fixture.destroy();
  });

  it('keeps a mounted channel icon when another channel arrives', async () => {
    const channels = signal([{channelID:'general', mediaID:'icon'}]);
    const read = vi.fn(async () => ({bytes:new Uint8Array([1]), presentation:{media_type:'image/png',display_name:'icon.png'}}));
    const boards = Object.assign(Object.create(MessageBoardService.prototype), {
      prototype:{activeCommunity:()=>({community_id:'community'})}, connected:signal(true), centralChannels:channels, channelScope:signal('community'),
      pendingMedia:new Map(), ui:{view:{lock:()=>({phase:'unlocked'})}}, readAuthorizedMedia:read,
    });
    TestBed.overrideProvider(MessageBoardService,{useValue:boards});
    const fixture = TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID','general');
    fixture.componentRef.setInput('mediaID','icon');
    fixture.componentRef.setInput('interactive',false);
    fixture.componentRef.setInput('channelIcon',true);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('img')).toBeTruthy();
    });
    const image = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    expect(image).toBeTruthy();
    const src = image.src;
    channels.update(rows=>[...rows,{channelID:'announcements',mediaID:'other'}]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(read).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.querySelector('img')).toBe(image);
    expect(image.src).toBe(src);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('uses a hash after a failed icon read and stops reacting when destroyed', async () => {
    vi.useFakeTimers();
    const failing = vi.fn().mockResolvedValue(null);
    TestBed.overrideProvider(MessageBoardService, {useValue:{prototype:{activeCommunity:()=>({community_id:'community'})}, connected:signal(true), loadMedia:failing}});
    const fixture = TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID', 'channel');
    fixture.componentRef.setInput('mediaID', 'missing');
    fixture.componentRef.setInput('channelIcon', true);
    fixture.componentRef.setInput('interactive', false);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(16000);
    fixture.detectChanges();
    expect(failing).toHaveBeenCalledTimes(5);
    expect(fixture.nativeElement.querySelector('[aria-label="Default channel icon"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.media-loading-state')).toBeNull();
    fixture.componentInstance.retry(); fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    fixture.destroy();
    const calls = failing.mock.calls.length;
    catalogChanges.next(null);
    await vi.advanceTimersByTimeAsync(300000);
    expect(failing).toHaveBeenCalledTimes(calls);
  });

  it('uses a hash if the browser cannot decode a channel icon', async () => {
    const fixture = TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID', 'channel');
    fixture.componentRef.setInput('mediaID', 'corrupt');
    fixture.componentRef.setInput('channelIcon', true);
    fixture.detectChanges();
    await vi.waitFor(() => {fixture.detectChanges(); expect(fixture.nativeElement.querySelector('img')).not.toBeNull();});
    fixture.nativeElement.querySelector('img').dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Default channel icon"]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Media unavailable');
    fixture.destroy();
  });

  it('protects the expanded forwarded gallery without acquiring window protection', async () => {
    const release = vi.fn(), acquire = vi.fn();
    const protectElement = vi.fn(() => ({ready:Promise.resolve(true), release}));
    TestBed.configureTestingModule({providers: [
      {provide:ChannelCapture, useValue:{protectedContent:signal(true)}},
      {provide:CaptureProtectionService, useValue:{protectElement, acquire}},
    ]});
    const {host, root, overlays} = await setup();
    root.querySelector<HTMLButtonElement>('.media-open-button')!.click();
    await vi.waitFor(() => expect(overlays.entries()).toHaveLength(1));
    await host.whenStable();
    expect(protectElement).toHaveBeenCalledWith(viewerRoot().querySelector('full-size-media-viewer'),
      viewerRoot().querySelector('.full-size-viewer'));
    expect(acquire).not.toHaveBeenCalled();
    viewerRoot().querySelector<HTMLButtonElement>('.close-button')!.click();
    await host.whenStable();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('opens the migrated viewer without refetching, keeps spoilers concealed, closes with Escape and releases URLs', async () => {
    const {host, fixture, root, overlays} = await setup();
    const trigger = root.querySelector<HTMLButtonElement>('.media-open-button')!;
    trigger.focus(); trigger.click(); trigger.click();
    await vi.waitFor(() => expect(overlays.entries()).toHaveLength(1));
    await host.whenStable();
    const data = overlays.entries()[0].config.data as FullSizeMediaData;
    expect(data.items).toHaveLength(2);
    expect(data.items[0].mimeType).toBe('image/apng');
    expect(data.items[1].spoilered).toBe(true);
    expect(root.classList.contains('media-viewer-open')).toBe(true);
    expect(loadMedia).toHaveBeenCalledTimes(1);
    expect(viewerRoot().querySelectorAll('.media-content')).toHaveLength(1);
    const accessibility = await axe.run(document.body.querySelector('.overlay-panel')!, {rules: {'color-contrast': {enabled: false}}});
    expect(accessibility.violations).toEqual([]);
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    await host.whenStable();
    expect(overlays.entries()).toHaveLength(0);
    expect(revoke).toHaveBeenCalledWith(data.items[0].url);
    expect(document.activeElement).toBe(trigger);
    expect(root.querySelector('img')?.getAttribute('src')).toBe('blob:attachment-1');
    expect(root.classList.contains('media-viewer-open')).toBe(false);
    fixture.destroy(); host.destroy();
    expect(revoke).toHaveBeenCalledWith('blob:attachment-1');
  });

  it('waits for decoding before uncovering and can hide/reveal again without fetching again', async () => {
    const {host, fixture, root, overlays} = await setup('image', true);
    expect(loadMedia).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('.media-spoiler')!.click();
    await fixture.whenStable();
    expect(root.querySelector('.media-spoiler')?.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('.media-hide-spoiler')).toBeNull();
    root.querySelector('img')!.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    expect(root.querySelector('.media-spoiler')).toBeNull();
    root.querySelector<HTMLButtonElement>('.media-hide-spoiler')!.click();
    await fixture.whenStable();
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.media-spoiler')).not.toBeNull();
    expect(revoke).not.toHaveBeenCalled();

    root.querySelector<HTMLButtonElement>('.media-spoiler')!.click();
    await fixture.whenStable();
    root.querySelector('img')!.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    expect(loadMedia).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLButtonElement>('.media-open-button')!.click();
    await vi.waitFor(() => expect(overlays.entries()).toHaveLength(1));
    await host.whenStable();
    viewerRoot().querySelector<HTMLButtonElement>('.spoiler-toggle')!.click();
    await host.whenStable();
    expect(document.body.querySelector('.spoiler-panel')).not.toBeNull();
    const cover = viewerRoot().querySelector('spoiler-cover .media-spoiler') as HTMLButtonElement;
    expect(cover.textContent).toContain('Click to reveal');
    cover.click();
    await host.whenStable();
    expect(cover.getAttribute('aria-busy')).toBe('true');
    expect(document.body.querySelector('.spoiler-toggle')).toBeNull();
    viewerRoot().querySelector('.media-content')!.dispatchEvent(new Event('load'));
    await host.whenStable();
    expect(document.body.querySelector('.carousel-item')?.querySelector('spoiler-cover')).toBeNull();
    viewerRoot().querySelector<HTMLButtonElement>('.spoiler-toggle')!.click();
    await host.whenStable();
    viewerRoot().querySelector<HTMLButtonElement>('.close-button')!.click();
    await host.whenStable();
    await fixture.whenStable();
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.media-spoiler')).not.toBeNull();
    expect(loadMedia).toHaveBeenCalledTimes(1);
    expect((await axe.run(root)).violations).toEqual([]);
    fixture.destroy(); host.destroy();
  });

  it('keeps a placeholder through the return animation, preserves proportions and remeasures the source', async () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    const animations: {element: HTMLElement; frames: Keyframe[]; finish: () => void}[] = [];
    Object.defineProperty(HTMLElement.prototype, 'animate', {configurable: true, value: function(this: HTMLElement, frames: Keyframe[]) {
      let finish!: () => void;
      const finished = new Promise<void>(resolve => { finish = resolve; });
      animations.push({element: this, frames, finish});
      return {finished, cancel: finish};
    }});
    try {
      const {host, fixture, root, overlays} = await setup();
      const image = root.querySelector('img')!;
      Object.defineProperties(image, {naturalWidth: {value: 600}, naturalHeight: {value: 1000}});
      image.style.objectFit = 'cover';
      let sourceTop = 120;
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
        const box = this.matches('.overlay-panel, .media-viewport')
          ? {left: 300, top: 50, width: 480, height: 800}
          : {left: 20, top: sourceTop, width: 200, height: 160};
        return {...box, x: box.left, y: box.top, right: box.left + box.width,
          bottom: box.top + box.height, toJSON: () => ({})};
      });
      root.querySelector<HTMLButtonElement>('.media-open-button')!.click();
      await vi.waitFor(() => expect(overlays.entries()).toHaveLength(1));
      await host.whenStable();
      const item = (overlays.entries()[0].config.data as FullSizeMediaData).items[0];
      expect([item.width, item.height]).toEqual([600, 1000]);
      expect(root.classList.contains('media-viewer-open')).toBe(true);
      const opening = animations.find(animation => animation.element.classList.contains('overlay-panel'))!;
      expect(opening.frames[0]['transform']).toContain('scale(0.4166666666666667)');
      expect(opening.frames[0]['clipPath']).toContain('inset(208px 0px');

      // Closing during expansion starts from the displayed frame, not full size.
      opening.element.style.transform = 'matrix(0.7, 0, 0, 0.7, -100, -80)';
      sourceTop = 220;
      overlays.entries()[0].ref.close();
      await host.whenStable();
      const returning = animations.filter(animation => animation.element.classList.contains('overlay-panel')).at(-1)!;
      expect(returning.frames[0]['transform']).toBe('matrix(0.7, 0, 0, 0.7, -100, -80)');
      expect(returning.frames[1]['transform']).toContain('translate(-420px, -150px)');
      expect(root.classList.contains('media-viewer-open')).toBe(true);
      expect(overlays.entries()).toHaveLength(1);
      for (const animation of animations) animation.finish();
      await vi.waitFor(() => expect(overlays.entries()).toHaveLength(0));
      await host.whenStable();
      await fixture.whenStable();
      expect(overlays.entries()).toHaveLength(0);
      expect(root.classList.contains('media-viewer-open')).toBe(false);
      fixture.destroy(); host.destroy();
    } finally {
      if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
      else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    }
  });

  it('opens videos with full-size playback controls and dismisses from the backdrop', async () => {
    const {host, fixture, root, overlays} = await setup('video');
    expect(root.querySelector('video')).toBeNull();
    expect(root.querySelector('img')?.src).toMatch(/^data:image\/webp/);
    // The full-size load resolves a playable source separately from the poster.
    loadMedia.mockResolvedValueOnce({
      bytes: new Uint8Array([1, 2, 3]),
      presentation: {media_type:'video/webm', display_name:'video.webm'},
    });
    expect(loadMedia).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLButtonElement>('.media-open-button')!.click();
    await vi.waitFor(() => expect(overlays.entries()).toHaveLength(1));
    await host.whenStable();
    expect(document.body.querySelector('video')?.controls).toBe(false);
    expect(document.body.querySelector('button[aria-label="Play video"]')).not.toBeNull();
    expect(document.body.querySelector('input[aria-label="Seek video"]')).not.toBeNull();
    expect(viewerRoot().querySelectorAll('.video-controls button')).toHaveLength(1);
    const video = document.body.querySelector('video') as HTMLVideoElement;
    Object.defineProperty(video, 'duration', {configurable: true, value: 100});
    Object.defineProperty(video, 'buffered', {configurable: true, value: {
      length: 2, start: (i: number) => [0, 70][i], end: (i: number) => [20, 90][i],
    }});
    video.dispatchEvent(new Event('progress'));
    await host.whenStable();
    const seek = document.body.querySelector('.video-seek') as HTMLInputElement;
    const buffered = seek.style.getPropertyValue('--buffered');
    expect(buffered).toContain('transparent 20%');
    expect(buffered).toContain('transparent 70%');
    expect(buffered).toContain('transparent 90%');
    Object.defineProperty(video, 'duration', {value: NaN});
    Object.defineProperty(video, 'buffered', {value: {length: 0}});
    video.dispatchEvent(new Event('emptied'));
    await host.whenStable();
    expect(seek.style.getPropertyValue('--buffered')).toBe('none');
    const backdrop = document.body.querySelector<HTMLElement>('.overlay-backdrop')!;
    expect(backdrop.parentElement).toBe(seek.closest('.overlay-panel')?.parentElement);
    backdrop.click();
    await host.whenStable();
    expect(overlays.entries()).toHaveLength(0);
    fixture.destroy(); host.destroy();
  });

  it('closes on channel changes and does not fetch from a stale gallery', async () => {
    const {host, fixture, root, overlays} = await setup();
    root.querySelector<HTMLButtonElement>('.media-open-button')!.click();
    await vi.waitFor(() => expect(overlays.entries()).toHaveLength(1));
    const data = overlays.entries()[0].config.data as FullSizeMediaData;
    fixture.componentRef.setInput('channelID', 'other-channel');
    await fixture.whenStable();
    expect(overlays.entries()).toHaveLength(0);
    expect(await data.items[1].load!()).toBeNull();
    expect(loadMedia).not.toHaveBeenCalledWith('channel', 'hidden');
    fixture.destroy(); host.destroy();
  });

  it('keeps decorative channel icons noninteractive and offers retry on image decode failure', async () => {
    const {host, fixture, root} = await setup();
    fixture.componentRef.setInput('interactive', false);
    await fixture.whenStable();
    expect(root.querySelector('.media-open-button')).toBeNull();
    fixture.componentRef.setInput('interactive', true);
    await fixture.whenStable();
    root.querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(root.textContent).toContain('Retry media');
    expect(root.querySelector('.media-open-button')).toBeNull();
    fixture.destroy(); host.destroy();
  });

  it('loads a concealed gallery image only after reveal, supports retry, and renders the resolved source', async () => {
    const load = vi.fn<() => Promise<{url: string; mimeType: string; alt: string} | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({url: 'blob:revealed', mimeType: 'image/apng', alt: 'Spoiler image'});
    const host = TestBed.createComponent(OverlayHostComponent);
    document.body.append(host.nativeElement);
    const overlays = TestBed.inject(OverlayService);
    overlays.openDialog(FullSizeMediaViewerComponent, {ariaLabel: 'Full-size message attachments', data: {
      items: [{mediaID: 'hidden' as UUIDv4, url: '', mimeType: '', alt: 'Attachment', spoilered: true, load}],
      initialIndex: 0,
    } satisfies FullSizeMediaData});
    await host.whenStable();
    expect(load).not.toHaveBeenCalled();
    const root = document.body.querySelector('.overlay-panel') as HTMLElement;
    root.querySelector<HTMLButtonElement>('.spoiler-panel button')!.click();
    await host.whenStable();
    expect(load).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(root.textContent).toContain('Media unavailable'));
    root.querySelector<HTMLButtonElement>('.media-load-state button')!.click();
    await host.whenStable();
    await vi.waitFor(() => expect(root.querySelector('img')?.getAttribute('src')).toBe('blob:revealed'));
    expect(root.querySelector('.spoiler-panel button')?.getAttribute('aria-busy')).toBe('true');
    root.querySelector('.media-content')!.dispatchEvent(new Event('load'));
    await host.whenStable();
    expect(root.querySelector('.spoiler-panel')).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
    root.querySelector<HTMLButtonElement>('.close-button')!.click();
    await host.whenStable();
    expect(overlays.entries()).toHaveLength(0);
    host.destroy();
  });

  it('preserves the clicked gallery index and fills other thumbnails without loading spoilers', async () => {
    const load = vi.fn(async () => ({url: 'blob:other', mimeType: 'image/png', alt: 'Other image'}));
    const hidden = vi.fn(async () => null);
    const host = TestBed.createComponent(OverlayHostComponent);
    document.body.append(host.nativeElement);
    TestBed.inject(OverlayService).openDialog(FullSizeMediaViewerComponent, {data: {
      items: [
        {mediaID: 'other' as UUIDv4, url: '', mimeType: '', alt: 'Other', load, loadPreview: load},
        {mediaID: 'clicked' as UUIDv4, url: 'blob:clicked', mimeType: 'image/png', alt: 'Clicked'},
        {mediaID: 'hidden' as UUIDv4, url: '', mimeType: '', alt: 'Hidden', spoilered: true, load: hidden, loadPreview: hidden},
      ], initialIndex: 1,
    } satisfies FullSizeMediaData});
    await host.whenStable();
    await vi.waitFor(() => expect(document.body.querySelector('.thumbnail-button img')?.getAttribute('src')).toBe('blob:other'));
    expect(document.body.querySelector('[aria-current="true"]')?.getAttribute('aria-label')).toBe('View attachment 2 of 3');
    expect(load).toHaveBeenCalledTimes(1);
    expect(hidden).not.toHaveBeenCalled();
    host.destroy();
  });

  it('preloads a gallery video thumbnail but reads the video only when selected', async () => {
    const load = vi.fn(async () => ({url:'blob:video', mimeType:'video/mp4', alt:'Video'}));
    const loadPreview = vi.fn(async () => ({url:'', thumbnailUrl:'data:image/webp;base64,dGVzdA==', mimeType:'video/mp4', alt:'Video'}));
    const host = TestBed.createComponent(OverlayHostComponent);
    document.body.append(host.nativeElement);
    TestBed.inject(OverlayService).openDialog(FullSizeMediaViewerComponent, {data: {
      items: [
        {mediaID:'image' as UUIDv4, url:'blob:image', mimeType:'image/png', alt:'Image'},
        {mediaID:'video' as UUIDv4, url:'', mimeType:'', alt:'Video', load, loadPreview},
      ], initialIndex:0,
    } satisfies FullSizeMediaData});
    await host.whenStable();
    expect(loadPreview).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    viewerRoot().querySelector<HTMLButtonElement>('[aria-label="View attachment 2 of 2"]')!.click();
    await host.whenStable();
    expect(load).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('video')?.getAttribute('poster')).toMatch(/^data:image\/webp/);
    host.destroy();
  });
});

describe('MediaDisplay connection recovery', () => {
  it('uses static WebP channel icons directly without generating another still', async () => {
    const decode = vi.fn();
    const create = vi.fn(() => 'blob:icon');
    vi.stubGlobal('createImageBitmap', decode);
    vi.stubGlobal('URL', class extends URL { static override createObjectURL = create; static override revokeObjectURL = vi.fn(); });
    try {
      const loadMedia = async () => ({
        bytes: new TextEncoder().encode('RIFF....WEBPVP8L'),
        presentation: {media_type: 'image/webp', display_name: 'icon.webp'},
      });
      TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
        prototype: {activeCommunity: () => ({community_id: 'community'})}, connected: signal(true), loadMedia,
      }}]});
      const fixture = TestBed.createComponent(MediaDisplay);
      fixture.componentRef.setInput('channelID', 'channel');
      fixture.componentRef.setInput('mediaID', 'icon');
      fixture.componentRef.setInput('channelIcon', true);
      fixture.componentRef.setInput('interactive', false);
      fixture.componentRef.setInput('animate', false);
      await fixture.whenStable();
      await vi.waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({type: 'image/webp'})));
      expect(decode).not.toHaveBeenCalled();
      fixture.destroy();
    } finally { vi.unstubAllGlobals(); }
  });
  it('freezes older icons without mounting an animated image and releases the bitmap', async () => {
    const close = vi.fn();
    const decode = vi.fn(async () => ({width: 32, height: 32, close}));
    const still = new Blob(['still'], {type: 'image/png'});
    const create = vi.fn(() => 'blob:still');
    vi.stubGlobal('createImageBitmap', decode);
    vi.stubGlobal('OffscreenCanvas', class {
      constructor(readonly width: number, readonly height: number) {}
      getContext() { return {drawImage: vi.fn()}; }
      async convertToBlob() { return still; }
    });
    vi.stubGlobal('URL', class extends URL { static override createObjectURL = create; static override revokeObjectURL = vi.fn(); });
    try {
      TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
        prototype:{activeCommunity:()=>({community_id:'community'})}, connected: signal(true), loadMedia: async () => ({bytes: new Uint8Array([1]), presentation: {media_type: 'image/apng', display_name: 'old.apng'}}),
      }}]});
      const fixture = TestBed.createComponent(MediaDisplay);
      fixture.componentRef.setInput('channelID', 'channel'); fixture.componentRef.setInput('mediaID', 'old');
      fixture.componentRef.setInput('animate', false);
      await fixture.whenStable();
      await vi.waitFor(() => expect(create).toHaveBeenCalledWith(still));
      await fixture.whenStable();
      expect(close).toHaveBeenCalledOnce();
      expect(fixture.nativeElement.querySelector('img')?.getAttribute('src')).toBe('blob:still');
      fixture.destroy();
    } finally { vi.unstubAllGlobals(); }
  });
  it('does not fetch or render spoiler media until revealed, and hides a different attachment again', async () => {
    const loadMedia = vi.fn(async () => null);
    TestBed.configureTestingModule({imports: [MediaDisplay], providers: [
      {provide: MessageBoardService, useValue: {prototype:{activeCommunity:()=>({community_id:'community'})}, connected: signal(true), loadMedia}},
    ]});
    const fixture = TestBed.createComponent(MediaDisplay);
    fixture.componentRef.setInput('channelID', 'channel_test');
    fixture.componentRef.setInput('mediaID', 'first');
    fixture.componentRef.setInput('spoilered', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(loadMedia).not.toHaveBeenCalled();
    expect(root.querySelector('img, video, audio, a')).toBeNull();
    root.querySelector<HTMLButtonElement>('button[aria-label="Reveal spoiler attachment"]')!.click();
    await fixture.whenStable();
    expect(loadMedia).toHaveBeenCalledWith('channel_test', 'first', false, undefined, true, expect.any(Function), undefined);
    fixture.componentRef.setInput('mediaID', 'second');
    await fixture.whenStable();
    expect(root.querySelector('button[aria-label="Reveal spoiler attachment"]')).not.toBeNull();
    expect(loadMedia).toHaveBeenCalledTimes(1);
  });
  it('retries an unavailable persisted attachment when its peer connects', async () => {
    const connected = signal(false);
    const loadMedia = vi.fn(async () => connected() ? {
      bytes: new Uint8Array([65, 66]),
      presentation: {display_name: 'test.txt', media_type: 'text/plain'},
    } : null);
    const create = vi.fn(() => 'blob:test-media');
    const revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = create;
      static override revokeObjectURL = revoke;
    });
    try {
      TestBed.configureTestingModule({imports: [MediaDisplay], providers: [
        {provide: MessageBoardService, useValue: {connected, loadMedia}},
      ]});
      const fixture = TestBed.createComponent(MediaDisplay);
      fixture.componentRef.setInput('channelID', 'channel_test');
      fixture.componentRef.setInput('mediaID', 'attachment_test');
      fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Media unavailable');
      connected.set(true);
      fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('a')?.getAttribute('download')).toBe('test.txt');
      expect(loadMedia).toHaveBeenCalledTimes(2);
      fixture.destroy();
      expect(revoke).toHaveBeenCalledWith('blob:test-media');
    } finally { vi.unstubAllGlobals(); }
  });
});
