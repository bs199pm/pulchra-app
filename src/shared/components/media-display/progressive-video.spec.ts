import {releaseMediaUrl, videoUrl} from '@core/services/video-url';
import {TestBed} from '@angular/core/testing';
import {EMPTY} from 'rxjs';
import {afterEach, beforeAll, expect, it, vi} from 'vitest';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {centralHost} from '@core/runtime/central-host.mjs';
import {ApiService} from '@core/services/api.service';
import {fileBase64} from '@core/services/browser-files';
import {MessageBoardService} from '@core/services/message-board.service';
import {NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';
import {ProtocolMediaTransferService} from '@core/services/protocol-media-transfer.service';
import {RealtimeService} from '@core/services/realtime.service';
import {OverlayHostComponent} from '../../overlay';
import {MediaDisplayComponent} from './media-display';
import {MediaDisplay} from './media-display.component';

const chunk = 1024 * 1024;
const id = 'blob_' + 'a'.repeat(52);
let file: Blob;

// Record a multi-piece, streamable WebM entirely inside the test browser.
beforeAll(async () => {
  if (typeof MediaRecorder === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d')!;
  const frame = ctx.createImageData(640,480);
  const pixels = new Uint32Array(frame.data.buffer);
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {mimeType:'video/webm;codecs=vp8', videoBitsPerSecond:12000000});
  const chunks: Blob[] = [];
  let recorded = 0;
  recorder.ondataavailable = e => {
    chunks.push(e.data);
    recorded += e.data.size;
  };
  recorder.start(100);
  const timer = setInterval(() => {
    for (let i=0; i<pixels.length; i++) pixels[i] = Math.random()*0xffffff | 0xff000000;
    ctx.putImageData(frame,0,0);
  }, 30);
  try {
    // Encoding throughput varies across machines. Leave enough data ahead
    // of the withheld piece for the browser's initial playback buffer.
    await vi.waitFor(() => expect(recorded).toBeGreaterThan(4 * chunk), {timeout:12000});
  } finally {
    clearInterval(timer);
    await new Promise<void>(resolve => { recorder.onstop = () => resolve(); recorder.stop(); });
    stream.getTracks().forEach(track => track.stop());
  }
  file = new Blob(chunks);
}, 15000);

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.skipIf(typeof MediaRecorder === 'undefined').each(['profile post','message board'])(
  'plays a %s before the last host piece is returned', async kind => {
    vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
    const host = centralHost();
    let resume!: () => void;
    const stalled = new Promise<void>(resolve => resume = resolve);
    let release!: () => void;
    const gate = new Promise<void>(resolve => release = resolve);
    const totalPieces = Math.ceil(file.size / chunk);
    const read = vi.spyOn(host.file,'contentPiece').mockImplementation(async (fileId,index) => {
      if (index === 1) await stalled;
      if (index === totalPieces-1) await gate;
      return {fileId,index,totalPieces,plaintextBytes:file.size,filename:'sample.webm',mimeType:'video/webm',
        contentBase64:await fileBase64(file.slice(index*chunk,(index+1)*chunk),chunk)};
    });
    const boards = Object.assign(Object.create(MessageBoardService.prototype), {
      connected:()=>true, channelScope:()=> 'scope', boardSession:()=> 'session', readHost:()=>host,
      ui:{unlocked:()=>true,view:{lock:()=>({phase:'unlocked'})}}, pendingMedia:new Map(),
      stagedAttachments:new Map(), isChannelIcon:()=>false, centralPins:()=>[],
      messages:()=>[{channelID:'a',state:'ready',attachmentIDs:[id]}],
    });
    TestBed.configureTestingModule({providers:[
      {provide:ApiService,useValue:{sessionChanged:EMPTY,sessionToken:()=> 'session'}},
      {provide:ProtocolMediaTransferService,useValue:{}}, {provide:RealtimeService,useValue:null},
      {provide:MessageBoardService,useValue:boards}, {provide:NATIVE_CATALOG_CHANGES,useValue:EMPTY},
    ]});
    try {
      let root: HTMLElement;
      if (kind === 'profile post') {
        const post = TestBed.createComponent(MediaDisplayComponent);
        root = post.nativeElement;
        // Provide the dimensions and seek strip normally supplied by the post feed.
        root.style.cssText = 'width:320px;height:240px;--post-seek-height:1rem';
        expect(root.isConnected).toBe(true);
        post.componentRef.setInput('loadImmediately',true);
        post.componentRef.setInput('customVideoControls',true);
        post.componentRef.setInput('mediaID',id);
        post.detectChanges();
      } else {
        // The SDK completes the download before the first piece becomes available.
        read.mockRejectedValueOnce(Object.assign(new CentralHostError('rejected'), {status:403}));
        const download = vi.spyOn(host.file,'download')
          .mockResolvedValueOnce({fileId:id, status:'downloaded', availableLocally:true});
        const overlay = TestBed.createComponent(OverlayHostComponent);
        overlay.detectChanges();
        // The CDK mounts the dialog outside the overlay host.
        root = document.body;
        const tile = TestBed.createComponent(MediaDisplay);
        tile.componentRef.setInput('channelID','a');
        tile.componentRef.setInput('mediaID',id);
        tile.detectChanges();
        await vi.waitFor(() => expect(tile.nativeElement.querySelector('.media-open-button')).toBeTruthy());
        expect(download).toHaveBeenCalledTimes(1);
        expect(read.mock.calls.map(([,index]) => index)).toEqual([0,0]);
        tile.nativeElement.querySelector('.media-open-button').click();
      }
      const player = await vi.waitFor(() => {
        const video = root.querySelector('video');
        expect(video?.src).toContain('/_video/');
        return video!;
      }, {timeout:6500});
      const events: string[] = [];
      for (const name of ['waiting','playing','pause','ended','error','seeking']) {
        player.addEventListener(name, () => events.push(name + '@' + player.currentTime.toFixed(2)));
      }
      player.muted = true;
      const playing = player.play();
      await vi.waitFor(() => expect(read.mock.calls.some(([,index]) => index === 2)).toBe(true));
      expect(read.mock.calls.some(([,index]) => index > 2)).toBe(false);
      const indicator = () => root.querySelector('[aria-label="Buffering video"]');
      resume();
      await vi.waitFor(() => {
        expect(player.currentTime, 'Playback should start before the last piece').toBeGreaterThan(0);
        expect(indicator()).toBeNull();
      }, {timeout: 4000});
      await playing;
      // Reach the withheld piece even when the recorder produced a long clip under load.
      player.playbackRate = 3;
      await vi.waitFor(() => {
        const spinner = indicator();
        expect(spinner, events.join(', ') + ' time=' + player.currentTime + ' ready=' + player.readyState).toBeTruthy();
        const rect = spinner!.getBoundingClientRect();
        const frame = player.getBoundingClientRect();
        expect(rect.width).toBeGreaterThan(0);
        expect(rect.left + rect.width / 2).toBeCloseTo(frame.left + frame.width / 2, 0);
        expect(rect.top + rect.height / 2).toBeCloseTo(frame.top + frame.height / 2, 0);
      }, {timeout: 6000});
      player.playbackRate = 1;
      const stalledAt = player.currentTime;
      release();
      await vi.waitFor(() => {
        expect(player.currentTime).toBeGreaterThan(stalledAt);
        expect(indicator()).toBeNull();
      }, {timeout: 2500});
      const response = await fetch(player.src,{headers:{Range:'bytes=1048574-1048579'}});
      expect(response.status).toBe(206);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(await file.slice(chunk-2,chunk+4).arrayBuffer()));
      const url = player.src;
      TestBed.resetTestingModule();
      expect((await fetch(url)).status).toBe(410);
    } finally {
      resume();
      release();
      host.disconnect();
    }
  }, 22000);

