import {signal} from '@angular/core';
import {MessageBoardService} from './message-board.service';
import {CentralHostError} from '@pulchra/standard-library/browser';
const host={notification:{scopeChanges:vi.fn()}};

it('recovers a failed initial catalog on matching events without needing a previous snapshot',async()=>{
  const service=Object.create(MessageBoardService.prototype);
  const refresh=vi.fn().mockResolvedValue(undefined),unlocked=signal(true);
  Object.assign(service,{
    readHost:()=>host,communityViews:new Map(),cachedCatalogCommunity:'',pendingChannelScopes:new Set(),
    prototype:{activeCommunity:()=>({community_id:'community'})},
    channelCatalogScope:()=>null,channelScope:()=> 'session',boardProjectionObserved:true,
    channelRecoveryAttempts:()=>1,ui:{unlocked},refreshChannels:refresh,
  });
  host.notification.scopeChanges.mockImplementation(async function*(){
    yield ['other'];yield ['community'];yield null;
    unlocked.set(false);yield ['community'];
  });
  await service.watchChannelCatalog(new AbortController().signal);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledWith(true);
});

it.each([403,429,503])('schedules catalog recovery only for transient failure %s',async status=>{
  const service=Object.create(MessageBoardService.prototype);
  Object.assign(service,{
    channelRefreshGeneration:0,channelScope:()=> 'session',
    prototype:{activeCommunity:()=>({community_id:'community'})},ui:{unlocked:()=>true},
    channelCatalogScope:()=>null,channelLoadStateValue:signal('unavailable'),
    channelRecoveryAttempts:signal(0),communityAccess:signal(null),v05ChannelGroupRows:signal([]),centralChannels:signal([]),
    readChannelGroups:async()=>null,
    readHost:()=>({channel:{capabilities:async()=>{throw Object.assign(new CentralHostError(status===503?'unavailable':'rejected'),{status});},
      list:async()=>({channels:[],hasMore:false})}}),
  });
  await service.refreshChannels();
  expect(service.channelRecoveryAttempts()).toBe(status===403?0:1);
});
