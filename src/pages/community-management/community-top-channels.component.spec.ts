import {MessageBoardService} from '@core/services/message-board.service';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY} from 'rxjs';
import {describe,it,expect,vi} from 'vitest';
import {CommunityTopChannelsComponent} from './community-top-channels.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {ChannelStorageClient} from '@core/services/channel-storage-client';
describe('Top channels by storage',()=>{
  for(const count of [0,2,7]) it(`ranks ${count} channels with no empty rows`,async()=>{
    const rows=Array.from({length:count},(_,i)=>({id:String(i),name:`Channel ${i}`}));
    const access=vi.fn(async(_id:string,op:{cursor:string|null})=>({kind:'scopes',rows:op.cursor?rows.slice(3):rows.slice(0,3),next_cursor:!op.cursor&&count>3?'next':null}));
    TestBed.configureTestingModule({imports:[CommunityTopChannelsComponent],providers:[
      {provide:CommunityManagementContext,useValue:{scope:signal({id:'community'}),resyncs:EMPTY}},
      {provide:MessageBoardService,useValue:{boardChannels:signal([])}},
      {provide:CommunityAdminClient,useValue:{access}},
      {provide:ChannelStorageClient,useValue:{read:async(_id:string,id:string)=>({total_bytes:(9007199254740992n+BigInt(id)).toString()})}},
    ]});
    const fixture=TestBed.createComponent(CommunityTopChannelsComponent);await fixture.whenStable();
    await vi.waitFor(()=>expect(fixture.componentInstance.rows().length).toBe(Math.min(count,5)));
    await fixture.whenStable();
    const names=[...(fixture.nativeElement as HTMLElement).querySelectorAll('.channel-name')].map(node=>node.textContent);
    expect(names).toEqual(rows.slice().reverse().slice(0,5).map(row=>row.name));
    expect(access).toHaveBeenCalledTimes(count>3?2:1);
    fixture.destroy();
  });
});
