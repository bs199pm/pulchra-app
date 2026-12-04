import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {punishmentBlockMessage} from './punishment-eligibility';
import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {reportError} from '@core/services/report-error';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, output, signal, untracked, viewChild} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {BrnCombobox, BrnComboboxAnchor, BrnComboboxContent, BrnComboboxInput, BrnComboboxItem, BrnComboboxList, BrnComboboxTrigger} from '@spartan-ng/brain/combobox';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronDown, lucideCheck} from '@ng-icons/lucide';
import {debounceTime} from 'rxjs';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityCapabilitiesClient, ManagementCapabilities} from '@core/services/community-capabilities-client';
import {COMMUNITY_PERMISSIONS, CommunityMember} from '@core/interfaces/community-admin-api';
import {DefaultAction, ModerationDefinition} from '@core/interfaces/community-moderation-api';
import {PunishmentWrite, REPORT_ERRORS, reportOperationId} from '@core/interfaces/community-reports-api';

@Component({
  selector: 'app-community-add-punishment',
  imports: [SkeletonLayout, UserDisplay, ReactiveFormsModule, HlmDialogImports, HlmSelectImports, HlmCheckboxImports, HlmButtonImports, HlmInputImports, HlmTextareaImports, HlmPopoverImports, BrnCombobox, BrnComboboxAnchor, BrnComboboxContent, BrnComboboxInput, BrnComboboxItem, BrnComboboxList, BrnComboboxTrigger, NgIcon],
  providers: [provideIcons({lucideChevronDown, lucideCheck})],
  templateUrl: './community-add-punishment.component.html',
  styleUrls: ['./management-section.css', './community-add-punishment.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityAddPunishmentComponent {
  private readonly confirm = injectConfirmation();
  readonly closed = output<void>();
  readonly applied = output<void>();
  private readonly context = inject(CommunityManagementContext);
  private readonly admin = inject(CommunityAdminClient);
  private readonly moderation = inject(CommunityModerationClient);
  private readonly reports = inject(CommunityReportsClient);
  private readonly capabilities = inject(CommunityCapabilitiesClient);
  private readonly access = signal<ManagementCapabilities | null>(null);
  private readonly destroy = inject(DestroyRef);
  protected readonly busy = signal(false);
  protected readonly membersBusy = signal(false);
  protected readonly defaultsBusy = signal(false);
  protected readonly channelsBusy = signal(false);
  protected readonly pending = signal<PunishmentWrite | null>(null);
  protected readonly error = signal('');
  protected readonly memberError = signal('');
  protected readonly defaultError = signal('');
  protected readonly stale = signal(false);
  protected readonly punishmentBlockMessage = punishmentBlockMessage;
  protected readonly members = signal<CommunityMember[]>([]);
  protected readonly memberCursor = signal<string | null>(null);
  protected readonly selectedMember = signal<CommunityMember | null>(null);
  protected readonly defaults = signal<ModerationDefinition[]>([]);
  protected readonly defaultCursor = signal<string | null>(null);
  protected readonly selectedDefault = signal<ModerationDefinition | null>(null);
  protected readonly channels = signal<{id: string; name: string}[]>([]);
  protected readonly channelCursor = signal<string | null>(null);
  protected readonly denied = signal(2n);
  protected readonly permissions = COMMUNITY_PERMISSIONS;
  protected readonly deniedSummary = computed(() => this.permissions.filter(permission => this.has(permission.bit)).map(permission => permission.label).join(', ') || 'None selected');
  protected readonly memberSearch = new FormControl('', {nonNullable: true});
  protected readonly memberPicker = viewChild<BrnCombobox<string>>(BrnCombobox);
  // Results are filtered by the community directory, including identity matches.
  protected readonly memberFilter = () => true;
  protected readonly form = new FormGroup({
    mode: new FormControl<'default' | 'custom'>('default', {nonNullable: true}),
    member: new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.pattern(/^pid_[a-z2-7]{51}[aq]$/)]}),
    action: new FormControl<'warning' | 'restriction' | 'channel_ban'>('warning', {nonNullable: true}),
    duration: new FormControl('3600', {nonNullable: true}),
    channel: new FormControl('', {nonNullable: true}),
    reason: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    note: new FormControl('', {nonNullable: true}),
  });
  protected readonly blocked = computed(() => this.busy() || !!this.pending() || this.stale());
  protected readonly modeLabel = (value: unknown) => value === 'custom' ? 'One-off punishment' : 'Configured punishment';
  protected readonly memberLabel = (value: unknown) => {
    const member = this.members().find(row => row.id === value) ?? (this.selectedMember()?.id === value ? this.selectedMember() : null);
    return member ? (member.display_name || 'Unknown user') : 'Select a user';
  };
  protected readonly defaultLabel = (value: unknown) => this.defaults().find(row => row.id === value)?.name ?? 'Select a punishment';
  protected readonly actionLabel = (value: unknown) => ({warning: 'Warning', restriction: 'Capability restriction / timeout', channel_ban: 'Channel ban',request_suspension:'Suspend member',request_removal:'Remove member'} as Record<string, string>)[String(value)] ?? '';
  protected readonly channelLabel = (value: unknown) => this.channels().find(row => row.id === value)?.name ?? 'Entire community';
  private memberGeneration = 0;
  private readonly scope = this.context.scope();
  private policyRevision: string | null = null;
  private accessEpoch = 0;

  constructor() {
    effect(() => {
      const disabled = this.blocked();
      untracked(() => {if (disabled) this.form.disable({emitEvent: false}); else this.form.enable({emitEvent: false});});
    });
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => {++this.accessEpoch; this.stale.set(true);});
    this.memberSearch.valueChanges.pipe(debounceTime(200), takeUntilDestroyed()).subscribe(() => void this.loadMembers());
    void this.initialize();
  }
  private async initialize(): Promise<void> {await this.reloadAccess(); await Promise.all([this.loadMembers(), this.loadDefaults()]);}
  private current(): boolean {return !this.destroy.destroyed && !!this.scope && this.context.scope() === this.scope;}
  hasUnsavedChanges(): boolean {return this.current() && (!!this.pending() || this.form.dirty || !!this.selectedDefault());}
  isPending(): boolean {return this.busy() || !!this.pending();}
  protected async close(): Promise<void> {
    if (this.isPending() || this.hasUnsavedChanges() && !await this.confirm('Discard this punishment draft?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    this.closed.emit();
  }
  protected async reloadAccess(): Promise<void> {
    if (!this.current() || this.isPending()) return;
    const epoch = this.accessEpoch, refreshDefaults = this.stale();
    this.busy.set(true);
    try {
      const value = await this.capabilities.read(this.scope!.id);
      if (!this.current() || epoch !== this.accessEpoch) return;
      this.access.set(value);
      if (value.kind === 'capabilities') {this.policyRevision = value.policy_revision; this.stale.set(false);}
      else {this.policyRevision = null; this.stale.set(true); this.error.set('Your management access could not be verified.');}
    } finally {if (this.current()) this.busy.set(false);}
    if (this.current() && !this.stale() && refreshDefaults) {
      this.selectedDefault.set(null); this.defaults.set([]); this.defaultCursor.set(null);
      await this.loadDefaults();
    }
  }
  protected canUse(action: DefaultAction['kind']): boolean {
    const value = this.access();
    const bit = action === 'warning' ? 29 : action === 'restriction' || action === 'channel_ban' ? 30 : action === 'request_suspension' || action === 'request_removal' ? 31 : null;
    return value?.kind === 'capabilities' && bit !== null && (BigInt(value.effective_permissions) & (1n << BigInt(bit))) !== 0n;
  }
  protected supported(value: ModerationDefinition): boolean {return value.details.kind === 'default' && this.canUse(value.details.action.kind);}
  protected has(bit: bigint): boolean {return (this.denied() & bit) !== 0n;}
  protected summary(value: ModerationDefinition): string {
    if (value.details.kind !== 'default') return '';
    const action = value.details.action;
    return this.actionLabel(action.kind) + ('duration_seconds' in action ? (action.duration_seconds ? ' · ' + action.duration_seconds + ' seconds' : ' · No expiry') : '');
  }
  protected searchMembers(query: string): void {
    if (this.blocked() || query === this.memberSearch.value) return;
    ++this.memberGeneration;
    this.members.set([]); this.memberCursor.set(null); this.memberError.set(''); this.membersBusy.set(true);
    this.memberSearch.setValue(query);
  }
  protected finishMemberSelection(): void {
    // The combobox's Enter handler can reopen after selecting; close after it finishes.
    queueMicrotask(() => {if (this.current()) this.memberPicker()?.close();});
  }
  protected async loadMembers(more = false): Promise<void> {
    if (!this.current() || this.blocked()) {this.membersBusy.set(false); return;}
    const search = this.memberSearch.value.trim();
    if (new TextEncoder().encode(search).length > 128) {this.memberError.set('Use a shorter user search.'); this.membersBusy.set(false); return;}
    const generation = ++this.memberGeneration;
    this.membersBusy.set(true); this.memberError.set('');
    try {
      const value = await this.admin.members(this.scope!.id, {kind: 'list_members', filter: {search, state: 'active', role_id: null}, cursor: more ? this.memberCursor() : null, limit: 50});
      if (!this.current() || generation !== this.memberGeneration) return;
      if (value.kind === 'members') {this.members.set(more ? [...this.members(), ...value.rows] : value.rows); this.memberCursor.set(value.next_cursor);}
      else {this.members.set([]); this.memberCursor.set(null); this.memberError.set('Users could not be loaded with your current access.');}
    } catch (caughtError) {reportError(caughtError,'community-add-punishment.component.ts:156');
      if (this.current() && generation === this.memberGeneration) {this.members.set([]); this.memberCursor.set(null); this.memberError.set('Users could not be loaded. Try again.');}
    } finally {if (this.current() && generation === this.memberGeneration) this.membersBusy.set(false);}
  }
  protected selectMember(id: string): void {
    if (this.blocked()) return;
    const value = this.members().find(row => row.id === id);
    if (value && !punishmentBlockMessage(value)) {this.selectedMember.set(value); this.form.controls.member.setValue(value.id); this.form.markAsDirty();}
  }
  protected async loadDefaults(more = false): Promise<void> {
    if (!this.current() || this.isPending() || this.defaultsBusy()) return;
    this.defaultsBusy.set(true); this.defaultError.set('');
    try {
      const value = await this.moderation.request(this.scope!.id, {kind: 'list', definition_kind: 'default', enabled: true, cursor: more ? this.defaultCursor() : null, limit: 50});
      if (!this.current()) return;
      if (value.kind === 'page') {this.defaults.set(more ? [...this.defaults(), ...value.rows] : value.rows); this.defaultCursor.set(value.next_cursor);}
      else this.defaultError.set('Configured punishments could not be loaded. You can still create a one-off punishment.');
    } finally {if (this.current()) this.defaultsBusy.set(false);}
  }
  protected selectDefault(id: string): void {
    if (this.blocked()) return;
    const value = this.defaults().find(row => row.id === id);
    if (!value || !this.supported(value) || value.details.kind !== 'default') return;
    this.selectedDefault.set(value);
    this.form.patchValue({reason: value.details.public_reason, note: value.details.private_guidance});
    this.form.markAsDirty();
  }
  protected async loadChannels(more = false): Promise<void> {
    if (!this.current() || this.isPending() || this.channelsBusy()) return;
    this.channelsBusy.set(true);
    try {
      const value = await this.admin.access(this.scope!.id, {kind: 'list_scopes', scope_kind: 'channel', cursor: more ? this.channelCursor() : null, limit: 100});
      if (!this.current()) return;
      if (value.kind === 'scopes') {this.channels.set(more ? [...this.channels(), ...value.rows] : value.rows); this.channelCursor.set(value.next_cursor);}
      else this.error.set('Channels could not be loaded.');
    } finally {if (this.current()) this.channelsBusy.set(false);}
  }
  protected toggle(bit: bigint, checked: boolean): void {
    if (this.blocked()) return;
    this.denied.update(value => checked ? value | bit : value & ~bit); this.form.markAsDirty();
  }
  protected async apply(): Promise<void> {
    if (!this.current() || this.blocked() || !this.policyRevision) return;
    const v = this.form.getRawValue(), preset = v.mode === 'default' ? this.selectedDefault() : null;
    const action: DefaultAction | null = v.mode === 'default' ? preset?.details.kind === 'default' ? preset.details.action : null
      : v.action === 'warning' ? {kind: 'warning'}
      : v.action === 'restriction' ? {kind: 'restriction', denied: this.denied().toString(), channel: v.channel || null, duration_seconds: v.duration || null}
      : {kind: 'channel_ban', channel: v.channel, duration_seconds: v.duration || null};
    const duration = action && 'duration_seconds' in action ? action.duration_seconds : null;
    if (this.selectedMember() && punishmentBlockMessage(this.selectedMember()!)) {this.error.set(punishmentBlockMessage(this.selectedMember()!)!); return;}
    if (this.form.invalid || !this.selectedMember() || !action || !this.canUse(action.kind) || !v.reason.trim()
      || new TextEncoder().encode(v.reason.trim()).length > 2048 || new TextEncoder().encode(v.note).length > 4096 || /\0/.test(v.reason + v.note)
      || duration !== null && (!/^[1-9][0-9]*$/.test(duration) || BigInt(duration) < 60n || BigInt(duration) > 31536000n)
      || action.kind === 'restriction' && action.denied === '0'
      || action.kind === 'channel_ban' && !action.channel) {
      this.form.markAllAsTouched(); this.error.set('Select a user and punishment, and enter a reason with valid action settings.'); return;
    }
    await this.write({kind: 'apply_punishment', operation_id: reportOperationId(), action_id: reportOperationId(),
      report_id: null, expected_head: null, subject: v.member, expected_policy_revision: this.policyRevision,
      action, reason: v.reason.trim(), private_note: v.note, default: preset ? {id: preset.id, version: preset.version} : null});
  }
  protected retry(): void {const op = this.pending(); if (op) void this.write(op);}
  private async write(op: PunishmentWrite): Promise<void> {
    if (!this.current() || this.busy()) return;
    this.pending.set(op); this.busy.set(true); this.error.set('');
    try {
      const value = await this.reports.request(this.scope!.id, op);
      if (!this.current()) return;
      if (value.kind === 'action_saved') {this.pending.set(null); this.form.reset(); this.selectedDefault.set(null); this.applied.emit();}
      else {
        const code = value.kind === 'error' ? value.code : 'unavailable';
        this.error.set(code === 'conflict' ? 'Permissions or this configured punishment changed. Reload access and reselect the latest configuration before applying.' : REPORT_ERRORS[code]);
        if (code !== 'commit_ambiguous' && code !== 'unavailable') this.pending.set(null);
        if (code === 'conflict' || code === 'unauthorized') this.stale.set(true);
      }
    } finally {if (this.current()) this.busy.set(false);}
  }
}
