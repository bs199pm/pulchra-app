import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {DOCUMENT} from '@angular/common';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, output, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {CommunityInviteSummary} from '@core/interfaces/prototype-api';
import {CommunityInvitePolicyClient, InvitePolicy, InvitePolicyOperation, InvitePolicyState, invitePermitted, validInvitePolicy} from '@core/services/community-invite-policy-client';
import {CommunityManagementContext} from './community-management-context';
import {reportOperationId} from '@core/interfaces/community-reports-api';

@Component({selector:'app-community-invite-policy', imports:[HlmCheckboxImports, ReactiveFormsModule, HlmButtonImports, HlmInputImports, HlmDialogImports],
  templateUrl:'./community-invite-policy.component.html', styleUrls:['./management-section.css','./community-invite-policy.component.css'], changeDetection:ChangeDetectionStrategy.OnPush})
export class CommunityInvitePolicyComponent {
  protected readonly settingsOpen = signal(false);
  private readonly confirm = injectConfirmation();
  readonly invites = input<readonly CommunityInviteSummary[]>([]);
  readonly changed = output<InvitePolicy | null>();
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityInvitePolicyClient);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  protected readonly state = signal<InvitePolicyState | null>(null);
  protected readonly busy = signal(false);
  protected readonly stale = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly pending = signal<Extract<InvitePolicyOperation,{kind:'set_invite_policy'}> | null>(null);
  protected readonly form = new FormGroup({
    enabled:new FormControl(true,{nonNullable:true}), manual:new FormControl(true,{nonNullable:true}), automatic:new FormControl(false,{nonNullable:true}),
    noExpiry:new FormControl(true,{nonNullable:true}), unlimited:new FormControl(true,{nonNullable:true}),
    maxHours:new FormControl(168,{nonNullable:true}), maxUses:new FormControl(100,{nonNullable:true}),
    defaultNever:new FormControl(false,{nonNullable:true}), defaultUnlimited:new FormControl(false,{nonNullable:true}),
    defaultHours:new FormControl(24,{nonNullable:true}), defaultUses:new FormControl(1,{nonNullable:true}),
  });
  private epoch = 0;
  private reading = false;
  private readAgain = false;
  constructor() {
    effect(() => {
      const disabled = !this.state()?.can_manage || this.busy() || !!this.pending() || this.stale();
      untracked(() => { if(disabled) this.form.disable({emitEvent:false}); else this.form.enable({emitEvent:false}); });
    });
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.epoch;
      void this.load();
    });
    effect(() => {
      this.context.scope();
      untracked(() => {
        ++this.epoch; this.state.set(null); this.pending.set(null); this.busy.set(false);
        this.error.set(''); this.notice.set(''); this.stale.set(false); this.form.reset(); this.changed.emit(null);
        void this.load();
      });
    });
    const refresh = () => { if (this.document.visibilityState !== 'hidden') void this.load(); };
    const changes = inject(MESSAGE_BOARD_NATIVE_CHANGES).subscribe(refresh);
    this.document.addEventListener('visibilitychange', refresh);
    this.destroy.onDestroy(() => {changes.unsubscribe(); this.document.removeEventListener('visibilitychange', refresh);});
  }
  protected async openSettings():Promise<void> {
    if (!this.hasUnsavedChanges()) await this.load();
    if (!this.destroy.destroyed) this.settingsOpen.set(true);
  }
  hasUnsavedChanges():boolean { return this.form.dirty || !!this.pending(); }
  protected discard():void { this.form.markAsPristine(); this.reset(); this.stale.set(false); void this.load(); }
  private reset():void {
    const v = this.state()?.value; if (!v) return;
    this.form.reset({enabled:v.enabled, manual:v.allow_approval_required, automatic:v.allow_automatic,
      noExpiry:v.allow_no_expiry, unlimited:v.allow_unlimited_uses,
      maxHours:(v.maximum_duration_ms ?? 604800000)/3600000, maxUses:v.maximum_uses ?? 100,
      defaultNever:v.default_duration_ms === null, defaultUnlimited:v.default_uses === null,
      defaultHours:(v.default_duration_ms ?? 86400000)/3600000, defaultUses:v.default_uses ?? 1});
  }
  protected proposed():InvitePolicy {
    const v = this.form.getRawValue();
    return {enabled:v.enabled, allow_approval_required:v.manual, allow_automatic:v.automatic,
      allow_no_expiry:v.noExpiry, allow_unlimited_uses:v.unlimited,
      maximum_duration_ms:v.noExpiry ? null : Math.round(v.maxHours*3600000), maximum_uses:v.unlimited ? null : v.maxUses,
      default_duration_ms:v.defaultNever ? null : Math.round(v.defaultHours*3600000), default_uses:v.defaultUnlimited ? null : v.defaultUses};
  }
  protected affected():number {
    const policy = this.proposed(), now = Date.now();
    return this.invites().filter(i => !i.revoked && (i.expires_at_unix_ms === null || i.expires_at_unix_ms > now) &&
      (i.use_limit === null || i.use_count < i.use_limit) && !invitePermitted(policy,i.approval_mode === 'automatic',i.issued_at_unix_ms,i.expires_at_unix_ms,i.use_limit)).length;
  }
  private async load():Promise<void> {
    const scope = this.context.scope(); if (!scope || this.destroy.destroyed || this.document.visibilityState === 'hidden') return;
    if (this.busy() || this.pending()) return;
    if (this.reading) {this.readAgain = true; return;}
    this.reading = true; const epoch = this.epoch;
    try {
      const result = await this.client.request(scope.id,{kind:'read_invite_policy'});
      if (this.destroy.destroyed || scope !== this.context.scope() || epoch !== this.epoch) {this.readAgain = true; return;}
      if (result.kind === 'invite_policy') {
        const previous = this.state();
        const changed = previous?.public !== result.public || previous?.listing_revision !== result.listing_revision || JSON.stringify(previous?.value) !== JSON.stringify(result.value);
        this.state.set(result); this.error.set(''); this.changed.emit(result.value);
        if (!this.hasUnsavedChanges()) {this.reset(); this.stale.set(false);}
        else if (changed || !result.can_manage) this.stale.set(true);
      } else {
        this.stale.set(true); this.changed.emit(null);
        if (result.kind === 'error' && result.code === 'unauthorized') {this.state.set(null); this.form.reset();}
        this.error.set('Invite settings could not be loaded. Retrying automatically.');
      }
    } finally {
      this.reading = false;
      if(this.readAgain && !this.destroy.destroyed) {this.readAgain = false; void this.load();}
    }
  }
  protected async save():Promise<void> {
    const state = this.state(), value = this.proposed();
    if (!state?.can_manage || this.busy() || this.pending() || this.stale()) return;
    if (!validInvitePolicy(value)) {this.error.set('Choose at least one enabled joining mode and positive limits. Defaults must fit the limits; unlimited defaults require permission for unlimited codes.'); return;}
    const make_private = state.public === true && (!value.enabled || !value.allow_approval_required);
    const affected = this.affected();
    if ((affected > 0 || make_private) && !await this.confirm(`${affected} active links will be blocked by these settings.${make_private ? ' This will also withdraw the public listing on this device.' : ''} Existing links keep their original limits and expiry.`, {title: 'Update invitation policy?', action: 'Update policy'})) return;
    await this.write({kind:'set_invite_policy',operation_id:reportOperationId(),expected_policy_revision:state.policy_revision,value,make_private,...(make_private?{expected_listing_revision:state.listing_revision}:{})});
  }
  protected retry():void {const op = this.pending(); if(op) void this.write(op);}
  private async write(op:Extract<InvitePolicyOperation,{kind:'set_invite_policy'}>):Promise<void> {
    const scope = this.context.scope(); if(!scope || this.busy()) return;
    ++this.epoch; this.pending.set(op); this.busy.set(true); this.error.set('');
    const result = await this.client.request(scope.id,op);
    if(this.destroy.destroyed || scope !== this.context.scope()) return;
    this.busy.set(false);
    if(result.kind === 'saved') {
      this.pending.set(null); this.form.markAsPristine(); this.notice.set('Invite settings saved.'); await this.load();
    } else {
      const code = result.kind === 'error' ? result.code : 'unavailable';
      this.error.set(code === 'conflict' ? 'Invite settings changed. Discard your draft to review the current values.' : 'Invite settings could not be saved.');
      if(code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);
      if(code === 'conflict' || code === 'unauthorized') {this.stale.set(true); void this.load();}
    }
  }
}
