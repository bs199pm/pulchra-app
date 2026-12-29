import {CommunityListPresence} from '@core/services/community-list-presence.service';
import {EMPTY} from 'rxjs';
import {RealtimeService} from '@core/services/realtime.service';
import {UserService} from '@core/services/user.service';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {HlmSidebarService} from '@spartan-ng/helm/sidebar';
import {AppNotificationService} from '@core/services/app-notification.service';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {ChannelNotificationPreferencesService} from '@core/services/channel-notification-preferences.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {MessageBoardService} from '@core/services/message-board.service';
import {NotificationCountService} from '@core/services/notification-count.service';
import {PinnedChannelsService} from '@core/services/pinned-channels.service';
import {MessageBoards} from './message-boards.component';

describe('Message boards startup ownership', () => {
  function setup(changing = false) {
    const handoff = signal(changing);
    const authenticatedTransition = signal(0);
    const community = signal({community_id: 'first'});
    const initialize = vi.fn(async () => {});
    TestBed.configureTestingModule({imports: [MessageBoards], providers: [
      provideRouter([]),
      {provide: CommunityRulesService, useValue: {blocked: signal(false)}},
      {provide: RealtimeService, useValue: {onEvent: () => EMPTY}},
      {provide: UserService, useValue: {myUser: () => null}},
      {provide: MessageBoardService, useValue: {initialize, releaseMessageView: vi.fn(), cancelNsfwChannel: vi.fn(),
        hasCommunityPermission: () => false, communityChannels: () => [], nsfwWarningChannel: () => null,
        channelLoadState: signal('ready'), channelRecoveryAttempts: signal(0), ui: {unlocked: signal(true), changingCommunity: handoff, authenticatedTransition}, prototype: {activeCommunity: community,
          profile: () => ({identity_id: 'identity', device_id: 'device', network_id: 'network'})}}},
      ...[CommunityListPresence, AppNotificationService, CallRuntimeService, ChannelNotificationPreferencesService,
        CommunityRoleIconsService, NotificationCountService, PinnedChannelsService,
        HlmSidebarService, TRUSTED_OPAQUE_HANDLE_PICKER].map(provide => ({provide, useValue: {}})),
    ]}).overrideComponent(MessageBoards, {set: {template: '', imports: []}});
    return {fixture: TestBed.createComponent(MessageBoards), handoff, community, authenticatedTransition, initialize};
  }

  it('recovers a failed channel catalog without an event and stops after success',async()=>{
    const {fixture}=setup();await fixture.whenStable();
    const boards=TestBed.inject(MessageBoardService),refresh=vi.fn().mockResolvedValue(undefined);
    Object.assign(boards,{refreshChannels:refresh});
    refresh.mockImplementation(async()=>{boards.channelRecoveryAttempts.set(0);});
    vi.useFakeTimers();
    try {
      boards.channelRecoveryAttempts.set(1);TestBed.tick();
      await vi.advanceTimersByTimeAsync(1000);TestBed.tick();
      expect(refresh).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(300000);
      expect(refresh).toHaveBeenCalledOnce();
    }finally{fixture.destroy();vi.useRealTimers();}
  });

  it('restores requested selection and messages when an event recovers the catalog',async()=>{
    const {fixture}=setup();await fixture.whenStable();
    const boards=TestBed.inject(MessageBoardService) as any;
    const select=vi.spyOn(fixture.componentInstance as any,'applyRequestedChannel').mockImplementation(()=>{});
    boards.ensureMessages=vi.fn().mockResolvedValue(undefined);
    boards.channelLoadState.set('unavailable');TestBed.tick();
    expect(boards.ensureMessages).not.toHaveBeenCalled();
    boards.channelLoadState.set('ready');TestBed.tick();
    expect(select).toHaveBeenCalledOnce();expect(boards.ensureMessages).toHaveBeenCalledOnce();
    fixture.destroy();
  });

  it('cancels catalog recovery when the board page closes',async()=>{
    const {fixture}=setup();await fixture.whenStable();
    const boards=TestBed.inject(MessageBoardService),refresh=vi.fn().mockResolvedValue(undefined);
    Object.assign(boards,{refreshChannels:refresh});
    vi.useFakeTimers();
    try{
      boards.channelRecoveryAttempts.set(1);TestBed.tick();fixture.destroy();
      await vi.advanceTimersByTimeAsync(300000);
      expect(refresh).not.toHaveBeenCalled();
    }finally{vi.useRealTimers();}
  });

  it('waits for community creation to finish before starting the boards', async () => {
    const {fixture, handoff, initialize} = setup(true);
    await fixture.whenStable();
    expect(initialize).not.toHaveBeenCalled();
    handoff.set(false);
    await fixture.whenStable();
    expect(initialize).toHaveBeenCalledOnce();
  });

  it('starts once when the handoff finishes before the first render', async () => {
    const {fixture, handoff, initialize} = setup(true);
    handoff.set(false);
    await fixture.whenStable();
    expect(initialize).toHaveBeenCalledOnce();
  });

  it('reloads the retained board once after the host verifies a new focus session', async () => {
    const {fixture, authenticatedTransition, initialize} = setup();
    await fixture.whenStable();
    expect(initialize).toHaveBeenCalledOnce();
    authenticatedTransition.set(1);
    await fixture.whenStable();
    expect(initialize).toHaveBeenCalledTimes(2);
  });

  it('initializes the next community once after selection settles', async () => {
    const {fixture, handoff, community, initialize} = setup();
    await fixture.whenStable();
    expect(initialize).toHaveBeenCalledOnce();
    handoff.set(true);
    community.set({community_id: 'second'});
    await fixture.whenStable();
    expect(initialize).toHaveBeenCalledOnce();
    handoff.set(false);
    await fixture.whenStable();
    expect(initialize).toHaveBeenCalledTimes(2);
  });
});


