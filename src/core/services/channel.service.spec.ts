import {describe, expect, it, vi} from 'vitest';
import {filter, Subject} from 'rxjs';
import {ApiService} from './api.service';
import {ChannelService} from './channel.service';
import {RealtimeService, type RealtimeEvent} from './realtime.service';

const channel = {channelID:'00000000-0000-4000-8000-000000000001', kind:'dm' as const, dmType:'group' as const,
  name:'Private conversation', creationTimestamp:1, position:1, restricted:true, callingEnabled:false,
  anonymousMode:false, nsfw:false, ownerUserID:'a'.repeat(64), currentUserAccepted:true};

function fixture() {
  let session = 'alice';
  const changed = new Subject<void>();
  const events = new Subject<RealtimeEvent>();
  const get = vi.fn();
  const api = {get, sessionToken: () => session, sessionChanged: changed};
  const realtime = {onEvent: (type: string) => events.pipe(filter(event => event.type === type)),
    publish: (event: RealtimeEvent) => events.next(event)};
  const service = new ChannelService(api as unknown as ApiService, realtime as unknown as RealtimeService);
  return {service, get, events, switchAccount: () => {session = 'bob'; changed.next();}};
}

describe('Independent conversation list reconciliation', () => {
  it('publishes the first cold page and reuses the login scan and its IDs for unread counts', async () => {
    const {service,get}=fixture();
    const second={...channel,channelID:'00000000-0000-4000-8000-000000000002'};
    let complete!: () => void;
    get.mockResolvedValueOnce({items:[channel],cursor:'next'})
      .mockImplementationOnce(() => new Promise(resolve => {
        complete=()=>resolve({items:[second],cursor:null});
      }))
      .mockResolvedValue({items:[],cursor:null});
    const login=service.refreshDirectChannels({backgroundReadStates:true});
    const inbox=service.refreshDirectChannels({backgroundReadStates:true});
    await vi.waitFor(()=>expect(service.dmChannels().map(row=>row.channelID)).toEqual([channel.channelID]));
    expect((await service.loadChannelByID(channel.channelID)).channelID).toBe(channel.channelID);
    expect(get).toHaveBeenCalledTimes(2);
    complete();
    await Promise.all([login,inbox]);
    expect(service.dmChannels()).toHaveLength(2);
    expect(get.mock.calls.map(([path])=>path)).toEqual(['/channels','/channels','/channel-read-states']);
    expect(get.mock.calls[2][1].directScopeIds).toEqual(expect.arrayContaining([channel.channelID,second.channelID]));
    service.ngOnDestroy();
  });

  it('opens the DM catalog before sidebar read states finish and marks through the verified cursor', async () => {
    const {service, get} = fixture();
    const channelID = 'scope_' + 'a'.repeat(52);
    const state = {channelID, userID:channel.ownerUserID, lastReadSequence:2, localThrough:7, unreadCount:1, updatedAt:null};
    let finish!: () => void;
    get.mockResolvedValueOnce({items:[{...channel, channelID}], cursor:null})
      .mockImplementationOnce(() => new Promise(resolve => {finish = () => resolve({items:[state], cursor:null});}));
    await service.refreshDirectChannels({backgroundReadStates:true});
    expect(service.dmChannels()[0].channelID).toBe(channelID);
    expect(service.channelReadStates()).toHaveLength(0);
    finish();
    await vi.waitFor(() => expect(service.unreadCountForChannel(channelID)).toBe(1));
    const mark = vi.spyOn(service, 'markChannelReadInApi').mockResolvedValue(undefined);
    await service.markAllChannelsReadInApi('dm');
    expect(mark).toHaveBeenCalledWith(channelID, 7);
    service.ngOnDestroy();
  });

  it('uses verified unread counts on background DM refreshes before opening the inbox', async () => {
    const {service, get, events} = fixture();
    const channelID = 'scope_' + 'a'.repeat(52);
    const state = {channelID, userID:channel.ownerUserID, lastReadSequence:14, localThrough:14, unreadCount:0, updatedAt:null};
    let latest = 14;
    get.mockImplementation(async path => ({
      items: path === '/channels' ? [{...channel, channelID, latestMessageSequence:latest}]
        : [{...state, localThrough:latest, unreadCount:latest - 14}],
      cursor:null
    }));
    events.next({type:'direct.channel.changed', channelID, occurredAt:1, payload:{}});
    await vi.waitFor(() => expect(service.channelReadStates()).toHaveLength(1));
    expect(service.dmChannels()).toHaveLength(1);
    expect(service.unreadCountForChannel(channelID)).toBe(0);
    latest = 15;
    await service.refreshDirectChannels();
    expect(service.unreadCountForChannel(channelID)).toBe(1);
    events.next({type:'channel.read', channelID, occurredAt:2, payload:{readState:{...state, lastReadSequence:15, localThrough:15}}});
    await service.refreshDirectChannels();
    expect(service.unreadCountForChannel(channelID)).toBe(0);
    service.ngOnDestroy();
  });

  it('restores the authenticated direct peer without loading a member list and removes it with newer metadata', async () => {
    const {service, get, events} = fixture();
    const direct = {...channel, dmType:'direct' as const, directPeerUserID:'b'.repeat(64)};
    get.mockResolvedValueOnce({items:[direct], cursor:null});
    const loaded = (await service.loadChannelsFromApi({kind:'dm'}))[0];
    expect(loaded.directPeerUserID).toBe(direct.directPeerUserID);
    expect(service.channelMembers()).toEqual([]);
    expect(get).toHaveBeenCalledTimes(1);
    const withoutPeer = {...direct, directPeerUserID:null};
    events.next({type:'channel.updated', channelID:direct.channelID, occurredAt:1, payload:{channel:withoutPeer}});
    expect(service.getChannelByID(loaded.channelID)?.directPeerUserID).toBeNull();
    expect(() => service.createChannel({...channel, directPeerUserID:'b'.repeat(64)})).toThrow('Only direct conversations');
    service.ngOnDestroy();
  });

  it('updates an unopened ignored conversation without fetching and preserves it over an older list read', async () => {
    const {service, get, events} = fixture();
    service.upsertChannel(service.createChannel({...channel, latestMessageSequence:1, currentUserIgnoredAtMessageSequence:1}));
    expect(service.dmChannels()).toEqual([]);
    let finish!: (value: unknown) => void;
    get.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const pending = service.loadChannelsFromApi({kind:'dm'});
    events.next({type:'direct.inbox.changed', channelID:channel.channelID, occurredAt:1,
      payload:{channel:{...channel, latestMessageSequence:2, currentUserIgnoredAtMessageSequence:1}, revision:3}});
    expect(service.dmChannels()).toHaveLength(1);
    expect(service.unreadCountForChannel(channel.channelID)).toBe(2);
    expect(service.selectedChannel()).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(1);
    finish({items:[{...channel, latestMessageSequence:1, currentUserIgnoredAtMessageSequence:1}], cursor:null});
    expect((await pending)[0].latestMessageSequence).toBe(2);
    expect(service.dmChannels()).toHaveLength(1);
    expect(service.unreadCountForChannel(channel.channelID)).toBe(2);
    service.ngOnDestroy();
  });

  it('does not resurrect a removed conversation from an older list read', async () => {
    const {service, get} = fixture();
    const existing = service.createChannel(channel);
    service.upsertChannel(existing);
    let finish!: (value: unknown) => void;
    get.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const pending = service.loadChannelsFromApi({kind:'dm'});
    service.removeChannel(existing.channelID);
    finish({items:[channel], cursor:null});
    expect(await pending).toEqual([]);
    expect(service.dmChannels()).toEqual([]);
    service.ngOnDestroy();
  });

  it('rejects a previous account page before requesting another page or restoring its list', async () => {
    const {service, get, switchAccount} = fixture();
    let finish!: (value: unknown) => void;
    get.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
    const pending = service.loadChannelsFromApi({kind:'dm'});
    switchAccount();
    finish({items:[channel], cursor:'another-page'});
    await expect(pending).rejects.toThrow('account session changed');
    expect(get).toHaveBeenCalledTimes(1);
    expect(service.dmChannels()).toEqual([]);
    service.ngOnDestroy();
  });

  it('coalesces a membership change during a list read and revokes the removed selection', async () => {
    const {service, get, events} = fixture();
    const existing = service.createChannel(channel);
    service.upsertChannel(existing);
    service.setSelectedChannel(existing);
    const revoked = vi.fn();
    events.pipe(filter(event => event.type === 'channel.access.revoked')).subscribe(revoked);
    let finish!: (value: unknown) => void;
    get.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    get.mockResolvedValueOnce({items:[], cursor:null});
    const pending = service.refreshDirectChannels();
    events.next({type:'direct.channel.changed', channelID:channel.channelID, occurredAt:1, payload:{}});
    expect(get).toHaveBeenCalledTimes(1);
    finish({items:[channel], cursor:null});
    await pending;
    expect(get).toHaveBeenCalledTimes(2);
    expect(service.dmChannels()).toEqual([]);
    expect(service.selectedChannel()).toBeUndefined();
    expect(revoked).toHaveBeenCalledWith(expect.objectContaining({channelID:channel.channelID}));
    service.ngOnDestroy();
  });
});
