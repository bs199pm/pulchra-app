import {CommunityCapabilitiesClient} from '@core/services/community-capabilities-client';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {CommunityRules, CommunityRulesService} from '@core/services/community-rules.service';
import {CommunityDownloads} from '@core/services/community-downloads';
import {CommunityInvitePolicyClient} from '@core/services/community-invite-policy-client';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import axe from 'axe-core';
import {afterEach, vi} from 'vitest';
import {Subject} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {CommandOutcome, CommandRequest, QueryRequest, QueryResult, ResourceId, SafeLabel} from '@core/interfaces/app-api';
import type {PostId, ProfileId} from '@core/interfaces/app-api-0.5';
import type {
  CancelRequest as V05CancelRequest,
  CancellationOutcome as V05CancellationOutcome,
  ChannelGroupId,
  ChannelId as V05ChannelId,
  CommandOutcome as V05CommandOutcome,
  CommandRequest as V05CommandRequest,
  EventBatch as V05EventBatch,
  HandshakeRequest as V05HandshakeRequest,
  PulchraV05AppClient,
  QueryRequest as V05QueryRequest,
  QueryResult as V05QueryResult,
  SubscribeRequest as V05SubscribeRequest,
} from '@core/interfaces/app-api-0.5';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import {FixturePresentationClient} from '@core/services/fixture-client';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {synthetic} from '@core/services/synthetic';
import {PULCHRA_V05_APP_CLIENT, SdkMessageBoardClient, V05_EXACT_HANDSHAKE} from '@core/testing/sdk-message-board-client';
import {MessageBoards} from '@pages/message-boards/message-boards.component';
import {ChannelNotificationPreferencesService} from '@core/services/channel-notification-preferences.service';
import {OverlayHostComponent} from '@shared/overlay/overlay-host';
import {CdkVirtualScrollViewport} from '@angular/cdk/scrolling';

