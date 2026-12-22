import {timedMessages} from '@core/utils/timed-messages';
import {TestBed} from '@angular/core/testing';
import {OnceGallery} from './once-gallery';

it.runIf(typeof HTMLDialogElement !== 'undefined')('hides media, retries first load, starts once and closes at the original deadline',async()=>{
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
  expect(root.querySelector('img')).toBeNull();
  expect(galleryPiece).not.toHaveBeenCalled();
  await gallery.open();
  expect(calls).toEqual(['reserve','close']);
  expect(gallery.spent()).toBe(false);
  await gallery.open();
  await vi.waitFor(()=>expect(gallery.seconds()).toBeGreaterThan(0));
  gallery.move(1);
  await vi.waitFor(()=>expect(root.querySelector<HTMLImageElement>('img')?.naturalWidth).toBe(1));
  expect(calls).toEqual(['reserve','close','reserve','start']);
  const time=vi.spyOn(Date,'now').mockReturnValue(Date.now()+31000);
  try { gallery.tick(); } finally { time.mockRestore(); }
  expect(root.querySelector('dialog')?.open).toBe(false);
  expect(gallery.media()).toBeNull();
  expect(calls.at(-1)).toBe('close');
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
