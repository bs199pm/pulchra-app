import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {afterEach,vi} from 'vitest';
import {ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {RealtimeService} from '@core/services/realtime.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {UserService} from '@core/services/user.service';
import {HlmSidebarService} from '@spartan-ng/helm/sidebar';
import {ChannelListComponent} from './channel-list';

afterEach(()=>vi.restoreAllMocks());

it('moves the accepted DM to the top with its new date and preview on the mounted sidebar',async()=>{
  const own='pid_'+'a'.repeat(52);
  const former='pid_'+'c'.repeat(51)+'q';
  const summaries=vi.fn(async (_ids:string[])=>[]);
  const channels=['a','b'].map(c=>({kind:'dm',dmType:'direct',channelID:'scope_'+c+'a'.repeat(51),archivedDirect:c==='a'}));
  const target=channels[1].channelID;
  const stamp=(day:number)=>new Date(new Date().getFullYear(),11,day,12).getTime();
  const api={get:async (path:string)=>{
    const scope=path.split('/')[2];
    return {items:[{channelID:scope,messageID:'op_'+scope.slice(6),userID:scope===target?own:former,
      message:'old',messageSequence:1,timestamp:stamp(scope===target?26:30)/1000,isEdited:false,deliveryStatus:'delivered'}],cursor:null};
  },sessionToken:()=>1,sessionChanged:new Subject(),post:async()=>({message:{
    channelID:target,messageID:'op_'+'a'.repeat(52),userID:own,message:'new',messageSequence:2,
    timestamp:stamp(31)/1000,isEdited:false,deliveryStatus:'delivered',isOwnMessage:true
  }})};
  TestBed.configureTestingModule({providers:[
    {provide:ApiService,useValue:api},{provide:RealtimeService,useValue:{onEvent:()=>new Subject()}},
    {provide:ChannelService,useValue:{dmChannels:signal(channels),directMessagePictureUserID:()=>undefined,
      unreadCountForChannel:()=>0,recordSentMessageRead:vi.fn()}},
    {provide:UserService,useValue:{myUser:()=>({userID:own}),loadUserSummaries:summaries}},
    {provide:RoleCatalogService,useValue:{}},{provide:HlmSidebarService,useValue:{}}
  ]});
  TestBed.overrideComponent(ChannelListComponent,{set:{imports:[],template:
    '@for (row of sections()[0].channels; track row.channelID) {<p>{{directMessageDate(row)}} {{directMessagePreview(row)}}</p>}' }});
  const fixture=TestBed.createComponent(ChannelListComponent);
  fixture.componentRef.setInput('kind','dm');
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const rows=()=>Array.from(fixture.nativeElement.querySelectorAll('p'),(p:HTMLElement)=>p.textContent?.trim());
  await vi.waitFor(()=>{
    fixture.detectChanges();
    expect(rows()).toEqual(['12/30 Deleted account: old','12/26 you: old']);
  });
  await TestBed.inject(MessageService).createMessageInApi(target,{message:'new'},{upsert:false});
  fixture.detectChanges();
  expect(rows()).toEqual(['12/31 you: new','12/30 Deleted account: old']);
  expect(summaries.mock.calls.flat(2)).not.toContain(former);
});