const CHANNEL_ID = synthetic<ResourceId>('resource_message-board-channel');
const V05_GROUP_ID = `channel_group05_${'4'.repeat(64)}` as ChannelGroupId;
const V05_CHANNEL_ID = `channel05_${'5'.repeat(64)}` as V05ChannelId;
const RICH_CHANNEL_ID = V05_CHANNEL_ID;
const RICH_PROFILE_ID = `profile05_${'6'.repeat(64)}` as ProfileId;
const RICH_POST_ID = `post05_${'7'.repeat(64)}` as PostId;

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
  let current: MessageBoardV05Client;
  const rules = signal<CommunityRules | null>(null);

  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => {
    rules.set(null);
    presentation = new MessageBoardPresentationClient();
    current = new MessageBoardV05Client();
    current.channelName = 'announcements';
    current.manage = false;
    TestBed.configureTestingModule({
      providers: [
        {provide: CommunityCapabilitiesClient, useValue: {read: async () => ({kind: 'capabilities', effective_permissions: '1099503239167'})}},
        {provide: CommunityAdminClient, useValue: {roles: async () => ({kind: 'roles', rows: [], delegable_permissions: '511'})}},
        {provide: CommunityDownloads, useValue: {rows: () => [], unavailable: () => false}},
      {provide: CommunityRulesService, useValue: {blocked: () => false, rules}},
        {provide:CommunityInvitePolicyClient,useValue:{request:async()=>({kind:'invite_policy',value:{enabled:true,allow_approval_required:true,allow_automatic:false,maximum_duration_ms:null,maximum_uses:null,default_duration_ms:86400000,default_uses:1,allow_no_expiry:true,allow_unlimited_uses:true},policy_revision:'1',can_manage:true,public:false})}},
        {provide: ChannelNotificationPreferencesService, useValue: {
          ready: signal(true), saving: signal(false), error: signal(''), mutedUntil: () => undefined,
          load: vi.fn().mockResolvedValue(true), setCommunityMute: vi.fn().mockResolvedValue(true),
        }},
        provideRouter([]),
        {provide: PULCHRA_APP_CLIENT, useValue: presentation},
        {provide: PULCHRA_V05_APP_CLIENT, useValue: current},
        {
          provide: SDK_REQUEST,
          useValue: async (command: string) => {
            if (command !== 'channel.anonymousBoard') throw new Error(`Unexpected native command: ${command}`);
            return ({contract: 'anonymous-board/1', value: {
              enabled: false, keys_ready: false, route_ready: false, can_post: false, small_community: false,
              readiness: 'disabled', posts: [],
            }});
          },
        },
        {
          provide: PrototypeCoordinator,
          useValue: {
            activeCommunity: signal({community_id: 'test', community_name: 'Pulchras Corner', active: true}).asReadonly(),
            profile: signal({
              state: 'ready',
              community_name: 'Pulchras Corner',
              default_channel_id: `resource_${'a'.repeat(64)}`,
              identity_id: 'identity_current-user',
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
    expect(current.queries.some(request => request.query.kind === 'channels')).toBe(true);
    expect(presentation.channelQueries).toEqual([]);
    expect(presentation.feedQueries).toEqual([]);
    expect(root.querySelector('message-text-editor')).not.toBeNull();
    expect(presentation.commands).toEqual([]);
  });

  it('uses the shared conversation skeleton until the channel catalog arrives', async () => {
    const query = current.query.bind(current);
    let release!: () => void;
    const pending = new Promise<void>(resolve => release = resolve);
    vi.spyOn(current, 'query').mockImplementation(async request => {
      if (request.query.kind === 'channels') await pending;
      return query(request);
    });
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

  it('shows a quiet loading placeholder without mounting a named composer before posting mode is known', async () => {
    let complete!: (value: unknown) => void;
    TestBed.overrideProvider(SDK_REQUEST, {useValue: (command: string) => {
      if (command !== 'channel.anonymousBoard') return Promise.reject(new Error(`Unexpected native command: ${command}`));
      return new Promise<unknown>(resolve => { complete = resolve; });
    }});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('.channel-opening')).not.toBeNull());
    expect(root.querySelector('.channel-opening')?.getAttribute('aria-label')).toBe('Loading messages');
    expect(root.textContent).not.toContain('Checking channel posting mode');
    expect(root.querySelector('channel-messages-tab')).toBeNull();
    expect(root.querySelector('message-text-editor')).toBeNull();
    expect((await axe.run(root)).violations).toEqual([]);
    complete(({contract: 'anonymous-board/1', value: {
      enabled: false, keys_ready: false, route_ready: false, can_post: false, small_community: false, readiness: 'disabled', posts: [],
    }}));
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('.channel-opening')).toBeNull();
      expect(root.querySelector('channel-messages-tab')).not.toBeNull();
    });
    fixture.destroy();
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
    expect(current.queries.filter(request => request.query.kind === 'channels')).toHaveLength(1);
    expect(presentation.channelQueries).toEqual([]);
    expect(presentation.feedQueries).toEqual([]);
  });

  it('shows the conversation skeleton when a channel refresh fails', async () => {
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('announcements');

    current.failChannelQueries = true;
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
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});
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

    const originalQuery = rich.query.bind(rich);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(rich, 'query').mockImplementation(async request => {
      if (request.query.kind === 'channels') await pending;
      return originalQuery(request);
    });
    const originalCommand = rich.command.bind(rich);
    const command = vi.spyOn(rich, 'command').mockImplementation(async request => {
      if (outcome === 'rejected' && request.command.kind === 'create_post') throw new Error('Permission revoked');
      return originalCommand(request);
    });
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
        expect(command.mock.calls.filter(([request]) => request.command.kind === 'create_post')).toHaveLength(1);
        expect(editor.textContent).toBe(outcome === 'committed' ? '' : 'Send with keyboard focus');
      });
    } finally { release(); await Promise.all([first, second]); }
    await fixture.whenStable();
    expect(root.querySelector('send-message [aria-label="Send message"]')).toBe(send);
    fixture.destroy();
  });

  it.each(['allowed', 'revoked', 'failed'] as const)('keeps the draft and emoji picker stable during a permission refresh: %s', async outcome => {
    // jsdom does not implement the element scrollTo used by the emoji viewport.
    vi.spyOn(CdkVirtualScrollViewport.prototype, 'scrollToIndex').mockImplementation(() => {});
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});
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

    const originalQuery = rich.query.bind(rich);
    const response = await originalQuery({query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}});
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(rich, 'query').mockImplementation(async request => {
      if (request.query.kind !== 'channels') return originalQuery(request);
      await pending;
      if (outcome === 'failed') throw new Error('Permission refresh unavailable');
      if (outcome === 'revoked' && response.kind === 'channels') {
        return {...response, args: {value: {...response.args.value,
          rows: response.args.value.rows.map(row => ({...row, permissions: 1})),
        }}};
      }
      return response;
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
    expect(rich.commands.some(request => request.command.kind === 'create_post')).toBe(false);
    fixture.destroy();
    overlays.destroy();
  });

  it('renders verified app-api 0.5 profiles and messages when the rich adapter is available', async () => {
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});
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
    expect(fixture.componentInstance.boards.messages()[0]?.userID).toBe(RICH_PROFILE_ID);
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
    expect(
      root.querySelector('channel-users-tab [data-slot="input-group-control"]'),
    ).not.toBeNull();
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
  });

  it('renders and creates permission-controlled shared channel groups through app-api 0.5', async () => {
    const successor = new MessageBoardV05Client();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: successor});

    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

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

    const command = successor.commands.at(-1)?.command;
    expect(command?.kind).toBe('create_channel_group');
    if (command?.kind !== 'create_channel_group') throw new Error('Missing group command');
    expect(command.args.name).toBe('Operations');
    expect(command.args.description).toBe('Shared operations boards');
    expect(command.args.channel_group_id).toMatch(/^channel_group05_[0-9a-f]{64}$/);
    expect(fixture.nativeElement.textContent).toContain('Operations');
  });

  it('restores a linked message from the URL and highlights it in the messages tab', async () => {
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});
    Object.assign(TestBed.inject(UiCoordinator), {unlocked: signal(true)});
    const prototype = TestBed.inject(PrototypeCoordinator);
    Object.assign(prototype, {profile: signal({...prototype.profile(), device_id: 'device_current', network_id: 'network_current'})});
    const router = TestBed.inject(Router);
    await router.navigate([], {
      queryParams: {
        selectedChannelID: RICH_CHANNEL_ID,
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

    expect(fixture.componentInstance.boards.selectedChannel()?.channelID).toBe(RICH_CHANNEL_ID);
    expect(fixture.componentInstance.channelTab()).toBe('messages');
    expect(fixture.componentInstance.selectedMessageID()).toBe(RICH_POST_ID);
    expect(root.querySelector('.message-container.jump-highlighted')?.textContent).toContain(
      'Welcome to Pulchra',
    );
  });

  it('persists PM channel-view selections in the URL', async () => {
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();

    findButton(fixture.nativeElement as HTMLElement, 'Channel Media').click();
    await fixture.whenStable();

    expect(fixture.componentInstance.channelTab()).toBe('media');
    expect(router.url).toContain('tab=media');
  });

  it('returns pinned-message selections to the highlighted channel message URL', async () => {
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});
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
    let callingEnabled = false;
    TestBed.configureTestingModule({providers: [{provide: SdkMessageBoardClient, useValue: {
      channelSidebar: async (ids: string[]) => ids.map(channel_id => ({channel_id, unread_count: '0', icon_presentation: null, calling_enabled: callingEnabled,
        icon: null, icon_still: null, nsfw_message: '', mention_color: null, revision: '1'})),
    }}]});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const page = fixture.componentInstance;
    const voiceTab = () => fixture.nativeElement.querySelector('[role="tab"][aria-label="Voice Chat"]');
    expect(page.boards.selectedChannel()?.callingEnabled).toBe(false);
    expect(voiceTab()).toBeNull();
    callingEnabled = true;
    await page.boards.refreshChannels(); await fixture.whenStable();
    expect(voiceTab()).not.toBeNull();
    voiceTab()!.click(); await fixture.whenStable();
    expect(page.channelTab()).toBe('vc');
    callingEnabled = false;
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
    expect(page.createChannelError()).toContain('Choose a PNG, JPG, GIF or WebP');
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
    const successor = new MessageBoardV05Client();
    successor.nsfw = true;
    const query = vi.spyOn(successor, 'query');
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: successor});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const page = fixture.componentInstance;
    expect(page.boards.selectedChannel()).toBeNull();
    expect(fixture.nativeElement.querySelector('channel-display')).toBeNull();
    expect(query.mock.calls.some(([request]) => request.query.kind === 'posts')).toBe(false);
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
    expect(page.boards.selectedChannel()?.channelID).toBe(V05_CHANNEL_ID);
    expect(query.mock.calls.some(([request]) => request.query.kind === 'posts')).toBe(true);
    expect(fixture.nativeElement.querySelector('channel-display')).not.toBeNull();
  });

  it('saves popup exemptions only on entry, keeps the gate on save failure, and restores them on reentry', async () => {
    current.nsfw = true;
    const api = {sessionToken: () => 'account', sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({disableAll: false, channelIDs: []}), put: vi.fn().mockResolvedValue({})};
    TestBed.overrideProvider(ApiService, {useValue: api});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const page = fixture.componentInstance;
    document.querySelector<HTMLElement>('#nsfw-disable-channel')!.click();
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
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/nsfw-warnings', {disableAll: false, channelIDs: [V05_CHANNEL_ID]});
    expect(page.boards.selectedChannel()?.channelID).toBe(V05_CHANNEL_ID);
    await page.boards.initialize();
    expect(page.boards.nsfwWarningChannel()).toBeNull();
    expect(page.boards.selectedChannel()?.channelID).toBe(V05_CHANNEL_ID);
  });

  it('keeps the previous channel on cancellation and warns again after leaving an NSFW channel', async () => {
    const successor = new MessageBoardV05Client();
    const original = successor.query.bind(successor);
    const sensitiveID = `channel05_${'6'.repeat(64)}`;
    vi.spyOn(successor, 'query').mockImplementation(async request => {
      const result = await original(request);
      if (result.kind === 'channels') return {...result, args: {value: {...result.args.value, rows: [
        ...result.args.value.rows, {...result.args.value.rows[0], channel_id: sensitiveID as never, name: 'Sensitive', nsfw: true},
      ]}}};
      return result;
    });
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: successor});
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

  it('creates a message board through the app-api 0.5 command contract', async () => {
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});

    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    fixture.componentInstance.openCreateChannelDialog();
    fixture.componentInstance.createChannelForm.setValue({name: 'Updates', description: 'Community news'});
    await fixture.componentInstance.createChannel();
    await fixture.whenStable();

    expect(rich.commands.at(-1)?.command).toEqual({
      kind: 'create_channel',
      args: expect.objectContaining({
        operation_id: expect.stringMatching(/^op05_[0-9a-f]{64}$/),
        channel_id: expect.stringMatching(/^channel05_[0-9a-f]{64}$/),
        name: 'Updates', description: 'Community news', nsfw: false, minimum_role: 'member',
      }),
    });
  });

  it('uses the app-api 0.5 post, reply, edit, and delete commands', async () => {
    const rich = richMessageBoardClient();
    TestBed.overrideProvider(PULCHRA_V05_APP_CLIENT, {useValue: rich});

    Object.assign(TestBed.inject(PrototypeCoordinator), {profile: signal({state: 'ready', identity_id: '6'.repeat(64)})});
    const fixture = TestBed.createComponent(MessageBoards);
    await fixture.whenStable();
    const boards = fixture.componentInstance.boards;

    await expect(boards.sendMessage('A new post')).resolves.toBe(true);
    await expect(boards.sendMessage('A reply', RICH_POST_ID)).resolves.toBe(true);
    await expect(boards.editMessage(RICH_POST_ID, 'Edited post')).resolves.toBe(true);
    await expect(boards.deleteMessage(RICH_POST_ID)).resolves.toBe(true);

    expect(rich.commands.slice(-4).map((request) => request.command)).toEqual([
      {kind: 'create_post', args: expect.objectContaining({channel_id: RICH_CHANNEL_ID, body: 'A new post', reply_to_post_id: null, attachments: []})},
      {kind: 'create_post', args: expect.objectContaining({channel_id: RICH_CHANNEL_ID, body: 'A reply', reply_to_post_id: RICH_POST_ID})},
      {kind: 'edit_post', args: expect.objectContaining({post_id: RICH_POST_ID, body: 'Edited post', expected_revision: '1'})},
      {kind: 'delete_post', args: expect.objectContaining({post_id: RICH_POST_ID, expected_revision: '1'})},
    ]);
  });
});

