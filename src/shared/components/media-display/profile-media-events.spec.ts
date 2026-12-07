import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {MediaService, type MediaAsset} from '@core/services/media.service';
import {OverlayService} from '../../overlay';
import {MediaDisplayComponent} from './media-display';

describe('Profile media request scheduling', () => {
  it.each([true, false])('keeps processing idle and bounds failed metadata retries (cached=%s)', async cached => {
    const mediaID='blob_'+'a'.repeat(52);
    const asset=signal<MediaAsset|undefined>(cached ? {mediaID, url:'', mimeType:'image/png', uploadStatus:'processing'} as MediaAsset : undefined);
    const read=cached?vi.fn().mockResolvedValue(undefined):vi.fn().mockRejectedValue(new Error('Unavailable'));
    TestBed.configureTestingModule({imports:[MediaDisplayComponent],providers:[
      {provide:MediaService,useValue:{getMediaAssetByID:()=>asset(),APILoadMediaAssetByID:read}},
      {provide:OverlayService,useValue:{}},
    ]});
    vi.useFakeTimers();
    const fixture=TestBed.createComponent(MediaDisplayComponent);
    try {
      fixture.componentRef.setInput('mediaID',mediaID);fixture.componentRef.setInput('loadImmediately',true);
      TestBed.tick();await vi.advanceTimersByTimeAsync(300_000);TestBed.tick();
      expect(read).toHaveBeenCalledTimes(cached?1:3);
      asset.set({mediaID,url:'blob:ready',mimeType:'image/png',uploadStatus:'ready'} as MediaAsset);
      TestBed.tick();
      expect(fixture.componentInstance.mediaAsset()?.url).toBe('blob:ready');
      expect(fixture.componentInstance.isUnavailable()).toBe(false);
    } finally {fixture.destroy();vi.useRealTimers();}
  });
  it('retries a failed content URL and stops after the content loads', async () => {
    const mediaID='blob_'+'a'.repeat(52);
    const asset=signal({mediaID,url:'blob:first',mimeType:'image/png',uploadStatus:'ready'} as MediaAsset);
    const read=vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({imports:[MediaDisplayComponent],providers:[
      {provide:MediaService,useValue:{getMediaAssetByID:()=>asset(),APILoadMediaAssetByID:read}},
      {provide:OverlayService,useValue:{}},
    ]});
    vi.useFakeTimers();
    const fixture=TestBed.createComponent(MediaDisplayComponent);
    try {
      fixture.componentRef.setInput('mediaID',mediaID);fixture.componentRef.setInput('loadImmediately',true);TestBed.tick();
      fixture.componentInstance.markContentLoadFailed('blob:first');
      await vi.advanceTimersByTimeAsync(250);TestBed.tick();
      expect(read).toHaveBeenCalledOnce();
      fixture.componentInstance.markContentLoaded('blob:first');
      await vi.advanceTimersByTimeAsync(300_000);TestBed.tick();
      expect(read).toHaveBeenCalledOnce();
      asset.set({...asset(),url:'blob:updated'});TestBed.tick();
      expect(fixture.componentInstance.isUnavailable()).toBe(false);
      expect(fixture.componentInstance.renderContent()).toBe(true);
    } finally {fixture.destroy();vi.useRealTimers();}
  });

});
