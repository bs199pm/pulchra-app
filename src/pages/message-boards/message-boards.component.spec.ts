import {boardHost,boardMessage,closeBoardHost,boardId,communityId,memberId} from '@core/testing/board-host';
import {provideSdkAuthenticationClient} from '@core/services/authentication-client';
import {CommunityCapabilitiesClient} from '@core/services/community-capabilities-client';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {CommunityRules, CommunityRulesService} from '@core/services/community-rules.service';
import {CommunityDownloads} from '@core/services/community-downloads';
import {CommunityInvitePolicyClient} from '@core/services/community-invite-policy-client';
import {signal, type WritableSignal} from '@angular/core';
import {MessagesComponent} from '@pages/messages/messages';
import {NotificationsComponent} from '@pages/notifications/notifications.component';
import {MyFeedComponent} from '@pages/my-feed/my-feed.component';
import {ActiveStories} from '@core/services/posts/active-stories';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import axe from 'axe-core';
import {afterEach, vi} from 'vitest';
import {Subject} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {CommandOutcome, CommandRequest, QueryRequest, QueryResult, ResourceId, SafeLabel} from '@core/interfaces/app-api';
import type {PostId} from '@core/interfaces/app-api-0.5';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';

import {FixturePresentationClient} from '@core/services/fixture-client';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {synthetic} from '@core/services/synthetic';
import {MessageBoards} from '@pages/message-boards/message-boards.component';
import {ChannelNotificationPreferencesService} from '@core/services/channel-notification-preferences.service';
import {OverlayHostComponent} from '@shared/overlay/overlay-host';
import {CdkVirtualScrollViewport} from '@angular/cdk/scrolling';

const CHANNEL_ID = synthetic<ResourceId>('resource_message-board-channel');
const RICH_POST_ID = boardMessage.operationId as PostId;

class MessageBoardPresentationClient extends FixturePresentationClient {
  readonly commands: CommandRequest[] = [];
  readonly channelQueries: QueryRequest[] = [];
  readonly feedQueries: QueryRequest[] = [];
  failChannelQueries = false;

  constructor() {
    super();
    this.info.platform_capabilities = [
      ...this.info.platform_capabilities,
      'create_content',
    ];
  }

  override async command(request: CommandRequest): Promise<CommandOutcome> {
    this.commands.push(request);
    return {
      kind: 'accepted',
      args: {
        receipt: {
          operation_id: synthetic('op_message-board'),
          phase: 'queued',
          accepted_revision: synthetic('1'),
        },
      },
    };
  }

  override async query(request: QueryRequest): Promise<QueryResult> {
    if (request.query.kind === 'operation_status') {
      return {
        kind: 'operation_status',
        args: {
          value: {
            operation_id: request.query.args.operation_id,
            phase: 'succeeded',
            accepted_revision: synthetic('1'),
            completed_revision: synthetic('2'),
            terminal_message: null,
            result: {
              kind: 'resource_accepted',
              args: {resource_id: synthetic('resource_message-board')},
            },
          },
        },
      };
    }
    if (request.query.kind === 'channels') {
      this.channelQueries.push(request);
      if (this.failChannelQueries) throw new Error('channel query unavailable');
      return {
        kind: 'summary',
        args: {
          value: {
            rows: [{resource_id: CHANNEL_ID, title: synthetic<SafeLabel>('announcements'), state: 'ready', validation_state: 'application_valid'}],
            next_cursor: null,
            revision: synthetic('1'),
          },
        },
      };
    }
    if (request.query.kind === 'feed') this.feedQueries.push(request);
    return super.query(request);
  }
}

