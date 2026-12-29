import {centralHost} from '@core/runtime/central-host.mjs';
import {listenStandardLibrary} from './standard-library-events';

it('shares one account watcher, replays the session and invalidates both views on disconnect',async()=>{
  vi.stubGlobal('pulchraDesktop',{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)});
  const host=centralHost();
  const generation='a'.repeat(32)+':1';
  let disconnect!:()=>void;
  let signal:AbortSignal|undefined;
  const watch=vi.spyOn(host.account,'watch').mockImplementation(async function*(options){
    signal=options?.signal;
    disconnect=()=>options?.onError?.(Error('Disconnected'));
    yield {phase:'locked',generation} as const;
    await new Promise<void>(resolve=>signal?.addEventListener('abort',()=>resolve(),{once:true}));
  });
  const session=vi.fn(),invalidated=vi.fn(),offline=vi.fn();
  const stops:Array<()=>void>=[];
  try{
    stops.push(await listenStandardLibrary('pulchra-native-disconnected',offline));
    stops.push(await listenStandardLibrary('pulchra://session-invalidated',invalidated));
    stops.push(await listenStandardLibrary('pulchra-notification-session',session));
    expect(watch).toHaveBeenCalledOnce();
    expect(session).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      payload:expect.objectContaining({generation,authenticated:false,unread:false}),
    }));
    disconnect();
    expect(offline).toHaveBeenCalledOnce();
    expect(invalidated).toHaveBeenCalledOnce();
    stops.pop()?.();
    expect(signal?.aborted).toBe(false);
  }finally{
    for(const stop of stops)stop();
    watch.mockRestore();
    host.disconnect();
    vi.unstubAllGlobals();
  }
  expect(signal?.aborted).toBe(true);
});
