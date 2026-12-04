import {listenStandardLibrary} from './standard-library-events';

describe('shared native event stream',()=>{
  it('waits without polling, shares listeners, and resynchronizes after disconnect',async()=>{
    vi.useFakeTimers();
    const streams: ReadableStreamDefaultController<Uint8Array>[]=[];
    const streamFetch=vi.fn(async()=>new Response(new ReadableStream<Uint8Array>({start:controller=>streams.push(controller)})));
    const fetchMock=vi.fn((url:string)=>url==='/api/debug-error'?Promise.resolve(new Response('{}')):streamFetch());
    vi.stubGlobal('fetch',fetchMock);
    const account=vi.fn(),changed=vi.fn(),invalidated=vi.fn(),boards=vi.fn();
    const stops=await Promise.all([
      listenStandardLibrary('pulchra-social-changed',account),
      listenStandardLibrary('pulchra-native-changed',changed),
      listenStandardLibrary('pulchra-message-board-changed',boards),
      listenStandardLibrary('pulchra://session-invalidated',invalidated),
    ]);
    const send=(value:unknown)=>streams.at(-1)!.enqueue(new TextEncoder().encode(JSON.stringify(value)+'\n'));
    try{
      await vi.advanceTimersByTimeAsync(0);
      send({event:'account',notificationClientID:'client',notificationUnread:true,page:{generation:'1',authenticated:true,events:[{kind:'initial'}]}});
      send({event:'changed',topics:31});
      const setup=vi.fn();const stopSetup=await listenStandardLibrary('pulchra-setup-changed',setup);stops.push(stopSetup);
      send({event:'setup',state:{phase:'waiting_for_approval'}});
      await vi.advanceTimersByTimeAsync(60000);
      expect(streamFetch).toHaveBeenCalledOnce();
      expect(setup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({payload:{phase:'waiting_for_approval'}}));
      expect(account).toHaveBeenCalledOnce();expect(changed).toHaveBeenCalledOnce();
      const notificationSession=vi.fn();
      stops.push(await listenStandardLibrary('pulchra-notification-session',notificationSession));
      expect(notificationSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({payload:{clientID:'client',generation:'1',authenticated:true,unread:true}}));
      const muted=vi.fn();stops.push(await listenStandardLibrary('pulchra-notification-muted',muted));
      send({event:'notification-muted',generation:'1',ids:['notification']});
      send({event:'notification-muted',generation:'old',ids:['stale']});
      await vi.advanceTimersByTimeAsync(0);
      expect(muted).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({payload:['notification']}));
      boards.mockClear();
      send({event:'changed',topics:32});await vi.advanceTimersByTimeAsync(0);
      expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({payload:{topics:32}}));
      expect(boards).not.toHaveBeenCalled();
      streams[0].close();await vi.advanceTimersByTimeAsync(250);
      expect(invalidated).not.toHaveBeenCalled();expect(streamFetch).toHaveBeenCalledTimes(2);
      send({event:'account',page:{generation:'1',authenticated:true,events:[]}});
      await vi.advanceTimersByTimeAsync(0);
      expect(invalidated).not.toHaveBeenCalled();
      send({event:'account',page:{generation:'2',authenticated:true,events:[{kind:'replacement'}],resync_required:true}});
      send({event:'changed',topics:31});await vi.advanceTimersByTimeAsync(0);
      expect(account).toHaveBeenCalledTimes(2);expect(changed).toHaveBeenCalledTimes(5);
      expect(invalidated).toHaveBeenCalledOnce();
      send({event:'account',page:{generation:'2',authenticated:false,events:[]}});
      await vi.advanceTimersByTimeAsync(0);
      expect(invalidated).toHaveBeenCalledTimes(2);
      expect(notificationSession).toHaveBeenLastCalledWith(expect.objectContaining({payload:expect.objectContaining({authenticated:false,unread:false})}));
    }finally{
      for(const stop of stops)stop();
      streams.at(-1)?.close();await vi.advanceTimersByTimeAsync(0);
      vi.unstubAllGlobals();vi.useRealTimers();
    }
  });
});