describe('last opened channel preference', () => {
  const saved=new Map<string,string>();
  beforeEach(()=>{saved.clear();vi.stubGlobal('pulchraDesktop',{channelSelection:{read:(key:string)=>saved.get(key)??null,save:(key:string,value:string)=>{saved.set(key,value);return true;}}});});
  afterEach(()=>vi.unstubAllGlobals());
  function page(identity='restore-test',community='community') {
    const component=Object.create(MessageBoards.prototype) as any;
    const selected=signal({channelID:'default'});
    const rows=[selected(),{channelID:'remembered'},{channelID:'linked'}];
    const selectChannel=vi.fn((channel:any)=>{selected.set(channel);return true;});
    Object.assign(component,{requestedChannelID:signal(null),pendingChannelRestore:signal(null),boards:{
      prototype:{profile:()=>({identity_id:identity,network_id:'restore-network'}),activeCommunity:()=>({community_id:community})},
      communityChannels:()=>rows,selectedChannel:selected,selectChannel,ensureMessages:vi.fn(),
    }});
    return {component,selectChannel,selected};
  }
  it('restores the last channel after constructing a fresh page',()=>{
    page().component.rememberChannel({channelID:'remembered'});
    const fresh=page();fresh.component.applyRequestedChannel();
    expect(fresh.selected().channelID).toBe('remembered');
  });
  it('gives explicit links precedence and remembers the linked channel',()=>{
    const {component,selected}=page();component.rememberChannel({channelID:'remembered'});
    component.requestedChannelID.set('linked');component.applyRequestedChannel();
    expect(selected().channelID).toBe('linked');expect(component.rememberedChannel()).toBe('linked');
  });
  it('isolates accounts and communities and ignores removed channels',()=>{
    page().component.rememberChannel({channelID:'remembered'});
    for(const fresh of [page('other'),page('restore-test','other')]){
      fresh.component.applyRequestedChannel();expect(fresh.selectChannel).not.toHaveBeenCalled();
    }
    const fresh=page();fresh.component.rememberChannel({channelID:'deleted'});
    fresh.component.applyRequestedChannel();expect(fresh.selectChannel).not.toHaveBeenCalled();
  });
  it('honors selection rejection and does not save internal discussions',()=>{
    const {component,selectChannel,selected}=page();component.rememberChannel({channelID:'remembered'});
    selectChannel.mockReturnValue(false);component.applyRequestedChannel();
    expect(selected().channelID).toBe('default');expect(component.boards.ensureMessages).not.toHaveBeenCalled();
    component.rememberChannel({channelID:'discussion',internal:true});expect(component.rememberedChannel()).toBe('remembered');
  });
});