describe('MessageBoards', () => {
  let presentation: MessageBoardPresentationClient;
  let central: ReturnType<typeof boardHost>;
  const rules = signal<CommunityRules | null>(null);

  afterEach(() => {closeBoardHost();vi.restoreAllMocks();});

  beforeEach(() => {
    central=boardHost();
    central.row.permissions=65535;
    Object.assign(central.host.channel,{capabilities:async()=>({permissions:8193,communityRevision:1})});
    rules.set(null);
    presentation = new MessageBoardPresentationClient();
    TestBed.configureTestingModule({
      providers: [
      ...provideSdkAuthenticationClient(),
        {provide:UiCoordinator,useValue:{unlockReceipt:signal(1),unlocked:signal(true),changingCommunity:signal(false),
          authenticatedTransition:signal(0),view:{lock:signal({phase:'unlocked'})},initialize:async()=>{}}},
        {provide: CommunityCapabilitiesClient, useValue: {read: async () => ({kind: 'capabilities', effective_permissions: '1099503239167'})}},
        {provide: CommunityAdminClient, useValue: {roles: async () => ({kind: 'roles', rows: [], delegable_permissions: '511'})}},
        {provide: CommunityDownloads, useValue: {rows: () => [], unavailable: () => false}},
      {provide: CommunityRulesService, useValue: {blocked: () => false, rules, result: rules}},
        {provide:CommunityInvitePolicyClient,useValue:{request:async()=>({kind:'invite_policy',value:{enabled:true,allow_approval_required:true,allow_automatic:false,maximum_duration_ms:null,maximum_uses:null,default_duration_ms:86400000,default_uses:1,allow_no_expiry:true,allow_unlimited_uses:true},policy_revision:'1',can_manage:true,public:false})}},
        {provide: ChannelNotificationPreferencesService, useValue: {
          ready: signal(true), saving: signal(false), error: signal(''), mutedUntil: () => undefined,
          load: vi.fn().mockResolvedValue(true), setCommunityMute: vi.fn().mockResolvedValue(true),
        }},
        provideRouter([]),
        {provide: PULCHRA_APP_CLIENT, useValue: presentation},
        {
          provide: PrototypeCoordinator,
          useValue: {
            communities: signal([]),
            activeCommunity: signal({community_id: communityId, community_name: 'Pulchras Corner', active: true}).asReadonly(),
            profile: signal({
              state: 'ready',
              community_name: 'Pulchras Corner',
              default_channel_id: `resource_${'a'.repeat(64)}`,
              identity_id: memberId,
            }).asReadonly(),
            isAuthenticated: signal(true).asReadonly(),
            busy: signal(false).asReadonly(),
            communityRealtime: signal([]).asReadonly(),
            initialize: async () => undefined,
            refreshCommunityRealtime: async () => undefined,
            updateCommunityTyping: async () => undefined,
            updateCommunityPresence: async () => undefined,
          },
        },
        {
          provide: TRUSTED_OPAQUE_HANDLE_PICKER,
          useValue: {
            pickAttachment: async () => ({kind: 'unavailable'} as const),
            pickBackupDestination: async () => ({kind: 'unavailable'} as const),
          },
        },
      ],
    });
  });

  it('returns from DMs, notifications and feed with decoded sidebar icons and no new file reads', async () => {
    const destinations = [
      {path:'a/dm',component:MessagesComponent},
      {path:'notifications',component:NotificationsComponent},
      {path:'my-feed',component:MyFeedComponent,providers:[ActiveStories]},
    ];
    TestBed.inject(Router).resetConfig([
      {path:'message-boards',component:MessageBoards},
      ...destinations,
    ]);
    Object.assign(central.row,{iconFileId:'icon',iconStillFileId:'icon'});
    const contentPiece = vi.fn(async (fileId:string) => ({
      fileId,index:0,totalPieces:1,plaintextBytes:1,filename:'icon.png',mimeType:'image/png',contentBase64:'AQ==',
    }));
    Object.assign(central.host.file,{contentPiece});
    let serial=0;
    vi.stubGlobal('URL',class extends URL {
      static override createObjectURL = () => 'blob:sidebar-'+(++serial);
      static override revokeObjectURL = vi.fn();
    });
    const harness = await RouterTestingHarness.create('/message-boards');
    const icon = () => harness.routeNativeElement?.querySelector<HTMLImageElement>('channel-list .channel-icon-still img');
    await vi.waitFor(() => { harness.detectChanges(); expect(icon()).toBeTruthy(); });
    const source = icon()!.src;
    icon()!.dispatchEvent(new Event('load'));
    harness.detectChanges();
    const reads = contentPiece.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    for (const {path} of destinations) {
      await harness.navigateByUrl('/'+path);
      expect(icon()).toBeFalsy();
      await harness.navigateByUrl('/message-boards', MessageBoards);
      harness.detectChanges();
      expect(contentPiece.mock.calls.length,path).toBe(reads);
      expect(icon()?.src,path).toBe(source);
      expect(icon()?.closest('media-display')?.querySelector('app-skeleton'),path).toBeNull();
    }
    await harness.navigateByUrl('/notifications');
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(source);
    const unlocked = TestBed.inject(UiCoordinator).unlocked as WritableSignal<boolean>;
    unlocked.set(false);
    harness.detectChanges();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(source);
  });

  it('keeps the member sidebar selection through community summary refreshes', async () => {
    const activeCommunity = signal({community_id: 'test', community_name: 'Sidebar community', active: true, unread_count: 0});
    Object.assign(TestBed.inject(PrototypeCoordinator), {activeCommunity});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    fixture.componentInstance.membersVisible.set(true);
    await fixture.whenStable();
    activeCommunity.update(value => ({...value, unread_count: 1}));
    await fixture.whenStable();
    expect(fixture.componentInstance.membersVisible()).toBe(true);
    fixture.componentInstance.membersVisible.set(false);
    activeCommunity.update(value => ({...value, unread_count: 0}));
    await fixture.whenStable();
    expect(fixture.componentInstance.membersVisible()).toBe(false);
  });

  it('keeps an open community inert behind required rules and restores it after acceptance', async () => {
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const activeCommunity=signal({community_id:'rules-community',community_name:'Rules community',active:true});
    Object.assign(TestBed.inject(PrototypeCoordinator),{activeCommunity});
    const blocked=signal(false);
    Object.assign(TestBed.inject(CommunityRulesService),{blocked,accept:vi.fn(async()=>{blocked.set(false);return rules();})});
    rules.set({kind:'rules',enabled:true,accepted:true,can_manage:false,revision:'ab'.repeat(32),markdown:'Old rules',policy_revision:'1'});
    const fixture=TestBed.createComponent(MessageBoards);await fixture.whenStable();
    const community=fixture.nativeElement.querySelector('hlm-sidebar-wrapper');expect(community).not.toBeNull();
    rules.update(r=>({...r!,revision:'cd'.repeat(32),markdown:'Updated rules',accepted:false}));blocked.set(true);await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('hlm-sidebar-wrapper')).toBe(community);
    expect(fixture.nativeElement.querySelector('.community-gated-content').inert).toBe(true);
    const dialog=document.querySelector<HTMLElement>('[role="dialog"]')!;expect(dialog.textContent).toContain('Updated rules');
    findButton(dialog,'I accept the rules & terms').click();await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.community-gated-content').inert).toBe(false);
    expect(fixture.nativeElement.querySelector('hlm-sidebar-wrapper')).toBe(community);
    expect(document.querySelector('[role="dialog"]')).toBeNull();fixture.destroy();
  });

  it('opens published rules from the community menu without requiring management or accepting again', async () => {
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const activeCommunity = signal({community_id: 'rules-community', community_name: 'Rules community', active: true,
      avatar_url: 'data:image/png;base64,avatar', banner_url: 'data:image/png;base64,banner'});
    Object.assign(TestBed.inject(PrototypeCoordinator), {activeCommunity});
    rules.set({published_at_ms: '1790784000000', kind: 'rules', enabled: true, accepted: true, can_manage: false, revision: 'ab'.repeat(32), markdown: 'Please **be kind**.', policy_revision: '1'});
    const fixture = TestBed.createComponent(MessageBoards); await fixture.whenStable();
    findButton(fixture.nativeElement, 'Community menu').click(); await fixture.whenStable();
    findButton(document.querySelector<HTMLElement>('[role="menu"]')!, 'Rules & Terms').click(); await fixture.whenStable();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('strong')?.textContent).toBe('be kind');
    expect(dialog.querySelector<HTMLImageElement>('.community-card__banner')?.src).toBe(activeCommunity().banner_url);
    expect(dialog.querySelector<HTMLImageElement>('.community-card__avatar img')?.src).toBe(activeCommunity().avatar_url);
    expect(dialog.querySelector('time')?.getAttribute('datetime')).toBe('2026-09-30T16:00:00.000Z');
    expect(dialog.textContent).toContain('Published');
    expect(dialog.textContent).not.toContain('I accept');
    expect((await axe.run(dialog, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    dialog.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true}));
    await fixture.whenStable();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    findButton(fixture.nativeElement, 'Community menu').click(); await fixture.whenStable();
    findButton(document.querySelector<HTMLElement>('[role="menu"]')!, 'Rules & Terms').click(); await fixture.whenStable();
    activeCommunity.set({...activeCommunity(), community_id: 'other-community', community_name: 'Other community'});
    rules.set(null); await fixture.whenStable();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it.each(['missing', 'empty', 'not-published', 'acceptance-optional'] as const)('shows the rules menu only for published nonempty content: %s', async state => {
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    Object.assign(TestBed.inject(PrototypeCoordinator), {activeCommunity: signal({community_id: 'rules-community', community_name: 'Rules community', active: true})});
    if (state !== 'missing') rules.set({kind: 'rules', enabled: false, accepted: true, can_manage: false,
      revision: state === 'not-published' ? null : 'ab'.repeat(32), markdown: state === 'empty' ? '  ' : 'Published rules', policy_revision: '1'});
    const fixture = TestBed.createComponent(MessageBoards); await fixture.whenStable();
    findButton(fixture.nativeElement, 'Community menu').click(); await fixture.whenStable();
    expect(document.querySelector('[role="menu"]')?.textContent?.includes('Rules & Terms')).toBe(state === 'acceptance-optional');
  });

  it.each(['share', 'leave'] as const)('offers %s to ordinary community members from the sidebar menu', async (action) => {
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const prototype = TestBed.inject(PrototypeCoordinator);
    const community = {
      community_id: 'community_sidebar', community_name: 'Sidebar community', description: '',
      created_at_unix_ms: 1, has_avatar: false, has_banner: false, active: true,
      member_count: 3, admission_state: 'active' as const, unread_count: 0,
    };
    const loadInvites = vi.fn(async () => undefined);
    const leave = vi.fn(async () => true);
    Object.assign(prototype, {
      activeCommunity: signal(community), communityInvites: signal([]),
      communityActionError: signal(null), inviteCreationPending: signal(false),
      loadCommunityInvites: loadInvites, leaveCommunity: leave, startAutomaticConnection: vi.fn(),
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    expect(fixture.componentInstance.boards.canCreateChannels()).toBe(false);
    findButton(fixture.nativeElement, 'Community menu').click();
    await fixture.whenStable();
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.textContent).toContain('Share community');
    expect(menu.textContent).toContain('Leave community');
    expect(menu.textContent).toContain('Manage community');
    expect(menu.textContent).not.toContain('Create channel group');
    findButton(menu, action === 'share' ? 'Share community' : 'Leave community').click();
    await fixture.whenStable();
    expect(leave).not.toHaveBeenCalled();
    if (action === 'share') {
      expect(loadInvites).toHaveBeenCalledWith(community.community_id);
      expect(navigate).not.toHaveBeenCalled();
      await vi.waitFor(async () => { await fixture.whenStable(); expect(document.querySelector('#community-invite-limit')).not.toBeNull(); });
    } else {
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
      expect(dialog.textContent).toContain('Leave Sidebar community?');
      expect((await axe.run(dialog)).violations).toEqual([]);
      findButton(dialog, 'Leave community').click();
      await fixture.whenStable();
      expect(leave).toHaveBeenCalledWith(community.community_id);
      expect(navigate).toHaveBeenCalledWith(['/community-hub']);
    }
    fixture.destroy();
  });

  it('lets ordinary members mute the whole community and remove the mute from its submenu', async () => {
    const prototype = TestBed.inject(PrototypeCoordinator);
    const communityID = `community_${'a'.repeat(32)}`;
    Object.assign(prototype, {
      activeCommunity: signal({community_id: communityID, community_name: 'Sidebar community'}),
      communityInvites: signal([]), communityActionError: signal(null), inviteCreationPending: signal(false),
    });
    const preferences = TestBed.inject(ChannelNotificationPreferencesService);
    const until = signal<number | undefined>(undefined);
    vi.spyOn(preferences, 'mutedUntil').mockImplementation(() => until());
    vi.mocked(preferences.setCommunityMute).mockImplementation(async (_, duration) => {
      until.set(duration === null ? undefined : duration === 0 ? 0 : Date.now() + duration);
      return true;
    });
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    expect(fixture.componentInstance.boards.canCreateChannels()).toBe(false);
    const openMuteMenu = async (label: string) => {
      findButton(fixture.nativeElement, 'Community menu').click();
      await fixture.whenStable();
      findButton(document.body, label).click();
      await fixture.whenStable();
    };
    await openMuteMenu('Mute community');
    expect(preferences.load).toHaveBeenCalled();
    for (const trigger of document.querySelectorAll('[aria-expanded="true"][aria-haspopup="menu"]')) {
      expect(document.getElementById(trigger.getAttribute('aria-controls')!)).not.toBeNull();
    }
    for (const label of ['For 15 minutes', 'For 1 hour', 'For 8 hours', 'For 1 day', 'For 1 week', 'Until I turn it back on']) {
      expect(findButton(document.body, label)).toBeTruthy();
    }
    findButton(document.body, 'For 1 hour').click();
    await fixture.whenStable();
    expect(preferences.setCommunityMute).toHaveBeenLastCalledWith(communityID, 3600_000);
    await openMuteMenu('Community muted');
    expect(document.body.textContent).toContain('Muted until');
    findButton(document.body, 'Unmute community').click();
    await fixture.whenStable();
    expect(preferences.setCommunityMute).toHaveBeenLastCalledWith(communityID, null);
    for (const trigger of document.querySelectorAll('[aria-expanded="false"][aria-haspopup="menu"]')) {
      expect(trigger.hasAttribute('aria-controls')).toBe(false);
    }
    fixture.destroy();
  });

  it('renders only channels returned by the protocol channel query', async () => {
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    // Native status resolves outside Angular's pending-task tracking.
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('channel-messages-tab')).not.toBeNull();
    });

    expect(root.textContent).toContain('Message boards');
    expect(root.querySelector('channel-name')?.textContent).toContain('announcements');
    expect(root.querySelector('community-card')?.textContent).toContain('Pulchras Corner');
    expect(root.textContent).not.toContain('general');
    expect(central.list).toHaveBeenCalledWith({parentScopeId:communityId,after:0,unread:true});
    expect(presentation.channelQueries).toEqual([]);
    expect(presentation.feedQueries).toEqual([]);
    expect(root.querySelector('message-text-editor')).not.toBeNull();
    expect(presentation.commands).toEqual([]);
  });

  it('uses the shared conversation skeleton until the channel catalog arrives', async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => release = resolve);
    central.list.mockImplementationOnce(async()=>{await pending;return {channels:[central.row],hasMore:false};});
    const fixture = TestBed.createComponent(MessageBoards); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('app-skeleton-layout[layout="conversation"]')).not.toBeNull();
    expect(root.querySelectorAll('app-skeleton').length).toBeGreaterThan(10);
    expect(root.textContent).not.toMatch(/Loading message boards|Reading the local protocol view/);
    expect(root.querySelector('message-text-editor')).toBeNull();
    release();
    await vi.waitFor(async () => {
      await fixture.whenStable(); fixture.detectChanges();
      expect(root.querySelector('app-skeleton-layout[layout="conversation"]')).toBeNull();
      expect(fixture.componentInstance.boards.channelLoadState()).toBe('ready');
      expect(root.querySelector('channel-name')?.textContent).toContain('announcements');
    });
  });

  it('keeps the message-board surface accessible', async () => {
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    // Native status resolves outside Angular's pending-task tracking.
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('channel-messages-tab')).not.toBeNull();
    });

    expect(root.querySelector('message-text-editor')).not.toBeNull();
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('does not poll channel or feed data', async () => {
    const setInterval = vi.spyOn(window, 'setInterval');
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();

    expect(setInterval).not.toHaveBeenCalledWith(expect.any(Function), 2_000);
    expect(central.list).toHaveBeenCalledTimes(1);
    expect(presentation.channelQueries).toEqual([]);
    expect(presentation.feedQueries).toEqual([]);
  });

  it('shows the conversation skeleton when a channel refresh fails', async () => {
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    await vi.waitFor(()=>expect(fixture.componentInstance.boards.channelLoadState()).toBe('ready'));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('announcements');

    central.list.mockRejectedValue(new Error('Catalog unavailable'));
    await fixture.componentInstance.boards.refreshChannels();
    await fixture.whenStable();

    expect(fixture.componentInstance.boards.boardChannels()).toEqual([]);
    expect(fixture.componentInstance.boards.channelLoadState()).toBe('unavailable');
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('app-skeleton-layout[layout="conversation"]')).not.toBeNull();
    expect(root.textContent).not.toContain('Waiting for the channel list');
    expect(root.querySelector('.home-empty-sidebar-trigger')).toBeNull();
  });

  it.each(['committed', 'rejected'] as const)('keeps Send focused through refreshes and submits through the native client: %s', async outcome => {
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const fixture = TestBed.createComponent(MessageBoards);
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('send-message [role="textbox"]')).not.toBeNull();
    });
    const editor = root.querySelector<HTMLElement>('send-message [role="textbox"]')!;
    editor.textContent = 'Send with keyboard focus';
    editor.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    const send = root.querySelector<HTMLButtonElement>('send-message [aria-label="Send message"]')!;
    send.focus();
    expect(document.activeElement).toBe(send);

    let release!: () => void;
    const pending = new Promise<void>(resolve => {release = resolve;});
    central.list.mockImplementation(async()=>{await pending;return {channels:[central.row],hasMore:false};});
    if(outcome==='rejected')central.send.mockRejectedValueOnce(Error('Permission revoked'));
    const boards = fixture.componentInstance.boards;
    const first = boards.refreshChannels();
    const second = boards.refreshChannels();
    try {
      await fixture.whenStable();
      expect(root.querySelector('send-message [aria-label="Send message"]')).toBe(send);
      expect(send.disabled).toBe(false);
      expect(document.activeElement).toBe(send);
      // jsdom has no native Enter activation. The desktop harness tests that key.
      (document.activeElement as HTMLButtonElement).click();
      await vi.waitFor(async () => {
        await fixture.whenStable();
        expect(central.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
          scopeId:boardId,text:'Send with keyboard focus',
        }));
        expect(editor.textContent).toBe('');
        expect(boards.messages().some(message=>message.state==='failed')).toBe(outcome==='rejected');
      });
    } finally { release(); await Promise.all([first, second]); }
    await fixture.whenStable();
    expect(root.querySelector('send-message [aria-label="Send message"]')).toBe(send);
    fixture.destroy();
  });

  it.each(['allowed', 'revoked', 'failed'] as const)('keeps the draft and emoji picker stable during a permission refresh: %s', async outcome => {
    // jsdom does not implement the element scrollTo used by the emoji viewport.
    vi.spyOn(CdkVirtualScrollViewport.prototype, 'scrollToIndex').mockImplementation(() => {});
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const prototype = TestBed.inject(PrototypeCoordinator);
    Object.assign(prototype, {profile: signal({...prototype.profile(), device_id: 'device_current', network_id: 'network_current'})});
    const fixture = TestBed.createComponent(MessageBoards);
    const overlays = TestBed.createComponent(OverlayHostComponent);
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('send-message [role="textbox"]')).not.toBeNull();
    });
    const editor = root.querySelector<HTMLElement>('send-message [role="textbox"]')!;
    editor.textContent = 'Keep my draft';
    editor.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('send-message [aria-label="Insert emoji"]')!.click();
    await fixture.whenStable();
    const picker = document.querySelector<HTMLElement>('emoji-panel[role="dialog"]')!;
    expect(picker).not.toBeNull();
    const search = picker.querySelector<HTMLInputElement>('[aria-label="Search emoji"]')!;
    search.value = 'smile';
    search.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();

    let release!: () => void;
    const pending = new Promise<void>(resolve => {release = resolve;});
    central.list.mockImplementation(async()=>{
      await pending;
      if(outcome==='failed')throw Error('Permission refresh unavailable');
      return {hasMore:false,channels:[{...central.row,permissions:outcome==='revoked'?1:3}]};
    });
    const boards = fixture.componentInstance.boards;
    const refresh = boards.refreshChannels();
    try {
      await fixture.whenStable();
      expect(boards.canSendMessages()).toBe(true);
      expect(root.querySelector('send-message [role="textbox"]')).toBe(editor);
      expect(editor.getAttribute('contenteditable')).toBe('true');
      expect(document.querySelector('emoji-panel[role="dialog"]')).toBe(picker);
      expect(search.value).toBe('smile');
      expect(editor.textContent).toBe('Keep my draft');
    } finally { release(); await refresh; }
    await fixture.whenStable();
    if (outcome === 'allowed') {
      expect(root.querySelector('send-message [role="textbox"]')).toBe(editor);
      expect(document.querySelector('emoji-panel[role="dialog"]')).toBe(picker);
      expect(search.value).toBe('smile');
      expect(editor.textContent).toBe('Keep my draft');
    } else {
      expect(document.querySelector('emoji-panel[role="dialog"]')).toBeNull();
      expect(root.querySelector('send-message [role="textbox"]')).toBeNull();
      expect(boards.canSendMessages()).toBe(false);
    }
    expect(central.send).not.toHaveBeenCalled();
    fixture.destroy();
    overlays.destroy();
  });

  it('renders verified central host profiles and messages', async () => {
    Object.assign(central.host.channel,{capabilities:async()=>({permissions:8209,communityRevision:1})});
    central.row.name='general';
    central.history.mockResolvedValue({messages:[{...boardMessage,text:'Welcome to Pulchra'}],localThrough:'1',nextBefore:null});
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const prototype = TestBed.inject(PrototypeCoordinator);
    Object.assign(prototype, {profile: signal({...prototype.profile(), device_id: 'device_current', network_id: 'network_current'})});

    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    // Native status resolves outside Angular's pending-task tracking.
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('channel-messages-tab')).not.toBeNull();
    });

    expect(root.textContent).toContain('general');
    expect(fixture.componentInstance.boards.messages()[0]?.userID).toBe(memberId);
    expect(root.textContent).toContain('Welcome to Pulchra');
    expect(root.querySelector('message-text-editor')).not.toBeNull();
    expect(root.querySelector('[data-slot="collapsible"]')).not.toBeNull();
    expect(root.querySelector('[data-slot="sidebar-menu-button"]')).not.toBeNull();
    expect(root.querySelector('send-message [data-slot="input-group"]')).not.toBeNull();
    const messagePage = root.querySelector<HTMLElement>('.channel-messages-page');
    const messageArea = root.querySelector<HTMLElement>('.channel-message-area');
    const sendArea = root.querySelector<HTMLElement>('.send-message-area');
    if (messagePage === null || messageArea === null || sendArea === null) {
      throw new Error('Missing the message page layout');
    }
    expect(getComputedStyle(messagePage).flexDirection).toBe('column');
    expect(getComputedStyle(messageArea).flexGrow).toBe('1');
    expect(getComputedStyle(sendArea).flexGrow).toBe('0');
    expect(root.querySelector('channel-users-tab')).toBeNull();
    expect(root.querySelector('channel-pins-tab [data-slot="empty"]')).not.toBeNull();
    expect(root.querySelector('channel-media-tab')).toBeNull();
    expect(root.querySelector('channel-settings-tab')).toBeNull();
    expect(
      Array.from(root.querySelectorAll('.quick-reactions button')).every(
        (button) => button.getAttribute('data-slot') === 'button',
      ),
    ).toBe(true);
    expect(findButton(root, 'Create uncategorized message board')).toBeTruthy();
    expect(presentation.channelQueries).toEqual([]);
    fixture.componentInstance.channelTab.set('users');
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('channel-users-tab [data-slot="input-group-control"]')).not.toBeNull();
    });
  });

  it('renders and creates permission-controlled shared channel groups through central host', async () => {
    Object.assign(central.host.channel,{capabilities:async()=>({permissions:8209,communityRevision:1})});
    const items=[{id:'cg_'+'1'.repeat(32),name:'Planning',description:'',position:0}];
    const change=vi.fn(async({change}:{change:{group:typeof items[number]}})=>{items.push(change.group);});
    Object.assign(central.host.groups,{change,read:async()=>({items,communityRevision:'1',next:null})});
    Object.assign(central.row,{groupId:items[0].id,name:'roadmap'});

    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    await vi.waitFor(async()=>{await fixture.whenStable();expect(fixture.nativeElement.querySelector('channel-messages-tab')).not.toBeNull();});
    expect(root.textContent).toContain('Planning');
    expect(root.textContent).toContain('roadmap');
    expect(findButton(root, 'Create message board in Planning')).toBeTruthy();
    expect(findButton(root, 'Edit Planning')).toBeTruthy();

    fixture.componentInstance.openCreateChannelGroupDialog();
    fixture.componentInstance.createChannelGroupForm.setValue({
      name: 'Operations',
      description: 'Shared operations boards',
    });
    await fixture.componentInstance.createChannelGroup();
    await fixture.whenStable();

    expect(change).toHaveBeenCalledWith(expect.objectContaining({
      scopeId:communityId,change:{kind:'put',group:expect.objectContaining({
        name:'Operations',description:'Shared operations boards',id:expect.stringMatching(/^cg_/),
      })},
    }));
    expect(fixture.nativeElement.textContent).toContain('Operations');
  });

  it('restores a linked message from the URL and highlights it in the messages tab', async () => {
    central.history.mockResolvedValue({messages:[{...boardMessage,text:'Welcome to Pulchra'}],localThrough:'1',nextBefore:null});
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const prototype = TestBed.inject(PrototypeCoordinator);
    Object.assign(prototype, {profile: signal({...prototype.profile(), device_id: 'device_current', network_id: 'network_current'})});
    const router = TestBed.inject(Router);
    await router.navigate([], {
      queryParams: {
        selectedChannelID: boardId,
        tab: 'settings',
        selectedMessageID: RICH_POST_ID,
      },
    });

    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    // Native status resolves outside Angular's pending-task tracking.
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('channel-messages-tab')).not.toBeNull();
    });

    expect(fixture.componentInstance.boards.selectedChannel()?.channelID).toBe(boardId);
    expect(fixture.componentInstance.channelTab()).toBe('messages');
    expect(fixture.componentInstance.selectedMessageID()).toBe(RICH_POST_ID);
    expect(root.querySelector('.message-container.jump-highlighted')?.textContent).toContain(
      'Welcome to Pulchra',
    );
  });

  it('persists PM channel-view selections in the URL', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();

    await vi.waitFor(async()=>{await fixture.whenStable();expect(fixture.nativeElement.querySelector('channel-messages-tab')).not.toBeNull();});
    findButton(fixture.nativeElement as HTMLElement, 'Channel Media').click();
    await fixture.whenStable();

    expect(fixture.componentInstance.channelTab()).toBe('media');
    expect(router.url).toContain('tab=media');
  });

  it('returns pinned-message selections to the highlighted channel message URL', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();

    fixture.componentInstance.channelTab.set('pins');
    fixture.componentInstance.handleMessageSelection(RICH_POST_ID);
    await fixture.whenStable();

    expect(fixture.componentInstance.channelTab()).toBe('messages');
    expect(fixture.componentInstance.selectedMessageID()).toBe(RICH_POST_ID);
    expect(router.url).toContain(`selectedMessageID=${RICH_POST_ID}`);
  });

  it('hides disabled channel calls and returns an open call tab to messages when disabled', async () => {
    central.row.callingEnabled = false;
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const page = fixture.componentInstance;
    await vi.waitFor(async()=>{await fixture.whenStable();expect(fixture.nativeElement.querySelector('channel-messages-tab')).not.toBeNull();});
    const voiceTab = () => fixture.nativeElement.querySelector('[role="tab"][aria-label="Voice Chat"]');
    expect(page.boards.selectedChannel()?.callingEnabled).toBe(false);
    expect(voiceTab()).toBeNull();
    central.row.callingEnabled = true;
    await page.boards.refreshChannels(); await fixture.whenStable();
    expect(voiceTab()).not.toBeNull();
    voiceTab()!.click(); await fixture.whenStable();
    expect(page.channelTab()).toBe('vc');
    central.row.callingEnabled = false;
    await page.boards.refreshChannels(); await fixture.whenStable();
    expect(voiceTab()).toBeNull();
    expect(page.channelTab()).toBe('messages');
    expect(fixture.nativeElement.querySelector('channel-call-tab')).toBeNull();
    expect(TestBed.inject(Router).url).toContain('tab=messages');
    page.handleChannelTabChange('vc'); await fixture.whenStable();
    expect(page.channelTab()).toBe('messages');
    page.handleChannelTabChange('pins'); await fixture.whenStable();
    expect(page.channelTab()).toBe('pins');
  });

  it('rejects invalid creation icons and clears unsaved choices when the dialog closes', async () => {
    const pickAttachment = vi.fn().mockResolvedValue({kind: 'selected', handle: 'opaque', declaredSize: '120', mediaType: 'video/mp4'});
    TestBed.overrideProvider(TRUSTED_OPAQUE_HANDLE_PICKER, {useValue: {pickAttachment}});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const page = fixture.componentInstance;
    await page.pickChannelIcon();
    expect(page.createChannelOptions().icon).toBeNull();
    expect(page.createChannelError()).toContain('Choose a supported image no larger than');
    const previewDataUrl = 'data:image/webp;base64,aWNvbg==';
    pickAttachment.mockResolvedValue({kind: 'selected', handle: 'opaque', declaredSize: '120', mediaType: 'image/webp', displayName: 'icon.webp', previewDataUrl});
    await page.pickChannelIcon();
    page.changeChannelOptions({nsfw: true, anonymous: true, callingEnabled: false});
    expect(page.createChannelOptions().icon?.displayName).toBe('icon.webp');
    expect(page.createChannelOptions().icon?.previewDataUrl).toBe(previewDataUrl);
    page.changeChannelOptions({icon: null});
    expect(page.createChannelOptions().icon).toBeNull();
    await page.pickChannelIcon();
    page.onCreateChannelDialogStateChanged('closed');
    expect(page.createChannelOptions()).toEqual({nsfw: false, anonymous: false, callingEnabled: true, icon: null});
    expect(page.createChannelError()).toBe('');
  });

  it('warns before automatic NSFW selection and does not fetch or mount content until confirmation', async () => {
    central.row.nsfw = true;
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    await vi.waitFor(async()=>{await fixture.whenStable();expect(document.body.textContent).toContain('Sensitive content ahead');});
    const page = fixture.componentInstance;
    expect(page.boards.selectedChannel()).toBeNull();
    expect(fixture.nativeElement.querySelector('channel-display')).toBeNull();
    expect(central.history).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Sensitive content ahead');
    findButton(document.body, 'Go back').click();
    await fixture.whenStable();
    expect(page.boards.nsfwWarningChannel()).toBeNull();
    await page.boards.refreshChannels();
    expect(page.boards.nsfwWarningChannel()).toBeNull();
    page.selectChannel(page.boards.boardChannels()[0]);
    await fixture.whenStable();
    findButton(document.body, 'Enter channel').click();
    await fixture.whenStable();
    expect(page.boards.selectedChannel()?.channelID).toBe(boardId);
    expect(central.history).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('channel-display')).not.toBeNull();
  });

  it('saves popup exemptions only on entry, keeps the gate on save failure, and restores them on reentry', async () => {
    central.row.nsfw = true;
    const api = {sessionToken: () => 'account', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({disableAll: false, channelIDs: []}), put: vi.fn().mockResolvedValue({})};
    TestBed.overrideProvider(ApiService, {useValue: api});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    await vi.waitFor(async()=>{await fixture.whenStable();expect(document.body.textContent).toContain('Sensitive content ahead');});
    const page = fixture.componentInstance;
    document.querySelector<HTMLElement>('#nsfw-disable-channel')!.click();
    // Background metadata can replace the channel object while the dialog is open.
    await page.boards.refreshChannels(true);
    await fixture.whenStable();
    expect(page.warningChoices().disableChannel).toBe(true);
    findButton(document.body, 'Go back').click();
    await fixture.whenStable();
    expect(api.put).not.toHaveBeenCalled();
    page.selectChannel(page.boards.boardChannels()[0]);
    await fixture.whenStable();
    expect(page.warningChoices().disableChannel).toBe(false);
    document.querySelector<HTMLElement>('#nsfw-disable-channel')!.click();
    api.put.mockRejectedValueOnce(new Error('disk full'));
    await page.enterNsfwChannel();
    await fixture.whenStable();
    expect(page.boards.selectedChannel()).toBeNull();
    expect(document.body.textContent).toContain('Could not save content warning settings');
    await page.enterNsfwChannel();
    await fixture.whenStable();
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/nsfw-warnings', {disableAll: false, channelIDs: [boardId]});
    expect(page.boards.selectedChannel()?.channelID).toBe(boardId);
    await page.boards.initialize();
    expect(page.boards.nsfwWarningChannel()).toBeNull();
    expect(page.boards.selectedChannel()?.channelID).toBe(boardId);
  });

  it('keeps the previous channel on cancellation and warns again after leaving an NSFW channel', async () => {
    const sensitiveID = 'scope_'+'g'.repeat(51)+'a';
    central.list.mockResolvedValue({hasMore:false,channels:[central.row,
      {...central.row,scopeId:sensitiveID,name:'Sensitive',position:1,nsfw:true}]});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const page = fixture.componentInstance;
    const [safe, sensitive] = page.boards.boardChannels();
    await TestBed.inject(Router).navigate([], {queryParams: {selectedChannelID: sensitiveID, tab: 'media'}});
    await fixture.whenStable();
    expect(page.boards.nsfwWarningChannel()?.channelID).toBe(sensitiveID);
    expect(page.boards.selectedChannel()?.channelID).toBe(safe.channelID);
    page.cancelNsfwChannel();
    expect(page.boards.selectedChannel()?.channelID).toBe(safe.channelID);
    page.selectChannel(sensitive);
    page.enterNsfwChannel();
    await fixture.whenStable();
    expect(page.boards.selectedChannel()?.channelID).toBe(sensitiveID);
    page.selectChannel(safe);
    page.selectChannel(sensitive);
    expect(page.boards.nsfwWarningChannel()?.channelID).toBe(sensitiveID);
    expect(page.boards.selectedChannel()?.channelID).toBe(safe.channelID);
  });

  it('creates a message board through the central host command contract', async () => {
    Object.assign(central.host.channel,{capabilities:async()=>({permissions:8209,communityRevision:1})});
    const create=vi.fn(async()=>({scopeId:boardId}));
    Object.assign(central.host.channel,{create});

    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    fixture.componentInstance.openCreateChannelDialog();
    fixture.componentInstance.createChannelForm.setValue({name: 'Updates', description: 'Community news'});
    await fixture.componentInstance.createChannel();
    await fixture.whenStable();

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      parentScopeId:communityId,name:'Updates',description:'Community news',nsfw:false,private:false
    }));
  });

  it('uses the central host post, reply, edit, and delete commands', async () => {
    const edit=vi.fn(),remove=vi.fn();
    Object.assign(central.host.message,{edit,remove});
    central.history.mockResolvedValue({messages:[boardMessage],localThrough:'1',nextBefore:null});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const boards = fixture.componentInstance.boards;

    await expect(boards.sendMessage('A new post')).resolves.toBe(true);
    await expect(boards.sendMessage('A reply', RICH_POST_ID)).resolves.toBe(true);
    await expect(boards.editMessage(RICH_POST_ID, 'Edited post')).resolves.toBe(true);
    await expect(boards.deleteMessage(RICH_POST_ID)).resolves.toBe(true);

    expect(central.send).toHaveBeenLastCalledWith(expect.objectContaining({scopeId:boardId,text:'A reply',replyTo:RICH_POST_ID}));
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({scopeId:boardId,operationId:RICH_POST_ID,objectRevision:1,text:'Edited post'}));
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({scopeId:boardId,operationId:RICH_POST_ID,objectRevision:1}));
  });
});

function findButton(root: HTMLElement, copy: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(copy) || item.getAttribute('aria-label') === copy,
  );
  if (button === undefined) throw new Error(`Missing button: ${copy}`);
  return button;
}
