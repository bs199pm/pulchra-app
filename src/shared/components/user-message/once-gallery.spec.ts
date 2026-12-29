import {timedMessages} from '@core/utils/timed-messages';
import {TestBed} from '@angular/core/testing';
import {CaptureProtectionService} from '@core/services/capture-protection.service';
import {OnceGallery} from './once-gallery';

function mockCapture(ready = Promise.resolve(true)) {
  const release = vi.fn();
  const acquire = vi.spyOn(TestBed.inject(CaptureProtectionService), 'protectElement')
    .mockImplementation(() => ({ready, release}));
  return {acquire, release};
}

it('cancels a pending capture request when the message is removed', async () => {
  let finish!: (active: boolean) => void;
  const {release} = mockCapture(new Promise(resolve => { finish = resolve; }));
  const fixture = TestBed.createComponent(OnceGallery);
  const gallery = fixture.componentInstance;
  const host = vi.fn();
  Object.assign(gallery, {host});
  fixture.componentRef.setInput('message', {channelID:'scope', messageID:'message', galleryIDs:['one']});
  fixture.detectChanges();
  const opening = gallery.open();
  fixture.destroy();
  finish(true);
  await opening;
  expect(host).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});

it('shows the same view-once indicator and lets both sides open it', () => {
  const fixture = TestBed.createComponent(OnceGallery);
  const row = {channelID:'scope', messageID:'message', galleryIDs:['one']};
  fixture.componentRef.setInput('message', {...row, isOwnMessage:true});
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const button = root.querySelector<HTMLButtonElement>('.open')!;
  expect(button.disabled).toBe(false);
  expect(button.textContent?.trim()).toBe('View 1 attachment');
  expect(button.querySelector('.mark rect')).toBeTruthy();
  const senderMarkup = button.innerHTML;
  fixture.componentRef.setInput('message', row);
  fixture.detectChanges();
  expect(button.disabled).toBe(false);
  expect(button.innerHTML).toBe(senderMarkup);
  fixture.componentRef.setInput('message', {...row, galleryIDs:['one','two']});
  fixture.detectChanges();
  expect(button.disabled).toBe(false);
  expect(button.querySelector('.mark rect')).toBeTruthy();
  expect(button.textContent?.trim()).toBe('View 2 attachments');
  button.focus();
  expect(document.activeElement).toBe(button);
  fixture.componentInstance.spent.set(true);
  fixture.detectChanges();
  expect(button.disabled).toBe(true);
  expect(button.textContent).toContain('Opened');
  expect(root.querySelector('img,video')).toBeNull();
});

it.each([true, false])('lets the sender browse and reopen until expiry with capture protection available = %s', async active => {
  const {acquire, release} = mockCapture(Promise.resolve(active));
  const fixture = TestBed.createComponent(OnceGallery);
  const gallery = fixture.componentInstance;
  const transition = vi.fn();
  const galleryPiece = vi.fn(async (fileId:string) => ({
    fileId, index:0, totalPieces:1, mimeType:fileId === 'one' ? 'video/mp4' : 'image/png', contentBase64:'AQ=='
  }));
  Object.assign(gallery, {host:()=>({file:{galleryPiece}, message:{gallery:transition}})});
  const expiresAtMs = Date.now()+60000;
  fixture.componentRef.setInput('message', {
    channelID:'scope', messageID:'message', galleryIDs:['one','two'], isOwnMessage:true, expiresAtMs
  });
  fixture.detectChanges();
  const dialog = gallery.viewer().nativeElement;
  Object.assign(dialog, {showModal:()=>dialog.open=true, close:()=>dialog.open=false});
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL() { return 'blob:test'; }
    static override revokeObjectURL() {}
  });
  try {
    await gallery.open();
    expect(gallery.progress()).toBeNull();
    await gallery.start(2);
    expect(gallery.seconds()).toBeNull();
    const clock = gallery.progress();
    expect(clock?.duration).toBeCloseTo(30_000, 5);
    // A looping video can emit playing more than once in the same slot.
    await gallery.start(2);
    expect(gallery.progress()).toBe(clock);
    const now = vi.spyOn(performance, 'now').mockReturnValue(clock!.until - 1);
    try {
      gallery.tick();
      expect(gallery.index()).toBe(0);
      now.mockReturnValue(clock!.until);
      gallery.tick();
      expect(gallery.index()).toBe(1);
    } finally { now.mockRestore(); }
    expect(gallery.progress()).toBeNull();
    await vi.waitFor(()=>expect(gallery.busy()).toBe(false));
    await gallery.start();
    expect(gallery.progress()).not.toBe(clock);
    expect(gallery.progress()?.duration).toBeCloseTo(30_000, 5);
    expect(acquire).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    fixture.detectChanges();
    dialog.querySelector('img')!.click();
    expect(dialog.open).toBe(true);
    dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    expect(gallery.progress()).toBeNull();
    expect(release).toHaveBeenCalledOnce();
    expect(gallery.spent()).toBe(false);
    await gallery.open();
    gallery.region().nativeElement.click();
    expect(dialog.open).toBe(false);
    expect(release).toHaveBeenCalledTimes(2);
    await gallery.open();
    expect(dialog.open).toBe(true);
    const time = vi.spyOn(Date,'now').mockReturnValue(expiresAtMs);
    try {
      gallery.tick();
      await gallery.open();
    } finally { time.mockRestore(); }
    expect(dialog.open).toBe(false);
    expect(release).toHaveBeenCalledTimes(3);
    expect(gallery.media()).toBeNull();
    expect(galleryPiece.mock.calls.map(([id])=>id)).toEqual(['one','two','one','one']);
    expect(transition).not.toHaveBeenCalled();
  } finally {
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});