function richMessageBoardClient(): MessageBoardV05Client {
  const client = new MessageBoardV05Client();
  client.channelName = 'general';
  client.rich = true;
  return client;
}

function findButton(root: HTMLElement, copy: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(copy) || item.getAttribute('aria-label') === copy,
  );
  if (button === undefined) throw new Error(`Missing button: ${copy}`);
  return button;
}

class MessageBoardV05Client implements PulchraV05AppClient {
  nsfw = false;
  manage = true;
  rich = false;
  channelName = 'roadmap';
  failChannelQueries = false;
  readonly queries: V05QueryRequest[] = [];
  readonly commands: V05CommandRequest[] = [];
  private readonly groups = [{
    channel_group_id: V05_GROUP_ID,
    community_id: `community05_${'3'.repeat(64)}` as never,
    name: 'Planning',
    description: 'Shared planning boards',
    position: '0' as never,
    revision: '1' as never,
  }];

  async handshake(request: V05HandshakeRequest) {
    return {
      binding: request,
      core_instance_id: `core05_${'1'.repeat(64)}` as never,
      core_build_id: 'test-v05',
      platform_capabilities: this.manage ? ['read_messaging', 'create_post', 'manage_channel'] as const : ['read_messaging', 'create_post'] as const,
      state_revision: '1' as never,
    };
  }

