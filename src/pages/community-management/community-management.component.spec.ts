import {CommunityOwnershipService} from '@core/services/community-ownership.service';
import {LoginService} from '@core/services/login.service';
import {Subject} from 'rxjs';
import {NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {CommunityDownloads} from '@core/services/community-downloads';
import {SdkMessageBoardClient} from '@core/testing/sdk-message-board-client';
import {AppNotificationService} from '@core/services/app-notification.service';
import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';

import {CommunityAdminClient} from '@core/services/community-admin-client';
import type {CommunityAccessOperation, CommunityAccessResult, CommunityMemberPage, CommunityMemberResult} from '@core/interfaces/community-admin-api';
import {CommunityJoinRequestsClient} from '@core/services/community-join-requests-client';
import {HlmSidebarService} from '@spartan-ng/helm/sidebar';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {ActiveStories} from '@core/services/posts/active-stories';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {CommunityAccessEvents} from '@core/services/community-access-events';
import {CommunityInvitePolicyClient} from '@core/services/community-invite-policy-client';
import {CommunityDiscoveryClient} from '@core/services/community-discovery-client';
import {CommunityCapabilitiesClient, ManagementCapabilities} from '@core/services/community-capabilities-client';
import {ADMIN_HOST} from '@core/services/community-admin-client';
import {CommunityAuditClient} from '@core/services/community-audit-client';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {ApplicationRef, Component, signal} from '@angular/core';
import {chooseSelect} from './management-controls.testing';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {PROTOTYPE_CLIENT, CommunityInviteSummary, CommunitySummary, PrototypeProfileState} from '@core/interfaces/prototype-api';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityManagementComponent} from './community-management.component';
import {CommunityManagementContext} from './community-management-context';
import {COMMUNITY_MANAGEMENT_ROUTES} from './community-management.routes';
@Component({template: 'Community hub'})
class Hub {}
const summary = (): CommunitySummary => ({community_id: 'alpha', community_name: 'Garden Club', description: 'For gardeners',
  created_at_unix_ms: 1, has_avatar: false, has_banner: false, active: true, member_count: 12, admission_state: 'active' as const, unread_count: 0,
  visibility: 'private', branding_revision: '1', can_edit_branding: true});
const policy = {enabled:true,allow_approval_required:true,allow_automatic:false,maximum_duration_ms:null,maximum_uses:null,default_duration_ms:86400000,default_uses:1,allow_no_expiry:true,allow_unlimited_uses:true};
const invite = (): CommunityInviteSummary => ({invite_id: 'link-one', invite_uri: 'pulchra://invite/private-code', approval_mode: 'approval_required',
  policy: 'registration_limit', issued_at_unix_ms: Date.now(), expires_at_unix_ms: null, use_count: 2, use_limit: 3, revoked: false, route_scope: 'internet'});

