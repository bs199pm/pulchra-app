import {ChannelService} from '@core/services/channel.service';
import {DatePipe} from '@angular/common';
import {NO_ERRORS_SCHEMA, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {AnonymousBoardService} from '@core/services/anonymous-board.service';
import {AppNotificationService} from '@core/services/app-notification.service';
import {ChannelNotificationPreferencesService} from '@core/services/channel-notification-preferences.service';
import {ChannelUsageService} from '@core/services/channel-usage.service';
import {CommunityPresenceService} from '@core/services/community-presence.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelDisplay} from './channel-display.component';

describe('channel posting-mode readiness', () => {
  it.each([false, true, undefined])('opens only a confirmed named channel while the status read is pending: %s', async anonymousEnabled => {
    const unavailable = signal(false);
    TestBed.configureTestingModule({providers: [
      {provide: ChannelService, useValue: {channels: signal([])}},
      {provide: MessageBoardService, useValue: {
        boardChannels: () => [{channelID: 'channel', anonymousEnabled}],
        channelLoadState: () => 'ready',communityMemberCount:()=>null,
        canManageChannel: () => false, hasCommunityPermission: () => false,
      }},
      {provide: AnonymousBoardService, useValue: {state: () => null, enabled: () => false, unavailable, select: () => {}}},
      {provide: CommunityPresenceService, useValue: {viewChannel: () => () => {}}},
      {provide: ChannelUsageService, useValue: {view: () => () => {}}},
      {provide: ChannelNotificationPreferencesService, useValue: {mutedUntil: () => undefined, load: async () => true}},
      {provide: AppNotificationService, useValue: {}},
    ]});
    // Exercise the real channel template without constructing unrelated tab contents.
    TestBed.overrideComponent(ChannelDisplay, {set: {imports: [DatePipe], schemas: [NO_ERRORS_SCHEMA]}});
    await TestBed.compileComponents();
    const fixture = TestBed.createComponent(ChannelDisplay);
    fixture.componentRef.setInput('channelID', 'channel');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('channel-messages-tab') !== null).toBe(anonymousEnabled === false);
    unavailable.set(true);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('channel-messages-tab')).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
  });
  it('uses the shared authorized count for the retained anonymity warning',async()=>{
    const count=signal<number|null>(1),enabled=signal(true);
    TestBed.configureTestingModule({providers:[
      {provide:ChannelService,useValue:{channels:signal([])}},
      {provide:MessageBoardService,useValue:{boardChannels:()=>[],channelLoadState:()=> 'ready',communityMemberCount:count,canManageChannel:()=>false,hasCommunityPermission:()=>false}},
      {provide:AnonymousBoardService,useValue:{state:()=>null,enabled,unavailable:()=>false,select:()=>{}}},
      {provide:CommunityPresenceService,useValue:{viewChannel:()=>()=>{}}},
      {provide:ChannelUsageService,useValue:{view:()=>()=>{}}},
      {provide:ChannelNotificationPreferencesService,useValue:{mutedUntil:()=>undefined,load:async()=>true}},
      {provide:AppNotificationService,useValue:{}}
    ]});
    TestBed.overrideComponent(ChannelDisplay,{set:{imports:[DatePipe],schemas:[NO_ERRORS_SCHEMA]}});
    await TestBed.compileComponents();
    const fixture=TestBed.createComponent(ChannelDisplay);fixture.componentRef.setInput('channelID','channel');
    for(const [value,expected] of [[1,true],[2,true],[3,false],[null,false]] as const){count.set(value);await fixture.whenStable();expect(fixture.nativeElement.querySelector('.anonymous-channel-warning')!==null).toBe(expected);}
    count.set(1);enabled.set(false);await fixture.whenStable();expect(fixture.nativeElement.querySelector('.anonymous-channel-warning')).toBeNull();
  });

});
