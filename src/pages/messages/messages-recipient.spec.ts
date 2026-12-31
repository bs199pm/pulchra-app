import {TypingService} from '@core/services/typing.service';
import {CallService} from '@core/services/call.service';
import {MediaService} from '@core/services/media.service';
import {OverlayService} from '@shared/overlay';
import {ReportDialogService} from '@shared/components/report-dialog/report-dialog.service';
import {MessageDraftsService} from '@core/services/message-drafts.service';
import {By} from '@angular/platform-browser';
import {TestBed} from '@angular/core/testing';
import {Component, inject, input, signal} from '@angular/core';
import {NgTemplateOutlet} from '@angular/common';
import {provideRouter, Router, RouteReuseStrategy} from '@angular/router';
import {BoardManagementReuseStrategy} from '@core/services/board-management-reuse-strategy';
import {provideHlmSidebarConfig} from '@spartan-ng/helm/sidebar';
import {MessageBoardService} from '@core/services/message-board.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {RealtimeService} from '@core/services/realtime.service';
import {ActiveStories} from '@core/services/posts/active-stories';
import {EMPTY} from 'rxjs';
import {RouterTestingHarness} from '@angular/router/testing';
import {UserService, type UserID} from '@core/services/user.service';
import {ApiService} from '@core/services/api.service';
import {LoginService} from '@core/services/login.service';
import {BlockService} from '@core/services/block.service';
import {ChannelService} from '@core/services/channel.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {ChannelListComponent} from '@shared/components/channel-list/channel-list';
import {ChannelDisplayComponent} from '@shared/components/channel-display/channel-display';
import {ChannelMessageSubmissionService} from '@shared/components/channel-display/channel-message-submission.service';
import {SendMessageComponent} from '@shared/components/send-message/send-message';
import {MessagesComponent} from './messages';
import {MessageService} from '@core/services/message.service';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {CommunityNavigation} from '@core/services/community-navigation';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';

@Component({selector: 'channel-list', template: ''})
class EmptyChannelList { readonly kind = input<string>(); readonly draftRecipient = input<string>(); readonly draftGroupName = input<string>(); readonly deferDirectPresence = input(false); }

@Component({selector:'send-message', template:''})
class DraftComposer {
  readonly draftRecipient = input<string>();
  readonly checkingRecipient = input(false);
  readonly sendingFirstMessage = input(false);
  readonly messageText = signal('');
  readonly attachments = signal([]);
  readonly silentMentions = signal(false);
}

@Component({imports:[NgTemplateOutlet], template:'<header><ng-container [ngTemplateOutlet]="content.search()" /></header>'})
class SearchHeader { readonly content = inject(HeaderContent); }

