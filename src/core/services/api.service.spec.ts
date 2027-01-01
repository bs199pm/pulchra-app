import {LOCAL_DELETION_CHANGES} from './message-board-native-changes';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {SDK_REQUEST} from './standard-library-bridge';

import {centralHost} from '@core/runtime/central-host.mjs';
import {ApiService,LOCAL_PREFERENCES} from './api.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';

function fixture(accountName: string | null) {
  const account = signal(accountName);
  const authenticated = signal(true);
  const sessionActive = signal(true);
  const invoke = vi.fn();
  const publish = vi.fn();
  const preferences={notifications:vi.fn().mockResolvedValue({mutes:{}}),setNotifications:vi.fn(async value=>value),pinnedChannels:vi.fn().mockResolvedValue({channelIDs:[]}),setPinnedChannels:vi.fn(async value=>value)};
  TestBed.configureTestingModule({providers: [
    {provide: SDK_REQUEST, useValue: invoke},
    {provide: LOCAL_PREFERENCES, useValue:()=>preferences},
    {provide: LoginService, useValue: {account, authenticated, sessionActive}},
    {provide: RealtimeService, useValue: {setTypingTransport: vi.fn(), setTransport: vi.fn(), setSession: vi.fn(), publish}},
  ]});
  const api = TestBed.inject(ApiService);
  TestBed.tick();
  return {api, invoke, account, authenticated, sessionActive, publish,preferences};
}

