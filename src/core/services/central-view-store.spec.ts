import {TestBed} from '@angular/core/testing';
import {PULCHRA_APP_CLIENT} from './client-port';
import {ViewStore} from './view-store';

describe('central account presentation state',()=>{
  it('uses verified local account phase without requesting a legacy Core handshake',async()=>{
    let phase='authenticated';
    const handshake=vi.fn(async()=>{throw Error('Removed peer/Core handshake');});
    TestBed.configureTestingModule({providers:[{provide:PULCHRA_APP_CLIENT,useValue:{localAccountState:async()=>({phase,generation:'local:1'}),handshake}}]});
    const store=TestBed.inject(ViewStore);
    expect(await store.load()).toBe(true);
    expect(store.lock().phase).toBe('unlocked');
    expect(handshake).not.toHaveBeenCalled();
    expect(store.apiInfo()).toBeNull();expect(store.rows()).toEqual([]);
    phase='focus_required';expect(await store.requery()).toBe(false);expect(store.lock().phase).toBe('locked');
    phase='locked';expect(await store.requery()).toBe(false);expect(store.lock().phase).toBe('locked');
  });
});
