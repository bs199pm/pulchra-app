import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {describe,it,expect,vi} from 'vitest';
import {ChannelUsageComponent} from './channel-usage.component';
import {ChannelUsageService} from '@core/services/channel-usage.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';

describe('Channel usage refresh',()=>{
 it('retains visible history on metadata refresh and clears it on a real channel change',async()=>{
  const activeCommunity=signal({community_id:'community',display_name:'Before'});
  const profile=signal({identity_id:'identity',display_name:'Before'});
  const rows=Array.from({length:14},(_,i)=>({day_ms:i*86400000,unique_views:1,total_ms:1000,messages:2,reactions:1}));
  const read=vi.fn().mockResolvedValueOnce(rows).mockImplementation(()=>new Promise(()=>{}));
  TestBed.configureTestingModule({imports:[ChannelUsageComponent],providers:[
   {provide:PrototypeCoordinator,useValue:{activeCommunity,profile}},
   {provide:ChannelUsageService,useValue:{read}},
  ]});
  const fixture=TestBed.createComponent(ChannelUsageComponent);
  fixture.componentRef.setInput('channelID','channel-a');await fixture.whenStable();
  expect(fixture.componentInstance.data()).toEqual(rows);
  activeCommunity.set({...activeCommunity(),display_name:'After'});
  profile.set({...profile(),display_name:'After'});
  await fixture.whenStable();
  expect(fixture.componentInstance.data()).toEqual(rows);
  expect(read).toHaveBeenCalledTimes(1);
  fixture.componentRef.setInput('channelID','channel-b');await fixture.whenStable();
  expect(fixture.componentInstance.data()).toBeNull();
  expect(read).toHaveBeenLastCalledWith('channel-b');
  fixture.destroy();
 });
});