describe('Profile IPC account expectation', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('publishes typing without fetching a conversation read marker', async ({onTestFinished}) => {
    vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
    const host = centralHost();
    onTestFinished(() => {vi.restoreAllMocks(); host.disconnect(); vi.unstubAllGlobals();});
    const {api} = fixture('alice');
    const scopeId = 'scope_' + 'b'.repeat(51) + 'a';
    const publish = vi.spyOn(host.signals,'publish').mockResolvedValue(undefined as never);
    const get = vi.spyOn(host.readState,'get').mockRejectedValue(new Error('unexpected read'));
    for (const active of [true,false]) {
      await api.post(`/channels/${scopeId}/typing`, {active});
      expect(publish).toHaveBeenCalledWith({scopeId,kind:'typing',active},expect.anything());
    }
    expect(get).not.toHaveBeenCalled();
  });

  it('confirms accepted direct messages even when history is unavailable', async ({onTestFinished}) => {
    vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
    const host = centralHost();
    onTestFinished(() => {vi.restoreAllMocks(); host.disconnect(); vi.unstubAllGlobals();});
    const {api} = fixture('alice');
    const own = 'pid_' + 'a'.repeat(52), scopeId = 'scope_' + 'b'.repeat(51) + 'a';
    vi.spyOn(host.server, 'session').mockResolvedValue({identityId:own} as never);
    const sync = vi.spyOn(host.message,'sync').mockRejectedValue(new Error('history lag'));
    const send = vi.spyOn(host.message,'send').mockImplementation(async input => ({
      requestId:input.requestId, scopeId, status:'accepted' as const, sequence:'42',
      operationId:btoa('\0'.repeat(32)),
    }));
    const result = await api.post('/channels/'+scopeId+'/messages',{message:'hello'});
    expect(result).toMatchObject({message:{messageID:'op_'+'a'.repeat(52),messageSequence:42,
      userID:own,channelID:scopeId,message:'hello',deliveryStatus:'delivered'}});
    expect(send).toHaveBeenCalledTimes(1);
    expect(sync).not.toHaveBeenCalled();
    const status = vi.spyOn(host.message,'status').mockImplementation(async requestId => ({
      requestId,scopeId,status:'accepted' as const,sequence:'43',operationId:btoa('\x01'.repeat(32)),
    }));
    send.mockRejectedValueOnce(Object.assign(new Error('lost response'),{uncertain:true}));
    const key='f'.repeat(32);
    await expect(api.post('/channels/'+scopeId+'/messages',{message:'hello'},{headers:{'Idempotency-Key':key}}))
      .resolves.toMatchObject({message:{messageSequence:43,deliveryStatus:'delivered'}});
    expect(status).toHaveBeenCalledWith(key,expect.anything());
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('restricts pending requests to the viewer and never cancels an already accepted follow', async ({onTestFinished}) => {
    vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
    const host = centralHost();
    onTestFinished(() => {vi.restoreAllMocks(); host.disconnect(); vi.unstubAllGlobals();});
    const {api} = fixture('alice');
    const own = 'pid_' + 'a'.repeat(52), other = 'pid_' + 'b'.repeat(51) + 'a';
    vi.spyOn(host.server, 'session').mockResolvedValue({identityId:own} as never);
    const edges = vi.spyOn(host.social, 'edges').mockResolvedValue({items:[other],next:other,totalCount:'1'} as never);
    for (const kind of ['requests','sentRequests']) {
      await expect(api.get(`/users/${other}/${kind}`)).rejects.toBeDefined();
      expect(await api.get(`/users/${own}/${kind}`)).toEqual({items:[{userID:other}],cursor:null});
    }
    expect(edges).toHaveBeenCalledTimes(2);
    const change = vi.spyOn(host.social, 'change').mockResolvedValue({} as never);
    vi.spyOn(host.social, 'pair').mockResolvedValueOnce({outgoingPending:false,following:true} as never)
      .mockResolvedValue({outgoingPending:true,revision:'7'} as never);
    const route = `/users/me/follow-requests/${other}`;
    await expect(api.delete(route)).rejects.toBeDefined();
    expect(change).not.toHaveBeenCalled();
    await api.delete(route);
    expect(change.mock.calls[0][0]).toMatchObject({targetIdentity:other,kind:'follow.set',revision:7,value:false});
  });

  it('reads post attachments in bounded batches without reordering slides or mixing scopes', async ({onTestFinished}) => {
    vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
    const host = centralHost();
    onTestFinished(() => {vi.restoreAllMocks(); host.disconnect(); vi.unstubAllGlobals();});
    const {api} = fixture('alice');
    const scopeId = 'scope_' + 'a'.repeat(52);
    const attachments = ['a','b','c','d','e'].map(c => 'blob_' + c.repeat(51) + 'a');
    const route = '/users/pid_' + 'a'.repeat(52) + '/posts';
    vi.spyOn(host.post, 'list').mockResolvedValue({items:[{scopeId,revision:'1'}]} as never);
    vi.spyOn(host.post, 'read').mockResolvedValue({message:{attachments,acceptedAtMs:1000}, updatedAtMs:1000,
      reactionCount:'0', shareCount:'0'} as never);
    let active = 0, peak = 0;
    const description = vi.spyOn(host.file, 'description').mockImplementation(async id => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, id === attachments[0] ? 20 : 0));
      active--;
      return {scopeId,mimeType:'image/webp',plaintextBytes:attachments.indexOf(id)} as never;
    });
    const result = await api.get<{items:{media:{mediaID:string;position:number;fileSizeBytes:number}[]}[]}>(route);
    expect(peak).toBe(4);
    expect(result.items[0].media.map(m => [m.mediaID,m.position,m.fileSizeBytes])).toEqual(attachments.map((id,i) => [id,i,i]));
    description.mockResolvedValueOnce({scopeId:'other'} as never);
    await expect(api.get(route)).rejects.toThrow('Invalid post attachment.');
  });

  it('rejects an unmapped route locally, including after an unlocked renderer reload',async()=>{
    const {api,invoke}=fixture(null);
    await expect(api.get('/users/retired-profile-route')).rejects.toMatchObject({status:503});
    expect(invoke).not.toHaveBeenCalled();
  });

  it('rejects a pending authenticated read after the account changes',async()=>{
    const {api,account,preferences,publish}=fixture('alice');
    let finish!:(value:{channelIDs:string[]})=>void;
    preferences.pinnedChannels.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending=api.get('/users/me/preferences/pinned-channels');
    account.set('bob');TestBed.tick();finish({channelIDs:[]});
    await expect(pending).rejects.toThrow('superseded');
    expect(publish).not.toHaveBeenCalled();
  });

  it('discards pre-deletion replies and clears account caches without signing out', async () => {
    const {api, invoke, publish, sessionActive,preferences} = fixture('alice');
    const cleared = vi.fn();
    api.sessionChanged.subscribe(cleared);
    let finish!: (value: unknown) => void;
    preferences.pinnedChannels.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const pending = api.get('/users/me/preferences/pinned-channels');
    TestBed.inject(LOCAL_DELETION_CHANGES).next();
    finish({channelIDs:['deleted']});
    await expect(pending).rejects.toThrow('Conversation read superseded');
    expect(cleared).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    expect(sessionActive()).toBe(true);
    await expect(api.get('/users/me/preferences/pinned-channels')).resolves.toEqual({channelIDs:[]});
  });

  it('routes pinned preferences through typed SDK methods without legacy transport',async()=>{
    const {api,invoke,preferences}=fixture('alice');const value={channelIDs:['scope_'+'a'.repeat(52)]};
    await expect(api.get('/users/me/preferences/pinned-channels')).resolves.toEqual({channelIDs:[]});
    await expect(api.put('/users/me/preferences/pinned-channels',value)).resolves.toEqual(value);
    expect(preferences.setPinnedChannels).toHaveBeenCalledWith(value,{signal:undefined});expect(invoke).not.toHaveBeenCalled();
    await expect(api.put('/users/me/preferences/pinned-channels',{...value,privateKey:'no'})).rejects.toThrow('Invalid pinned');
  });

  it('does not invoke native profile operations while locked with no account label', async () => {
    const {api, invoke, authenticated} = fixture(null);
    authenticated.set(false);
    await expect(api.get('/channels')).rejects.toThrow('Unlock your account');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('retains the profile session and in-flight reads through focus shielding but revokes them on sign-out', async () => {
    const {api,preferences,authenticated,sessionActive}=fixture('alice');
    const changed = vi.fn();
    api.sessionChanged.subscribe(changed);
    const token = api.sessionToken();
    let finish!:(value:{channelIDs:string[]})=>void;
    preferences.pinnedChannels.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending=api.get('/users/me/preferences/pinned-channels');
    authenticated.set(false);
    TestBed.tick();
    expect(api.sessionToken()).toBe(token);
    expect(changed).not.toHaveBeenCalled();
    finish({channelIDs:[]});
    await expect(pending).resolves.toEqual({channelIDs:[]});
    await expect(api.get('/users/me')).rejects.toThrow('Unlock your account');
    authenticated.set(true);
    TestBed.tick();
    expect(api.sessionToken()).toBe(token);
    expect(changed).not.toHaveBeenCalled();
    sessionActive.set(false);
    authenticated.set(false);
    TestBed.tick();
    expect(api.sessionToken()).not.toBe(token);
    expect(changed).toHaveBeenCalledOnce();
  });
});


describe('Central notification preferences',()=>{
 it('uses typed preferences and never the removed social request',async()=>{
  const {api,preferences,invoke}=fixture('alice');const path='/users/me/preferences/channel-notifications';
  expect(await api.get(path)).toEqual({mutes:{}});
  const value={mutes:{['scope_'+'a'.repeat(52)]:0}};expect(await api.put(path,value)).toEqual(value);
  expect(preferences.setNotifications).toHaveBeenCalledWith(value,{signal:undefined});expect(invoke).not.toHaveBeenCalled();
  await expect(api.put(path,{...value,communityMutes:{}})).rejects.toThrow('Invalid notification preferences');
 });
 it('does not return mute state after the account changes',async()=>{
  const {api,preferences,account}=fixture('alice');let finish!:(value:{mutes:Record<string,number>})=>void;
  preferences.notifications.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  const pending=api.get('/users/me/preferences/channel-notifications');account.set('bob');TestBed.tick();finish({mutes:{}});
  await expect(pending).rejects.toThrow();
 });
});