  async command(request: V05CommandRequest): Promise<V05CommandOutcome> {
    this.commands.push(request);
    if (request.command.kind === 'create_channel_group') {
      this.groups.push({
        channel_group_id: request.command.args.channel_group_id,
        community_id: `community05_${'3'.repeat(64)}` as never,
        name: request.command.args.name,
        description: request.command.args.description,
        position: String(this.groups.length) as never,
        revision: '1' as never,
      });
      return {
        kind: 'committed',
        args: {receipt: {
          operation_id: request.command.args.operation_id,
          revision: '2' as never,
          entity: {kind: 'channel_group', args: {channel_group_id: request.command.args.channel_group_id}},
          exact_replay: false,
        }},
      };
    }
    const command = request.command;
    if (command.kind === 'create_channel' || command.kind === 'create_post' || command.kind === 'edit_post' || command.kind === 'delete_post') {
      return {kind: 'committed', args: {receipt: {
        operation_id: command.args.operation_id, revision: '2' as never, exact_replay: false,
        entity: command.kind === 'create_channel'
          ? {kind: 'channel', args: {channel_id: command.args.channel_id}}
          : {kind: 'post', args: {post_id: command.args.post_id}},
      }}};
    }
    throw new Error(`Unexpected v0.5 command: ${request.command.kind}`);
  }

