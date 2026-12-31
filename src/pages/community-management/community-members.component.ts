import {ManagementLoadRetry} from './management-load-retry';
import {ConversationReadSupersededError} from '@core/services/api.service';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {CommunityOwnership, CommunityOwnershipService} from '@core/services/community-ownership.service';
import {OwnershipTransferDialog} from '@shared/components/ownership-transfer-dialog/ownership-transfer-dialog';
import {AppNotificationService} from '@core/services/app-notification.service';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {reportError} from '@core/services/report-error';
import {debounceTime, merge} from 'rxjs';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucideSearch} from '@ng-icons/lucide';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {provideBrnPopoverDefaultOptions} from '@spartan-ng/brain/popover';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {CellContext, ColumnDef, FlexRender, injectTable, rowSortingFeature, SortingState, tableFeatures} from '@tanstack/angular-table';
import {channelMentionPalette} from '@shared/utils/message-mentions';
import {roleIconUrl} from '@core/interfaces/role-icon';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {DatePipe} from '@angular/common';
import {UserDisplayComponent as AccountUserDisplay, UserDisplaySnapshot} from '@shared/components/user-display/user-display';
import {UserService} from '@core/services/user.service';
import {BlockService} from '@core/services/block.service';
import {PresenceService} from '@core/services/presence.service';
import {toUUID} from '@core/utils/uuid.utils';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import type {CommunityRealtimeProfile} from '@core/interfaces/prototype-api';
import {COMMUNITY_ADMIN_ERRORS, CommunityAdminErrorCode, CommunityAssignmentOperation, CommunityRemovalOperation, CommunityMember, CommunityMemberFilter, CommunityMemberPage, CommunityMemberResult, CommunityMemberState, CommunityRoleCatalog} from '@core/interfaces/community-admin-api';

const memberTableFeatures = tableFeatures({rowSortingFeature});
type MemberCellTemplate = TemplateRef<{$implicit: CellContext<typeof memberTableFeatures, CommunityMember, unknown>}>;