describe('Community management workspace', () => {
  let catalog:Subject<readonly string[]|null>;
  const active = signal<CommunitySummary | null>(null);
  const unlocked = signal(true);
  const releaseUpdates = vi.fn();
  const boards = {communityPresenceCounts: () => [], watchManagementAccess: vi.fn(() => releaseUpdates), currentUser: () => null, userByID: () => null, ensureChannelCatalog: async () => {}, boardChannels: () => []};
  const capabilities={read:vi.fn<(...args:unknown[])=>Promise<ManagementCapabilities>>()};
  const client = {
    listCommunityInvites: vi.fn(async (_id: string) => [invite()]),
    createCommunityInvite: vi.fn(async (..._args: unknown[]) => [invite(), {...invite(), invite_id: 'link-two'}]),
    revokeCommunityInvite: vi.fn(async (..._args: unknown[]) => [{...invite(), revoked: true}]),
  };
  const ownership={status:vi.fn()};
  const prototype = {deleteCommunity:vi.fn(),branding: {errorState: signal<string | null>(null)}, refreshCommunityRealtime: vi.fn(async () => {}), communityRealtime:signal([]),automatic:signal(null),busy:signal(false),activeCommunity: active, error: signal<string | null>(null), profile: signal<PrototypeProfileState>({state: 'ready', identity_id: 'owner', device_id: 'device', network_id: 'network', disposable: false, community_name: 'Garden Club', default_channel_id: null, relay_configured: false, relay_setup: 'not_configured'}),
    saveCommunityBranding: vi.fn(async (_value: unknown) => true), pickCommunityImage: vi.fn(async () => ({kind: 'cancelled'}))};
  beforeEach(() => {
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    if(!globalThis.ResizeObserver)vi.stubGlobal('ResizeObserver',class{observe(){}unobserve(){}disconnect(){}});
    ownership.status.mockReset().mockResolvedValue({can_transfer:false});
    prototype.deleteCommunity.mockReset().mockResolvedValue(true);
    catalog=new Subject();
    vi.clearAllMocks(); active.set(summary()); unlocked.set(true);
    capabilities.read.mockReset().mockResolvedValue({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'1'});
    TestBed.configureTestingModule({providers: [
      {provide:NATIVE_CATALOG_CHANGES,useValue:catalog},
      {provide:LoginService,useValue:{account:signal('owner'),sessionActive:signal(true),authenticated:signal(true)}},
      {provide: CommunityDownloads, useValue: {rows: signal([]), unavailable: signal(false)}},
      {provide: SdkMessageBoardClient, useValue: {channelSettings: vi.fn().mockResolvedValue([])}},
      {provide: CommunityRulesService, useValue: {blocked: () => false}},
      provideRouter([{path: 'a/c/:communityId/community-management', component: CommunityManagementComponent, children: COMMUNITY_MANAGEMENT_ROUTES},
        {path: 'community-management', component: CommunityManagementComponent}, {path: 'community-hub', component: Hub}, {path: 'message-boards', component: Hub}]),
      {provide: PrototypeCoordinator, useValue: prototype}, {provide: UiCoordinator, useValue: {unlocked, unlockReceipt: signal(null)}},
      {provide: PROTOTYPE_CLIENT, useValue: client},
      {provide:CommunityCapabilitiesClient,useValue:capabilities},
      {provide:CommunityOwnershipService,useValue:ownership},
      {provide:MessageBoardService,useValue:boards},
      {provide:CommunityRoleCatalogService,useValue:{getRole:()=>undefined}},
      {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide:CommunityProfileService,useValue:{isBot: () => false, retain: () => () => {}, accountID: () => undefined}},
      {provide:UserService,useValue:{myUser: () => null, getUserByID: () => undefined, loadUserSummaries:vi.fn().mockResolvedValue(undefined)}},
      {provide:ActiveStories,useValue:{authorIDs:signal(new Set(['a'.repeat(64)])),viewedAuthors:signal(new Set()),enteringAuthors:signal(new Set())}},
      {provide:AccountPresenceService,useValue:{retain:()=>()=>{}}},
      {provide:PresenceService,useValue:{statusForUser: () => 'offline'}},
      {provide:BlockService,useValue:{isInteractionBlocked: () => false}},
      {provide:CommunityAuditClient,useValue:{read:vi.fn().mockResolvedValue({kind:'audit',rows:[],next_cursor:null,policy_revision:'1',coverage_limited:false,total_matches:0,actor_ids:[]})}},
      {provide:CommunityReportsClient,useValue:{request:vi.fn().mockResolvedValue({kind:'cases',rows:[],next_cursor:null,catalog_revision:'1'})}},
      {provide:CommunityJoinRequestsClient,useValue:{list:vi.fn().mockResolvedValue({rows:[],can_review:true}),review:vi.fn()}},
      {provide: CommunityInvitePolicyClient, useValue: {request: vi.fn().mockResolvedValue({kind:'invite_policy',value:policy,policy_revision:'1',can_manage:true,public:false})}},
      {provide: CommunityDiscoveryClient, useValue: {request: vi.fn().mockResolvedValue({kind:'error',code:'activation_required'})}},
    ]});
  });
  afterEach(() => vi.restoreAllMocks());
  const settle = async (h: RouterTestingHarness) => {
    // Native promise chains can schedule another render after the first stable
    // notification; let that work reach Angular before checking the routed DOM.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await h.fixture.whenStable();
  };

  it('hides deletion from a non-owner with management permissions',async()=>{
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');
    await settle(h);
    expect(h.routeNativeElement!.textContent).not.toContain('Delete community');
  });

  it('requires typed confirmation again after a failed delete and shows the error in place',async()=>{
    ownership.status.mockResolvedValue({can_transfer:true,owner_id:'owner'});
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');
    await settle(h);
    h.routeNativeElement!.querySelector<HTMLButtonElement>('.delete-community')!.click();await settle(h);
    const dialog=document.querySelector<HTMLElement>('[role="dialog"]')!;
    const input=dialog.querySelector('input')!;
    input.value='DELETE';input.dispatchEvent(new Event('input'));await settle(h);
    const button=dialog.querySelector<HTMLButtonElement>('[data-confirm-delete]')!;
    prototype.deleteCommunity.mockResolvedValueOnce(false);
    prototype.error.set('SERVER_HTTP_503');
    button.click();await settle(h);
    expect(dialog.isConnected).toBe(true);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('SERVER_HTTP_503');
    expect(button.disabled).toBe(true);
    expect(input.value).toBe('');
    prototype.error.set(null);
    dialog.querySelector<HTMLButtonElement>('[data-cancel-delete]')!.click();await settle(h);
  });

  it('requires typed confirmation, resets on cancel and returns the owner to the hub',async()=>{
    ownership.status.mockResolvedValue({can_transfer:true,owner_id:'owner'});
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');
    await settle(h);
    const open=async()=>{
      const action=h.routeNativeElement!.querySelector<HTMLButtonElement>('.delete-community');
      expect(action).toBeTruthy();
      action!.click();await settle(h);
      const dialog=document.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog.textContent).toContain('Garden Club');
      return dialog;
    };
    const type=async(dialog:HTMLElement,value:string)=>{
      const input=dialog.querySelector('input')!;
      input.value=value;input.dispatchEvent(new Event('input'));await settle(h);
    };
    const confirm=(dialog:HTMLElement)=>dialog.querySelector<HTMLButtonElement>('[data-confirm-delete]')!;
    const first=await open();
    expect(confirm(first).disabled).toBe(true);
    await type(first,'delete');
    expect(confirm(first).disabled).toBe(true);
    await type(first,'DELETE');
    first.querySelector<HTMLButtonElement>('[data-cancel-delete]')!.click();await settle(h);
    expect(prototype.deleteCommunity).not.toHaveBeenCalled();
    const second=await open();
    expect(confirm(second).disabled).toBe(true);
    await type(second,'DELETE');confirm(second).click();await settle(h);
    expect(prototype.deleteCommunity).toHaveBeenCalledExactlyOnceWith('alpha');
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('closes the confirmation when management loses ownership',async()=>{
    ownership.status.mockResolvedValue({can_transfer:true,owner_id:'owner'});
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');
    await settle(h);
    h.routeNativeElement!.querySelector<HTMLButtonElement>('.delete-community')!.click();
    await settle(h);
    expect(document.querySelector('[data-confirm-delete]')).not.toBeNull();
    ownership.status.mockResolvedValue({can_transfer:false});
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'2'});
    catalog.next(['alpha']);
    await vi.waitFor(()=>expect(h.routeNativeElement!.querySelector('.delete-community')).toBeNull());
    await settle(h);
    expect(h.routeNativeElement!.querySelector('.delete-community')).toBeNull();
    expect(document.querySelector('[data-confirm-delete]')).toBeNull();
    expect(prototype.deleteCommunity).not.toHaveBeenCalled();
  });

  it('opens invites for the retired storage URL and omits its sidebar link', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/storage');
    await settle(h);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/invites');
    expect(h.routeNativeElement!.querySelector('nav')?.textContent).not.toContain('Storage & Networking');
    expect(h.routeNativeElement!.querySelector('app-community-storage')).toBeNull();
  });

  it('groups permitted pages and collapses categories independently without navigating', async () => {
    capabilities.read.mockResolvedValue({kind:'capabilities', effective_permissions:((1n << 37n) - 1n).toString(), policy_revision:'1'});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/audit');
    await settle(h);
    const nav = h.routeNativeElement!.querySelector('#management-navigation')!;
    const buttons = Array.from(nav.querySelectorAll<HTMLButtonElement>('.channel-group-label'));
    expect(buttons.map(button => button.textContent?.trim())).toEqual(['Community', 'Administration', 'Activity']);
    for (const id of ['role-settings-menu', 'report-settings-menu']) {
      const toggle = nav.querySelector<HTMLButtonElement>(`button[aria-controls="${id}"]`)!;
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      const menu = nav.querySelector<HTMLElement>(`#${id}`)!;
      const link = menu.querySelector('a');
      expect(link).not.toBeNull();
      toggle.click();
      await settle(h);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(menu.dataset['state']).toBe('closed');
      expect(menu.inert).toBe(true);
      expect(menu.querySelector('a')).toBe(link);
      toggle.click();
      await settle(h);
      expect(menu.dataset['state']).toBe('open');
      expect(menu.inert).toBe(false);
      expect(menu.querySelector('a')).toBe(link);
    }
    expect(Array.from(nav.querySelectorAll('ul[aria-label="Administration"] > li > a'), a => a.textContent?.trim()))
      .toEqual(['User Management', 'Roles & Access', 'Reports & Punishments']);
    buttons[1].click();
    await settle(h);
    expect(buttons.map(button => button.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'true']);
    buttons[1].click();
    await settle(h);
    expect(buttons[1].getAttribute('aria-expanded')).toBe('true');
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/audit');
  });

  it('restores only the sidebar during a return visit and reconciles changed permissions', async () => {
    const path = '/a/c/alpha/community-management/audit';
    const h = await RouterTestingHarness.create(path);
    await settle(h);
    const nav = () => h.routeNativeElement!.querySelector('#management-navigation')!;
    const category = () => nav().querySelector<HTMLButtonElement>('.channel-group-label')!;
    const roles = () => nav().querySelector<HTMLButtonElement>('[aria-controls="role-settings-menu"]')!;
    category().click();
    roles().click();
    await settle(h);
    await h.navigateByUrl('/message-boards');
    let finish!: (value: ManagementCapabilities) => void;
    capabilities.read.mockImplementation(() => new Promise(resolve => finish = resolve));
    await h.navigateByUrl(path);
    await settle(h);
    expect(nav().textContent).toContain('Community History');
    expect(category().getAttribute('aria-expanded')).toBe('false');
    expect(roles().getAttribute('aria-expanded')).toBe('false');
    expect(h.routeNativeElement!.querySelector('app-community-audit')).toBeNull();
    const history = nav().querySelector('a[aria-current="page"]');
    finish({kind:'capabilities',effective_permissions:String(1n << 35n),policy_revision:'2'});
    await settle(h);
    expect(nav().textContent).not.toContain('Roles & Access');
    expect(nav().querySelector('a[aria-current="page"]')).toBe(history);
    expect(h.routeNativeElement!.querySelector('app-community-audit')).not.toBeNull();
  });

  it.each(['lock', 'access change'])('does not restore sidebar permissions after %s while away', async reason => {
    const path = '/a/c/alpha/community-management/audit';
    const h = await RouterTestingHarness.create(path);
    await settle(h);
    expect(h.routeNativeElement!.querySelector('#management-navigation a')).not.toBeNull();
    await h.navigateByUrl('/message-boards');
    if (reason === 'lock') {
      unlocked.set(false);
      await settle(h);
      unlocked.set(true);
    } else {
      TestBed.inject(CommunityAccessEvents).publish(prototype.profile(), 'unauthorized');
    }
    capabilities.read.mockImplementation(() => new Promise(() => {}));
    await h.navigateByUrl(path);
    await settle(h);
    expect(h.routeNativeElement!.querySelector('#management-navigation a')).toBeNull();
  });

  it('opens insights and displays native activity', async () => {
    TestBed.overrideProvider(ADMIN_HOST,{useValue:()=>({insights:{changes:async function*(){},read:vi.fn(async()=>({
      period_days:14,observed_at_ms:Date.now(),coverage_start_ms:null,membership_complete:false,
      total_members:12,weekly_active_members:0,active_members:0,participating_members:0,net_growth:0,joins:0,departures:0,
      total_ms:0,voice_ms:0,messages:0,reactions:0,activation:{eligible:0,converted:0,percent:null},retention:{eligible:0,converted:0,percent:null},
      days:Array.from({length:14},(_,i)=>({day_ms:i*86400000,active_members:null,participating_members:null,messages:null,reactions:null,total_ms:null,joins:0,departures:0})),
      channels:[],heatmap_ms:Array(168).fill(0)
    }))}})});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/insights'); await settle(h);
    const root = h.routeNativeElement!;
    const links = Array.from(root.querySelectorAll('nav a')).map(link => link.textContent?.trim());
    expect(links).not.toContain('Storage & Networking');
    expect(root.querySelector('[data-testid="total-members"]')?.textContent?.trim()).toBe('12');
    expect(root.querySelector('nav a[aria-current="page"]')?.textContent).toContain('Community Insights');
    expect(root.textContent).toContain('No activity has been recorded yet.');
    expect(root.textContent).not.toContain('Some older membership history is missing');
    expect(root.querySelector('[data-testid="active-members"]')?.textContent?.trim()).toBe('0');
    expect(root.textContent).not.toContain('New-member activation');
    expect(root.textContent).not.toContain('New-member retention');
  });

  it('does not expose insights to staff without storage-view permission', async () => {
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:String(1n << 35n),policy_revision:'1'});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/insights'); await settle(h);
    expect(h.routeNativeElement!.querySelector('nav')?.textContent).not.toContain('Community Insights');
    expect(h.routeNativeElement!.querySelector('nav')?.textContent).not.toContain('Records (debug)');
    expect(h.routeNativeElement!.querySelector('[data-testid="total-members"]')).toBeNull();
  });

  it('opens separate channel and category access pages from the collapsible roles submenu', async () => {
    const access = vi.fn(async (_id: string, op: CommunityAccessOperation): Promise<CommunityAccessResult> => {
      if (op.kind === 'list_scopes') return {kind: 'scopes', scope_kind: op.scope_kind,
        rows: [{id: 'a'.repeat(64), name: op.scope_kind === 'channel' ? 'General channel' : 'Social category', category_id: null}], next_cursor: null};
      return {kind: 'error', code: 'unavailable'};
    });
    TestBed.overrideProvider(CommunityAdminClient, {useValue: {access,
      roles: vi.fn().mockResolvedValue({kind: 'roles', rows: [], policy_revision: '1', governance_revision: '1', can_manage: true, highest_position: 10, delegable_permissions: '511'}),
      members: vi.fn().mockResolvedValue({kind: 'members', rows: [], next_cursor: null, total_matches: 0, policy_revision: '1', governance_revision: '1'})}});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/roles'); await settle(h);
    const root = h.routeNativeElement!;
    const toggle = root.querySelector<HTMLButtonElement>('[aria-controls="role-settings-menu"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(root.textContent).not.toContain('Channel & category access');
    const links = () => [...root.querySelectorAll<HTMLAnchorElement>('#role-settings-menu a')];
    expect(links().map(link => link.textContent?.trim())).toEqual(['Channel access', 'Category access']);
    links()[1].click(); await settle(h);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/roles/categories');
    expect(root.querySelector('app-community-access #access-list-heading')?.textContent).toBe('Categories');
    await expect.poll(() => root.querySelector('app-community-access table[hlmTable]')?.textContent).toContain('Social category');
    expect(access).toHaveBeenLastCalledWith('alpha', expect.objectContaining({kind: 'list_scopes', scope_kind: 'category'}));
    expect(root.querySelectorAll('nav a[aria-current="page"]')).toHaveLength(1);
    expect(links()[1].getAttribute('aria-current')).toBe('page');
    links()[0].click(); await settle(h);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/roles/channels');
    expect(root.querySelector('app-community-access #access-list-heading')?.textContent).toBe('Channels');
    expect(root.querySelector('app-community-access table[hlmTable]')?.textContent).toContain('General channel');
    expect(root.querySelector('app-community-access table[hlmTable]')?.textContent).not.toContain('Social category');
    expect(access).toHaveBeenLastCalledWith('alpha', expect.objectContaining({kind: 'list_scopes', scope_kind: 'channel'}));
    expect(links()[0].getAttribute('aria-current')).toBe('page');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    toggle.click(); await settle(h); expect(root.querySelector<HTMLElement>('#role-settings-menu')!.inert).toBe(true);
    await h.navigateByUrl('/a/c/alpha/community-management/roles'); await settle(h);
    await h.navigateByUrl('/a/c/alpha/community-management/roles/categories'); await settle(h);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('app-community-access #access-list-heading')?.textContent).toBe('Categories');
  });

  it.each(['channel', 'category'] as const)('edits %s access on its own route, protects drafts, and returns to its table', async kind => {
    const path = kind === 'channel' ? 'channels' : 'categories', label = kind === 'channel' ? 'Channel' : 'Category';
    const scopeId = kind === 'channel' ? 'scope_' + 'a'.repeat(52) : 'cg_' + 'a'.repeat(32);
    const role = 'c'.repeat(64);
    const access = vi.fn(async (_id: string, op: CommunityAccessOperation): Promise<CommunityAccessResult> => {
      if (op.kind === 'list_scopes') return {kind: 'scopes', scope_kind: kind, rows: [{id: scopeId, name: 'General', category_id: null}], next_cursor: null};
      if (op.kind === 'read_overwrites') return {kind: 'overwrites', scope: op.scope, scope_revision: '1', category: null, synced: false,
        rows: [], next_cursor: null, policy_revision: '1', governance_revision: '1', can_manage: true,
        highest_position: 10, delegable_permissions: '511', viewer_id: 'd'.repeat(64)};
      if (op.kind === 'set_overwrite') return {kind: 'saved', operation_id: op.operation_id, policy_revision: '2', exact_replay: false};
      return {kind: 'error', code: 'unavailable'};
    });
    TestBed.overrideProvider(CommunityAdminClient, {useValue: {access, members: vi.fn().mockResolvedValue({kind: 'members', rows: [], next_cursor: null}), roles: vi.fn().mockResolvedValue({kind: 'roles',
      rows: [{id: role, name: 'Helpers', position: 2, revision: '1'}]})}});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/roles/' + path); await settle(h);
    const root = h.routeNativeElement!, router = TestBed.inject(Router);
    expect(root.querySelector('#access-role')).toBeNull();
    root.querySelector<HTMLElement>('[aria-label="Edit access for General"]')!.click(); await settle(h);
    const editorUrl = `/a/c/alpha/community-management/roles/${path}/${scopeId}`;
    expect(router.url).toBe(editorUrl);
    expect(root.querySelector('app-community-access table[aria-labelledby="access-list-heading"]')).toBeNull();
    expect(root.querySelector('app-community-access h2')?.textContent).toBe('General access');
    expect(root.querySelector('#role-settings-menu a[aria-current="page"]')?.textContent).toContain(label + ' access');
    const editor = root.querySelector('app-community-access')!;
    expect(editor.querySelector('.access-page-header')?.parentElement).toBe(editor);
    editor.querySelector<HTMLButtonElement>('[aria-label="Add role or person"]')!.click(); await settle(h);
    const picker = document.querySelector<HTMLElement>('.access-rule-picker')!;
    [...picker.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Role')!.click(); await settle(h);
    picker.querySelector<HTMLButtonElement>('#access-role')!.click(); await settle(h);
    document.querySelector<HTMLElement>(`#access-role-picker [data-value="${role}"]`)!.click(); await settle(h);
    root.querySelector<HTMLButtonElement>('#override-1 button[aria-label="Block"]')!.click(); await settle(h);
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    expect(editor.querySelector('.access-header-actions')?.closest('header')).toBe(editor.querySelector('.access-page-header'));
    root.querySelector<HTMLElement>(`[aria-label="Back to ${kind} access"]`)!.click(); await settle(h);
    expect(confirm).toHaveBeenCalled(); expect(router.url).toBe(editorUrl);
    [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Save changes')!.click(); await settle(h);
    expect(access).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'set_overwrite', scope_id: scopeId, value: {allow: '0', deny: '2'}}));
    root.querySelector<HTMLElement>(`[aria-label="Back to ${kind} access"]`)!.click(); await settle(h);
    expect(router.url).toBe('/a/c/alpha/community-management/roles/' + path);
    expect(root.querySelector('app-community-access table')?.textContent).toContain('General');
    expect(root.querySelector('#access-role')).toBeNull();
    const member = 'pid_' + 'b'.repeat(51) + 'q';
    await h.navigateByUrl(editorUrl + '?member=' + member); await settle(h);
    expect(root.querySelector('app-community-access table[aria-labelledby="access-list-heading"]')).toBeNull();
    await vi.waitFor(() => expect(access).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'read_overwrites', scope: {kind, id: scopeId}, target: {kind: 'member', id: member}})));
  });

  it('opens Report Types from the reports submenu with an Add button and an Edit action per row', async () => {
    TestBed.overrideProvider(CommunityModerationClient, {useValue: {request: vi.fn().mockResolvedValue({
      kind: 'page', definition_kind: 'offence', rows: [{id: 'a'.repeat(64), version: '1', name: 'Spam', description: 'Unwanted messages', enabled: true,
        details: {kind: 'offence', targets: ['post'], default: null}}], next_cursor: null, catalog_revision: '1', policy_revision: '1',
    })}});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/reports/types'); await settle(h);
    const root = h.routeNativeElement!;
    expect(root.querySelector('app-community-moderation-definitions #definitions-heading')?.textContent).toBe('Report types');
    expect(root.querySelector('nav a[aria-current="page"]')?.textContent).toContain('Report Types');
    expect(root.querySelector('table[hlmTable] tbody')?.textContent).toContain('Spam');
    const add = [...root.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === 'Add report type');
    expect(add).toBeDefined();
    expect(root.querySelector('button[aria-label="Edit Spam"]')).not.toBeNull();
    add!.click(); await settle(h);
    expect(document.querySelector('hlm-dialog-content #definition-name')).not.toBeNull();
  });

  it('opens punishment configurations from the collapsible reports submenu', async () => {
    TestBed.overrideProvider(CommunityModerationClient, {useValue: {request: vi.fn().mockResolvedValue({
      kind: 'page', rows: [], next_cursor: null, catalog_revision: '1', can_manage: true,
    })}});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/reports'); await settle(h);
    const root = h.routeNativeElement!;
    const toggle = root.querySelector<HTMLButtonElement>('button[aria-controls="report-settings-menu"]');
    expect(toggle).not.toBeNull();
    expect(toggle!.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('app-community-reports a[href$="/definitions"]')).toBeNull();
    const link = root.querySelector<HTMLAnchorElement>('#report-settings-menu a')!;
    expect(link.textContent).toContain('Punishment configurations');
    link.click(); await settle(h);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/reports/definitions');
    expect(root.querySelector('app-community-moderation-definitions')).not.toBeNull();
    const configuration = root.querySelector('app-community-moderation-definitions')!;
    expect(configuration.querySelector('#definitions-heading')?.textContent).toBe('Default punishments');
    expect(configuration.querySelector('table[hlmTable]')).not.toBeNull();
    expect(configuration.querySelector('form')).toBeNull();
    expect([...configuration.querySelectorAll('button')].some(button => button.getAttribute('aria-label') === 'Add default punishment')).toBe(true);
    expect(configuration.textContent).not.toContain('Offences');
    expect(configuration.textContent).not.toContain('Reportable offences');
    expect(configuration.textContent).not.toContain('Create offence');
    expect(TestBed.inject(CommunityModerationClient).request).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'list', definition_kind: 'default'}));
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(root.querySelectorAll('nav a[aria-current="page"]')).toHaveLength(1);
    const results = await axe.run(root, {rules: {'color-contrast': {enabled: false}}});
    expect(results.violations.map(v => v.id)).toEqual([]);
    toggle!.click(); await settle(h);
    expect(toggle!.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector<HTMLElement>('#report-settings-menu')!.inert).toBe(true);
    await h.navigateByUrl('/a/c/alpha/community-management/reports'); await settle(h);
    await h.navigateByUrl('/a/c/alpha/community-management/reports/definitions'); await settle(h);
    expect(toggle!.getAttribute('aria-expanded')).toBe('true');
  });

  it('hides punishment configuration navigation from reviewers without configuration access', async () => {
    capabilities.read.mockResolvedValue({kind: 'capabilities', effective_permissions: (1n << 25n).toString(), policy_revision: '1'});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/reports'); await settle(h);
    expect(h.routeNativeElement!.querySelector('[aria-controls="report-settings-menu"]')).toBeNull();
    expect(h.routeNativeElement!.querySelector('a[href$="/definitions"]')).toBeNull();
    expect(h.routeNativeElement!.querySelector('a[href$="/types"]')).toBeNull();
  });

  it('requires offence-management access for Report Types and selects it for offence-only admins', async () => {
    TestBed.overrideProvider(CommunityModerationClient, {useValue: {request: vi.fn().mockResolvedValue({
      kind: 'page', definition_kind: 'offence', rows: [], next_cursor: null, catalog_revision: '1', policy_revision: '1',
    })}});
    capabilities.read.mockResolvedValue({kind: 'capabilities', effective_permissions: (1n << 27n).toString(), policy_revision: '1'});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/reports'); await settle(h);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/reports/types');
    expect(h.routeNativeElement!.querySelector('app-community-moderation-definitions #definitions-heading')?.textContent).toBe('Report types');
    expect(h.routeNativeElement!.querySelector('a[href$="/definitions"]')).toBeNull();
    capabilities.read.mockResolvedValue({kind: 'capabilities', effective_permissions: (1n << 33n).toString(), policy_revision: '2'});
    TestBed.inject(CommunityAccessEvents).publish(prototype.profile(), 'resync'); await settle(h);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/reports/definitions');
    expect(h.routeNativeElement!.querySelector('a[href$="/types"]')).toBeNull();
  });

  it('updates the member directory and open details from live resync events without refresh controls', async () => {
    let memberPage: CommunityMemberPage = {kind: 'members', rows: [
      {id: 'a'.repeat(64), display_name: 'Ada', state: 'active', assignments: [], can_assign_roles: false},
    ], next_cursor: null, total_matches: 1, policy_revision: '1', governance_revision: '1', highest_position: 1, delegable_permissions: '0'};
    const members = vi.fn<() => Promise<CommunityMemberResult>>(async () => memberPage);
    TestBed.overrideProvider(CommunityAdminClient, {useValue: {members, roles: vi.fn(async () => ({
      kind: 'roles', rows: [], policy_revision: '1', governance_revision: '1', can_manage: false, highest_position: 1, delegable_permissions: '0',
    }))}});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/members'); await settle(h);
    const root = h.routeNativeElement!;
    expect(root.querySelector('tbody .status-indicator')).toBeTruthy();
    expect(root.querySelector('tbody .story-ring, tbody [aria-label^="View story"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click(); await settle(h);
    expect(document.querySelector('[role="dialog"] .story-ring')).toBeNull();
    memberPage = {...memberPage, rows: [{...memberPage.rows[0], display_name: 'Ada Lovelace'},
      {...memberPage.rows[0], id: 'b'.repeat(64), display_name: 'Ben'}], total_matches: 2};
    const before = members.mock.calls.length;
    TestBed.inject(CommunityAccessEvents).publish(prototype.profile(), 'resync'); await settle(h);
    expect(members.mock.calls.length).toBeGreaterThan(before);
    expect(root.querySelector('tbody')?.textContent).toContain('Ada Lovelace');
    expect(root.querySelector('tbody')?.textContent).toContain('Ben');
    expect(document.querySelector('.member-detail-heading')?.textContent).toContain('Ada Lovelace');
    members.mockResolvedValueOnce({kind: 'error', code: 'unavailable'});
    TestBed.inject(CommunityAccessEvents).publish(prototype.profile(), 'resync'); await settle(h);
    expect(root.querySelector('app-community-members [role="alert"]')?.textContent).toContain('temporarily unavailable');
    expect([...root.querySelectorAll('app-community-members button')].some(button => /refresh/i.test(button.textContent ?? ''))).toBe(false);
    await vi.waitFor(() => {
      h.detectChanges();
      expect(root.querySelector('tbody')?.textContent).toContain('Ada Lovelace');
    }, {timeout: 4000});
    expect(root.querySelector('app-community-members [role="alert"]')).toBeNull();
    expect([...root.querySelectorAll('app-community-members button')].some(button => /refresh/i.test(button.textContent ?? ''))).toBe(false);
  });

  it('uses one invite editor for staff with invite permissions', async () => {
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:(1n << 15n).toString(),policy_revision:'1'});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    const root = h.routeNativeElement!;
    root.querySelector<HTMLButtonElement>('app-community-invite-policy button')!.click(); await settle(h);
    await vi.waitFor(async () => {
      await settle(h);
      const editors = document.querySelectorAll('hlm-dialog-content.policy-dialog');
      expect(editors).toHaveLength(1);
      expect(editors[0].querySelector('h2')?.textContent).toBe('Community invite settings');
      expect(editors[0].querySelector<HTMLFieldSetElement>('fieldset')?.disabled).toBe(false);
    });
    expect(root.textContent).not.toContain('Community invite policy');
    expect(root.textContent).not.toContain('Extended invite settings are not available');
  });

  it('shows User Management in the management sidebar and omits Bots', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    const root = h.routeNativeElement!;
    expect(root.querySelector('nav')?.textContent).toContain('User Management');
    expect(root.querySelector('nav a[href$="/integrations"]')).toBeNull();
    const sidebar = TestBed.inject(HlmSidebarService);
    expect(root.querySelectorAll('nav a[data-sidebar="menu-button"]')).toHaveLength(9);
    expect(root.querySelector('a[aria-current="page"]')?.hasAttribute('data-active')).toBe(true);
    const trigger = root.querySelector<HTMLButtonElement>('[data-sidebar="trigger"]')!;
    sidebar.setOpen(true);
    trigger.click(); await settle(h); expect(sidebar.open()).toBe(false);
    trigger.click(); await settle(h); expect(sidebar.open()).toBe(true);
  });

  it('pages all invite links with table controls and automatic updates', async () => {
    client.listCommunityInvites.mockResolvedValueOnce(Array.from({length:64},(_,i)=>({...invite(),invite_id:`link-${i.toString().padStart(3,'0')}`,revoked:i%2===0})));
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');await settle(h);const root=h.routeNativeElement!;
    await vi.waitFor(async()=>{await settle(h);expect(root.querySelectorAll('table[aria-labelledby="invite-links-heading"] tbody tr').length).toBe(25);});
    expect(root.textContent).not.toContain('Up to 64 links');
    const revoked=root.querySelector<HTMLButtonElement>('[aria-label="Copy invite link-000"]')!;expect(revoked.disabled).toBe(true);expect(root.textContent).toContain('2 / 3');
    root.querySelector<HTMLElement>('nav[aria-label="Invite link pages"]')!.querySelectorAll<HTMLButtonElement>('button')[1].click();await settle(h);
    expect(root.textContent).toMatch(/26\u2013\d+ of \d+/);expect(root.querySelector('[aria-label="Copy invite link-025"]')).not.toBeNull();
    const section = root.querySelector('[aria-labelledby="invite-links-heading"]')!;
    expect(section.querySelector('input[type="search"]')).not.toBeNull();
    expect(section.querySelector('thead hlm-select')).toBeNull();
    expect(Array.from(section.querySelectorAll('button')).some(button => button.textContent?.trim() === 'Refresh')).toBe(false);
    const rows = Array.from({length:64}, (_, i) => ({...invite(), invite_id:`link-${i.toString().padStart(3,'0')}`, use_count:3}));
    client.listCommunityInvites.mockResolvedValueOnce(rows);
    h.routeDebugElement!.injector.get(CommunityManagementContext).notifyResync();
    await settle(h);
    expect(root.textContent).toMatch(/26\u2013\d+ of \d+/);
    expect(root.textContent).toContain('3 / 3');
    expect(root.querySelectorAll('table[aria-labelledby="invite-links-heading"] tbody tr')).toHaveLength(25);
    expect(client.listCommunityInvites).toHaveBeenCalledTimes(2);
  });

  it('shows another creator and permits revocation without exposing their bearer link', async () => {
    client.listCommunityInvites.mockResolvedValueOnce([{...invite(),invite_uri:'',creator_identity:'a'.repeat(64),creator_name:'Other admin'}]);
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');await settle(h);
    const root=h.routeNativeElement!;
    await vi.waitFor(async()=>{await settle(h);expect(root.querySelector('tbody td:first-child')?.textContent).toContain('Other admin');});
    expect(root.querySelector('thead th')?.textContent?.trim()).toBe('Created by');
    const creator = root.querySelector('tbody td:first-child')!;
    expect(creator.querySelector('user-display pm-user-display')).not.toBeNull();
    expect(creator.querySelector('.pfp')).not.toBeNull();
    expect(creator.querySelector('.status-indicator')).toBeNull();
    expect(creator.textContent).not.toContain('link-one');
    expect(creator.textContent).not.toContain('Created by');
    expect(creator.querySelector('.hint')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Copy invite link-one"]')!.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Delete invite link-one"]')!.disabled).toBe(false);
  });
  it('searches and sorts all invite links and combines header filters without changing settings',async()=>{
    client.listCommunityInvites.mockResolvedValueOnce(Array.from({length:64},(_,i)=>({...invite(),invite_id:`link-${String(i).padStart(3,'0')}`,
      creator_name:i===63?'Ada':'Zulu',use_count:i,use_limit:null,approval_mode:i===63?'automatic':'approval_required'})));
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');await settle(h);const root=h.routeNativeElement!;
    const section=root.querySelector<HTMLElement>('section[aria-labelledby="invite-links-heading"]')!;
    expect(section.querySelector('#invite-links-heading')?.textContent).toBe('Invite links');
    section.querySelector<HTMLButtonElement>('button[aria-label="Sort Created by ascending"]')!.click();await settle(h);
    expect(section.querySelector('tbody tr')?.textContent).toContain('Ada');
    section.querySelector<HTMLButtonElement>('button[aria-label="Sort Joins ascending"]')!.click();await settle(h);
    expect(section.querySelector('tbody tr')?.textContent).toContain('0 / Unlimited');
    section.querySelector<HTMLButtonElement>('button[aria-label="Sort Joins descending"]')!.click();await settle(h);
    expect(section.querySelector('tbody tr')?.textContent).toContain('63 / Unlimited');
    const search=section.querySelector<HTMLInputElement>('#invite-search')!;
    search.value='ada disabled';search.dispatchEvent(new Event('input',{bubbles:true}));await settle(h);
    expect(section.querySelector('#invite-links-heading')?.textContent).toBe('Invite links');
    expect(section.querySelector('tbody tr')?.textContent).toContain('Ada');
    search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));await settle(h);
    section.querySelector<HTMLButtonElement>('button[aria-label="Filter Type"]')!.click();await TestBed.inject(ApplicationRef).whenStable();
    let popup=document.querySelector<HTMLElement>('hlm-popover-content')!;
    expect((await axe.run(popup,{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
    await chooseSelect(popup,'#invite-type-filter','automatic');await settle(h);expect(section.querySelector('.pagination-range')?.textContent).toMatch(/of 1$/);
    popup.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));await settle(h);
    await vi.waitFor(()=>expect(document.querySelector('hlm-popover-content')).toBeNull());
    section.querySelector<HTMLButtonElement>('button[aria-label="Filter Status"]')!.click();await settle(h);popup=document.querySelector<HTMLElement>('hlm-popover-content')!;
    await chooseSelect(popup,'#invite-status-filter','active');await settle(h);expect(section.textContent).toContain('No invite links match these filters.');
    await chooseSelect(popup,'#invite-status-filter','disabled');await settle(h);expect(section.querySelector('.pagination-range')?.textContent).toMatch(/of 1$/);
    expect(TestBed.inject(CommunityInvitePolicyClient).request).toHaveBeenCalledTimes(1);
    expect(client.listCommunityInvites).toHaveBeenCalledTimes(1);
  });

  it('updates invite usage without clearing settings drafts', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    const root = h.routeNativeElement!;
    root.querySelector<HTMLButtonElement>('app-community-invite-policy button')!.click(); await settle(h);
    const automatic = document.querySelector('hlm-dialog-content form')!.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')[2];
    automatic.click(); await settle(h);
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm');
    client.listCommunityInvites.mockResolvedValueOnce([{...invite(), use_count:3}]);
    h.routeDebugElement!.injector.get(CommunityManagementContext).notifyResync(); await settle(h);
    expect(root.textContent).toContain('3 / 3');
    expect(root.textContent).toContain('Fully used');
    expect(automatic.getAttribute('aria-checked')).toBe('true');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('coalesces invite updates during a read and discards the superseded response', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    const context = h.routeDebugElement!.injector.get(CommunityManagementContext);
    let finish!: (rows: CommunityInviteSummary[]) => void;
    client.listCommunityInvites.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    context.notifyResync(); context.notifyResync(); context.notifyResync();
    expect(client.listCommunityInvites).toHaveBeenCalledTimes(2);
    expect(h.routeNativeElement!.textContent).toContain('2 / 3');
    client.listCommunityInvites.mockResolvedValueOnce([{...invite(), use_count:3}]);
    finish([{...invite(), invite_id:'superseded-link'}]); await settle(h);
    expect(client.listCommunityInvites).toHaveBeenCalledTimes(3);
    expect(h.routeNativeElement!.textContent).not.toContain('superseded-link');
    expect(h.routeNativeElement!.textContent).toContain('3 / 3');
  });

  it('refreshes on management resync, pauses when hidden, and cleans up on navigation', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    const context = h.routeDebugElement!.injector.get(CommunityManagementContext);
    const tick = () => context.notifyResync();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    tick(); await settle(h);
    expect(client.listCommunityInvites).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue('visible');
    client.listCommunityInvites.mockRejectedValueOnce(new Error('Temporarily unavailable'));
    document.dispatchEvent(new Event('visibilitychange')); await settle(h);
    expect(h.routeNativeElement!.textContent).toContain('Retrying automatically');
    expect(h.routeNativeElement!.textContent).toContain('2 / 3');
    client.listCommunityInvites.mockResolvedValueOnce([{...invite(), revoked:true}]);
    tick(); await settle(h);
    expect(h.routeNativeElement!.textContent).toContain('Revoked');
    expect(h.routeNativeElement!.textContent).not.toContain('Retrying automatically');
    await h.navigateByUrl('/a/c/alpha/community-management/display'); await settle(h);
    const count = client.listCommunityInvites.mock.calls.length;
    tick(); document.dispatchEvent(new Event('visibilitychange')); await settle(h);
    expect(client.listCommunityInvites).toHaveBeenCalledTimes(count);
  });

  it('uses the pinned community for revocation without delete permission', async () => {
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:(1n << 15n).toString(),policy_revision:'1'});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    const root = h.routeNativeElement!;
    await vi.waitFor(async()=>{await settle(h);expect(root.textContent).toContain('2 / 3');});
    expect(client.listCommunityInvites).toHaveBeenCalledExactlyOnceWith('alpha');
    expect(root.textContent).toContain('2 / 3');
    root.querySelector<HTMLButtonElement>('[aria-label="Revoke invite link-one"]')!.click(); await settle(h);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(client.revokeCommunityInvite).toHaveBeenCalledWith('alpha', 'link-one');
    expect(root.textContent).toContain('Revoked');
  });

  it('keeps creation out of management while retaining settings and pending joins', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    const root = h.routeNativeElement!;
    expect(root.textContent).not.toContain('Create an invite link');
    expect(root.querySelector('#new-invite-mode, #new-invite-limit')).toBeNull();
    expect(root.textContent).toContain('Invite settings');
    expect(root.textContent).toContain('Pending join requests');
    expect([...root.querySelectorAll('#invite-policy-heading, #invite-links-heading, #current-join-heading')].map(node=>node.id))
      .toEqual(['invite-links-heading','current-join-heading']);
    expect(root.querySelectorAll('table[hlmTable]')).toHaveLength(2);
    expect(root.querySelectorAll('nav[hlmPagination]')).toHaveLength(2);
    root.querySelector<HTMLButtonElement>('app-community-invite-policy button')!.click(); await settle(h);
    const settings = document.querySelector('hlm-dialog-content form')!;
    settings.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')[2].click(); await settle(h);
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    settings.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})); await settle(h);
    expect(TestBed.inject(CommunityInvitePolicyClient).request).toHaveBeenCalledWith('alpha', expect.objectContaining({kind:'set_invite_policy',value:expect.objectContaining({allow_approval_required:true,allow_automatic:true})}));
    expect(root.querySelectorAll('app-community-invite-policy')).toHaveLength(1);
    expect(root.textContent).not.toContain('Community invite policy');
    expect(root.textContent).not.toContain('Refresh invite policy');
    expect(client.createCommunityInvite).not.toHaveBeenCalled();
  });
  it('does not expose a delayed invite response after locking or on another community URL', async () => {
    let finish!: (value: CommunityInviteSummary[]) => void;
    client.listCommunityInvites.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/invites'); await settle(h);
    unlocked.set(false); await settle(h);
    finish([{...invite(), invite_id: 'private-late-result'}]); await settle(h);
    expect(h.routeNativeElement!.textContent).not.toContain('private-late-result');
    expect(h.routeNativeElement!.textContent).toContain('Unlock your profile');
    unlocked.set(true); await settle(h);
    await h.navigateByUrl('/a/c/beta/community-management/invites'); await settle(h);
    expect(h.routeNativeElement!.textContent).toContain('not currently selected');
    expect(client.listCommunityInvites).not.toHaveBeenCalledWith('beta');
  });

  it('preserves a profile draft through summary refresh and confirms discarding on navigation', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const input = h.routeNativeElement!.querySelector<HTMLInputElement>('#management-name')!;
    input.value = 'New garden name'; input.dispatchEvent(new Event('input', {bubbles: true})); await settle(h);
    active.set({...summary(), unread_count: 3}); await settle(h);
    expect(h.routeNativeElement!.querySelector<HTMLInputElement>('#management-name')?.value).toBe('New garden name');
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    await h.navigateByUrl('/a/c/alpha/community-management/invites'); await settle(h);
    expect(TestBed.inject(Router).url).toContain('/display');
    confirm.mockResolvedValue(true);
    await h.navigateByUrl('/a/c/alpha/community-management/invites'); await settle(h);
    expect(TestBed.inject(Router).url).toContain('/invites');
  });

  it('does not redirect back when an access refresh finishes during navigation away',async()=>{
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/display');await settle(h);
    const router=TestBed.inject(Router);let allow!:(value:boolean)=>void;let entered=false;
    router.resetConfig([...router.config,{path:'leaving-management',component:Hub,canActivate:[()=>{entered=true;return new Promise<boolean>(resolve=>{allow=resolve;});}]}]);
    let finish!:(value:ManagementCapabilities)=>void;
    capabilities.read.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const instance=h.routeDebugElement!.componentInstance as {refreshAccess():Promise<void>};
    const refresh=instance.refreshAccess();
    const navigation=router.navigateByUrl('/leaving-management');
    await vi.waitFor(()=>expect(entered).toBe(true));
    finish({kind:'capabilities',effective_permissions:'0',policy_revision:'2'});await refresh;
    allow(true);
    expect(await navigation).toBe(true);await settle(h);
    expect(router.url).toBe('/leaving-management');
  });

  it('acquires updates on direct entry, retains them across sections and releases them on lock', async () => {
    TestBed.overrideProvider(CommunityAdminClient,{useValue:{roles:async()=>({kind:'error',code:'unavailable'}),members:async()=>({kind:'error',code:'unavailable'}),access:async()=>({kind:'error',code:'unavailable'})}});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    expect(boards.watchManagementAccess).toHaveBeenCalledTimes(1);
    await h.navigateByUrl('/a/c/alpha/community-management/invites'); await settle(h);
    expect(boards.watchManagementAccess).toHaveBeenCalledTimes(1);
    expect(releaseUpdates).not.toHaveBeenCalled();
    unlocked.set(false); await settle(h);
    expect(releaseUpdates).toHaveBeenCalledTimes(1);
    unlocked.set(true); await settle(h);
    expect(boards.watchManagementAccess).toHaveBeenCalledTimes(2);
    await h.navigateByUrl('/a/c/alpha/community-management/display'); await settle(h);
    expect(releaseUpdates).toHaveBeenCalledTimes(1);
    await h.navigateByUrl('/community-hub'); await settle(h);
    expect(releaseUpdates).toHaveBeenCalledTimes(2);
  });
  it('recovers access on scoped events without scheduling refresh timers', async () => {
    capabilities.read.mockResolvedValue({kind:'error',code:'unavailable'});
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/display');await settle(h);
    expect(h.routeNativeElement!.textContent).toContain('Waiting for an update.');
    const reads=capabilities.read.mock.calls.length;
    vi.useFakeTimers();
    try{await vi.advanceTimersByTimeAsync(300_000);expect(capabilities.read).toHaveBeenCalledTimes(reads);}
    finally{vi.useRealTimers();}
    catalog.next(['unrelated']);await new Promise(resolve=>setTimeout(resolve,150));await settle(h);
    expect(capabilities.read).toHaveBeenCalledTimes(reads);
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'2'});
    catalog.next(['alpha']);await new Promise(resolve=>setTimeout(resolve,150));await settle(h);
    expect(h.routeNativeElement!.querySelector('nav')!.textContent).toContain('Display & Accessibility');
    unlocked.set(false);await settle(h);const lockedReads=capabilities.read.mock.calls.length;
    catalog.next(['alpha']);await new Promise(resolve=>setTimeout(resolve,150));await settle(h);
    expect(capabilities.read).toHaveBeenCalledTimes(lockedReads);
    expect(releaseUpdates).toHaveBeenCalledTimes(1);
  });
  it('restores invite management promptly after a transient permission read fails',async()=>{
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/invites');await settle(h);
    capabilities.read.mockResolvedValueOnce({kind:'error',code:'unavailable'});
    TestBed.inject(CommunityAccessEvents).publish(prototype.profile(),'resync');await settle(h);
    expect(h.routeNativeElement!.textContent).toContain('Waiting for an update.');
    catalog.next(['alpha']);
    await vi.waitFor(()=>{
      h.detectChanges();
      expect(h.routeNativeElement!.querySelector('app-community-current-join')).toBeTruthy();
    },{timeout:3000});
  });
  it('saves profile changes through the existing native branding client', async () => {
    const notify = vi.spyOn(TestBed.inject(AppNotificationService), 'sendAppNotification').mockReturnValue('saved');
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const input = h.routeNativeElement!.querySelector<HTMLInputElement>('#management-name')!;
    input.value = 'New name'; input.dispatchEvent(new Event('input', {bubbles: true})); await settle(h);
    h.routeNativeElement!.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})); await settle(h);
    expect(prototype.saveCommunityBranding).toHaveBeenCalledWith(expect.objectContaining({community_id: 'alpha', expected_revision: '1', name: 'New name', keep_avatar: true, keep_banner: true}));
    expect(h.routeNativeElement!.textContent).not.toContain('Community profile saved.');
    expect(notify).toHaveBeenCalledWith({level: 'success', message: 'Community profile saved.'});
  });

  it('uses one bottom action row to discard and save appearance and discoverability together', async () => {
    let settings={public:false,policy_revision:'1',can_manage:true,consent:false,consent_revision:'0',published:null,refreshed_at:'0',manual_admission:true,name:'Garden Club',description:'For gardeners'};
    const request=vi.mocked(TestBed.inject(CommunityDiscoveryClient).request);
    request.mockImplementation(async (_id,op)=>{
      if(op.kind==='set_discovery_policy'){
        settings={...settings,public:op.public,policy_revision:'2'};
        return {kind:'saved',operation_id:op.operation_id,policy_revision:'2',exact_replay:false};
      }
      return {kind:'discovery_settings',value:settings};
    });
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/display');await settle(h);
    const root=h.routeNativeElement!;
    const actions=(label:string)=>Array.from(root.querySelectorAll<HTMLButtonElement>('button')).filter(button=>button.textContent?.trim()===label);
    expect(actions('Save changes')).toHaveLength(1);expect(actions('Discard changes')).toHaveLength(1);
    expect(actions('Save visibility')).toHaveLength(0);
    expect(root.querySelector('app-community-discovery')!.compareDocumentPosition(actions('Save changes')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const edit=async()=>{
      const name=root.querySelector<HTMLInputElement>('#management-name')!;
      name.value='New garden name';name.dispatchEvent(new Event('input',{bubbles:true}));
      root.querySelector<HTMLButtonElement>('[data-visibility="public"]')!.click();await settle(h);
    };
    await edit();actions('Discard changes')[0].click();await settle(h);
    expect(root.querySelector<HTMLInputElement>('#management-name')!.value).toBe('Garden Club');
    expect(root.querySelector('#community-discovery-visibility [aria-pressed=true]')!.getAttribute('data-visibility')).toBe('private');
    expect(prototype.saveCommunityBranding).not.toHaveBeenCalled();
    expect(request.mock.calls.every(([,op])=>op.kind==='read_discovery_settings')).toBe(true);
    await edit();actions('Save changes')[0].click();await settle(h);
    expect(request).toHaveBeenCalledWith('alpha',expect.objectContaining({kind:'set_discovery_policy',public:true}));
    expect(prototype.saveCommunityBranding).toHaveBeenCalledWith(expect.objectContaining({name:'New garden name'}));
    expect(actions('Save changes')[0].disabled).toBe(true);
  });

  it.each(['visibility','appearance'] as const)('retries only unfinished changes after a %s save failure', async failure => {
    const settings={public:false,policy_revision:'1',can_manage:true,consent:false,consent_revision:'0',published:null,refreshed_at:'0',manual_admission:true,name:'Garden Club',description:'For gardeners'};
    const request=vi.mocked(TestBed.inject(CommunityDiscoveryClient).request);
    let writes=0;
    request.mockImplementation(async (_id,op)=>{
      if(op.kind==='set_discovery_policy'){
        if(++writes===1 && failure==='visibility')return {kind:'error',code:'unavailable'};
        settings.public=op.public;settings.policy_revision='2';
        return {kind:'saved',operation_id:op.operation_id,policy_revision:'2',exact_replay:false};
      }
      return {kind:'discovery_settings',value:{...settings}};
    });
    if(failure==='appearance')prototype.saveCommunityBranding.mockResolvedValueOnce(false);
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/display');await settle(h);
    const root=h.routeNativeElement!;
    const name=root.querySelector<HTMLInputElement>('#management-name')!;
    name.value='New name';name.dispatchEvent(new Event('input',{bubbles:true}));
    root.querySelector<HTMLButtonElement>('[data-visibility="public"]')!.click();await settle(h);
    const save=root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    save.click();await settle(h);
    expect(save.disabled).toBe(false);expect(name.value).toBe('New name');
    if(failure==='visibility')expect(prototype.saveCommunityBranding).not.toHaveBeenCalled();
    else expect(root.textContent).toContain('Discoverability was saved');
    save.click();await settle(h);
    const mutations=request.mock.calls.filter(([,op])=>op.kind==='set_discovery_policy');
    expect(mutations).toHaveLength(failure==='visibility'?2:1);
    if(failure==='visibility')expect(mutations[1][1]).toEqual(mutations[0][1]);
    expect(prototype.saveCommunityBranding).toHaveBeenCalledTimes(failure==='appearance'?2:1);
    expect(save.disabled).toBe(true);
  });

  it('pins the old entry URL and exposes accessible profile and invite forms', async () => {
    const h = await RouterTestingHarness.create('/community-management'); await settle(h);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/display');
    for (const page of ['display', 'invites']) {
      await h.navigateByUrl(`/a/c/alpha/community-management/${page}`); await settle(h);
      const root = h.routeNativeElement!;
      const results = await axe.run(root, {rules: {'color-contrast': {enabled: false}}});
      expect(results.violations.map(v => v.id)).toEqual([]);
      root.querySelector<HTMLAnchorElement>('.skip-link')!.click(); await settle(h);
      expect(document.activeElement?.id).toBe('management-content');
      expect(TestBed.inject(Router).url).toContain(`/${page}`);
    }
  });
  it('lands a delegated auditor on audit history and hides unavailable management links',async()=>{
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:(1n<<35n).toString(),policy_revision:'1'});
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management');await settle(h);
    expect(TestBed.inject(Router).url).toContain('/alpha/community-management/audit');
    expect(Array.from(h.routeNativeElement!.querySelectorAll('#management-navigation .channel-group-label'), button => button.textContent?.trim())).toEqual(['Activity']);
    const links=h.routeNativeElement!.querySelector('nav')!.textContent!;expect(links).toContain('Community History');expect(links).not.toContain('Roles & Access');expect(links).not.toContain('Invite Management');expect(links).not.toContain('User Management');expect(h.routeNativeElement!.querySelector('nav a[aria-current="page"]')?.textContent).toContain('Community History');
    expect([...h.routeNativeElement!.querySelectorAll('nav a')].map(link => link.textContent?.trim())).toEqual(['Community History']);
    for (const section of ['roles', 'members', 'reports', 'storage']) {
      await h.navigateByUrl('/a/c/alpha/community-management/' + section); await settle(h);
      expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/audit');
    }
  });
  it('does not grant staff access before capabilities are available',async()=>{
    capabilities.read.mockResolvedValue({kind:'error',code:'activation_required'});
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/rules');await settle(h);
    expect(h.routeNativeElement!.querySelectorAll('nav a')).toHaveLength(0);
    expect(h.routeNativeElement!.querySelector('app-community-rules')).toBeNull();
  });
  it.each(['', '/roles', '/roles/channels', '/roles/categories', '/roles/new', '/roles/other', '/members', '/reports', '/reports/other', '/reports/types', '/reports/definitions', '/reports/punishments', '/reports/appeals', '/storage'])('rejects everyone-only access to management%s before mounting its page',async path=>{
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:(3n | (1n << 18n) | (1n << 22n)).toString(),policy_revision:'1'});
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management'+path);await settle(h);
    expect(TestBed.inject(Router).url).toBe('/message-boards');
    expect(h.routeNativeElement!.querySelector('router-outlet')).toBeNull();
    expect(TestBed.inject(CommunityReportsClient).request).not.toHaveBeenCalled();
  });
  it('rechecks access from native resync without discarding an authorized draft', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    const input = h.routeNativeElement!.querySelector<HTMLInputElement>('#management-name')!;
    input.value = 'Unsaved name'; input.dispatchEvent(new Event('input', {bubbles: true})); await settle(h);
    const before = capabilities.read.mock.calls.length;
    const events = TestBed.inject(CommunityAccessEvents);
    events.publish({...prototype.profile(), identity_id: 'another-person'}, 'resync');
    expect(capabilities.read).toHaveBeenCalledTimes(before);
    events.publish(prototype.profile(), 'resync'); await settle(h);
    expect(capabilities.read).toHaveBeenCalledTimes(before + 1);
    expect(h.routeNativeElement!.querySelector<HTMLInputElement>('#management-name')?.value).toBe('Unsaved name');
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:'0',policy_revision:'2'});
    events.publish(prototype.profile(), 'resync'); await settle(h);
    expect(h.routeNativeElement!.querySelector('#management-name')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).not.toContain('/display');
  });
  it('coalesces native resync hints and discards capabilities that predate them', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const events = TestBed.inject(CommunityAccessEvents);
    let finish!: (value: ManagementCapabilities) => void;
    const before = capabilities.read.mock.calls.length;
    capabilities.read.mockImplementationOnce(() => new Promise(done => finish = done));
    events.publish(prototype.profile(), 'resync');
    events.publish(prototype.profile(), 'resync');
    events.publish(prototype.profile(), 'resync');
    expect(capabilities.read).toHaveBeenCalledTimes(before + 1);
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'3'});
    finish({kind:'error',code:'unauthorized'}); await settle(h);
    expect(capabilities.read).toHaveBeenCalledTimes(before + 2);
    expect(h.routeNativeElement!.querySelector('#management-name')).not.toBeNull();
  });
  it('clears content on native denial even with a capability read in flight', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const events = TestBed.inject(CommunityAccessEvents);
    let finish!: (value: ManagementCapabilities) => void;
    capabilities.read.mockImplementationOnce(() => new Promise(done => finish = done));
    events.publish(prototype.profile(), 'resync');
    capabilities.read.mockResolvedValue({kind:'error',code:'unauthorized'});
    events.publish(prototype.profile(), 'unauthorized'); await settle(h);
    expect(h.routeNativeElement!.querySelector('#management-name')).toBeNull();
    finish({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'1'}); await settle(h);
    expect(h.routeNativeElement!.querySelector('#management-name')).toBeNull();
  });
  it('unmounts privileged content on failed access refresh and ignores delayed capabilities after lock',async()=>{
    const h=await RouterTestingHarness.create('/a/c/alpha/community-management/display');await settle(h);
    capabilities.read.mockResolvedValue({kind:'error',code:'unauthorized'});
    TestBed.inject(CommunityAccessEvents).publish(prototype.profile(), 'resync');await settle(h);
    expect(h.routeNativeElement!.querySelector('#management-name')).toBeNull();expect(h.routeNativeElement!.querySelectorAll('nav a')).toHaveLength(0);
    let resolve!:(v:ManagementCapabilities)=>void;capabilities.read.mockImplementationOnce(()=>new Promise(done=>resolve=done));
    TestBed.inject(CommunityAccessEvents).publish(prototype.profile(), 'resync');unlocked.set(false);await settle(h);
    resolve({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'1'});await settle(h);expect(h.routeNativeElement!.querySelector('nav')).toBeNull();
  });
  it('invalidates section policy data only after a changed native revision is verified', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const context = h.routeDebugElement!.injector.get(CommunityManagementContext);
    const changed = vi.fn(); const subscription = context.policyChanges.subscribe(changed);
    const events = TestBed.inject(CommunityAccessEvents);
    events.publish(prototype.profile(), 'resync'); await settle(h);
    expect(changed).not.toHaveBeenCalled();
    capabilities.read.mockResolvedValue({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'2'});
    events.publish({...prototype.profile(), network_id: 'another-network'}, 'resync'); await settle(h);
    expect(changed).not.toHaveBeenCalled();
    events.publish(prototype.profile(), 'resync'); await settle(h);
    expect(changed).toHaveBeenCalledTimes(1);
    events.publish(prototype.profile(), 'resync'); await settle(h);
    expect(changed).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
  });

  it('notifies moderation resync even when role-policy revisions have not changed', async () => {
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const context = h.routeDebugElement!.injector.get(CommunityManagementContext);
    const changed = vi.fn(); const subscription = context.resyncs.subscribe(changed);
    const events = TestBed.inject(CommunityAccessEvents);
    let finish!: (value: ManagementCapabilities) => void;
    capabilities.read.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    events.publish(prototype.profile(), 'resync'); events.publish(prototype.profile(), 'resync');
    expect(changed).not.toHaveBeenCalled();
    finish({kind:'capabilities',effective_permissions:'1099503239167',policy_revision:'1'}); await settle(h);
    expect(changed).toHaveBeenCalledTimes(1);
    capabilities.read.mockResolvedValue({kind:'error',code:'unauthorized'});
    events.publish(prototype.profile(), 'resync'); await settle(h);
    expect(changed).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
  });

  it.each([0, 9, 10, 11])('shows emoji management only with profile permission (bit %s)', async bit => {
    capabilities.read.mockResolvedValue({kind: 'capabilities', effective_permissions: bit ? (1n << BigInt(bit)).toString() : '0', policy_revision: '1'});
    const h = await RouterTestingHarness.create('/a/c/alpha/community-management/display'); await settle(h);
    const emojiLink = h.routeNativeElement!.querySelector('nav a[href$="/emojis"]');
    expect(!!emojiLink).toBe(bit === 10);
  });

});