it.skipIf(typeof MediaRecorder === 'undefined')('cancels outstanding reads on a seek and on URL release', async () => {
  const first = {fileId:id,index:0,totalPieces:5,plaintextBytes:5*chunk,filename:'sample.webm',
    mimeType:'video/webm',contentBase64:btoa('x'.repeat(chunk))};
  const reads = new Map<number,AbortSignal>();
  const url = await videoUrl(first, (index, signal) => new Promise((_,reject) => {
    reads.set(index,signal!);
    signal!.addEventListener('abort', () => reject(signal!.reason), {once:true});
  }), () => true);
  const seek = new AbortController();
  const request = (start:number,signal?:AbortSignal) =>
    fetch(url,{signal,headers:{Range:'bytes='+start+'-'}}).then(r=>r.arrayBuffer()).catch(()=>null);
  try {
    const old = request(chunk+7,seek.signal);
    await vi.waitFor(()=>expect([...reads.keys()]).toEqual([1,2]));
    seek.abort();
    const tail = request(4*chunk);
    await vi.waitFor(()=>{
      expect(reads.get(1)?.aborted).toBe(true);
      expect(reads.get(2)?.aborted).toBe(true);
      expect(reads.get(4)?.aborted).toBe(false);
    });
    expect(reads.has(3)).toBe(false);
    releaseMediaUrl(url);
    expect(reads.get(4)?.aborted).toBe(true);
    await Promise.all([old,tail]);
  } finally {
    seek.abort();
    releaseMediaUrl(url);
  }
});