@Component({
  host: {class: 'table-page'},
  selector: 'app-community-members', imports: [RouterLink, HlmInputGroupImports, OwnershipTransferDialog, HlmCheckboxImports, SkeletonLayout, NgIcon, HlmDialogImports, HlmPopoverImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, HlmTableImports, FlexRender, HlmSelectImports, DatePipe, AccountUserDisplay, ReactiveFormsModule, HlmButtonImports, HlmInputImports],
  // The labelled popover content owns the dialog role, instead of the unlabelled overlay wrapper.
  providers: [provideBrnPopoverDefaultOptions({role: undefined}), provideIcons({lucideSearch, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter})],
  templateUrl: './community-members.component.html', styleUrls: ['./management-section.css', './community-members.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityMembersComponent {
  private readonly loadRetry = new ManagementLoadRetry();
  protected readonly roleIcons = inject(CommunityRoleIconsService);
  protected readonly communityProfiles = inject(CommunityProfileService);
  protected readonly memberStateFilterLabel = (value: unknown): string => { return ({"active": "Active", "suspended": "Suspended", "removed": "Removed", "": "All statuses"} as Record<string, string>)[String(value)] ?? ''; };
  protected readonly context = inject(CommunityManagementContext);
  private readonly departures = computed(() => this.context.prototype.communityRealtime()
    .filter(row => row.departed).map(row => row.identity_id).sort().join(':'));
  private readonly client = inject(CommunityAdminClient);
  private readonly notifications = inject(AppNotificationService);
  private readonly profiles = inject(UserService);
  private readonly blocks = inject(BlockService);
  private readonly presence = inject(PresenceService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly parameters = toSignal(this.route.queryParamMap, {initialValue: this.route.snapshot.queryParamMap});
  protected readonly catalog = signal<CommunityRoleCatalog | null>(null);
  protected readonly roleSearch = signal('');
  private readonly botRoleFilters = signal<{id:string;name:string}[]>([]);
  protected readonly filteredRoles = computed(() => {
    const query = this.roleSearch().trim().toLocaleLowerCase();
    return [...(this.catalog()?.rows ?? []),...this.botRoleFilters()].filter(role => role.name.toLocaleLowerCase().includes(query));
  });
  protected readonly page = signal<CommunityMemberPage | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly detail = signal<CommunityMember | null>(null);
  private readonly ownershipService = inject(CommunityOwnershipService);
  protected readonly ownership = signal<CommunityOwnership | null>(null);
  protected readonly transferTarget = signal<{member:CommunityMember; ownership:CommunityOwnership; name:string} | null>(null);
  protected readonly canTransferOwnership = computed(() => {
    const member=this.detail(), ownership=this.ownership();
    return !!member && member.state==='active' && !!ownership?.can_transfer
      && member.id!==ownership.owner_id && !this.communityProfiles.isBot(member.id);
  });
  protected readonly pending = signal<CommunityAssignmentOperation | null>(null);
  protected readonly removalAction = signal<'kick' | 'ban' | 'unban' | null>(null);
  protected readonly removalPending = signal<CommunityRemovalOperation | null>(null);
  protected readonly removalReason = new FormControl('', {nonNullable: true});
  protected readonly blockIp = new FormControl(false, {nonNullable: true});
  protected readonly roleError = signal<string | null>(null);
  protected readonly roleNotice = signal<string | null>(null);
  protected readonly addRole = new FormControl('', {nonNullable: true});
  protected readonly addRoleLabel = (value: unknown): string => this.catalog()?.rows.find(role => role.id === value)?.name ?? 'Choose a role';
  protected readonly assignmentLimit = computed(() => (this.detail()?.assignments.filter(assignment =>
    this.catalog()?.rows.find(role => role.id === assignment.role_id)?.kind !== 'everyone').length ?? 0) >= 32);
  protected readonly availableRoles = computed(() => {
    const member = this.detail(), page = this.page();
    if (!member || !page || this.assignmentLimit()) return [];
    const delegable = BigInt(page.delegable_permissions);
    return (this.catalog()?.rows ?? []).filter(role => this.canChangeRole(member, role.id)
      && !member.assignments.some(assignment => assignment.role_id === role.id)
      && (BigInt(role.permissions) & ~delegable) === 0n);
  });
  protected readonly history = signal<(string | null)[]>([]);
  private readonly memberCell = viewChild<MemberCellTemplate>('memberCell');
  private readonly membershipCell = viewChild<MemberCellTemplate>('membershipCell');
  private readonly rolesCell = viewChild<MemberCellTemplate>('rolesCell');
  private readonly joinedCell = viewChild<MemberCellTemplate>('joinedCell');
  protected readonly now = signal(Date.now());
  private readonly lastActiveCell = viewChild<MemberCellTemplate>('lastActiveCell');
  private readonly detailsCell = viewChild<MemberCellTemplate>('detailsCell');
  private readonly columns: ColumnDef<typeof memberTableFeatures, CommunityMember>[] = [
    {id: 'member', accessorKey: 'display_name', header: 'Member', cell: () => this.memberCell()},
    {id: 'membership', accessorKey: 'state', header: 'Status', cell: () => this.membershipCell()},
    {id: 'roles', accessorKey: 'assignments', header: 'Roles', cell: () => this.rolesCell()},
    {id: 'lastActive', accessorFn: member => member.lastActiveAtMs, enableSorting: true, header: 'Last action', cell: () => this.lastActiveCell()},
    {id: 'joined', accessorFn: member => member.joinedAtMs, enableSorting: true, header: 'Community joined', cell: () => this.joinedCell()},
    {id: 'details', enableSorting: false, header: 'Details', cell: () => this.detailsCell()},
  ];
  protected readonly sorting = signal<SortingState>([]);
  // Sort the full directory before pagination; device-local dates use a complete snapshot.
  protected readonly table = injectTable(() => ({
    features: memberTableFeatures,
    columns: this.columns,
    data: this.page()?.rows ?? [],
    getRowId: (member: CommunityMember) => member.id,
    manualSorting: true,
    enableMultiSort: false,
    enableSortingRemoval: false,
    sortDescFirst: false,
    state: {sorting: this.sorting()},
    onSortingChange: update => {
      this.sorting.update(current => typeof update === 'function' ? update(current) : update);
      void this.search();
    },
  }));
  private readonly displayedMembers = computed(() => {
    const rows = this.page()?.rows ?? [], detail = this.detail();
    return detail && !rows.some(member => member.id === detail.id) ? [...rows, detail] : rows;
  });
  private readonly accountLinks = computed(() => {
    if (!this.context.scope()) return new Map<string, string>();
    // Central member IDs are authenticated account IDs. Directory hydration must
    // not depend on the selected community's realtime connection.
    return new Map(this.displayedMembers().map(member => [member.id, member.id]));
  });
  protected readonly observations = computed(() => {
    if (!this.context.scope()) return new Map<string, CommunityRealtimeProfile>();
    const active = new Set(this.displayedMembers().filter(member => member.state === 'active').map(member => member.id));
    return new Map(this.context.prototype.communityRealtime().filter(row => active.has(row.identity_id) && !row.departed).map(row => [row.identity_id, row]));
  });
  protected readonly presentations = computed(() => new Map(this.displayedMembers().map(member => {
    const id = this.accountLinks().get(member.id);
    const own = member.id === this.context.prototype.profile()?.identity_id ? this.profiles.myUser() : null;
    const observed = this.observations().get(member.id);
    const profile: UserDisplaySnapshot = own ?? (id ? this.profiles.getUserByID(toUUID(id)) : undefined)
      ?? {displayName: (member.display_name!==member.id && member.display_name) || observed?.display_name || observed?.username || undefined};
    return [member.id, {...profile, userID: profile.userID ?? toUUID(id ?? member.id)}];
  })));
  protected readonly form = new FormGroup({
    search: new FormControl('', {nonNullable: true}), role: new FormControl<string[]>([], {nonNullable: true}),
    memberType: new FormControl<'all'|'user'|'bot'>('all', {nonNullable: true}),
    state: new FormControl<CommunityMemberState[]>(['active', 'suspended'], {nonNullable: true}),
  });
  private readonly searchLabels = computed(() => {
    if (!this.context.scope()) return [];
    const ownId = this.context.prototype.profile()?.identity_id;
    const rows = new Map(this.context.prototype.communityRealtime().map(row => [row.identity_id, row]));
    const ids = new Set(rows.keys());
    if (ownId) ids.add(ownId);
    return [...ids].filter(id => /^pid_[a-z2-7]{51}[aq]$/.test(id)).sort().map(member_id => {
      const row = rows.get(member_id);
      const profile = member_id === ownId ? this.profiles.myUser()
        : row?.account_profile_id ? this.profiles.getUserByID(toUUID(row.account_profile_id)) : undefined;
      const accountId = profile?.userID ?? row?.account_profile_id;
      const presence = (member_id === ownId || (row && !row.departed)) && profile?.presenceVisible !== false
        && !(accountId && this.blocks.isInteractionBlocked(toUUID(accountId))) ? this.presence.statusForUser(accountId || member_id) : '';
      return {member_id, text: [profile?.displayName, profile?.username, row?.username, presence].filter(Boolean).join(' ')};
    }).filter(label => label.text.length > 0);
  });
  protected readonly memberStates: readonly CommunityMemberState[] = ['active', 'suspended', 'removed'];
  protected toggleState(state: CommunityMemberState, checked: boolean | string): void {
    const selected = this.form.controls.state.value;
    this.form.controls.state.setValue(checked === true ? [...selected, state] : selected.filter(value => value !== state));
  }
  protected toggleRole(id: string, checked: boolean | string): void {
    const selected = this.form.controls.role.value;
    this.form.controls.role.setValue(checked === true ? [...selected, id] : selected.filter(value => value !== id));
  }
  private filter: CommunityMemberFilter = {search: '', role_id: null, state: null};
  private cursor: string | null = null;
  private dateDirectory: CommunityMemberPage | null = null;
  private loadGeneration = 0;
  private policyEpoch = 0;
  private refreshRequested = false;

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 5_000);
    this.destroyRef.onDestroy(() => clearInterval(clock));
    merge(
      this.form.controls.search.valueChanges.pipe(debounceTime(250)),
      this.form.controls.role.valueChanges,
      this.form.controls.state.valueChanges,
    ).pipe(takeUntilDestroyed()).subscribe(() => { void this.search(); });
    this.form.controls.memberType.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => { void this.load(null, [], false, true); });
    merge(this.context.policyChanges, this.context.resyncs).pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.policyEpoch;
      this.refreshRequested = true;
      if (!this.isPending()) void this.load(null, [], true);
    });
    let previousDepartures: string | undefined;
    effect(() => {
      const departures = this.departures();
      const changed = previousDepartures !== undefined && previousDepartures !== departures;
      previousDepartures = departures;
      if (changed) untracked(() => {
        ++this.policyEpoch;
        this.refreshRequested = true;
        if (!this.isPending()) void this.load(null, [], true);
      });
    });
    effect(() => {
      const scope = this.context.scope();
      const role = this.parameters().get('role');
      const member = this.parameters().get('member');
      untracked(() => {
        ++this.loadGeneration;
        this.refreshRequested = false;
        this.transferTarget.set(null); this.ownership.set(null);
        this.page.set(null); this.catalog.set(null); this.detail.set(null); this.roleSearch.set(''); this.botRoleFilters.set([]);
        this.pending.set(null); this.removalPending.set(null); this.removalAction.set(null); this.roleError.set(null); this.roleNotice.set(null); this.addRole.reset();
        this.history.set([]); this.cursor = null; this.dateDirectory = null;
        this.busy.set(false); this.error.set(null); this.form.reset(undefined, {emitEvent: false}); this.sorting.set([]);
        if (member !== null && !/^pid_[a-z2-7]{51}[aq]$/.test(member)) {this.error.set('This member link is invalid. Search the directory to select a member.'); return;}
        const roleId = role && (/^role_[a-z2-7]{51}[aq]$/.test(role) || ['protected:1','protected:5'].includes(role)) ? role : '';
        this.form.controls.role.setValue(roleId ? [roleId] : [], {emitEvent: false});
        this.form.controls.search.setValue(member ?? '', {emitEvent: false});
        if (member) this.form.controls.state.setValue([...this.memberStates], {emitEvent: false});
        this.filter = {search: member ?? '', state: null, role_id: roleId || null}; void this.load(null, []);
      });
    });
    effect(() => {
      const labels = this.searchLabels();
      untracked(() => {
        if (!this.filter.search || JSON.stringify(labels) === JSON.stringify(this.filter.search_labels ?? [])) return;
        this.filter = {...this.filter, search_labels: labels};
        ++this.policyEpoch;
        this.refreshRequested = true;
        if (!this.isPending()) void this.load(null, [], true);
      });
    });
    effect(onCleanup => {
      const identities = this.context.scope() ? this.displayedMembers().map(member => member.id) : [];
      // Subscribe before account links arrive, and keep profiles fresh as revisions change.
      // The summary batch below only hydrates profiles already persisted on this device.
      const release = untracked(() => identities.map(identity => this.communityProfiles.retain(identity)));
      onCleanup(() => release.forEach(unsubscribe => unsubscribe()));
    });
    effect(() => {
      const ids = [...new Set(this.accountLinks().values())];
      // Hydrate only verified links on this page through the existing batched cache.
      // Failed/offline lookups retain the native name and initials fallback.
      if (ids.length) untracked(() => {void this.profiles.loadUserSummaries(ids).catch((caughtError) => {if(!(caughtError instanceof ConversationReadSupersededError))reportError(caughtError,'community-members.profile-hydration');return undefined;});});
    });
    effect(() => {
      if (this.pending()) this.form.disable({emitEvent: false});
      else this.form.enable({emitEvent: false});
      if (this.isPending()) this.addRole.disable({emitEvent: false});
      else this.addRole.enable({emitEvent: false});
    });
  }
  protected elapsed(timestamp: string | number): string {
    const minutes = Math.max(0, Math.floor((this.now() - Number(timestamp)) / 60_000));
    if (minutes < 5) return 'just now';
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes / 60) % 24;
    if (days) return `${days}d ${hours}hrs ago`;
    if (hours) return `${hours}hrs ${minutes % 60}mins ago`;
    return `${minutes}mins ago`;
  }
  isPending(): boolean { return this.busy() || !!this.pending() || !!this.removalPending(); }
  hasUnsavedChanges(): boolean { return !!this.pending() || !!this.removalPending(); }
  protected label(member: CommunityMember): string {
    const profile = this.presentations().get(member.id);
    return profile?.displayName || profile?.username || (member.display_name !== member.id && member.display_name) || 'Unknown user';
  }
  protected openMember(member: CommunityMember): void {
    if (this.isPending()) return;
    this.addRole.reset(); this.roleError.set(null); this.roleNotice.set(null);
    this.removalAction.set(null); this.removalReason.reset(); this.blockIp.reset();
    this.detail.set(member); this.ownership.set(null);
    const scope=this.context.scope();
    if (scope) void this.ownershipService.status(scope.id).then(value=>{
      if (!this.destroyRef.destroyed && this.context.scope()===scope && this.detail()?.id===member.id) this.ownership.set(value);
    }).catch(error=>reportError(error,'community-members.ownership'));
  }
  protected beginOwnershipTransfer(): void {
    const member=this.detail(), ownership=this.ownership();
    if (!member || !ownership || !this.canTransferOwnership() || this.isPending()) return;
    this.transferTarget.set({member,ownership,name:this.label(member)});this.detail.set(null);
  }
  protected ownershipClosed(transferred:boolean): void {
    const target=this.transferTarget();this.transferTarget.set(null);
    if (!transferred) {if (target && this.context.scope()) this.openMember(target.member);return;}
    this.notifications.sendAppNotification({level:'success',message:'Community ownership transferred.'});
    this.context.notifyPolicyChange();void this.search();
  }
  protected selectRemoval(action: 'kick' | 'ban' | 'unban'): void {
    if (this.isPending() || !this.detail()?.can_remove) return;
    this.removalAction.set(action); this.removalReason.reset(); this.blockIp.reset();
  }
  protected async moderateMember(): Promise<void> {
    const member = this.detail(), page = this.page(), scope = this.context.scope(), action = this.removalAction();
    if (!member?.can_remove || !page || !scope || !action || this.busy() || this.pending()) return;
    const reason = this.removalReason.value.trim();
    if (!reason || new TextEncoder().encode(reason).length > 2048) {
      this.notifications.sendAppNotification({level: 'error', message: 'Enter a reason of up to 2,048 bytes.'}); return;
    }
    const operation: CommunityRemovalOperation = this.removalPending() ?? {
      kind: 'moderate_member', operation_id: Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join(''),
      expected_policy_revision: page.policy_revision, member_id: member.id, action, reason,
      expected_joined_at_ms: member.state === 'active' ? member.joinedAtMs ?? undefined : undefined,
      block_ip: action === 'ban' && !!member.can_block_ip && this.blockIp.value,
    };
    this.removalPending.set(operation); this.busy.set(true);
    try {
      const result = await this.client.members(scope.id, operation);
      if (this.destroyRef.destroyed || this.context.scope() !== scope) return;
      if (result.kind === 'saved') {
        this.removalPending.set(null); this.removalAction.set(null); this.detail.set(null);
        this.notifications.sendAppNotification({level: 'success', message: action === 'kick' ? 'Member kicked. They can rejoin with a new invitation.' : action === 'ban' ? 'Member banned.' : 'Member unbanned. They can join again.'});
      } else {
        const code = result.kind === 'error' ? result.code : 'unavailable';
        this.notifications.sendAppNotification({level: 'error', message: code === 'invalid_input' && operation.block_ip ? 'Their direct IP address is no longer available. Try again without IP blocking.' : COMMUNITY_ADMIN_ERRORS[code]});
        if (code !== 'unavailable' && code !== 'commit_ambiguous') this.removalPending.set(null);
      }
    } catch {
      if (!this.destroyRef.destroyed && this.context.scope() === scope) {
        this.notifications.sendAppNotification({level:'error', message:'The result could not be confirmed. Retry to check the same action safely.'});
      }
    } finally {
      if (!this.destroyRef.destroyed && this.context.scope() === scope) this.busy.set(false);
    }
    if (!this.destroyRef.destroyed && this.context.scope() === scope && !this.removalPending()) await this.load(null, [], true);
  }
  protected canChangeRole(member: CommunityMember, id: string): boolean {
    const page = this.page(), catalog = this.catalog(), role = catalog?.rows.find(role => role.id === id);
    return !!page && !!catalog && page.policy_revision === catalog.policy_revision
      && member.state === 'active' && member.can_assign_roles && role?.kind === 'custom'
      && role.position < page.highest_position;
  }
  protected async changeRole(id: string, remove = false): Promise<void> {
    const member = this.detail(), page = this.page(), role = this.catalog()?.rows.find(role => role.id === id);
    if (!member || !page || !role || this.isPending() || !this.canChangeRole(member, id)) return;
    const assignment = member.assignments.find(assignment => assignment.role_id === id);
    if (remove ? !assignment : !this.availableRoles().some(role => role.id === id)) return;
    const common = {operation_id: Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join(''),
      expected_policy_revision: page.policy_revision, role_id: id, member_id: member.id, expected_role_revision: role.revision};
    await this.mutateRole(remove ? {...common, kind: 'unassign_role', expected_assignment_revision: assignment!.revision}
      : {...common, kind: 'assign_role'});
  }
  protected async retryRole(): Promise<void> {
    const operation = this.pending();
    if (operation) await this.mutateRole(operation);
  }
  private async mutateRole(operation: CommunityAssignmentOperation): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy()) return;
    this.pending.set(operation); this.busy.set(true); this.roleError.set(null); this.roleNotice.set(null);
    try {
      const result = await this.client.members(scope.id, operation);
      if (this.destroyRef.destroyed || this.context.scope() !== scope) return;
      if (result.kind === 'saved') {
        this.pending.set(null); this.addRole.reset();
        this.roleNotice.set(operation.kind === 'assign_role' ? 'Role added.' : 'Role removed.');
      } else {
        const code = result.kind === 'error' ? result.code : 'unavailable';
        this.roleError.set(code === 'conflict' ? 'Roles changed. Review the refreshed roles before trying again.' : COMMUNITY_ADMIN_ERRORS[code]);
        if (code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);
      }
    } finally {
      if (!this.destroyRef.destroyed && this.context.scope() === scope) this.busy.set(false);
    }
    if (!this.destroyRef.destroyed && this.context.scope() === scope && !this.pending()) await this.load(null, [], true);
  }
  protected presenceLabel(member: CommunityMember): string {
    const profile = this.presentations().get(member.id);
    if (profile?.presenceVisible === false || (profile?.userID && this.blocks.isInteractionBlocked(profile.userID))) return 'Not shared';
    const status = this.presence.statusForUser(profile?.userID ?? member.id);
    return status === 'offline' ? 'Offline or hidden' : status;
  }
  protected roleName(id: string): string { return this.catalog()?.rows.find(role => role.id === id)?.name ?? 'Unknown role'; }
  protected displayedAssignments(member: CommunityMember) {
    return member.assignments.filter(assignment => !member.managedBotRole || assignment.role_id !== 'bot:' + member.id);
  }
  protected readonly roleLabels = computed(() => new Map((this.catalog()?.rows ?? []).map(role => [role.id, {
    palette: channelMentionPalette(role.color), icon: roleIconUrl(role.icon_image),
  }])));
  private async search(): Promise<void> {
    if (!this.context.scope()) return;
    const values = this.form.getRawValue();
    if (new TextEncoder().encode(values.search.trim()).length > 128) { this.error.set('Search text is too long. Use fewer search terms.'); return; }
    const sort = this.sorting()[0];
    const sortBy = sort?.id === 'member' || sort?.id === 'membership' || sort?.id === 'roles' ? sort.id : 'identity';
    this.filter = {search: values.search.trim(), role_id: values.role.length === 1 ? values.role[0] : null, state: values.state.length === 1 ? values.state[0] : null, sort_by: sortBy, sort_descending: sort?.desc ?? false};
    if (this.filter.search && this.searchLabels().length) this.filter.search_labels = this.searchLabels();
    await this.load(null, []);
  }
  protected async next(): Promise<void> { const next = this.page()?.next_cursor; if (next && !this.isPending()) await this.load(next, [...this.history(), this.cursor], false, true); }
  protected async previous(): Promise<void> {
    const history = [...this.history()]; if (!history.length || this.isPending()) return;
    const cursor = history.pop()!; await this.load(cursor, history, false, true);
  }
  private message(code: CommunityAdminErrorCode): string {
    return code === 'activation_required' ? 'Member administration is not available for this community yet.'
      : code === 'conflict' ? 'Membership or roles changed while loading the directory.'
      : code === 'unavailable' ? 'Member administration is temporarily unavailable.' : COMMUNITY_ADMIN_ERRORS[code];
  }
  private async memberPage(communityId: string, cursor: string | null, generation: number, catalog: CommunityRoleCatalog, reuseSnapshot: boolean): Promise<CommunityMemberResult> {
    // One bounded view snapshot serves search, sorting and pagination. Host
    // cursors remain opaque; local labels/search text are never sent upstream.
    if (!reuseSnapshot || !this.dateDirectory) {
      this.dateDirectory = null;
      const filter: CommunityMemberFilter = {search:'',role_id:null,state:null};
      const first = await this.client.members(communityId, {kind:'list_members',filter,cursor:null,limit:50});
      if(first.kind!=='members')return first;
      if(first.total_matches>1024)return {kind:'error',code:'limit'};
      const rows=[...first.rows],seen=new Set<string>();let next=first.next_cursor;
      while(next){
        if(this.destroyRef.destroyed||generation!==this.loadGeneration)return {kind:'error',code:'conflict'};
        if(seen.has(next)||rows.length>=first.total_matches||seen.size>=256)return {kind:'error',code:'conflict'};
        seen.add(next);
        const page=await this.client.members(communityId,{kind:'list_members',filter,cursor:next,limit:50});
        if(page.kind!=='members')return page;
        if(page.policy_revision!==first.policy_revision||page.governance_revision!==first.governance_revision||page.total_matches!==first.total_matches)return {kind:'error',code:'conflict'};
        rows.push(...page.rows);next=page.next_cursor;
      }
      if(this.destroyRef.destroyed||generation!==this.loadGeneration)return {kind:'error',code:'conflict'};
      if(rows.length!==first.total_matches||new Set(rows.map(row=>row.id)).size!==rows.length)return {kind:'error',code:'conflict'};
      const unnamed=rows.filter(row=>row.state==='active' && row.display_name===row.id);
      if(unnamed.length){
        const current=()=>!this.destroyRef.destroyed && generation===this.loadGeneration;
        const names=await this.client.approvedUsernames(communityId,new Set(unnamed.map(row=>row.id)),current);
        if(!current())return {kind:'error',code:'conflict'};
        for(const member of unnamed)member.display_name=names.get(member.id)??member.display_name;
      }
      this.dateDirectory={...first,rows,next_cursor:null};
      this.botRoleFilters.set(rows.filter(member=>member.managedBotRole).map(member=>({id:'bot:'+member.id,name:member.display_name})));
    }
    // Use the role definitions from which these assignments were calculated.
    catalog=this.dateDirectory.role_catalog??catalog;
    if(this.dateDirectory.policy_revision!==catalog.policy_revision)return {kind:'error',code:'conflict'};
    const sort=this.sorting()[0],states=this.form.controls.state.value,selectedRoles=this.form.controls.role.value;
    const names=new Map(catalog.rows.map(role=>[role.id,role.name]));
    const labels=new Map(this.searchLabels().map(label=>[label.member_id,label.text]));
    const normalized=(value:string)=>value.normalize('NFKC').toLocaleLowerCase();
    const terms=normalized(this.filter.search).split(/\s+/).filter(Boolean);
    const roleNames=(member:CommunityMember)=>[...catalog.rows.filter(role=>role.kind==='everyone').map(role=>role.name),...(member.managedBotRole?[member.display_name]:[]),...this.displayedAssignments(member).map(role=>names.get(role.role_id)??role.role_id)].sort().join(' ');
    const memberType = this.form.controls.memberType.value;
    const rows=this.dateDirectory.rows.filter(member=>states.includes(member.state)
      && (memberType === 'all' || (member.isBot === true) === (memberType === 'bot'))
      &&(!selectedRoles.length||selectedRoles.some(id=>catalog.rows.find(role=>role.id===id)?.kind==='everyone'||(member.managedBotRole && id==='bot:'+member.id)||member.assignments.some(role=>role.role_id===id)))
      &&terms.every(term=>normalized([member.id,member.display_name,labels.get(member.id)??'',member.state,roleNames(member)].join(' ')).includes(term)));
    const timestamp=(member:CommunityMember)=> (sort?.id==='joined'?member.joinedAtMs:member.lastActiveAtMs)??null;
    rows.sort((a,b)=>{
      let order=0;
      if(sort?.id==='joined'||sort?.id==='lastActive'){
        const left=timestamp(a),right=timestamp(b);
        if(left===null||right===null)return (left===null?(right===null?0:1):-1)||a.id.localeCompare(b.id);
        order=left-right;
      }else{
        const value=(member:CommunityMember)=>sort?.id==='member'?normalized(member.id===this.context.prototype.profile()?.identity_id?(this.profiles.myUser()?.displayName||this.profiles.myUser()?.username||member.display_name):member.display_name):sort?.id==='membership'?member.state:sort?.id==='roles'?normalized(roleNames(member)):member.id;
        order=value(a).localeCompare(value(b));
      }
      return order*(sort?.desc?-1:1)||a.id.localeCompare(b.id);
    });
    const offset=cursor?Number(cursor):0;
    if(!Number.isSafeInteger(offset)||offset<0||offset%50!==0)return {kind:'error',code:'invalid_input'};
    return {...this.dateDirectory,rows:rows.slice(offset,offset+50),total_matches:rows.length,next_cursor:offset+50<rows.length?String(offset+50):null};
  }
  private async load(cursor: string | null, history: (string | null)[], preserveDetail = false, reuseSnapshot = false): Promise<void> {
    const scope = this.context.scope(); if (!scope) return;
    if (this.pending() || this.removalPending()) { this.refreshRequested = true; return; }
    this.loadRetry.cancel();
    const generation = ++this.loadGeneration;
    const epoch = this.policyEpoch;
    this.refreshRequested = false;
    this.busy.set(true); this.error.set(null);
    try {
      let roles = reuseSnapshot && this.catalog() ? this.catalog()! : await this.client.roles(scope.id, {kind:'list_roles'});
      if(this.destroyRef.destroyed||this.context.scope()!==scope||generation!==this.loadGeneration)return;
      const members:CommunityMemberResult=roles.kind==='roles'?await this.memberPage(scope.id,cursor,generation,roles,reuseSnapshot):{kind:'error',code:roles.kind==='error'?roles.code:'unavailable'};
      if (this.destroyRef.destroyed || this.context.scope() !== scope || generation !== this.loadGeneration) return;
      if (epoch !== this.policyEpoch) return;
      if (members.kind === 'members' && members.role_catalog) roles = members.role_catalog;
      if (members.kind === 'members' && roles.kind === 'roles' && members.policy_revision === roles.policy_revision) {
        this.loadRetry.reset();
        this.page.set(members); this.catalog.set(roles); this.cursor = cursor; this.history.set(history);
        const requested = preserveDetail ? this.detail()?.id : this.parameters().get('member');
        let linked = requested ? members.rows.find(member => member.id === requested) : undefined;
        // Removing a filtered role may take this member out of the visible table.
        if (preserveDetail && requested && !linked) {
          if(this.dateDirectory?.policy_revision===members.policy_revision)linked=this.dateDirectory.rows.find(member=>member.id===requested);
        }
        if (preserveDetail && this.detail()?.id !== requested) return;
        this.detail.set(linked ?? null);
        if (linked) {
          if (!preserveDetail) {this.addRole.reset(); this.roleError.set(null); this.roleNotice.set(null);}
        }
      } else {
        this.transferTarget.set(null); this.ownership.set(null);
        this.page.set(null); this.catalog.set(null); this.detail.set(null);
        const code = members.kind === 'error' ? members.code : roles.kind === 'error' ? roles.code : 'conflict';
        this.error.set(this.message(code));
        if (code === 'unavailable' || code === 'conflict') {
          this.loadRetry.schedule(() => {
            if (this.context.scope() === scope && generation === this.loadGeneration) void this.load(cursor, history, preserveDetail);
          });
        }
      }
    } finally {
      if (!this.destroyRef.destroyed && this.context.scope() === scope && generation === this.loadGeneration) {
        this.busy.set(false);
        if (this.refreshRequested && !this.pending() && !this.removalPending()) void this.load(null, [], true);
      }
    }
  }
}
