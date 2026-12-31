import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {afterEach,vi} from 'vitest';
import {centralHost} from '@core/runtime/central-host.mjs';
import {ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {RealtimeService} from '@core/services/realtime.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {UserService} from '@core/services/user.service';
import {HlmSidebarService} from '@spartan-ng/helm/sidebar';
import {ChannelListComponent} from './channel-list';

afterEach(()=>{centralHost().disconnect();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('moves the accepted DM to the top with its new date and preview on the mounted sidebar',async()=>{
  vi.stubGlobal('pulchraDesktop',{hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
  const own='pid_'+'a'.repeat(52);
  const former='pid_'+'c'.repeat(51)+'q';
  const summaries=vi.fn(async (_ids:string[])=>[]);
  const channels=['a','b'].map(c=>({kind:'dm',dmType:'direct',channelID:'scope_'+c+'a'.repeat(51),archivedDirect:c==='a'}));
  const target=channels[1].channelID;
  const stamp=(day:number)=>new Date(new Date().getFullYear(),11,day,12).getTime();
  vi.spyOn(centralHost().conversation,'messages').mockImplementation(async scope=>({
    messages:[{authorIdentity:scope===target?own:former,text:'old',sequence:'1',attachments:[],acceptedAtMs:stamp(scope===target?26:30)}]
  } as never));
  const api={sessionToken:()=>1,sessionChanged:new Subject(),post:async()=>({message:{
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
  expect(rows()).toEqual(['12/30 Deleted account: old','12/26 you: old']);
  await TestBed.inject(MessageService).createMessageInApi(target,{message:'new'},{upsert:false});
  fixture.detectChanges();
  expect(rows()).toEqual(['12/31 you: new','12/30 Deleted account: old']);
  expect(summaries.mock.calls.flat(2)).not.toContain(former);
});