it.runIf(typeof HTMLDialogElement !== 'undefined')('hides media, retries first load, starts once and closes at the original deadline',async({onTestFinished})=>{
  const {release} = mockCapture();
  const fixture=TestBed.createComponent(OnceGallery);
  const gallery=fixture.componentInstance;
  const root:HTMLElement=fixture.nativeElement;
  const calls:string[]=[];
  const galleryPiece=vi.fn().mockRejectedValueOnce(Error('offline')).mockImplementation(async(fileId:string)=>({
    fileId, index:0,totalPieces:1,mimeType:'image/png',
    contentBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  }));
  const host={file:{galleryPiece},message:{gallery:async({action}:{action:string})=>{
    calls.push(action);
    return {serverMs:100,untilMs:30100,started:action==='start'};
  }}};
  Object.assign(gallery,{host:()=>host});
  fixture.componentRef.setInput('message',{channelID:'scope',messageID:'message',galleryIDs:['one','two']});
  fixture.detectChanges();
  const dialog = gallery.viewer().nativeElement;
  if (!dialog.showModal) Object.assign(dialog, {showModal:()=>dialog.open=true, close:()=>dialog.open=false});
  const simulated = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (simulated) {
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL() { return 'blob:fixture'; }
      static override revokeObjectURL() {}
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
  }
  expect(root.querySelector('img')).toBeNull();
  expect(galleryPiece).not.toHaveBeenCalled();
  await gallery.open();
  expect(calls).toEqual(['reserve','close']);
  expect(release).toHaveBeenCalledOnce();
  expect(gallery.spent()).toBe(false);
  await gallery.open();
  fixture.detectChanges();
  if (simulated) root.querySelector('img')!.dispatchEvent(new Event('load'));
  await vi.waitFor(()=>expect(gallery.seconds()).toBeGreaterThan(0));
  expect(gallery.progress()?.duration).toBeCloseTo(30_000, 5);
  fixture.detectChanges();
  expect(root.querySelector<HTMLElement>('.view-progress span')?.style.animationIterationCount).toBe('1');
  gallery.move(1);
  await vi.waitFor(()=>expect(gallery.busy()).toBe(false));
  expect(galleryPiece.mock.calls.at(-1)?.[0]).toBe('two');
  if (!simulated) await vi.waitFor(()=>expect(root.querySelector<HTMLImageElement>('img')?.naturalWidth).toBe(1));
  expect(calls).toEqual(['reserve','close','reserve','start']);
  const time=vi.spyOn(Date,'now').mockReturnValue(Date.now()+31000);
  try { gallery.tick(); } finally { time.mockRestore(); }
  expect(root.querySelector('dialog')?.open).toBe(false);
  expect(gallery.progress()).toBeNull();
  expect(gallery.media()).toBeNull();
  expect(calls.at(-1)).toBe('close');
  expect(release).toHaveBeenCalledTimes(2);
  await gallery.open();
  expect(calls).toHaveLength(5);
  fixture.destroy();
});

it('drops expired rows and ignores stale refreshes without dropping adjacent messages', () => {
  vi.useFakeTimers();
  try {
    const rows = timedMessages<{id: string, expiresAtMs?: number}[]>();
    const now = Date.now();
    const page = [{id:'keep'},{id:'short',expiresAtMs:now+1000},{id:'long',expiresAtMs:now+2000}];
    rows.set(page);
    vi.advanceTimersByTime(1000);
    expect(rows().map(row => row.id)).toEqual(['keep','long']);
    rows.set(page);
    expect(rows().map(row => row.id)).toEqual(['keep','long']);
    vi.advanceTimersByTime(1000);
    expect(rows()).toEqual([{id:'keep'}]);
  } finally {
    vi.useRealTimers();
  }
});
