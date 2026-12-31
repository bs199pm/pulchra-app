import {CommunityOwnershipService} from '@core/services/community-ownership.service';
import type {DeviceMessageSync, DeviceSyncStatus} from '@core/interfaces/prototype-api';
import {AppNotificationService} from '@core/services/app-notification.service';
import {chooseSelect, openSelect, optionValue} from './management-controls.testing';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {ApplicationRef, Component, input, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {HlmTable} from '@spartan-ng/helm/table';
import {HlmPagination, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {ActivatedRoute, CanDeactivateFn, convertToParamMap, provideRouter, Router} from '@angular/router';
import {COMMUNITY_MANAGEMENT_ROUTES} from './community-management.routes';
import {BehaviorSubject, Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityMembersComponent} from './community-members.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {UserDisplayComponent as AccountUserDisplay, UserDisplaySnapshot} from '@shared/components/user-display/user-display';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {LoginService} from '@core/services/login.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {BlockService} from '@core/services/block.service';
import {toUUID, toUUIDv4} from '@core/utils/uuid.utils';
import {CommunityMemberOperation, CommunityMemberPage, CommunityMemberResult, CommunityRoleCatalog} from '@core/interfaces/community-admin-api';

const notifications = {sendAppNotification: vi.fn()};
const roleId = 'role_' + 'c'.repeat(51) + 'a';
@Component({selector:'pm-user-display',template:'{{userSnapshot()?.displayName}} @if (showUsername()) { {{userSnapshot()?.username}} }'})
class ProfileStub {
  readonly isBot=input(false);
  readonly roleIcon=input<unknown>();
  readonly userID=input<string>(); readonly presenceStatus=input<string>();
  readonly userSnapshot=input<UserDisplaySnapshot>(); readonly showActivityStatus=input(false);
  readonly showUsername=input(false); readonly clickable=input(false);
}
const catalog = (): CommunityRoleCatalog => ({kind: 'roles', rows: [{id: roleId, kind: 'custom', name: 'Helpers', description: '', color: '#778899',
  position: 2, permissions: '1', mentionable: false, display_separately: false, revision: '7'}],
  policy_revision: '10', governance_revision: '2', can_manage: true, highest_position: 20, delegable_permissions: '1099503239167'});
const page = (): CommunityMemberPage => ({kind: 'members', rows: [
  {id: 'pid_' + 'a'.repeat(51) + 'a', display_name: 'Ada', state: 'active', assignments: [], can_assign_roles: true},
  {id: 'pid_' + 'b'.repeat(51) + 'a', display_name: 'Ben', state: 'active', assignments: [], can_assign_roles: true},
  {id: 'pid_' + 'f'.repeat(51) + 'a', display_name: 'Owner', state: 'active', assignments: [], can_assign_roles: true},
], next_cursor: null, total_matches: 3, policy_revision: '10', governance_revision: '2', highest_position: 20, delegable_permissions: '1099503239167'});

describe('Community member management', () => {
  const policyChanges = new Subject<void>();
  const resyncs = new Subject<void>();
  const capabilities=signal({kind:'capabilities' as const,effective_permissions:(1n<<35n).toString(),policy_revision:'1',governance_revision:'1'});
  const scope = signal<object | null>({id: 'alpha'});
  const parameters = new BehaviorSubject(convertToParamMap({}));
  const realtime = signal<{identity_id:string;account_profile_id:string;departed:boolean;message_sync?:DeviceMessageSync[];sync_status?:DeviceSyncStatus[];profile_revision?:string;is_bot?:boolean;presence?:string;username?:string;last_active_at_unix_ms?:number|null}[]>([]);
  const localProfile = signal<{identity_id: string} | null>(null);
  const myUser = signal<UserDisplaySnapshot | null>(null);
  const profiles = {myUser, getUserByID:vi.fn(),loadUserSummaries:vi.fn(async (_ids: readonly string[])=>[])};
  const client = {approvedUsernames: async () => new Map(), roles: vi.fn(async () => catalog()), members: vi.fn<(id: string, operation: CommunityMemberOperation) => Promise<CommunityMemberResult>>()};
  beforeEach(() => {
    notifications.sendAppNotification.mockClear(); localProfile.set(null); myUser.set(null);
    capabilities.set({kind:'capabilities',effective_permissions:(1n<<35n).toString(),policy_revision:'1',governance_revision:'1'});scope.set({id: 'alpha'}); parameters.next(convertToParamMap({})); realtime.set([]); profiles.getUserByID.mockReset(); profiles.loadUserSummaries.mockClear(); vi.restoreAllMocks(); client.members.mockReset(); client.roles.mockReset().mockResolvedValue(catalog());
    client.members.mockImplementation(async (_id, operation) => operation.kind === 'list_members' ? page()
      : {kind: 'saved', operation_id: operation.operation_id, policy_revision: (BigInt(operation.expected_policy_revision) + 1n).toString(), exact_replay: false});
    TestBed.configureTestingModule({providers: [{provide: AppNotificationService, useValue: notifications}, provideRouter([]), {provide:PresenceService,useValue:{statusForUser:(id:string|undefined)=>{
      if (!id) return 'offline';
      const identity = id === myUser()?.userID ? localProfile()?.identity_id : id;
      return realtime().find(row => !row.departed && (row.identity_id === identity || row.account_profile_id === identity))?.presence ?? 'offline';
    }}}, {provide:BlockService,useValue:{isInteractionBlocked:()=>false}}, {provide:ActivatedRoute,useValue:{queryParamMap:parameters,snapshot:{queryParamMap:parameters.value}}}, {provide:UserService,useValue:profiles}, {provide: CommunityManagementContext, useValue: {scope,capabilities,policyChanges,resyncs,prototype:{communityRealtime:realtime,profile:localProfile}}}, {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
      {provide: CommunityProfileService, useValue: {retain: () => () => {}, isBot: (identity: string) => realtime().some(row => row.identity_id === identity && row.is_bot === true)}},
      {provide: CommunityOwnershipService, useValue: {status:async()=>({owner_id:'pid_' + 'f'.repeat(51) + 'a',governance_revision:'2',can_transfer:false})}},
      {provide: CommunityAdminClient, useValue: client}]});
    TestBed.overrideComponent(CommunityMembersComponent,{remove:{imports:[AccountUserDisplay]},add:{imports:[ProfileStub]}});
  });
  async function mount() { const f = TestBed.createComponent(CommunityMembersComponent); f.detectChanges(); await f.whenStable(); await vi.waitFor(() => { f.detectChanges(); expect(f.componentInstance['busy']()).toBe(false); expect(f.nativeElement.querySelectorAll('tbody tr').length).toBeGreaterThan(0); }); return f; }
  it('allows departure navigation after the post-transfer directory refresh settles', async () => {
    const f = await mount();
    let finish!: (value: CommunityRoleCatalog) => void;
    client.roles.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const refresh = f.componentInstance['search']();
    const guard = COMMUNITY_MANAGEMENT_ROUTES.find(row => row.path === 'members')!.canDeactivate![0] as CanDeactivateFn<CommunityMembersComponent>;
    const state = TestBed.inject(Router).routerState.snapshot;
    const canLeave = () => TestBed.runInInjectionContext(() => guard(f.componentInstance, state.root, state, state));
    expect(f.componentInstance.isPending()).toBe(true);
    expect(canLeave()).toBe(false);
    finish(catalog()); await refresh;
    expect(f.componentInstance.isPending()).toBe(false);
    expect(canLeave()).toBe(true);
  });
  it('refreshes the native directory when a member departs without reloading for ordinary presence changes', async () => {
    const f = await mount();
    const calls = client.members.mock.calls.length;
    realtime.set([{identity_id:'pid_' + 'b'.repeat(51) + 'a',account_profile_id:'',departed:false,presence:'offline'}]);
    await f.whenStable();
    expect(client.members.mock.calls.length).toBe(calls);
    const remaining = page();
    remaining.rows = remaining.rows.filter(row => row.id !== 'pid_' + 'b'.repeat(51) + 'a');
    remaining.total_matches = 2;
    client.members.mockResolvedValue(remaining);
    realtime.update(rows => rows.map(row => ({...row,departed:true})));
    await f.whenStable();
    await vi.waitFor(() => {
      f.detectChanges();
      expect(f.componentInstance['busy']()).toBe(false);
      expect(f.componentInstance['page']()?.total_matches).toBe(2);
    });
    expect(f.nativeElement.querySelector('[aria-label="View Ben"]')).toBeNull();
    expect(f.componentInstance['page']()?.total_matches).toBe(2);
    expect(client.members.mock.calls.length).toBeGreaterThan(calls);
  });
  it.each(['kick', 'ban', 'unban'] as const)('confirms %s in the member dialog and reports success through a toast', async action => {
    const value = page(); value.rows = [{...value.rows[0], can_remove: true, banned: action === 'unban'}]; value.total_matches = 1;
    client.members.mockImplementation(async (_id, operation) => operation.kind === 'list_members' ? value
      : {kind: 'saved', operation_id: operation.operation_id, policy_revision: '11', exact_replay: false});
    const f = await mount(), root: HTMLElement = f.nativeElement;
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click(); await f.whenStable();
    const click = async (label: string) => { [...details().querySelectorAll('button')].find(button => button.textContent?.trim() === label)!.click(); await f.whenStable(); };
    await click(`${action[0].toUpperCase()}${action.slice(1)} member`);
    expect(client.members.mock.calls.some(([, operation]) => operation.kind === 'moderate_member')).toBe(false);
    const reason = details().querySelector<HTMLInputElement>('#member-removal-reason')!;
    reason.value = 'Community rule violation'; reason.dispatchEvent(new Event('input', {bubbles:true})); await f.whenStable();
    await click(`Confirm ${action}`);
    expect(client.members).toHaveBeenCalledWith('alpha', expect.objectContaining({kind:'moderate_member', action,
      member_id: value.rows[0].id, expected_policy_revision:'10', reason:'Community rule violation', block_ip:false}));
    expect(notifications.sendAppNotification).toHaveBeenCalledWith(expect.objectContaining({level:'success'}));
    expect(details()).toBeNull();
  });

  it('retains the same moderation operation across an ambiguous result and live refresh', async () => {
    const value = page(); value.rows = [{...value.rows[0], can_remove:true, can_block_ip:true}]; value.total_matches=1;
    let attempt=0;
    client.members.mockImplementation(async (_id, operation) => operation.kind === 'list_members' ? value
      : ++attempt === 1 ? {kind:'error', code:'commit_ambiguous'}
      : {kind:'saved',operation_id:operation.operation_id,policy_revision:'11',exact_replay:true});
    const f=await mount();
    f.nativeElement.querySelector('[aria-label="View Ada"]').click(); await f.whenStable();
    const click=async (label:string)=>{[...details().querySelectorAll('button')].find(button=>button.textContent?.trim()===label)!.click();await f.whenStable();};
    await click('Ban member');
    const reason=details().querySelector<HTMLInputElement>('#member-removal-reason')!;
    reason.value='Repeated abuse'; reason.dispatchEvent(new Event('input',{bubbles:true}));
    f.componentInstance['blockIp'].setValue(true); await f.whenStable();
    await click('Confirm ban');
    const first=client.members.mock.calls.find(([,operation])=>operation.kind==='moderate_member')![1];
    expect(first).toMatchObject({block_ip:true});
    policyChanges.next(); resyncs.next(); await f.whenStable();
    expect(details()).not.toBeNull();
    expect(notifications.sendAppNotification).toHaveBeenCalledWith(expect.objectContaining({level:'error'}));
    await click('Retry');
    const attempts=client.members.mock.calls.filter(([,operation])=>operation.kind==='moderate_member');
    expect(attempts).toHaveLength(2); expect(attempts[1][1]).toEqual(first);
    expect(details()).toBeNull();
  });

  it('does not offer moderation for a protected member', async () => {
    const f = await mount();
    f.nativeElement.querySelector('[aria-label="View Ada"]').click(); await f.whenStable();
    expect(details().querySelector('[aria-label="Member moderation"]')).toBeNull();
    await closeDetails();
  });

  it('filters regular users and bots from the Member column', async () => {
    const directory = page();
    directory.rows[1] = {...directory.rows[1], isBot: true};
    client.members.mockResolvedValue(directory);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const popup = await openFilter(root, 'Member');
    const select = popup.querySelector('select')!;
    for (const [value, expected] of [['bot', ['Ben']], ['user', ['Ada', 'Owner']], ['all', ['Ada', 'Ben', 'Owner']]] as const) {
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await f.whenStable();
      expect(root.querySelectorAll('tbody tr')).toHaveLength(expected.length);
      for (const name of expected) expect(root.querySelector('tbody')!.textContent).toContain(name);
    }
    await closeFilter(popup);
  });

  it('defaults to active and suspended and supports every status combination before pagination', async () => {
    const directory = {...page(), rows: page().rows.map((row, index) => ({...row,
      state: (['active', 'suspended', 'removed'] as const)[index]}))};
    client.members.mockImplementation(async (_id, operation) => {
      const rows = operation.kind === 'list_members' && operation.filter.state
        ? directory.rows.filter(row => row.state === operation.filter.state) : directory.rows;
      return {...directory, rows, total_matches: rows.length};
    });
    const f = await mount(), root: HTMLElement = f.nativeElement;
    expect(root.querySelectorAll('tbody tr'), root.textContent ?? '').toHaveLength(2);
    expect(root.querySelector('tbody')!.textContent).not.toContain('Owner');
    const popup = await openFilter(root, 'Status');
    const labels = ['Active', 'Suspended', 'Removed'];
    for (const mask of [0, 1, 2, 3, 4, 5, 6, 7]) {
      for (const [index, label] of labels.entries()) {
        const checkbox = popup.querySelector<HTMLElement>(`[role=checkbox][aria-label="${label}"]`)!;
        if ((checkbox.getAttribute('aria-checked') === 'true') !== !!(mask & (1 << index))) {
          checkbox.click(); await f.whenStable();
        }
      }
      const expected = directory.rows.filter((_, index) => mask & (1 << index));
      expect(root.querySelectorAll('tbody button[aria-label^="View " ]')).toHaveLength(expected.length);
      expect(root.querySelector('.pagination-range')!.textContent).toContain(`of ${expected.length}`);
      for (const row of directory.rows) {
        expect(root.querySelector('tbody')!.textContent!.includes(row.display_name)).toBe(expected.includes(row));
      }
    }
    await closeFilter(popup);
  });
  it('filters across native pages before calculating totals and UI pagination', async () => {
    const rows = Array.from({length: 76}, (_, index) => ({...page().rows[0],
      id: index.toString(16).padStart(64, '0'), display_name: `Person ${index}`,
      state: (index < 25 ? 'removed' : index % 2 ? 'active' : 'suspended') as 'removed' | 'active' | 'suspended'}));
    client.members.mockImplementation(async (_id, operation) => ({...page(), total_matches: rows.length,
      rows: operation.kind === 'list_members' && operation.cursor ? rows.slice(50) : rows.slice(0, 50),
      next_cursor: operation.kind === 'list_members' && operation.cursor ? null : 'native-next'}));
    const f = await mount(), root: HTMLElement = f.nativeElement;
    expect(root.querySelectorAll('tbody tr')).toHaveLength(50);
    expect(root.querySelector('.pagination-range')!.textContent).toContain('of 51');
    expect(root.querySelector('tbody')!.textContent).not.toContain('Removed');
    const calls = client.members.mock.calls.length;
    [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Next page')!.click();
    await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(root.querySelector('tbody')!.textContent).toContain('Person 75');
    expect(client.members).toHaveBeenCalledTimes(calls);
  });
  it('combines multiple role checkboxes with statuses across pages and clears back to all roles', async () => {
    const secondRole = '3'.repeat(64);
    client.roles.mockResolvedValue({...catalog(), rows: [...catalog().rows, {...catalog().rows[0], id: secondRole, name: 'Editors'}]});
    const rows = Array.from({length: 80}, (_, index) => ({...page().rows[0],
      id: index.toString(16).padStart(64, '0'), display_name: `Person ${index}`,
      state: (index < 10 ? 'removed' : index % 2 ? 'active' : 'suspended') as 'removed' | 'active' | 'suspended',
      assignments: index < 70 ? [{role_id: index % 2 ? roleId : secondRole, revision: '1'}] : []}));
    client.members.mockImplementation(async (_id, operation) => {
      if (operation.kind !== 'list_members') return page();
      const filtered = rows.filter(row => (!operation.filter.state || row.state === operation.filter.state)
        && (!operation.filter.role_id || row.assignments.some(a => a.role_id === operation.filter.role_id)));
      const offset = operation.cursor ? 50 : 0;
      return {...page(), rows: filtered.slice(offset, offset + 50), total_matches: filtered.length,
        next_cursor: offset + 50 < filtered.length ? 'native-next' : null};
    });
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const popup = await openFilter(root, 'Roles');
    const toggle = async (name: string) => {
      popup.querySelector<HTMLElement>(`[role=checkbox][aria-label="${name}"]`)!.click(); await f.whenStable();
    };
    await toggle('Helpers');
    expect(root.querySelector('.pagination-range')!.textContent).toContain('of 30');
    const roleSearch = popup.querySelector<HTMLInputElement>('[aria-label="Search roles"]')!;
    const searchRoles = async (value: string) => {
      roleSearch.value = value; roleSearch.dispatchEvent(new Event('input', {bubbles: true})); await f.whenStable();
    };
    await searchRoles('  EDIT  ');
    expect(popup.querySelector('[role=checkbox][aria-label=Helpers]')).toBeNull();
    expect(popup.querySelector('[role=checkbox][aria-label=Editors]')).not.toBeNull();
    await toggle('Editors');
    await searchRoles('missing role');
    expect(popup.textContent).toContain('No roles found.');
    expect(root.querySelector('.pagination-range')!.textContent).toContain('of 60');
    await searchRoles('');
    expect(popup.querySelectorAll('[aria-checked=true]')).toHaveLength(2);
    expect(popup.textContent).not.toContain('Match any selected role.');
    expect(root.querySelector('.pagination-range')!.textContent).toContain('of 60');
    await closeFilter(popup);
    [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Next page')!.click();
    await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(10);
    expect(root.querySelector('tbody')!.textContent).toContain('Person 69');
    await openFilter(root, 'Roles');
    const clearPopup = document.querySelector<HTMLElement>('hlm-popover-content')!;
    for (const name of ['Helpers', 'Editors']) {
      clearPopup.querySelector<HTMLElement>(`[role=checkbox][aria-label="${name}"]`)!.click(); await f.whenStable();
    }
    expect(root.querySelector('.pagination-range')!.textContent).toContain('of 70');
    await closeFilter(clearPopup);
  });
  it('resolves a newly admitted member profile when the summary cache is empty and follows later revisions', async () => {
    const identity = 'pid_' + 'b'.repeat(51) + 'a', account = identity;
    const cached = signal<UserDisplaySnapshot | undefined>(undefined);
    profiles.getUserByID.mockImplementation(id => id === account ? cached() : undefined);
    const getUserProfile = vi.fn(async () => {
      cached.set({userID: toUUID(account), displayName: 'Test User', username: 'testuser',
        profilePicture: {imageMediaID: toUUIDv4('33333333-3333-4333-8333-333333333333'), backgroundColor: '#123456'},
        displayNameStyle: {effect: 'solid', colorStop1: '#22d3ee', letterSpacing: 0}});
    });
    TestBed.configureTestingModule({providers: [
      {provide: CommunityProfileService, useClass: CommunityProfileService},
      {provide: PrototypeCoordinator, useValue: {profile: localProfile, communityRealtime: realtime}},
      {provide: UserService, useValue: {...profiles, getUserProfile}},
    ]});
    client.members.mockResolvedValue({...page(), total_matches: 1, rows: [{...page().rows[1], display_name: 'Member'}]});
    const f = await mount();
    try {
    expect(f.nativeElement.textContent).toContain('Member');
    realtime.set([{identity_id: identity, account_profile_id: account, profile_revision: '1', departed: false}]);
    await f.whenStable();
    expect(getUserProfile).toHaveBeenCalledWith(account, undefined, {force: true});
    expect(f.nativeElement.textContent).toContain('Test User');
    const presentation = f.componentInstance['presentations']().get(identity)!;
    expect(presentation.profilePicture?.imageMediaID).toBe('33333333-3333-4333-8333-333333333333');
    expect(presentation.displayNameStyle?.colorStop1).toBe('#22d3ee');
    realtime.set([{identity_id: identity, account_profile_id: account, profile_revision: '2', departed: false}]);
    await f.whenStable();
    expect(getUserProfile).toHaveBeenCalledTimes(2);
    f.destroy();
    realtime.set([{identity_id: identity, account_profile_id: account, profile_revision: '3', departed: false}]);
    TestBed.tick();
    expect(getUserProfile).toHaveBeenCalledTimes(2);
    } finally { f.destroy(); }
  });

  it('falls back to the realtime name when the directory only has an ID', async () => {
    const directory = page();
    directory.rows[1].display_name = directory.rows[1].id;
    client.members.mockResolvedValue(directory);
    const f = await mount();
    realtime.set([{identity_id:'pid_' + 'b'.repeat(51) + 'a',account_profile_id:'2'.repeat(64),departed:false,username:'Remote member'}]);
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('Remote member');
    expect(f.nativeElement.textContent).not.toContain('Ben');
  });
  const details = () => document.querySelector<HTMLElement>('hlm-dialog-content')!;
  async function closeDetails() {
    details().querySelector<HTMLButtonElement>('button[hlmDialogClose]')!.click();
    await TestBed.inject(ApplicationRef).whenStable();
    await vi.waitFor(() => expect(details()).toBeNull());
  }
  async function openFilter(root: HTMLElement, column: string): Promise<HTMLElement> {
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    root.querySelector<HTMLButtonElement>(`button[aria-label="Filter ${column}"]`)!.click();
    await TestBed.inject(ApplicationRef).whenStable();
    return document.querySelector<HTMLElement>('hlm-popover-content')!;
  }
  async function closeFilter(popup: HTMLElement): Promise<void> {
    popup.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true}));
    await TestBed.inject(ApplicationRef).whenStable();
    await vi.waitFor(() => expect(document.querySelector('hlm-popover-content')).toBeNull());
  }
  it('shows live bot badges in member rows and details using the shared renderer and community identity service', async () => {
    TestBed.configureTestingModule({providers: [
      {provide: CommunityProfileService, useClass: CommunityProfileService},
      {provide: PrototypeCoordinator, useValue: {communityRealtime: realtime, profile: localProfile}},
    ]});
    TestBed.overrideComponent(CommunityMembersComponent, {remove: {imports: [ProfileStub]}, add: {imports: [AccountUserDisplay]}});
    realtime.set([
      {identity_id: 'pid_' + 'b'.repeat(51) + 'a', account_profile_id: '', departed: false, is_bot: true},
      {identity_id: 'pid_' + 'a'.repeat(51) + 'a', account_profile_id: '', departed: false, is_bot: false, username: 'bot-looking-name'},
    ]);
    const setBot = (isBot: boolean) => {
      const directory = page();
      directory.rows[1] = {...directory.rows[1], isBot};
      client.members.mockResolvedValue(directory);
    };
    setBot(true);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const badge = '[aria-label="Bot (automated system)"]';
    const memberRow = (name: string) => root.querySelector(`[aria-label="View ${name}"]`)!.closest('tr')!;
    expect(memberRow('Ben').querySelector(badge)).not.toBeNull();
    expect(memberRow('Ada').querySelector(badge)).toBeNull();
    expect(memberRow('Owner').querySelector(badge)).toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-label="View Ben"]')!.click(); await f.whenStable();
    expect(details().querySelector(badge)).not.toBeNull();
    setBot(false); resyncs.next(); await f.whenStable();
    expect(memberRow('Ben').querySelector(badge)).toBeNull();
    expect(details().querySelector(badge)).toBeNull();
    setBot(true); resyncs.next(); await f.whenStable();
    expect(memberRow('Ben').querySelector(badge)).not.toBeNull();
    expect(details().querySelector(badge)).not.toBeNull();
    scope.set(null); realtime.set([]); await f.whenStable();
    expect(root.querySelector(badge)).toBeNull();
    expect(details()).toBeNull();
  });
  it('keeps name decoration layers stable through presence and directory refreshes', async () => {
    TestBed.overrideComponent(CommunityMembersComponent, {remove: {imports: [ProfileStub]}, add: {imports: [AccountUserDisplay]}});
    
    const style = {effect: 'gradient' as const, type: 'horizontal' as const, animationSpeed: 8,
      colorStop1: '#123456', colorStop2: '#abcdef', letterSpacing: 0, outlineColor: '#ffffff', outlineWidth: 2};
    localProfile.set({identity_id: 'pid_' + 'a'.repeat(51) + 'a'});
    myUser.set({userID: toUUID('1'.repeat(64)), displayName: 'Ada', username: 'ada', displayNameStyle: style});
    realtime.set([{identity_id: 'pid_' + 'a'.repeat(51) + 'a', account_profile_id: '1'.repeat(64), departed: false, presence: 'online'}]);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const fill = root.querySelector<HTMLElement>('.display-name-fill')!;
    const outline = root.querySelector('.display-name-outline');
    const animation = fill.style.animation;
    // This retained directory uses the shared display's non-animated default.
    expect(animation).toBe('none');
    expect(fill.style.backgroundImage).toContain('gradient');
    realtime.update(rows => rows.map(row => ({...row, last_active_at_unix_ms: 2_000})));
    await f.whenStable();
    expect(root.querySelector('.display-name-fill')).toBe(fill);
    expect(fill.style.animation).toBe(animation);
    // Profile snapshots can be deserialized again without changing their style.
    myUser.update(user => ({...user!, username: 'ada-updated', displayNameStyle: {...style}}));
    resyncs.next(); await f.whenStable();
    expect(root.querySelector('.display-name-fill')).toBe(fill);
    expect(root.querySelector('.display-name-outline')).toBe(outline);
    expect(fill.style.animation).toBe(animation);
    expect(root.textContent).toContain('ada-updated');
    // Actual style changes must still reach the existing renderer.
    myUser.update(user => ({...user!, displayNameStyle: {...style, colorStop1: '#ff0000'}}));
    await f.whenStable();
    expect(fill.style.backgroundImage).toContain('rgb(255, 0, 0)');
    myUser.update(user => ({...user!, displayNameStyle: undefined}));
    await f.whenStable();
    expect(fill.style.animation).toBe('');
    expect(root.querySelector('.display-name-outline')).toBeNull();
  });
  it('adds and removes a lower role on the owner from the dialog using current native revisions', async () => {
    let members = page();
    let roles = catalog();
    roles.can_manage = false; // Assign Roles is independent of Manage Roles.
    const ownerRole = {...roles.rows[0], id: '9'.repeat(64), kind: 'owner' as const, name: 'owner', position: 100};
    roles.rows.push(ownerRole);
    members.rows[2].assignments = [{role_id: ownerRole.id, revision: '1'}];
    client.roles.mockImplementation(async () => roles);
    client.members.mockImplementation(async (_id, operation) => {
      if (operation.kind === 'list_members') return members;
      if (operation.kind === 'moderate_member') throw new Error('Unexpected moderation in role test');
      const owner = members.rows[2];
      const assignments = operation.kind === 'assign_role'
        ? [...owner.assignments, {role_id: operation.role_id, revision: '1'}]
        : owner.assignments.filter(assignment => assignment.role_id !== operation.role_id);
      members = {...members, policy_revision: (BigInt(members.policy_revision) + 1n).toString(), rows: [...members.rows.slice(0, 2), {...owner, assignments}]};
      roles = {...roles, policy_revision: members.policy_revision};
      return {kind: 'saved', operation_id: operation.operation_id, policy_revision: members.policy_revision, exact_replay: false};
    });
    const f = await mount();
    f.nativeElement.querySelector('[aria-label="View Owner"]').click(); await f.whenStable();
    expect(details().textContent).not.toMatch(/Report history|Punishment history|Policy changes by this member/);
    expect(details().querySelector('[aria-label="Remove owner"]')).toBeNull();
    await chooseSelect(details(), '#member-add-role', roleId);
    details().querySelector<HTMLButtonElement>('[aria-label="Add selected role"]')!.click(); await f.whenStable();
    expect(client.members).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'assign_role', member_id: 'pid_' + 'f'.repeat(51) + 'a', role_id: roleId, expected_role_revision: '7', expected_policy_revision: '10'}));
    expect(details().textContent).toContain('Helpers');
    details().querySelector<HTMLButtonElement>('[aria-label="Remove Helpers"]')!.click(); await f.whenStable();
    expect(client.members).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'unassign_role', member_id: 'pid_' + 'f'.repeat(51) + 'a', expected_policy_revision: '11', expected_role_revision: '7', expected_assignment_revision: '1'}));
    expect(members.rows[2].assignments).toEqual([{role_id: ownerRole.id, revision: '1'}]);
    expect((await axe.run(details().closest('[role="dialog"]')!, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('offers only eligible roles, allows removal without delegation, and preserves protected assignments', async () => {
    const roles = catalog(), members = page();
    const custom = roles.rows[0];
    roles.rows.push(...[
      {...custom, id: '3'.repeat(64), name: 'Managed', kind: 'bot' as const},
      {...custom, id: '4'.repeat(64), name: 'Equal', position: 20},
      {...custom, id: '5'.repeat(64), name: 'Higher', position: 21},
      {...custom, id: '6'.repeat(64), name: 'Excessive', permissions: (1n << 39n).toString()},
      {...custom, id: '7'.repeat(64), name: 'everyone', kind: 'everyone' as const, position: 0},
    ]);
    members.delegable_permissions = '1';
    members.rows[0].assignments = roles.rows.slice(1).map(role => ({role_id: role.id, revision: '4'}));
    client.roles.mockResolvedValue(roles); client.members.mockResolvedValue(members);
    const f = await mount();
    f.nativeElement.querySelector('[aria-label="View Ada"]').click(); await f.whenStable();
    for (const name of ['Managed', 'Equal', 'Higher', 'everyone']) expect(details().querySelector(`[aria-label="Remove ${name}"]`)).toBeNull();
    expect(details().querySelector('[aria-label="Remove Excessive"]')).not.toBeNull();
    members.rows[0] = {...members.rows[0], assignments: []};
    resyncs.next(); await f.whenStable();
    const options = await openSelect(details(), '#member-add-role');
    expect(options.map(optionValue)).toEqual([roleId]);
    options[0].click(); await f.whenStable();
    members.rows[0] = {...members.rows[0], can_assign_roles: false};
    resyncs.next(); await f.whenStable();
    expect(details().querySelector('#member-add-role')).toBeNull();
    expect(details().querySelector('[aria-label^="Remove "]')).toBeNull();
    members.rows[0] = {...members.rows[0], can_assign_roles: true, state: 'suspended'};
    resyncs.next(); await f.whenStable();
    expect(details().querySelector('#member-add-role')).toBeNull();
    expect(details().querySelector('[aria-label^="Remove "]')).toBeNull();
  });
  it('blocks additions at the assignment limit while allowing removal', async () => {
    const members = page();
    members.rows[0].assignments = [{role_id: roleId, revision: '1'}, ...Array.from({length: 31}, (_, index) => ({role_id: (index + 100).toString(16).padStart(64, '0'), revision: '1'}))];
    client.members.mockResolvedValue(members);
    const f = await mount();
    f.nativeElement.querySelector('[aria-label="View Ada"]').click(); await f.whenStable();
    expect(details().textContent).toContain('reached the role assignment limit');
    expect(details().querySelector('#member-add-role')).toBeNull();
    expect(details().querySelector<HTMLButtonElement>('[aria-label="Remove Helpers"]')!.disabled).toBe(false);
  });
  it('retains the exact request for an uncertain save and blocks additional changes until retry', async () => {
    const f = await mount();
    f.nativeElement.querySelector('[aria-label="View Ada"]').click(); await f.whenStable();
    await chooseSelect(details(), '#member-add-role', roleId);
    client.members.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    details().querySelector<HTMLButtonElement>('[aria-label="Add selected role"]')!.click(); await f.whenStable();
    const operation = client.members.mock.calls.at(-1)![1];
    expect(operation.kind).toBe('assign_role');
    expect(details().querySelector<HTMLButtonElement>('[aria-label="Add selected role"]')!.disabled).toBe(true);
    expect(f.componentInstance.isPending()).toBe(true);
    const calls = client.members.mock.calls.length;
    resyncs.next(); policyChanges.next(); await f.whenStable();
    expect(client.members).toHaveBeenCalledTimes(calls);
    [...details().querySelectorAll('button')].find(button => button.textContent?.trim() === 'Retry role change')!.click(); await f.whenStable();
    expect(client.members.mock.calls[calls]).toEqual(['alpha', operation]);
    expect(f.componentInstance.isPending()).toBe(false);
    expect(details().textContent).toContain('Role added.');
  });
  it('renders the role view bundled with members when the earlier read is older', async () => {
    client.members.mockResolvedValue({...page(),policy_revision:'11',role_catalog:{...catalog(),policy_revision:'11'}});
    const f=await mount();
    expect(f.nativeElement.querySelector('[aria-label="View Ada"]')).toBeTruthy();
    expect(f.nativeElement.textContent).not.toContain('Membership or roles changed');
  });
  it('refreshes stale revisions after a conflict and requires a new user action', async () => {
    const f = await mount();
    f.nativeElement.querySelector('[aria-label="View Ada"]').click(); await f.whenStable();
    await chooseSelect(details(), '#member-add-role', roleId);
    client.roles.mockResolvedValue({...catalog(), policy_revision: '11'});
    client.members.mockResolvedValue({...page(), policy_revision: '11'});
    client.members.mockResolvedValueOnce({kind: 'error', code: 'conflict'});
    details().querySelector<HTMLButtonElement>('[aria-label="Add selected role"]')!.click(); await f.whenStable();
    expect(details().textContent).toContain('Review the refreshed roles');
    expect(client.members.mock.calls.filter(([, operation]) => operation.kind === 'assign_role')).toHaveLength(1);
    details().querySelector<HTMLButtonElement>('[aria-label="Add selected role"]')!.click(); await f.whenStable();
    const assignments = client.members.mock.calls.map(([, operation]) => operation).filter(operation => operation.kind === 'assign_role');
    expect(assignments[1].expected_policy_revision).toBe('11');
    expect(assignments[1].operation_id).not.toBe(assignments[0].operation_id);
  });
  it('keeps the member dialog open when a removed role no longer matches the table filter', async () => {
    parameters.next(convertToParamMap({role: roleId}));
    const assigned = page(); assigned.rows[0].assignments = [{role_id: roleId, revision: '3'}];
    client.members.mockResolvedValue(assigned);
    const f = await mount();
    f.nativeElement.querySelector('[aria-label="View Ada"]').click(); await f.whenStable();
    client.roles.mockResolvedValue({...catalog(), policy_revision: '11'});
    client.members.mockImplementation(async (_id, operation) => operation.kind !== 'list_members'
      ? {kind: 'saved', operation_id: operation.operation_id, policy_revision: '11', exact_replay: false}
      : {...page(), policy_revision: '11', rows: operation.filter.role_id ? [] : [page().rows[0]], total_matches: operation.filter.role_id ? 0 : 1});
    details().querySelector<HTMLButtonElement>('[aria-label="Remove Helpers"]')!.click(); await f.whenStable();
    expect(details().querySelector('.member-detail-heading')?.textContent).toContain('Ada');
    expect(details().querySelector('[aria-label="Remove Helpers"]')).toBeNull();
    expect(f.nativeElement.textContent).toContain('No members match these filters.');
  });
  it('filters locally without disclosing labels and exposes accessible member details', async () => {
    const directory=page(); directory.rows[0]={...directory.rows[0],state:'suspended',assignments:[{role_id:roleId,revision:'1'}]}; client.members.mockResolvedValue(directory);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    expect(root.querySelector('thead input, thead hlm-select-trigger')).toBeNull();
    for (const column of ['Status', 'Roles']) {
      const trigger = root.querySelector<HTMLButtonElement>(`button[aria-label="Filter ${column}"]`)!;
      expect(trigger.closest('th')?.textContent).toContain(column);
      expect(trigger.querySelector('ng-icon')).not.toBeNull();
    }
    expect(root.querySelector('#members-heading')?.textContent).toBe('Members');
    expect(root.querySelector('#members-heading')?.parentElement?.contains(root.querySelector('#member-search'))).toBe(true);
    expect(root.querySelector('th[aria-sort]')?.getAttribute('aria-sort')).toBe('none');
    const search = root.querySelector<HTMLInputElement>('#member-search')!; search.value = 'Ada'; search.dispatchEvent(new Event('input', {bubbles: true}));
    // Let the debounced search finish before immediate filter changes can
    // produce the same rows and leave another table refresh pending.
    await vi.waitFor(() => expect(f.componentInstance['page']()?.rows.map(row => row.display_name)).toEqual(['Ada']));
    await f.whenStable();
    let popup = await openFilter(root, 'Roles');
    popup.querySelector<HTMLElement>('[role=checkbox][aria-label=Helpers]')!.click(); await closeFilter(popup);
    popup = await openFilter(root, 'Status');
    popup.querySelector<HTMLElement>('[role=checkbox][aria-label=Active]')!.click(); await closeFilter(popup);
    await vi.waitFor(() => expect(f.componentInstance['page']()?.rows.map(row => row.display_name)).toEqual(['Ada'])); await f.whenStable();
    expect(client.members).toHaveBeenLastCalledWith('alpha', {kind: 'list_members', filter: {search: '', role_id: null, state: null}, cursor: null, limit: 50});
    expect(f.debugElement.query(By.directive(HlmTable))).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('#member-search')?.value).toBe('Ada');
    popup = await openFilter(root, 'Roles');
    expect((await axe.run(popup.parentElement!, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    await closeFilter(popup);
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('#member-sort')).toBeNull();
    expect(root.textContent).not.toContain('Apply filters');
    expect(f.debugElement.query(By.directive(HlmPagination))).not.toBeNull();
    expect(f.debugElement.queryAll(By.directive(HlmPaginationLink))).toHaveLength(2);
    expect(root.querySelector('nav[aria-label="Member pages"]  .pagination-range')?.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);
    expect([...root.querySelectorAll('button')].some(button => /refresh/i.test(button.textContent ?? ''))).toBe(false);
    expect(root.querySelector('hlm-checkbox')).toBeNull();
    expect(root.querySelector('#assignment-role')).toBeNull();
    expect(root.textContent).not.toContain('Assign to selected');
    expect(root.textContent).not.toContain('Remove from selected');
    expect(root.textContent).not.toContain('/ 20 selected');
    expect(root.textContent).not.toContain('Membership status is separate from online presence.');
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click(); await f.whenStable();
    await vi.waitFor(() => expect(details()).not.toBeNull());
    expect(root.textContent).not.toContain('Role assignments');
    expect([...root.querySelectorAll('button')].some(button => /Assign role|Remove role/.test(button.textContent ?? ''))).toBe(false);
    expect(client.members.mock.calls.every(([, operation]) => operation.kind === 'list_members')).toBe(true);
    expect(root.querySelector('.member-facts')).toBeNull();
    expect(details().closest('[role="dialog"]')).not.toBeNull();
    expect(details().textContent).toContain('Ada');
    expect(details().textContent).not.toContain('a'.repeat(12));
    expect((await axe.run(details().closest('[role="dialog"]')!, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    await closeDetails();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });

  it('dismisses details with Escape, returns focus, and opens another member without inline details', async () => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const trigger = root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!;
    trigger.focus(); trigger.click(); await f.whenStable();
    expect(details().querySelector('.member-detail-heading')?.textContent).toContain('Ada');
    expect(root.querySelector('.member-facts')).toBeNull();
    details().dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true}));
    await f.whenStable();
    await vi.waitFor(() => expect(details()).toBeNull());
    expect(document.activeElement).toBe(trigger);
    resyncs.next(); await f.whenStable();
    expect(details()).toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-label="View Ben"]')!.click(); await f.whenStable();
    expect(details().querySelector('.member-detail-heading')?.textContent).toContain('Ben');
    await closeDetails();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('shows assigned role chips in the dialog and updates them live', async () => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click(); await f.whenStable();
    expect(details().querySelector('.role-chips')?.textContent).toContain('No role assignments');
    const updated = page(); updated.rows[0].assignments = [{role_id: roleId, revision: '1'}];
    client.members.mockResolvedValue(updated); resyncs.next(); await f.whenStable();
    expect(details().querySelector('.role-chip')?.textContent).toContain('Helpers');
    expect(details().querySelector('.role-dot')).toBeNull();
    expect(details().querySelector('.role-chip')?.classList.contains('editor-mention')).toBe(true);
    expect(details().querySelector('.role-chip')?.textContent).not.toContain('@');
    expect((details().querySelector('.role-chip') as HTMLElement).style.getPropertyValue('--channel-mention-color')).toBe('#778899');
    expect(details().querySelector('.role-chips')?.textContent).not.toContain('No role assignments');
    client.members.mockResolvedValue(page()); resyncs.next(); await f.whenStable();
    expect(details().querySelector('.role-chips')?.textContent).toContain('No role assignments');
  });

  it('shows the signed-in display name and username without a realtime account link and updates member details', async () => {
    localProfile.set({identity_id: 'pid_' + 'f'.repeat(51) + 'a'});
    myUser.set({displayName: 'Matt Example', username: 'matt'});
    const members = page(); members.rows[2].display_name = 'You';
    client.members.mockResolvedValue(members);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const ownRow = root.querySelectorAll('tbody tr')[2];
    expect(ownRow.textContent).toContain('Matt Example');
    expect(ownRow.textContent).toContain('matt');
    expect(ownRow.textContent).not.toContain('You');
    expect(root.querySelectorAll('tbody tr')[0].textContent).toContain('Ada');
    ownRow.querySelector<HTMLButtonElement>('button')!.click(); await f.whenStable();
    expect(document.querySelector('.member-detail-heading')?.textContent).toContain('Matt Example');
    expect(details().querySelector('pm-user-display')?.textContent).toContain('matt');
    myUser.set({displayName: 'Updated Name', username: 'updated'}); await f.whenStable();
    expect(ownRow.textContent).toContain('Updated Name');
    expect(ownRow.textContent).toContain('updated');
    expect(document.querySelector('.member-detail-heading')?.textContent).toContain('Updated Name');
    expect(details().querySelector('pm-user-display')?.textContent).toContain('updated');
    expect(profiles.loadUserSummaries).toHaveBeenCalledWith(members.rows.map(row => row.id));
  });

  it('matches the header presence without a community snapshot and ignores a stale self observation', async () => {
    const currentStatus = signal('online');
    const accountId = toUUID('11111111-1111-4111-8111-111111111111');
    localProfile.set({identity_id: 'pid_' + 'a'.repeat(51) + 'a'});
    myUser.set({userID: accountId, displayName: 'Ada', username: 'ada', presenceVisible: true});
    TestBed.configureTestingModule({providers: [
      {provide: PresenceService, useClass: PresenceService},
      {provide: PrototypeCoordinator, useValue: {communityRealtime: realtime}},
      {provide: LoginService, useValue: {authenticated: () => true}},
      {provide: MessageBoardService, useValue: {currentUser: () => ({userID: accountId, status: currentStatus()})}},
    ]});
    TestBed.overrideComponent(CommunityMembersComponent, {remove: {imports: [ProfileStub]}, add: {imports: [AccountUserDisplay]}});
    const header = TestBed.createComponent(AccountUserDisplay);
    header.componentRef.setInput('userID', accountId);
    header.componentRef.setInput('userSnapshot', myUser());
    header.componentRef.setInput('clickable', false);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const headerStatus = () => header.nativeElement.querySelector('.status-indicator')?.getAttribute('data-status');
    const tableStatus = () => root.querySelector('tbody tr .status-indicator')?.getAttribute('data-status');
    expect(headerStatus()).toBe('online'); expect(tableStatus()).toBe(headerStatus());
    realtime.set([{identity_id: 'pid_' + 'a'.repeat(51) + 'a', account_profile_id: '', departed: false, presence: 'offline'}]);
    await f.whenStable(); expect(tableStatus()).toBe(headerStatus());
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click(); await f.whenStable();
    for (const status of ['away', 'busy', 'offline']) {
      currentStatus.set(status); await f.whenStable();
      expect(tableStatus()).toBe(headerStatus());
      expect(details().querySelector('.status-indicator')?.getAttribute('data-status')).toBe(headerStatus());
      expect(details().querySelector('.member-facts')?.textContent).toContain(status === 'offline' ? 'Offline or hidden' : status);
    }
    await closeDetails(); currentStatus.set('online');
    const search = root.querySelector<HTMLInputElement>('#member-search')!;
    search.value = 'online'; search.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.waitFor(() => expect(f.componentInstance['page']()?.rows.map(row=>row.display_name)).toEqual(['Ada']));
    expect(client.members.mock.calls.at(-1)?.[1]).toMatchObject({filter:{search:'',role_id:null,state:null}});
  });

  it('uses the shared presence indicator, updates live, and honors visibility and blocking', async () => {
    const blocked = signal(false);
    TestBed.configureTestingModule({providers: [
      {provide: BlockService, useValue: {isInteractionBlocked: () => blocked()}},
    ]});
    TestBed.overrideComponent(CommunityMembersComponent, {remove: {imports: [ProfileStub]}, add: {imports: [AccountUserDisplay]}});
    localProfile.set({identity_id: 'pid_' + 'a'.repeat(51) + 'a'});
    myUser.set({userID: toUUID('11111111-1111-4111-8111-111111111111'), displayName: 'Ada', presenceVisible: true});
    const observation = {identity_id: 'pid_' + 'a'.repeat(51) + 'a', account_profile_id: '', departed: false, presence: 'online'};
    realtime.set([observation]);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const indicator = () => root.querySelector('tbody tr')?.querySelector('.status-indicator');
    expect(indicator()?.getAttribute('data-status')).toBe('online');
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click(); await f.whenStable();
    expect(details().querySelector('pm-user-display .avatar-initials')?.textContent).toBe('A');
    expect(details().querySelector('.status-indicator')?.getAttribute('data-status')).toBe('online');
    expect((await axe.run(details().closest('[role="dialog"]')!, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    realtime.set([{...observation, presence: 'away'}]); await f.whenStable();
    expect(indicator()?.getAttribute('aria-label')).toBe('Presence: away');
    expect(details().querySelector('.status-indicator')?.getAttribute('data-status')).toBe('away');
    myUser.update(user => ({...user!, presenceVisible: false})); await f.whenStable();
    expect(indicator()).toBeNull();
    expect(details().querySelector('.status-indicator')).toBeNull();
    myUser.update(user => ({...user!, presenceVisible: true})); blocked.set(true); await f.whenStable();
    expect(indicator()).toBeNull();
    blocked.set(false); realtime.set([{...observation, presence: 'offline'}]); await f.whenStable();
    expect(indicator()?.getAttribute('data-status')).toBe('offline');
    realtime.set([{...observation, departed: true}]); await f.whenStable();
    expect(indicator()?.getAttribute('data-status')).toBe('offline');
  });

  it('shows visible community activity independently of a device presence report', async () => {
    const members=page();members.rows[0].lastActiveAtMs=1_700_000_000_000;members.rows[0].managedBotRole=true;client.members.mockResolvedValue(members);
    const f=await mount(), root:HTMLElement=f.nativeElement;
    const row={identity_id:'pid_' + 'a'.repeat(51) + 'a',account_profile_id:'',departed:false,presence:'away',last_active_at_unix_ms:1_700_000_000_000};
    realtime.set([row]);root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click();await f.whenStable();
    const facts=()=>document.querySelector('.member-facts')!.textContent!;
    const lastActive=()=>root.querySelectorAll('tbody tr')[0].querySelectorAll('td')[3];
    expect(root.querySelector('[title="Managed bot role"]')?.textContent?.trim()).toBe('Ada');
    expect(root.querySelectorAll('th')[3].textContent).toContain('Last action');
    expect(lastActive().textContent).toContain('2023');
    expect(lastActive().querySelector('time')?.getAttribute('datetime')).toMatch(/^2023-11-14T/);
    expect(root.querySelectorAll('tbody tr')[1].querySelectorAll('td')[3].textContent).toContain('Unknown');
    expect(facts()).toContain('Last community action');
    expect(facts()).toContain('away');expect(facts()).toContain('2023');
    realtime.set([{...row,presence:'offline'}]);await f.whenStable();
    expect(facts()).toContain('Offline or hidden');expect(facts()).toContain('2023');
    expect(lastActive().textContent).toContain('2023');
    realtime.set([{...row,departed:true}]);await f.whenStable();
    expect(lastActive().textContent).toContain('2023');
    scope.set(null);await f.whenStable();expect(document.querySelector('.member-facts')).toBeNull();
  });

  it('renders the managed bot role once in the directory and details while preserving custom roles', async () => {
    const members=page(), bot=members.rows[0], roles=catalog();
    bot.managedBotRole=true;
    const customAssignments=[...bot.assignments];
    bot.assignments.push({role_id:'bot:'+bot.id,revision:'10'});
    roles.rows.push({...roles.rows[0],id:'bot:'+bot.id,kind:'bot',name:bot.id});
    client.members.mockResolvedValue(members);client.roles.mockResolvedValue(roles);
    const f=await mount(), root:HTMLElement=f.nativeElement;
    const row=root.querySelector('tbody tr')!;
    expect(row.querySelectorAll('.role-chip')).toHaveLength(customAssignments.length+1);
    expect(row.querySelector('.role-chips')?.textContent).not.toContain(bot.id);
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click();await f.whenStable();
    const chips=document.querySelector('.member-facts .role-chips')!;
    expect(chips.querySelectorAll('.role-chip')).toHaveLength(customAssignments.length+1);
    expect(chips.textContent).not.toContain(bot.id);
    expect(bot.assignments).toHaveLength(customAssignments.length+1);
  });

  it('drops a late member page after switching the authenticated community', async () => {
    let finish!: (result: CommunityMemberResult) => void;
    client.members.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    client.members.mockResolvedValueOnce({kind:'error',code:'activation_required'});
    const f = TestBed.createComponent(CommunityMembersComponent); f.detectChanges(); await vi.waitFor(() => expect(finish).toBeTypeOf('function')); scope.set({id: 'beta'}); finish(page()); await f.whenStable();
    expect(f.nativeElement.textContent).not.toContain('Ada');
  });

  it.each(['Community joined', 'Last action'])('sorts the complete directory by %s before pagination, with unknowns last', async (heading) => {
    const rows = Array.from({length: 52}, (_, index) => ({...page().rows[0],
      id: (index + 1).toString(16).padStart(64, '0'), display_name: `Member ${index}`,
      joinedAtMs: index===0?null:index*60_000,lastActiveAtMs:index===0?null:index*60_000,
    }));
    realtime.set(rows.slice(1).map((row, index) => ({identity_id: row.id, account_profile_id: '', departed: false,
      presence: 'online', last_active_at_unix_ms: (index + 1) * 60_000})));
    client.members.mockImplementation(async (_id, operation) => {
      const second = operation.kind === 'list_members' && operation.cursor !== null;
      return {...page(), rows: second ? rows.slice(50) : rows.slice(0, 50), total_matches: 52,
        next_cursor: second ? null : 'page_v05-50'};
    });
    const f = await mount(), root = f.nativeElement as HTMLElement;
    const button = (name: string) => root.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
    const names = () => [...root.querySelectorAll('tbody tr td:first-child')].map(cell => cell.textContent!.trim());
    expect(button(`Sort ${heading} ascending`)).not.toBeNull();
    button(`Sort ${heading} ascending`).click(); await f.whenStable();
    expect(names()[0]).toBe('Member 1'); expect(names().at(-1)).toBe('Member 50');
    const calls = client.members.mock.calls.length;
    [...root.querySelectorAll('button')].find(b => b.textContent?.includes('Next page'))!.click(); await f.whenStable();
    expect(names()).toEqual(['Member 51', 'Member 0']);
    expect(client.members.mock.calls.length).toBe(calls);
    button(`Sort ${heading} descending`).click(); await f.whenStable();
    expect(names()[0]).toBe('Member 51');
    [...root.querySelectorAll('button')].find(b => b.textContent?.includes('Next page'))!.click(); await f.whenStable();
    expect(names()).toEqual(['Member 1', 'Member 0']);
  });

  it('renders community join dates with muted elapsed time and the five-minute boundary', async () => {
    const now = 1_800_000_000_000;
    const value = page();
    value.rows[0].joinedAtMs=now-29*60*60_000;value.rows[0].lastActiveAtMs=now-299_999;
    client.members.mockResolvedValue(value);
    realtime.set([{identity_id: 'pid_' + 'a'.repeat(51) + 'a', account_profile_id: '', departed: false, presence: 'online', last_active_at_unix_ms: now - 299_999}]);
    const f = await mount();
    const component = f.componentInstance as any;
    component.now.set(now); f.detectChanges();
    const cells = (f.nativeElement as HTMLElement).querySelector('tbody tr')!.querySelectorAll('td');
    expect(cells[4].querySelector('time')).not.toBeNull();
    expect(cells[4].querySelector('.date-elapsed')?.textContent).toBe('1d 5hrs ago');
    expect(cells[3].querySelector('.date-elapsed')?.textContent).toBe('just now');
    component.now.set(now + 1); f.detectChanges();
    expect(cells[3].querySelector('.date-elapsed')?.textContent).toBe('5mins ago');
  });

  it('hydrates only the current page through verified account links in one batch and shows recorded dates',async()=>{
    const account='11111111-1111-4111-8111-111111111111';
    realtime.set([{identity_id:'pid_' + 'a'.repeat(51) + 'a',account_profile_id:account,departed:false},{identity_id:'pid_' + 'b'.repeat(51) + 'a',account_profile_id:account,departed:false},{identity_id:'c'.repeat(64),account_profile_id:'22222222-2222-4222-8222-222222222222',departed:false}]);
    const value=page();value.rows[0].joinedAtMs=1717243200000;client.members.mockResolvedValue(value);
    const f=await mount(),root=f.nativeElement as HTMLElement;
    expect(profiles.loadUserSummaries).toHaveBeenCalledTimes(1);expect(profiles.loadUserSummaries).toHaveBeenCalledWith(value.rows.map(row => row.id));
    root.querySelector<HTMLButtonElement>('[aria-label="View Ada"]')!.click();await f.whenStable();expect(details().textContent).toContain('2024'); await closeDetails();
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Member ascending"]')!.click();await f.whenStable();expect(root.querySelector('[aria-sort=ascending]')?.textContent).toContain('Member');
    scope.set(null);await f.whenStable();expect(root.querySelector('table')).toBeNull();expect(document.querySelector('.member-detail-heading')).toBeNull();expect(profiles.loadUserSummaries.mock.calls.every(([ids])=>JSON.stringify(ids)===JSON.stringify(value.rows.map(row => row.id)))).toBe(true);
  });

  it('opens a linked member without the removed history actions',async()=>{
    const member='pid_' + 'a'.repeat(51) + 'a';parameters.next(convertToParamMap({member}));const f=await mount(),root=f.nativeElement as HTMLElement;
    expect(client.members).toHaveBeenCalledWith('alpha',{kind:'list_members',filter:{search:'',state:null,role_id:null},cursor:null,limit:50});
    expect(document.querySelector('.member-detail-heading')?.textContent).toContain('Ada');
    expect(details().textContent).not.toMatch(/Report history|Punishment history|Policy changes by this member/);
    await closeDetails(); resyncs.next(); await f.whenStable(); expect(details()).toBeNull();
    client.members.mockClear();parameters.next(convertToParamMap({member:'invalid'}));await f.whenStable();expect(client.members).not.toHaveBeenCalled();expect(root.querySelector('tbody')?.textContent).not.toContain('Ada');expect(root.textContent).toContain('member link is invalid');
  });
  it.each([['policy', policyChanges], ['live', resyncs]] as const)('updates changed membership from %s notifications while preserving the applied directory filter', async (_kind, changes) => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const search = root.querySelector<HTMLInputElement>('#member-search')!;
    search.value = 'Ada'; search.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.waitFor(() => expect(f.componentInstance['page']()?.rows.map(row => row.display_name)).toEqual(['Ada'])); await f.whenStable();
    const updated = page(); updated.total_matches = 1; updated.rows = [{...updated.rows[0], assignments:[{role_id:roleId, revision:'1'}]}];
    client.members.mockResolvedValueOnce(updated);
    changes.next(); await f.whenStable();
    expect(client.members).toHaveBeenLastCalledWith('alpha', expect.objectContaining({filter:{search:'',role_id:null,state:null},cursor:null}));
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(root.textContent).not.toContain('Membership or roles changed');
    expect(root.textContent).toContain('Helpers');
  });

  it('searches shared names and presence locally and updates visibility without disclosing labels', async () => {
    const blocked=signal(false);
    TestBed.overrideProvider(BlockService,{useValue:{isInteractionBlocked:()=>blocked()}});
    const ownId=page().rows[0].id;
    localProfile.set({identity_id:ownId});
    myUser.set({userID:toUUID('11111111-1111-4111-8111-111111111111'),displayName:'Ada',username:'ada-user',presenceVisible:true});
    const own={identity_id:ownId,account_profile_id:'',departed:false,presence:'online'};
    realtime.set([own]);
    const f=await mount(),root:HTMLElement=f.nativeElement;
    const search=root.querySelector<HTMLInputElement>('#member-search')!;
    search.value='ada online'; search.dispatchEvent(new Event('input',{bubbles:true}));
    await vi.waitFor(()=>expect(f.componentInstance['page']()?.rows.map(row=>row.id)).toEqual([ownId]));
    realtime.set([{...own,presence:'away'}]); await f.whenStable();
    await vi.waitFor(()=>expect(f.componentInstance['page']()?.total_matches).toBe(0));
    realtime.set([own]); await f.whenStable();
    await vi.waitFor(()=>expect(f.componentInstance['page']()?.total_matches).toBe(1));
    myUser.update(user=>({...user!,presenceVisible:false})); await f.whenStable();
    await vi.waitFor(()=>expect(f.componentInstance['page']()?.total_matches).toBe(0));
    myUser.update(user=>({...user!,presenceVisible:true})); blocked.set(true); await f.whenStable();
    expect(f.componentInstance['page']()?.total_matches).toBe(0);
    search.value=''; search.dispatchEvent(new Event('input',{bubbles:true}));
    await vi.waitFor(()=>expect(f.componentInstance['page']()?.total_matches).toBe(3));
    expect(client.members.mock.calls.every(([,op])=>op.kind==='list_members'&&op.filter.search===''&&!op.filter.search_labels)).toBe(true);
  });

  function pagedDirectory() {
    const rows=Array.from({length:53},(_,index)=>({...page().rows[0],id:`pid_${index.toString(32).split('').map(c=>'abcdefghijklmnopqrstuvwxyz234567'[parseInt(c,32)]).join('').padStart(51,'a')}a`,display_name:`Member ${String(index).padStart(2,'0')}`,
      state:(index%2?'suspended':'active') as 'active'|'suspended',assignments:index%2?[{role_id:roleId,revision:'1'}]:[]}));
    client.members.mockImplementation(async(_id,op)=>{const offset=op.kind==='list_members'&&op.cursor?Number(op.cursor):0;
      return {...page(),rows:rows.slice(offset,offset+4),total_matches:rows.length,next_cursor:offset+4<rows.length?String(offset+4):null};});
    return rows;
  }
  it('assembles producer pages, paginates locally and displays an empty filtered result',async()=>{
    pagedDirectory(); const f=await mount(),root:HTMLElement=f.nativeElement;
    const button=(text:string)=>[...root.querySelectorAll('button')].find(b=>b.textContent?.trim()===text)!;
    expect(root.querySelectorAll('tbody tr')).toHaveLength(50);
    const calls=client.members.mock.calls.length;
    button('Next page').click(); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(root.querySelector('.pagination-range')?.textContent).toContain('51\u201353 of 53');
    expect(client.members).toHaveBeenCalledTimes(calls);
    button('Previous page').click(); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(50);
    expect(client.members).toHaveBeenCalledTimes(calls);
    const search=root.querySelector<HTMLInputElement>('#member-search')!;
    search.value='missing member'; search.dispatchEvent(new Event('input',{bubbles:true}));
    await vi.waitFor(()=>expect(root.querySelector('tbody')?.textContent).toContain('No members match these filters.'));
    expect(button('Next page').disabled).toBe(true); expect(button('Previous page').disabled).toBe(true);
  });
  it.each(['Member','Status','Roles'])('sorts %s locally in both directions and resets pagination',async(label)=>{
    const rows=pagedDirectory(); const f=await mount(),root:HTMLElement=f.nativeElement;
    const next=[...root.querySelectorAll('button')].find(b=>b.textContent?.trim()==='Next page')!;
    next.click(); await f.whenStable(); expect(root.querySelector('.pagination-range')?.textContent).toContain('51\u201353');
    root.querySelector<HTMLButtonElement>(`[aria-label="Sort ${label} ascending"]`)!.click(); await f.whenStable();
    expect(root.querySelector('.pagination-range')?.textContent).toContain('1\u201350');
    expect(root.querySelector('[aria-sort=ascending]')?.textContent).toContain(label);
    const first=f.componentInstance['page']()!.rows[0];
    expect(label==='Member'?first.display_name:label==='Status'?first.state:first.assignments.length).toBe(label==='Member'?rows[0].display_name:label==='Status'?'active':0);
    root.querySelector<HTMLButtonElement>(`[aria-label="Sort ${label} descending"]`)!.click(); await f.whenStable();
    expect(root.querySelector('[aria-sort=descending]')?.textContent).toContain(label);
    const last=f.componentInstance['page']()!.rows[0];
    expect(label==='Member'?last.display_name:label==='Status'?last.state:last.assignments.length).toBe(label==='Member'?rows.at(-1)!.display_name:label==='Status'?'suspended':1);
    expect(client.members.mock.calls.every(([,op])=>op.kind==='list_members'&&!op.filter.sort_by&&!op.filter.search)).toBe(true);
  });

  it('keeps header filters usable while loading and discards superseded responses', async () => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    let finish!: (result: CommunityMemberResult) => void;
    client.members.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const search = root.querySelector<HTMLInputElement>('#member-search')!;
    search.value = 'Old'; search.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(search.disabled).toBe(false);
    client.members.mockResolvedValueOnce({...page(), total_matches: 1, rows: [{...page().rows[0], display_name: 'New result'}]});
    search.value = 'New'; search.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.waitFor(() => expect(root.querySelector('tbody')?.textContent).toContain('New result'));
    await f.whenStable();
    finish({...page(), total_matches: 1, rows: [{...page().rows[0], display_name: 'Old result'}]}); await f.whenStable();
    expect(root.querySelector('tbody')?.textContent).toContain('New result');
    expect(root.querySelector('tbody')?.textContent).not.toContain('Old result');
    expect(root.querySelector('#member-search')).toBe(search);
  });

  it('coalesces live and policy changes while the directory is loading', async () => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    let finish!: (value: CommunityMemberResult) => void;
    client.members.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const before = client.members.mock.calls.length;
    resyncs.next(); await vi.waitFor(() => expect(client.members).toHaveBeenCalledTimes(before + 1)); policyChanges.next(); resyncs.next();
    const old = page(); old.rows[0] = {...old.rows[0], display_name:'Superseded member'};
    finish(old); await f.whenStable();
    await vi.waitFor(()=>expect(client.members).toHaveBeenCalledTimes(before + 2)); await f.whenStable();
    expect(root.textContent).not.toContain('Superseded member');
    f.destroy();
    const after = client.members.mock.calls.length;
    resyncs.next(); policyChanges.next();
    expect(client.members).toHaveBeenCalledTimes(after);
  });

});
