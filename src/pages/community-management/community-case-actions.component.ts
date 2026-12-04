import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {punishmentBlockMessage} from './punishment-eligibility';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked} from '@angular/core';
import {DatePipe, DOCUMENT, NgTemplateOutlet} from '@angular/common';
import {ChannelPresentation} from '@shared/components/channel-presentation/channel-presentation.component';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import type {ChannelSettings} from '@core/interfaces/channel-settings';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {COMMUNITY_PERMISSIONS} from '@core/interfaces/community-admin-api';
import {CasePunishments, PunishmentWrite, ReportDetail, REPORT_ERRORS, reportOperationId} from '@core/interfaces/community-reports-api';
import {DefaultAction, ModerationDefinition} from '@core/interfaces/community-moderation-api';

type PunishmentChannel = {id: string; channelID: string; name: string; icon: ChannelSettings['icon']};

@Component({
  selector: 'app-community-case-actions',
  host: {'[class.embedded-form]': '!!externalFormId()'},
  imports: [SkeletonLayout, HlmCheckboxImports, HlmSelectImports, HlmTextareaImports, ReactiveFormsModule, DatePipe, HlmButtonImports, HlmInputImports, NgTemplateOutlet, ChannelPresentation, GoogleIcon, MediaDisplay],
  templateUrl: './community-case-actions.component.html',
  styleUrls: ['./management-section.css', './community-case-actions.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityCaseActionsComponent {
  protected readonly punishmentDefaultLabel = (value: unknown): string => { const item = this.selectedDefault()?.id === value ? this.selectedDefault() : this.defaults().find(item => item.id === value); return item ? `${item.name} (v${item.version})${this.supportedDefault(item) ? '' : ' - not available yet'}` : 'Choose a saved default'; };
  protected readonly punishmentKindLabel = (value: unknown): string => { return ({"warning": "Warning", "restriction": "Capability restriction / timeout", "channel_ban": "Channel ban"} as Record<string, string>)[String(value)] ?? ''; };
  protected readonly punishmentChannelLabel = (value: unknown): string => { return this.channels().find(channel => channel.id === value)?.name ?? (value ? `Saved channel: ${value}` : this.form.controls.action.value === 'channel_ban' ? 'Choose a channel' : 'Entire community'); };
  readonly report = input.required<ReportDetail>();
  protected readonly punishmentBlock = computed(() => punishmentBlockMessage(this.report()));
  readonly prepareOnly = input(false);
  readonly configurationMode = input<'saved' | 'custom'>('custom');
  readonly submitLabel = input('Apply punishment');
  readonly externalFormId = input<string | null>(null);
  readonly showHeading = input(true);
  readonly prepared = output<Extract<PunishmentWrite, {kind: 'apply_punishment'}>>();
  readonly accessStale = input(false);
  readonly blockedChanged = output<boolean>();
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityReportsClient);
  private readonly admin = inject(CommunityAdminClient);
  private readonly moderation = inject(CommunityModerationClient);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private reading = false;
  protected readonly revoking = signal<string | null>(null);
  protected readonly reversalReason = new FormControl('', {nonNullable:true});
  protected readonly retryReversal = signal<Extract<PunishmentWrite,{kind:'revoke_punishment'}> | null>(null);
  protected readonly page = signal<CasePunishments | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly loadError = signal('');
  protected readonly denied = signal(2n);
  protected readonly permissionGroups = [...new Set(COMMUNITY_PERMISSIONS.map(permission => permission.group))]
    .map(name => ({name, permissions: COMMUNITY_PERMISSIONS.filter(permission => permission.group === name)}));
  protected readonly channels = signal<PunishmentChannel[]>([]);
  protected readonly defaults = signal<ModerationDefinition[]>([]);
  protected readonly selectedDefault = signal<ModerationDefinition | null>(null);
  protected readonly defaultsLoaded = signal(false);
  protected readonly selectedDefaultChanged = computed(() => {
    const selected = this.selectedDefault();
    return !!selected && this.defaultsLoaded() && !this.defaults().some(row => row.id === selected.id && row.version === selected.version);
  });
  readonly canSubmit = computed(() => !this.punishmentBlock() && !!this.page() && !this.busy() && !this.accessStale() && !this.selectedDefaultChanged() && (this.configurationMode() !== 'saved' || !!this.selectedDefault()));
  protected readonly form = new FormGroup({
    action: new FormControl<'warning' | 'hide_content' | 'restriction' | 'channel_ban'>('warning', {nonNullable: true}),
    channel: new FormControl('', {nonNullable: true}),
    duration: new FormControl('3600', {nonNullable: true, validators: [Validators.pattern(/^(|[1-9][0-9]*)$/), Validators.min(60), Validators.max(31536000)]}),
    reason: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    note: new FormControl('', {nonNullable: true}),
  });
  constructor() {
    effect(() => {
      this.configurationMode();
      untracked(() => {this.selectedDefault.set(null); this.form.reset(); this.denied.set(2n); this.error.set('');});
    });
    effect(() => {
      const disabled = this.isPending() || this.accessStale() || !!this.selectedDefault();
      untracked(() => {
        if (this.form.controls.action.disabled !== disabled) {
          if (disabled) this.form.controls.action.disable({emitEvent: false});
          else this.form.controls.action.enable({emitEvent: false});
        }
      });
    });
    effect(() => {
      const disabled = this.isPending() || this.accessStale() || !!this.selectedDefault();
      untracked(() => {
        if (this.form.controls.channel.disabled !== disabled) {
          if (disabled) this.form.controls.channel.disable({emitEvent: false});
          else this.form.controls.channel.enable({emitEvent: false});
        }
      });
    });
    effect(onCleanup => {
      const scope = this.context.scope(); this.report(); this.prepareOnly();
      untracked(() => {
        this.revoking.set(null); this.retryReversal.set(null); this.reversalReason.reset(); this.reading = false; this.page.set(null); this.form.reset(); this.defaults.set([]);
        this.channels.set([]); this.defaultsLoaded.set(false); this.selectedDefault.set(null);
        this.loadError.set(''); this.error.set(''); this.setBusy(false);
        if (scope) void this.load();
      });
      if (!scope) return;
      // Definition changes have no dedicated event; use management's live refresh cadence.
      const refresh = () => {if (this.document.visibilityState !== 'hidden') void this.load();};
      const timer = window.setInterval(refresh, 5_000);
      const resync = this.context.resyncs.subscribe(refresh);
      this.document.addEventListener('visibilitychange', refresh);
      onCleanup(() => {
        window.clearInterval(timer); resync.unsubscribe();
        this.document.removeEventListener('visibilitychange', refresh);
      });
    });
  }
  preparedScopeLabel(): string {return this.punishmentChannelLabel(this.form.controls.channel.value);}
  hasUnsavedChanges(): boolean {return this.prepareOnly() && this.form.dirty;}
  isPending(): boolean {return this.busy();}
  private current(scope: ReturnType<CommunityManagementContext['scope']>, report: ReportDetail): boolean {return !this.destroy.destroyed && !!scope && scope === this.context.scope() && report === this.report();}
  private setBusy(value: boolean): void {this.busy.set(value); this.blockedChanged.emit(value || !!this.revoking());}
  private async load(): Promise<void> {
    const scope = this.context.scope(), report = this.report();
    if (!scope || this.reading || this.revoking() || this.accessStale() || this.destroy.destroyed) return;
    this.reading = true;
    if (!this.page()) this.setBusy(true);
    try {
      const [punishments, defaults, channels] = await Promise.allSettled([
        this.client.request(scope.id, {kind: 'punishments', report_id: report.row.id}),
        this.prepareOnly() ? this.readDefaults(scope, report) : Promise.resolve([]),
        this.prepareOnly() ? this.readChannels(scope, report) : Promise.resolve([]),
      ]);
      if (!this.current(scope, report) || this.accessStale()) return;
      let failed = false;
      if (punishments.status === 'fulfilled' && punishments.value.kind === 'punishments') this.page.set(punishments.value);
      else {
        failed = true;
        if (punishments.status === 'fulfilled' && punishments.value.kind === 'error' && punishments.value.code === 'unauthorized') this.page.set(null);
      }
      if (this.prepareOnly()) {
        if (defaults.status === 'fulfilled') {this.defaults.set(defaults.value); this.defaultsLoaded.set(true);}
        else failed = true;
        if (channels.status === 'fulfilled') this.channels.set(channels.value);
        else failed = true;
      }
      this.loadError.set(failed ? 'Punishment options could not be updated. Reconnecting automatically...' : '');
    } finally {
      if (this.current(scope, report)) {this.reading = false; this.setBusy(false);}
    }
  }
  private async readChannels(scope: NonNullable<ReturnType<CommunityManagementContext['scope']>>, report: ReportDetail): Promise<PunishmentChannel[]> {
    const rows: PunishmentChannel[] = [], seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const value = await this.admin.access(scope.id, {kind: 'list_scopes', scope_kind: 'channel', cursor, limit: 100});
      if (!this.current(scope, report)) return [];
      if (value.kind !== 'scopes') throw new Error('Channels unavailable');
      rows.push(...value.rows.map(row => ({...row, channelID:row.id, icon:row.icon as ChannelSettings['icon'] ?? null}))); cursor = value.next_cursor;
      if (cursor && seen.has(cursor)) throw new Error('Repeated channel cursor');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  protected editReversal(action: string | null): void {
    this.revoking.set(action);
    this.reversalReason.reset();
    this.error.set('');
    this.blockedChanged.emit(!!action);
  }
  protected async revoke(): Promise<void> {
    const scope=this.context.scope(), report=this.report(), page=this.page(), action=this.revoking();
    const reason=this.reversalReason.value.trim();
    if(!scope || !page?.can_revoke || !action || !report.can_review || this.accessStale() || this.busy() ||
       !reason || !page.rows.some(row=>row.id===action && row.state==='active'))return;
    if(new TextEncoder().encode(reason).length>4096){this.error.set('Enter a reason within 4,096 bytes.');return;}
    const operation=this.retryReversal() ?? {kind:'revoke_punishment' as const,operation_id:reportOperationId(),action_id:action,expected_head:page.revision,reason};
    this.retryReversal.set(operation);
    this.setBusy(true);
    try {
      const result=await this.client.request(scope.id,operation);
      if(!this.current(scope,report))return;
      if(result.kind==='action_saved'){
        this.retryReversal.set(null);this.editReversal(null);
      }else{
        const code=result.kind==='error'?result.code:'unavailable';
        this.error.set(REPORT_ERRORS[code]);
        if(code!=='unavailable' && code!=='commit_ambiguous'){this.retryReversal.set(null);this.revoking.set(null);}
      }
    }finally{
      if(this.current(scope,report)){this.setBusy(false);if(!this.revoking())await this.load();}
    }
  }
  protected has(bit: bigint): boolean {return (this.denied() & bit) !== 0n;}
  protected canHideContent():boolean {
    const kind=this.report().sources[0]?.target.kind;
    return kind==='post'||kind==='attachment';
  }
  protected supportedDefault(value: ModerationDefinition): boolean {
    return value.details.kind === 'default' && (value.details.action.kind === 'hide_content' ? this.canHideContent() : ['warning', 'restriction', 'channel_ban', 'request_suspension', 'request_removal'].includes(value.details.action.kind));
  }
  private async readDefaults(scope: NonNullable<ReturnType<CommunityManagementContext['scope']>>, report: ReportDetail): Promise<ModerationDefinition[]> {
    const rows: ModerationDefinition[] = [], seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const value = await this.moderation.request(scope.id, {kind: 'list', definition_kind: 'default', enabled: true, cursor, limit: 100});
      if (!this.current(scope, report)) return [];
      if (value.kind !== 'page') throw new Error('Saved defaults unavailable');
      rows.push(...value.rows); cursor = value.next_cursor;
      if (cursor && seen.has(cursor)) throw new Error('Repeated default cursor');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  protected selectDefault(id: string): void {
    if (this.isPending() || this.accessStale()) return;
    const value = this.defaults().find(row => row.id === id);
    if (!value || !this.supportedDefault(value) || value.details.kind !== 'default') return;
    const action = value.details.action;
    if (action.kind !== 'warning' && action.kind !== 'hide_content' && action.kind !== 'restriction' && action.kind !== 'channel_ban' && action.kind !== 'request_suspension' && action.kind !== 'request_removal') return;
    this.selectedDefault.set(value);
    this.form.patchValue({...(action.kind==='request_suspension'||action.kind==='request_removal'?{}:{action:action.kind}), channel: 'channel' in action ? action.channel ?? '' : '', duration: 'duration_seconds' in action ? action.duration_seconds ?? '' : '', reason: value.details.public_reason, note: value.details.private_guidance});
    if (action.kind === 'restriction') this.denied.set(BigInt(action.denied));
    this.form.markAsDirty();
  }
  protected selectedChannel(): PunishmentChannel | undefined {return this.channels().find(channel => channel.id === this.form.controls.channel.value);}
  protected toggle(bit: bigint, enabled: boolean): void {this.denied.update(mask => enabled ? mask | bit : mask & ~bit); this.form.markAsDirty();}
  protected async apply(): Promise<void> {
    const page = this.page(), report = this.report(), v = this.form.getRawValue(); if (this.punishmentBlock() || !this.prepareOnly() || !report.can_review || !report.row.subject || !page || this.isPending() || this.accessStale() || this.selectedDefaultChanged() || this.configurationMode() === 'saved' && !this.selectedDefault()) return;
    if (this.form.invalid || !v.reason.trim() || new TextEncoder().encode(v.reason).length > 2048 || new TextEncoder().encode(v.note).length > 4096 || v.action === 'restriction' && this.denied() === 0n || v.action === 'channel_ban' && !v.channel) {this.error.set('Enter a reason, valid duration, and required channel/capabilities.'); this.form.markAllAsTouched(); return;}
    const action: DefaultAction = v.action === 'warning' || v.action === 'hide_content' ? {kind: v.action} : v.action === 'channel_ban' ? {kind: 'channel_ban', channel: v.channel, duration_seconds: v.duration || null} : {kind: 'restriction', denied: this.denied().toString(), channel: v.channel || null, duration_seconds: v.duration || null};
    const selected = this.selectedDefault();
    const request: Extract<PunishmentWrite, {kind: 'apply_punishment'}> = {kind: 'apply_punishment', operation_id: reportOperationId(), action_id: reportOperationId(), report_id: report.row.id, expected_head: report.row.head, expected_policy_revision: page.policy_revision, action: selected?.details.kind === 'default' ? selected.details.action : action, reason: v.reason.trim(), private_note: v.note, default: selected ? {id: selected.id, version: selected.version} : null};
    this.prepared.emit(request);
  }
}
