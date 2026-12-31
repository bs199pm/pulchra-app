import {TestBed} from '@angular/core/testing';
import {EMPTY, Subject} from 'rxjs';
import {describe, expect, it, onTestFinished, vi} from 'vitest';
const host={file:{contentPiece:vi.fn()}};
import {ApiService} from '../api.service';
import {MediaService} from '../media.service';
import {PostService} from './post.service';
import {RealtimeService} from '../realtime.service';
import {UserService} from '../user.service';
import {PostDraftService, type PostDraft} from './post-draft.service';
import {ProtocolMediaTransferService} from '../protocol-media-transfer.service';

describe('Account-scoped profile uploads', () => {
  afterEach(()=>{window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
  function setup() {
    let session = 'account-a:1';
    const api = {sessionToken: () => session, sessionChanged: new Subject<void>(),
      put: vi.fn(async () => undefined), get: vi.fn(async (): Promise<unknown> => null), delete: vi.fn(async () => undefined)};
    const upload = vi.fn<MediaService['uploadCentralFile']>();
    host.file.contentPiece.mockReset();
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,options?:RequestInit)=>{
      const route=new URL(String(url)).pathname;
      const body=route==='/v1/posts/prepare'?{requestId:JSON.parse(String(options?.body)).requestId,scopeId:'scope_'+ 'a'.repeat(52)}:await host.file.contentPiece();
      return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
    }));
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: api}, {provide: MediaService, useValue: {uploadCentralFile: upload}},
    ]});
    return {api, upload, switchAccount: () => {session = 'account-b:2'; api.sessionChanged.next();}};
  }

  function draft(): PostDraft {
    return {id: 'draft', description: 'Private account A text', audience: 'followers', createdAt: 1, updatedAt: 1,
      media: [{id: 'photo', name: 'photo.png', type: 'image/png', blob: Object.assign(new Blob(['photo'], {type: 'image/png'}),{arrayBuffer:async()=>new TextEncoder().encode('photo').buffer})}]};
  }

  it('compresses a large MOV before hashing or staging the draft', async () => {
    const {upload} = setup();
    const name = 'IMG_2127.MOV', type = 'video/quicktime';
    const blob = new Blob(['original'], {type});
    const compressed = Object.assign(new File(['encoded'], 'IMG_2127.mp4', {type:'video/mp4'}), {
      arrayBuffer: async () => new TextEncoder().encode('encoded').buffer,
    });
    vi.stubGlobal('File', class extends File {
      override get size() { return 512 * 1024 * 1024; }
    });
    const encode = vi.fn().mockResolvedValue(compressed);
    Object.assign(TestBed.inject(MediaService), {prepareVideoUpload: encode});
    upload.mockResolvedValue('saved');
    await TestBed.inject(PostDraftService).save({...draft(), media:[{id:'video', name, type, blob}]});
    expect(encode).toHaveBeenCalledWith(expect.objectContaining({name, size:512*1024*1024}), expect.any(Function));
    expect(upload.mock.calls[0][1]).toBe(compressed);
  });

  it('retries a busy local photo piece with the same stage ID and bytes', async () => {
    setup();
    TestBed.overrideProvider(ProtocolMediaTransferService, {useValue:{}});
    const media = TestBed.runInInjectionContext(() => new MediaService());
    const requestId='a'.repeat(32), scopeId='scope_'+'a'.repeat(52), fileId='blob_'+'a'.repeat(52);
    const stage={requestId,receivedPieces:0,totalPieces:1,cancelled:false,finished:false};
    const pieces:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async (url:URL,init:RequestInit)=>{
      if(url.pathname==='/v1/files/staging')return Response.json(stage);
      if(url.pathname==='/v1/files/staging/'+requestId+'/pieces'){
        pieces.push(String(init.body));
        return pieces.length===1 ? new Response(null,{status:503}) : Response.json({...stage,receivedPieces:1});
      }
      if(url.pathname==='/v1/files/staging/'+requestId+'/finish')return Response.json({
        scopeId,fileId,ciphertextBytes:42,ciphertextHash:'hash',status:'prepared',availableRemotely:false,
      });
      throw Error('Unexpected media request');
    }));
    const bytes=new TextEncoder().encode('photo');
    const file=Object.assign(new File([bytes],'photo.jpg',{type:'image/jpeg'}),{
      slice:()=>({arrayBuffer:async()=>bytes.buffer}),
    });
    await expect(media.uploadCentralFile(scopeId,file,requestId,undefined,false)).resolves.toBe(fileId);
    expect(pieces.map(piece=>JSON.parse(piece))).toEqual(Array(2).fill({index:0,contentBase64:btoa('photo')}));
  });

  it('does not read photos back from the Host when the composer already has previews', async () => {
    const {api, upload} = setup();
    const read = vi.fn();
    Object.assign(TestBed.inject(MediaService), {APILoadMediaAssetByID: read});
    upload.mockResolvedValue('saved');
    const photo = {...draft().media[0], hasPreview:true};
    const service = TestBed.inject(PostDraftService);
    const ready = vi.fn();
    await service.save({...draft(), media:[photo]}, ready);
    await service.save({...draft(), media:[photo], description:'edited'}, ready);
    expect(ready).toHaveBeenCalledWith(photo.id, undefined);
    expect(upload).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/post-draft', expect.objectContaining({
      media:[{id:photo.id, name:photo.name, type:photo.type, mediaID:'saved'}],
    }));
  });

  it('prepares 20 photos concurrently and saves them in selection order', async () => {
    const {api, upload} = setup();
    const media = Array.from({length:20}, (_, i) => ({...draft().media[0], id:String(i), name:i+'.png'}));
    const ready = vi.fn();
    let release!: () => void;
    const first = new Promise<void>(resolve => {release = resolve;});
    Object.assign(TestBed.inject(MediaService), {APILoadMediaAssetByID: async () => ({})});
    upload.mockImplementation(async (_, file) => {
      if (file.name === '0.png') await first;
      return file.name;
    });
    const saving = TestBed.inject(PostDraftService).save({...draft(), media}, ready);
    try {
      await vi.waitFor(() => expect(ready).toHaveBeenCalledTimes(19), {timeout:2500});
      expect(api.put).not.toHaveBeenCalled();
    } finally {
      release();
      await saving;
    }
    expect(api.put).toHaveBeenCalledWith('/users/me/preferences/post-draft', expect.objectContaining({
      media:media.map(({id,name,type}) => ({id,name,type,mediaID:name})),
    }));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('cancels all active photo uploads before starting queued attachments or publishing', async () => {
    const {upload} = setup();
    // Poster encoding has separate browser coverage. The draft fixture uses synthetic bytes.
    vi.stubGlobal('createImageBitmap', async () => ({width: 1, height: 1, close() {}}));
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({drawImage() {}} as unknown as CanvasRenderingContext2D);
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,AAAA');
    onTestFinished(() => { context.mockRestore(); encode.mockRestore(); });
    TestBed.overrideProvider(MediaService, {useValue:{
      prepareUploadFile: async (file: File) => file, uploadCentralFile: upload,
    }});
    TestBed.overrideProvider(RealtimeService, {useValue:{onEvent: () => EMPTY}});
    TestBed.overrideProvider(UserService, {useValue:{myUser: () => null}});
    const controller = new AbortController();
    upload.mockImplementation(async (_scope, _file, _id, _progress, _remote, signal) => {
      expect(signal).toBe(controller.signal);
      return new Promise<string>((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason), {once:true}));
    });
    const sample = new TextEncoder().encode('sample');
    const files = Array.from({length:20}, (_, i) => i + '.png').map(name => Object.assign(
      new File([sample], name, {type:'image/png'}), {arrayBuffer: async () => sample.buffer},
    ));
    const publishing = TestBed.inject(PostService).publishFiles('sample-draft', 'hello', 'followers', files, {}, vi.fn(), controller.signal);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
    const stopped = expect(publishing).rejects.toThrow('Cancelled');
    controller.abort(new Error('Cancelled'));
    await stopped;
    expect(upload).toHaveBeenCalledTimes(3);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/v1/posts/prepare']);
  });

  it('preserves both content warnings when saving and restoring a draft', async () => {
    const {api} = setup();
    const service = TestBed.inject(PostDraftService);
    const saved = {...draft(), media: [], nsfw: true, spoilered: true};
    await service.save(saved);
    expect(api.put).toHaveBeenCalledWith('/users/me/preferences/post-draft', saved);
    api.get.mockResolvedValue(saved);
    expect(await service.load()).toEqual(saved);
  });

  it('never saves a draft into the next account when an attachment finishes after switching', async () => {
    const {api, upload, switchAccount} = setup();
    type Asset = string;
    let resolve!: (asset: Asset) => void;
    upload.mockReturnValue(new Promise<Asset>(complete => {resolve = complete;}));
    const saving = TestBed.inject(PostDraftService).save(draft());
    await vi.waitFor(()=>expect(upload).toHaveBeenCalledOnce());
    switchAccount();
    resolve('blob_'+ 'a'.repeat(52));
    await expect(saving).rejects.toThrow('session changed');
    expect(api.put).not.toHaveBeenCalled();
  });

  it('rejects a queued draft deletion after switching without deleting the next account draft', async () => {
    const {api, switchAccount} = setup();
    const clearing = TestBed.inject(PostDraftService).clear();
    switchAccount();
    await expect(clearing).rejects.toThrow('session changed');
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('uploads a fresh reservation when a removed or cleared draft image is added again', async () => {
    const {upload} = setup();
    type Asset = string;
    upload.mockResolvedValue('blob_'+ 'a'.repeat(52));
    const service = TestBed.inject(PostDraftService);
    const original = draft();
    await service.save(original);
    await service.save({...original, description: 'Updated text'});
    expect(upload).toHaveBeenCalledTimes(1);
    await service.save({...original, media: []});
    await service.save(original);
    expect(upload).toHaveBeenCalledTimes(2);
    await service.clear();
    await service.save(original);
    expect(upload).toHaveBeenCalledTimes(3);
  });

  it('reads draft identity without downloading its saved images', async () => {
    const {api} = setup();
    const stored = {...draft(), media: [{mediaID: '1d746a5b-cacd-4c1f-9e7b-02c6ca93d087'}]};
    api.get.mockResolvedValue(stored);
    expect(await TestBed.inject(PostDraftService).loadMetadata()).toEqual({id: stored.id, createdAt: stored.createdAt});
    expect(api.get).toHaveBeenCalledExactlyOnceWith('/users/me/preferences/post-draft');
  });

  it('restores converted draft bytes with their actual MIME type for later publication', async () => {
    const {api, upload} = setup();
    const original = draft();
    const mediaID = 'blob_'+ 'a'.repeat(52);
    api.get.mockResolvedValueOnce({...original, media: [{id: 'photo', name: 'photo.HEIC', type: 'image/heic', mediaID}]});
    host.file.contentPiece.mockResolvedValue({fileId:mediaID,filename:'photo.webp',index:0,totalPieces:1,contentBase64:btoa('converted'),plaintextBytes:9,mimeType:'image/webp'});
    const service = TestBed.inject(PostDraftService);
    const restored = await service.load();
    expect(restored?.media[0].name).toBe('photo.webp');
    expect(restored?.media[0].type).toBe('image/webp');
    expect(restored?.media[0].blob.type).toBe('image/webp');
    await service.save({...restored!, media:restored!.media.map(item=>({...item,blob:service.restoredFile(item)}))});
    expect(upload).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenCalledWith('/users/me/preferences/post-draft', expect.objectContaining({
      media: [expect.objectContaining({mediaID, type: 'image/webp'})],
    }));
  });

  it('stops a multi-chunk transfer after an account switch', async () => {
    const {api, switchAccount} = setup();
    api.put.mockImplementationOnce(async () => {switchAccount();});
    const file = new Blob([new Uint8Array(100_000)]);
    // JSDOM's Blob lacks arrayBuffer; model only the browser read boundary.
    vi.spyOn(file, 'slice').mockImplementation((start = 0, end = file.size) =>
      Object.assign(new Blob(), {arrayBuffer: async () => new ArrayBuffer(Math.min(end, file.size) - start)}));
    await expect(TestBed.inject(ProtocolMediaTransferService).upload('owned-media', file)).rejects.toThrow('session changed');
    expect(api.put).toHaveBeenCalledOnce();
  });
});