  async query(request: V05QueryRequest): Promise<V05QueryResult> {
    this.queries.push(request);
    switch (request.query.kind) {
      case 'channel_groups':
        return {kind: 'channel_groups', args: {value: {
          rows: this.groups,
          next_cursor: null,
          revision: '1' as never,
        }}};
      case 'channels':
        if (this.failChannelQueries) throw new Error('channel query unavailable');
        return {kind: 'channels', args: {value: {
          rows: [{
            channel_id: V05_CHANNEL_ID,
            internal: false,
            community_id: `community05_${'3'.repeat(64)}` as never,
            channel_group_id: V05_GROUP_ID,
            name: this.channelName,
            description: 'Roadmap discussion',
            nsfw: this.nsfw,
            position: '0' as never,
            minimum_role: 'member',
            revision: '1' as never,
            permissions: this.manage ? 511 : 7,
          }],
          next_cursor: null,
          revision: '1' as never,
        }}};
      case 'posts':
        return {kind: 'posts', args: {value: {rows: this.rich ? [{
          post_id: RICH_POST_ID, channel_id: RICH_CHANNEL_ID, author_profile_id: RICH_PROFILE_ID,
          reply_to_post_id: null, body: 'Welcome to Pulchra', content_warning: null, attachments: [],
          revision: '1' as never, created_at_ms: '1000' as never, updated_at_ms: '1000' as never,
        }] : [], next_cursor: null, revision: '1' as never}}};
      case 'channel_members':
        return {kind: 'channel_members', args: {value: {rows: [], next_cursor: null, revision: '1' as never}}};
      case 'reactions':
        return {kind: 'reactions', args: {value: {rows: [], next_cursor: null, revision: '1' as never}}};
      case 'pins':
        return {kind: 'pins', args: {value: {rows: [], next_cursor: null, revision: '1' as never}}};
      case 'unread_state':
        return {kind: 'unread_state', args: {value: {
          channel_id: request.query.args.channel_id,
          last_read_post_id: null,
          unread_count: '0' as never,
          mention_count: '0' as never,
          revision: '1' as never,
        }}};
      case 'api_info':
        return {kind: 'api_info', args: {value: await this.handshake(V05_EXACT_HANDSHAKE)}};
      case 'media_presentation':
        throw new Error('No media in the v0.5 organization fixture');
    }
  }

  async events(_request: V05SubscribeRequest): Promise<V05EventBatch> {
    return {events: []};
  }

  async cancel(_request: V05CancelRequest): Promise<V05CancellationOutcome> {
    return 'not_found';
  }
}
