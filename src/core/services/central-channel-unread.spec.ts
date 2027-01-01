import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {MessageBoardService} from './message-board.service';
import {readChannelIcon} from './channel-icon-queue';
import {ChannelName} from '../../shared/components/channel-name/channel-name.component';

const host={channel:{list:vi.fn(),capabilities:vi.fn(),postingMode:vi.fn()},message:{sync:vi.fn()},readState:{get:vi.fn(),set:vi.fn()}};

it('loads unread state for background-synced channels and renders empty ones muted without opening them',async()=>{
  const service=Object.create(MessageBoardService.prototype);
  const rows=signal<any[]>([]);
  Object.assign(service,{
    readHost:()=>host,
    channelRefreshGeneration:0,unreadRefreshGeneration:0,
    channelScope:()=> 'community',boardSession:()=> 'session',
    prototype:{activeCommunity:()=>({community_id:'community'})},ui:{unlocked:()=>true},
    channelCatalogScope:signal(null),channelLoadStateValue:signal('ready'),channelRecoveryAttempts:signal(0),
    communityAccess:signal(null),creationAccess:signal(null),centralChannels:rows,
    messagePages:new Map(),loginIcons:new Map(),canOpenChannel:()=>true,
    unreadScope:signal('community'),unreadCounts:signal(new Map()),pendingReadMarkers:new Map(),unreadRequests:new Map(),
    readChannelGroups:async()=>null,retainValidSelection:()=>{},selectedChannel:()=>null,selectedChannelID:()=>null,
    boardChannels:rows,
  });
  const channels=['empty','unread'].map(scopeId=>({scopeId,keyStatus:'available',name:scopeId,position:0,permissions:1,revision:'1',nsfw:scopeId==='empty'}));
  host.channel.capabilities.mockResolvedValue({permissions:1});
  host.channel.list.mockResolvedValue({channels,hasMore:false});
  host.channel.postingMode.mockImplementation(async(scopeId:string)=>({scopeId,scopeRevision:'1',anonymousOnly:scopeId==='empty'}));
  // A newly admitted member has a read position of zero and no local message index yet.
  let pages=0;
  host.message.sync.mockImplementation(async()=>({cursor:String(++pages),hasMore:pages<2}));
  host.readState.get.mockImplementation(async({scopeId})=>scopeId==='unread' && pages<2
    ? {unreadState:'pending',unreadCount:null}
    : {unreadState:'available',unreadCount:scopeId==='empty'?0:2});
  host.channel.list.mockResolvedValueOnce({channels:[{scopeId:'empty',keyStatus:'pending_client_grant'}],hasMore:false});
  await service.refreshChannels(true);
  expect(service.channelLoadStateValue()).toBe('unavailable');
  expect(service.channelRecoveryAttempts()).toBe(1);
  let rendered!: () => void;
  const routeReady = new Promise<void>(resolve => { rendered = resolve; });
  host.channel.list.mockClear()
    .mockResolvedValueOnce({channels:[{...channels[0],unreadCount:0}],hasMore:true,next:32})
    .mockResolvedValueOnce({channels:[channels[1]],hasMore:false});
  service.prepareLoginCatalog('community',routeReady);
  await Promise.resolve();
  expect(host.channel.list).toHaveBeenCalledTimes(2);
  expect(rows()).toHaveLength(0);
  const firstPage = vi.fn(() => expect(service.loginWorkPending()).toBe(true));
  await service.refreshChannels(false, firstPage, undefined, routeReady);
  expect(firstPage).toHaveBeenCalledOnce();
  expect(host.channel.list).toHaveBeenCalledTimes(2);
  expect(host.channel.list).toHaveBeenLastCalledWith({parentScopeId:'community',after:32,unread:true});
  expect(service.isChannelRead('empty')).toBe(true);
  expect(rows()).toHaveLength(2);
  expect(host.channel.postingMode).not.toHaveBeenCalled();
  expect(host.readState.get).not.toHaveBeenCalled();
  // Rendering starts the icon reads. The missing count should wait for them,
  // then run before posting badges without refetching the known zero count.
  let finishIcon!: () => void;
  const icon = readChannelIcon(() => new Promise<void>(resolve => { finishIcon = resolve; }));
  try {
    rendered();
    await routeReady;
    expect(host.readState.get).not.toHaveBeenCalled();
    expect(host.channel.postingMode).not.toHaveBeenCalled();
  } finally {
    finishIcon();
    await icon;
  }
  await vi.waitFor(() => expect(host.channel.postingMode).toHaveBeenCalled());
  expect(host.readState.get.mock.invocationCallOrder[0]).toBeLessThan(host.channel.postingMode.mock.invocationCallOrder[0]);
  expect(service.channelRecoveryAttempts()).toBe(0);
  await vi.waitFor(()=>expect(service.isChannelRead('empty')).toBe(true));
  await vi.waitFor(()=>expect(rows().find(row=>row.channelID==='empty')?.anonymousEnabled).toBe(true));
  await vi.waitFor(()=>expect(service.unreadCountForChannel('unread')).toBe(2));
  // The first read is pending. Only that channel needs another read after sync.
  expect(host.readState.get.mock.calls.map(([input]) => input.scopeId)).toEqual(['unread','unread']);
  expect(host.message.sync.mock.invocationCallOrder[1]).toBeLessThan(host.readState.get.mock.invocationCallOrder[1]);
  expect(host.message.sync.mock.calls.map(([id])=>id)).toEqual(['unread','unread']);
  expect(host.readState.set).not.toHaveBeenCalled();
  TestBed.configureTestingModule({providers:[{provide:MessageBoardService,useValue:service}]});
  for(const id of ['empty','unread']){
    const fixture=TestBed.createComponent(ChannelName);
    fixture.componentRef.setInput('channelID',id);
    fixture.componentRef.setInput('muteWhenRead',true);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.channel-title').classList.contains('channel-title-read')).toBe(id==='empty');
    expect(fixture.nativeElement.querySelector('.unread-count')?.textContent ?? null).toBe(id==='unread'?'2':null);
    expect(!!fixture.nativeElement.querySelector('.anonymous-tag')).toBe(id==='empty');
    expect(!!fixture.nativeElement.querySelector('.nsfw-tag')).toBe(id==='empty');
    fixture.destroy();
  }
  host.readState.get.mockClear();
  host.channel.postingMode.mockClear();
  await service.refreshChannels(true);
  expect(host.readState.get).not.toHaveBeenCalled();
  expect(host.channel.postingMode).not.toHaveBeenCalled();
  channels[1].revision='2';
  host.channel.postingMode.mockResolvedValue({scopeId:'unread',scopeRevision:'2',anonymousOnly:true});
  await service.refreshChannels(true);
  await vi.waitFor(()=>expect(rows().find(row=>row.channelID==='unread')?.anonymousEnabled).toBe(true));
  expect(host.channel.postingMode).toHaveBeenCalledExactlyOnceWith('unread');

  // A protected channel's metadata change can arrive behind other events.
  const partial = {channels:[channels[0], {scopeId:'unread',keyStatus:'metadata_pending_sync'}],hasMore:false};
  // Login can show the authorized channel while normal recovery handles the other.
  host.message.sync.mockClear();
  host.channel.list.mockResolvedValueOnce(partial);
  await service.refreshChannels(false, vi.fn());
  expect(host.message.sync).not.toHaveBeenCalled();
  expect(rows().map(row=>row.channelID)).toEqual(['empty']);
  expect(service.channelRecoveryAttempts()).toBe(1);

  host.channel.list.mockResolvedValueOnce(partial).mockResolvedValueOnce(partial);
  host.message.sync.mockClear().mockResolvedValueOnce({received:16,hasMore:true})
    .mockResolvedValueOnce({received:1,hasMore:false});
  await service.refreshChannels(true);
  expect(host.message.sync).toHaveBeenCalledTimes(2);
  expect(rows().find(row=>row.channelID==='unread')?.name).toBe('unread');

  // Keep recovering even if the latest event has not reached this device yet.
  service.channelRecoveryAttempts.set(4);
  host.channel.list.mockResolvedValueOnce(partial).mockResolvedValueOnce(partial);
  host.message.sync.mockResolvedValueOnce({received:0,hasMore:false});
  await service.refreshChannels(true);
  expect(service.channelRecoveryAttempts()).toBe(5);
  expect(rows().map(row=>row.channelID)).toEqual(['empty']);
  await service.refreshChannels(true);
  expect(service.channelRecoveryAttempts()).toBe(0);
  expect(rows().find(row=>row.channelID==='unread')?.name).toBe('unread');
});
