import {readStandardLibraryMedia} from './standard-library-media';
import {standardLibraryRequest} from './standard-library-bridge';

describe('binary SDK media delivery', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('rejects an incomplete response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]), {headers:{'Content-Length':'2'}})));
    await expect(readStandardLibraryMedia('handle')).rejects.toThrow('Invalid media response');
  });

  it('does not expose bytes if the account changes during delivery', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({start: controller => {stream = controller;}});
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/media'
      ? new Response(body, {headers: {'Content-Length': '1'}})
      : {ok:true, json:async()=>({value:{kind:'locked'}})}));
    const reading = readStandardLibraryMedia('handle');
    const rejected = expect(reading).rejects.toThrow('Invalid media response');
    await standardLibraryRequest('account.lock');
    stream.enqueue(new Uint8Array([1])); stream.close();
    await rejected;
  });

  it('publishes header dimensions across packet boundaries before the full body arrives', async () => {
    const bytes = new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,1,64,0,0,2,128,1,2]);
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({start: controller => {stream = controller;}});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, {headers: {'Content-Length': String(bytes.length)}})));
    const dimensions = vi.fn(), completed = vi.fn();
    const reading = readStandardLibraryMedia('handle', dimensions).then(value => {completed(); return value;});
    stream.enqueue(bytes.slice(0, 16));
    await Promise.resolve();
    expect(dimensions).not.toHaveBeenCalled();
    stream.enqueue(bytes.slice(16, 24));
    await vi.waitFor(() => expect(dimensions).toHaveBeenCalledExactlyOnceWith(0.5));
    expect(completed).not.toHaveBeenCalled();
    stream.enqueue(bytes.slice(24)); stream.close();
    await expect(reading).resolves.toEqual(bytes);
    expect(dimensions).toHaveBeenCalledOnce();
  });

  it('rejects bytes beyond the declared response length', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1,2]), {headers: {'Content-Length': '1'}})));
    await expect(readStandardLibraryMedia('handle')).rejects.toThrow('Invalid media response');
  });

  it('returns the complete binary response without base64 decoding in the renderer', async () => {
    const bytes = new Uint8Array([0,128,255]);
    const fetchMock=vi.fn(async()=>new Response(bytes,{headers:{'Content-Length':'3'}}));
    vi.stubGlobal('fetch',fetchMock);
    await expect(readStandardLibraryMedia('handle')).resolves.toEqual(bytes);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