it('opens the composer directly for a profile recipient and supports discovery from the header', async () => {
  const recipient = 'pid_' + 'b'.repeat(51) + 'a';
  const getUserProfile = vi.fn().mockResolvedValue({userID: recipient, displayName: 'Alice', username: 'alice'});
  TestBed.configureTestingModule({providers: [
    {provide: MessageDraftsService, useValue: {}},
    provideRouter([{path: 'a/dm', component: MessagesComponent}, {path:'community-hub', children:[]}]),
    {provide: PrototypeCoordinator, useValue: {busy:()=>false, publicSearchBusy:()=>false, communities:()=>[]}},
    {provide: CommunityNavigation, useValue: {}},
    {provide: PROTOTYPE_CLIENT, useValue: {}},
    {provide: ApiService, useValue: {sessionToken: () => undefined}},
    {provide: LoginService, useValue: {authenticated: () => false}},
    {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
    {provide: AccountPresenceService, useValue: {retain: () => () => {}}},
    {provide: ChannelService, useValue: {dmChannels: () => [], hasUnreadChannels: () => false, selectedChannel: () => undefined, clearSelectedChannel: vi.fn()}},
    {provide: UserService, useValue: {myUser: () => undefined, getUserByID: () => undefined, getUserProfile}},
  ]});
  TestBed.overrideComponent(MessagesComponent, {remove: {imports: [ChannelListComponent, SendMessageComponent], providers: [ChannelMessageSubmissionService]},
    add: {imports: [EmptyChannelList, DraftComposer], providers: [{provide: ChannelMessageSubmissionService, useValue: {}}]}});
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/a/dm?recipient=' + recipient, MessagesComponent);
  await harness.fixture.whenStable();
  expect(getUserProfile).toHaveBeenCalledWith(recipient);
  expect(harness.routeNativeElement?.querySelector('send-message')).toBeTruthy();
  expect(harness.routeNativeElement?.textContent).not.toContain('Start direct message');
  const usersTab = harness.routeNativeElement!.querySelector<HTMLButtonElement>('button[aria-label="Channel Users"]')!;
  expect(usersTab.disabled).toBe(false);
  usersTab.click();
  await harness.fixture.whenStable();
  expect(harness.routeNativeElement?.querySelector('[brnTabsContent="users"]')?.hasAttribute('hidden')).toBe(false);
  page.selectUser({userID: ('pid_' + 'c'.repeat(51) + 'a') as UserID});
  await harness.fixture.whenStable();
  expect(page.selectedUserIDs()).toHaveLength(2);
  expect(page.directMessagePending()).toBe(false);
  expect(page.directMessageError()).toBeUndefined();
  const header = TestBed.createComponent(SearchHeader);
  await header.whenStable();
  const search = header.nativeElement.querySelector('header input') as HTMLInputElement;
  expect(search.placeholder).toBe('Search people, communities, or a Pulchra link');
  search.value = 'gardening';
  search.dispatchEvent(new Event('input'));
  search.form!.dispatchEvent(new Event('submit', {cancelable:true}));
  await header.whenStable();
  expect(TestBed.inject(Router).url).toBe('/community-hub?q=gardening');
  expect(TestBed.inject(HeaderContent).search()).toBeNull();
});

it('lets a profile recipient draft during inbox loading and transfers it to a late matching DM', async () => {
  const recipient = 'pid_' + 'b'.repeat(51) + 'a';
  const channelID = 'scope_' + 'a'.repeat(52);
  const channels = signal<{channelID: string}[]>([]);
  let finish!: () => void;
  const refresh = new Promise<void>(resolve => {finish = resolve;});
  const updateConversation = vi.fn();
  TestBed.configureTestingModule({providers: [
    provideRouter([{path: 'a/dm', component: MessagesComponent}]),
    {provide: MessageDraftsService, useValue: {conversationSnapshot: () => undefined, updateConversation}},
    {provide: ApiService, useValue: {sessionToken: () => 'test'}},
    {provide: LoginService, useValue: {authenticated: () => true}},
    {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
    {provide: AccountPresenceService, useValue: {retain: () => () => {}}},
    {provide: UserService, useValue: {myUser: () => undefined, getUserByID: () => ({userID: recipient, username:'alice', displayName:'Alice'}), loadMyUser: async () => {}}},
    {provide: ChannelService, useValue: {
      dmChannels: channels, selectedChannel: () => undefined, hasUnreadChannels: () => false,
      directMessagePictureUserID: () => recipient, setSelectedChannel: vi.fn(), clearSelectedChannel: vi.fn(),
      refreshDirectChannels: () => refresh,
    }},
  ]});
  TestBed.overrideComponent(MessagesComponent, {remove: {imports: [ChannelListComponent, SendMessageComponent], providers: [ChannelMessageSubmissionService]},
    add: {imports: [EmptyChannelList, DraftComposer], providers: [{provide: ChannelMessageSubmissionService, useValue: {}}]}});
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/a/dm?recipient=' + recipient, MessagesComponent);
  const composer: DraftComposer = harness.routeDebugElement!.query(By.directive(DraftComposer)).componentInstance;
  expect(composer.checkingRecipient()).toBe(true);
  composer.messageText.set('Still typing');
  await page.startDirectMessage({messageText:'Still typing', attachments:[]});
  expect(page.directMessagePending()).toBe(false);
  channels.set([{channelID}]);
  finish();
  await harness.fixture.whenStable();
  expect(updateConversation).toHaveBeenCalledWith(expect.objectContaining({channelID, messageText:'Still typing'}));
});

it('opens DMs ahead of queued previews and reuses the latest page across sidebar visits', async () => {
  const own='pid_'+'a'.repeat(52);
  const channels=Array.from('bcdefghijklmnopqrstu',letter=>({
    kind:'dm',dmType:'direct',channelID:'scope_'+letter+'a'.repeat(51),
    directPeerUserID:'pid_'+letter+'a'.repeat(51),
  }));
  const refresh=vi.fn().mockResolvedValue(undefined);
  let release!:()=>void;
  const stalled=new Promise<void>(resolve=>{release=resolve;});
  const history=vi.fn(async (path:string)=>{
    const channelID=path.split('/')[2];
    if (channels.slice(0,3).some(row=>row.channelID===channelID)) await stalled;
    return {items:[{channelID,messageID:'op_'+channelID.slice(6),userID:own,message:'Already loaded '+channelID,
      messageSequence:51,timestamp:1700000000,isEdited:false,deliveryStatus:'delivered'}],cursor:'51'};
  });
  const sessionToken=signal('one');
  const lock=signal({phase:'unlocked'});
  const selected=signal<typeof channels[number] | undefined>(undefined);
  const tabs=['profile','notifications','my-feed','a/c/one'];
  try {
    TestBed.configureTestingModule({providers:[
      provideRouter([{path:'a/dm',component:MessagesComponent},...tabs.map(path=>({path,component:EmptyChannelList}))]),
      // Desktop keeps the sidebar visible beside an open conversation.
      provideHlmSidebarConfig({mobileBreakpoint:'0px'}),
      {provide:RouteReuseStrategy,useClass:BoardManagementReuseStrategy},
      {provide:MessageBoardService,useValue:{prototype:{profile:()=>null,activeCommunity:()=>null},selectedChannel:()=>null,ui:{view:{lock}}}},
      {provide:MessageDraftsService,useValue:{}},
      {provide:ApiService,useValue:{sessionToken,sessionChanged:EMPTY,get:history}},
      {provide:TypingService,useValue:{setViewedChannel:vi.fn()}},
      {provide:MediaService,useValue:{}},
      {provide:OverlayService,useValue:{openPrompt:()=>({close:vi.fn()})}},
      {provide:ReportDialogService,useValue:{}},
      {provide:CallService,useValue:{joinedCall:signal(null),stopWatching:vi.fn()}},
      {provide:RealtimeService,useValue:{onEvent:()=>EMPTY}},
      {provide:LoginService,useValue:{authenticated:()=>true}},
      {provide:RoleCatalogService,useValue:{}},
      {provide:ActiveStories,useValue:null},
      {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
      {provide:PresenceService,useValue:{statusForUser:()=> 'online'}},
      {provide:AccountPresenceService,useValue:{retain:()=>()=>{}}},
      {provide:UserService,useValue:{myUser:()=>({userID:own}),loadMyUser:async()=>{},loadUserSummaries:async()=>[],
        getUserByID:(userID:string)=>({userID,displayName:'Peer',username:'peer',profilePicture:{backgroundColor:'#9333ea'}})}},
      {provide:ChannelService,useValue:{getChannelByID:(id:string)=>channels.find(row=>row.channelID===id),loadChannelByID:async()=>{},loadChannelMembersFromApi:async()=>[],dmChannels:signal(channels),selectedChannel:selected,setSelectedChannel:selected.set,
        directMessagePictureUserID:(row:typeof channels[number])=>row.directPeerUserID,
        unreadCountForChannel:()=>0,hasUnreadChannels:()=>false,clearSelectedChannel:()=>selected.set(undefined),refreshDirectChannels:refresh}},
    ]});
    TestBed.overrideComponent(MessagesComponent,{set:{providers:[{provide:ChannelMessageSubmissionService,useValue:{}}]}});
    TestBed.overrideComponent(ChannelDisplayComponent,{set:{imports:[],
      template:'@if (channelMessagesLoaded()) { @for (row of channelMessages(); track row.messageID) { {{row.message}} } }'}});
    const url='/a/dm?selectedChannelID='+channels[0].channelID;
    const harness=await RouterTestingHarness.create('/a/dm');
    await harness.fixture.whenStable();
    const rows=()=>document.querySelectorAll('.dm-channel-summary');
    expect(rows()).toHaveLength(20);
    expect(history).toHaveBeenCalledTimes(3);
    const messages=TestBed.inject(MessageService);
    const last=channels[19].channelID;
    const start=performance.now();
    rows()[19].closest('button')!.click();
    await harness.fixture.whenStable();
    expect(selected()?.channelID).toBe(last);

    harness.detectChanges();
    expect(harness.routeNativeElement!.querySelector('channel-display')!.textContent).toContain('Already loaded '+last);
    expect(performance.now()-start).toBeLessThan(2000);
    release();
    await vi.waitFor(()=>expect(history).toHaveBeenCalledTimes(20));
    await harness.fixture.whenStable();
    const first=rows()[0];
    expect(first.textContent).toContain('Already loaded');
    const target=channels[1].channelID;
    rows()[1].closest('button')!.click();
    await harness.fixture.whenStable();
    expect(selected()?.channelID).toBe(target);
    harness.detectChanges();
    expect(harness.routeNativeElement!.querySelector('channel-display')!.textContent).toContain('Already loaded '+target);
    expect(messages.getOlderChannelMessagesCursor(target)).toBe('51');
    expect(history).toHaveBeenCalledTimes(20);
    await harness.navigateByUrl(url);
    for (const tab of tabs) {
      expect(selected()?.channelID).toBe(channels[0].channelID);
      const inbox=harness.routeNativeElement!;
      expect(inbox.querySelector('channel-display')).toBeTruthy();
      await harness.navigateByUrl('/'+tab);
      expect(selected()).toBeUndefined();
      expect(inbox.querySelector('channel-display')).toBeNull();
      await harness.navigateByUrl(url);
      await harness.fixture.whenStable();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(history).toHaveBeenCalledTimes(20);
      expect(rows()[0]).toBe(first);
    }
    await harness.navigateByUrl('/profile');
    sessionToken.set('two');
    await harness.navigateByUrl('/a/dm');
    expect(refresh).toHaveBeenCalledTimes(2);
    await harness.navigateByUrl('/profile');
    lock.set({phase:'locked'});
    TestBed.tick();
    lock.set({phase:'unlocked'});
    await harness.navigateByUrl('/a/dm');
    expect(refresh).toHaveBeenCalledTimes(3);
  } finally {release();}
});

it('shows sidebar skeletons only while loading an inbox without cached conversations', async () => {
  const channels = signal<{channelID: string}[]>([]);
  let finish!: () => void;
  const refresh = new Promise<void>(resolve => { finish = resolve; });
  const load = vi.fn(() => refresh);
  TestBed.configureTestingModule({providers: [
    {provide: MessageDraftsService, useValue: {}},
    provideRouter([{path: 'a/dm', component: MessagesComponent}]),
    {provide: ApiService, useValue: {sessionToken: () => 'test'}},
    {provide: LoginService, useValue: {authenticated: () => true}},
    {provide: UserService, useValue: {myUser: () => undefined, loadMyUser: async () => {}}},
    {provide: ChannelService, useValue: {
      dmChannels: channels, selectedChannel: () => undefined, hasUnreadChannels: () => false,
      clearSelectedChannel: vi.fn(), refreshDirectChannels: load,
    }},
  ]});
  TestBed.overrideComponent(MessagesComponent, {remove: {imports: [ChannelListComponent, SendMessageComponent], providers: [ChannelMessageSubmissionService]},
    add: {imports: [EmptyChannelList, DraftComposer], providers: [{provide: ChannelMessageSubmissionService, useValue: {}}]}});
  const harness = await RouterTestingHarness.create();
  const inbox = await harness.navigateByUrl('/a/dm', MessagesComponent);
  await harness.fixture.whenStable();
  // On narrow screens the sidebar is rendered in a sheet outside the routed element.
  const root = document;
  const placeholders = () => root.querySelector('[aria-label="Loading conversations"]');
  expect(placeholders()?.querySelectorAll('app-skeleton[shape=circle]').length).toBe(3);
  expect(document.body.textContent).not.toContain('Loading conversations');
  channels.set([{channelID:'existing'}]);
  await harness.fixture.whenStable();
  expect(placeholders()).toBeNull();
  expect(root.querySelector('channel-list')).toBeTruthy();
  finish();
  await harness.fixture.whenStable();
  expect(root.querySelector('channel-list')).toBeTruthy();
  const failure = Object.assign(new CentralHostError('unavailable'), {
    diagnosticCode: 'HOST_HTTP_503', correlation_id: 'a'.repeat(32),
  });
  load.mockRejectedValueOnce(failure);
  await inbox.loadInbox();
  await harness.fixture.whenStable();
  expect(root.querySelector('channel-list')).toBeTruthy();
  channels.set([]);
  await harness.fixture.whenStable();
  expect(root.querySelector('channel-list')).toBeNull();
  const alert = root.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('HOST_HTTP_503 (reference ' + 'a'.repeat(32) + ')');
  (alert.nextElementSibling as HTMLButtonElement).click();
  await harness.fixture.whenStable();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(root.querySelector('channel-list')).toBeTruthy();
});
