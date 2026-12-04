import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, input, output, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import type {CommunityInviteApprovalMode, CommunitySummary} from '@core/interfaces/prototype-api';
import {CommunityInvitePolicyClient, InvitePolicy, invitePermitted} from '@core/services/community-invite-policy-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';

@Component({
  selector: 'community-invite-dialog',
  imports: [ReactiveFormsModule, HlmDialogImports, HlmButtonImports, HlmSwitchImports, HlmInputImports, HlmSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .invite-row { display:grid; grid-template-columns:minmax(0, 1fr) minmax(0, 1.3fr); align-items:center; gap:1rem; min-height:2.5rem; }
    .invite-row > label { font-size:0.875rem; font-weight:500; }
    .invite-row > label small { display:block; color:var(--muted-foreground); font-size:0.75rem; font-weight:400; }
    .invite-row hlm-select, .invite-row input { width:100%; min-width:0; }
    .invite-options { display:grid; gap:1rem; padding-block:0.5rem; min-width:0; }
    .invite-footer { flex-direction:row; justify-content:flex-end; }
    @media (max-width: 28rem) {
      .invite-row { grid-template-columns:minmax(0, 0.8fr) minmax(0, 1.4fr); gap:0.5rem; }
      .invite-row input { font-size:0.75rem; padding-inline:0.4rem; }
    }
  `],
  template: `<hlm-dialog state="open" (stateChanged)="$event === 'closed' && closed.emit()" [disableClose]="busy()">
    <hlm-dialog-content *hlmDialogPortal class="w-[calc(100vw-2rem)] max-w-lg max-h-[90vh] overflow-y-auto" [showCloseButton]="!busy()">
      <hlm-dialog-header>
        <h2 hlmDialogTitle>Create an invite link</h2>
      </hlm-dialog-header>
      @if (error()) { <p role="alert">{{error()}}</p> }
      @if (loading()) { <p role="status">Loading invite settings...</p> }
      @else if (settings(); as policy) {
        <form id="community-invite-form" [formGroup]="form" (ngSubmit)="create()">
          <fieldset class="invite-options" [disabled]="busy() || !allowed()">
            <div class="invite-row"><label for="community-invite-mode">Joining mode</label>
              @if (policy.allow_approval_required && policy.allow_automatic) {
              <hlm-select formControlName="mode" [itemToString]="modeLabel">
                <hlm-select-trigger buttonId="community-invite-mode" class="w-full"><hlm-select-value /></hlm-select-trigger>
                <hlm-select-content *hlmSelectPortal aria-label="Joining mode">
                  @if (policy.allow_approval_required) { <hlm-select-item value="approval_required">Approval required</hlm-select-item> }
                  @if (policy.allow_automatic) { <hlm-select-item value="automatic">Auto-join</hlm-select-item> }
                </hlm-select-content>
              </hlm-select>
              } @else {
                <output id="community-invite-mode" class="text-sm">{{ policy.allow_approval_required ? 'Approval required' : policy.allow_automatic ? 'Auto-join' : 'No modes available' }}</output>
              }
            </div>
            @if (policy.allow_unlimited_uses) {
              <div class="invite-row"><label for="community-invite-unlimited">Unlimited joins</label><hlm-switch class="justify-self-end" inputId="community-invite-unlimited" formControlName="unlimited" /></div>
            }
            @if (!form.controls.unlimited.value) {
              <div class="invite-row"><label for="community-invite-limit">Maximum joins</label>
                <input hlmInput id="community-invite-limit" type="number" min="1" step="1" formControlName="limit" /></div>
            }
            @if (policy.allow_no_expiry) {
              <div class="invite-row"><label for="community-invite-never-expires">Never expires</label><hlm-switch class="justify-self-end" inputId="community-invite-never-expires" formControlName="neverExpires" /></div>
            }
            @if (!form.controls.neverExpires.value) {
              <div class="invite-row"><label for="community-invite-expiry">Expires at <small>Your local time</small></label>
                <input hlmInput id="community-invite-expiry" type="datetime-local" formControlName="expiry" /></div>
            }
            @if (allowSlug() && form.controls.neverExpires.value && form.controls.unlimited.value) {
              <div class="invite-row"><label for="community-slug">Permanent link name (optional)</label>
                <input hlmInput id="community-slug" formControlName="slug" maxlength="32" placeholder="e.g. sharps" /></div>
              <small>Using a name sets this community's permanent link and joining mode.</small>
            }
            @if (!allowed()) { <p>Invites are disabled by community settings.</p> }
          </fieldset>
        </form>
      }
      <hlm-dialog-footer class="invite-footer">
        <button hlmBtn variant="outline" type="button" [disabled]="busy()" (click)="closed.emit()">Cancel</button>
        @if (!loading() && settings()) {
          <button hlmBtn type="submit" form="community-invite-form" [disabled]="busy() || !allowed()">{{busy() ? 'Creating...' : 'Create invite link'}}</button>
        }
      </hlm-dialog-footer>
    </hlm-dialog-content>
  </hlm-dialog>`,
})
export class CommunityInviteDialog implements OnInit {
  readonly allowSlug=input(false);
  readonly community = input.required<CommunitySummary>();
  readonly closed = output<void>();
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly policyClient = inject(CommunityInvitePolicyClient);
  private readonly destroy = inject(DestroyRef);
  private readonly scope = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly settings = signal<InvitePolicy | null>(null);
  protected readonly allowed = computed(() => !!this.settings()?.enabled && !!(this.settings()?.allow_approval_required || this.settings()?.allow_automatic));
  protected readonly modeLabel = (value: unknown) => value === 'automatic' ? 'Auto-join' : 'Approval required';
  protected readonly form = new FormGroup({
    mode: new FormControl<CommunityInviteApprovalMode>('approval_required', {nonNullable: true}),
    slug:new FormControl('',{nonNullable:true}),
    unlimited: new FormControl(false, {nonNullable: true}),
    limit: new FormControl(1, {nonNullable: true}),
    neverExpires: new FormControl(false, {nonNullable: true}),
    expiry: new FormControl(localExpiry(), {nonNullable: true}),
  });

  constructor() {
    effect(() => { if (this.scope() && !this.current()) this.closed.emit(); });
    effect(() => {
      if (this.loading() || this.busy() || !this.allowed()) this.form.disable({emitEvent: false});
      else this.form.enable({emitEvent: false});
    });
  }

  ngOnInit(): void { void this.load(); }

  private scopeKey(): string {
    const profile = this.prototype.profile();
    return `${this.ui.unlocked()}:${profile?.state}:${profile?.identity_id}:${profile?.network_id}:${this.prototype.activeCommunity()?.community_id}`;
  }

  private current(): boolean { return !this.destroy.destroyed && this.scope() === this.scopeKey(); }

  private async load(): Promise<void> {
    const id = this.community().community_id;
    try {
      if (this.prototype.activeCommunity()?.community_id !== id && !await this.prototype.selectCommunity(id)) {
        this.error.set('This community could not be opened.'); return;
      }
      if (this.destroy.destroyed) return;
      if (!this.ui.unlocked() || this.prototype.profile()?.state !== 'ready' || this.prototype.activeCommunity()?.community_id !== id) {
        this.closed.emit(); return;
      }
      this.scope.set(this.scopeKey());
      const [, result] = await Promise.all([
        this.prototype.loadCommunityInvites(id), this.policyClient.request(id, {kind: 'read_invite_policy'}),
      ]);
      if (!this.current()) return;
      if (this.prototype.communityActionError()) { this.error.set(this.prototype.communityActionError()!); return; }
      if (result.kind !== 'invite_policy') {
        this.error.set('Invite settings could not be loaded. Close this dialog and try again.'); return;
      }
      const settings = result.value;
      this.settings.set(settings);
      this.form.reset({mode: settings.allow_approval_required ? 'approval_required' : 'automatic',
        unlimited: settings.default_uses === null, limit: settings.default_uses ?? 1,
        neverExpires: settings.default_duration_ms === null,
        expiry: localExpiry(settings.default_duration_ms ?? 86400000)});
      this.prototype.startAutomaticConnection();
    } catch (caughtError) {reportError(caughtError,'community-invite-dialog.component.ts:141'); if (!this.destroy.destroyed) this.error.set('Invite settings could not be loaded. Close this dialog and try again.'); }
    finally { if (!this.destroy.destroyed) this.loading.set(false); }
  }

  protected async create(): Promise<void> {
    if (!this.current() || this.busy() || !this.allowed()) return;
    const value = this.form.getRawValue();
    const slug=value.neverExpires&&value.unlimited?value.slug.trim():'';
    if(slug&&!/^[a-z0-9-]{3,32}$/.test(slug)){this.error.set('Use 3-32 lowercase letters, numbers, or hyphens for the permanent link.');return;}
    const expiry = value.neverExpires ? null : new Date(value.expiry).getTime();
    const uses = value.unlimited ? null : value.limit;
    if (!(value.mode === 'automatic' ? this.settings()?.allow_automatic : this.settings()?.allow_approval_required)) return;
    if ((!value.unlimited && (!Number.isSafeInteger(value.limit) || value.limit < 1)) ||
        (expiry !== null && (!Number.isFinite(expiry) || expiry <= Date.now()))) {
      this.error.set('Enter a positive whole-number join limit and an expiry in the future.'); return;
    }
    const policy = this.settings();
    if (policy && !invitePermitted(policy, value.mode === 'automatic', Date.now(), expiry, uses)) {
      this.error.set('Adjust the duration or join limit to fit this community’s invite settings.'); return;
    }
    const existing = new Set(this.prototype.communityInvites().map(invite => invite.invite_id));
    this.busy.set(true); this.error.set('');
    try {
      await this.prototype.createCommunityInvite(this.community().community_id, uses, expiry, value.mode,...(slug?[slug] as const:[] as const));
      if (!this.current()) return;
      const created = this.prototype.communityInvites().find(invite => (!existing.has(invite.invite_id) || (slug && invite.invite_uri===`https://pulchra.mors/join/${slug}`)) && !!invite.invite_uri && !invite.revoked);
      if (created) this.closed.emit();
      else this.error.set(this.prototype.communityActionError() || 'The invite link could not be created. Please try again.');
    } finally { if (!this.destroy.destroyed) this.busy.set(false); }
  }


}

function localExpiry(duration = 86400000): string {
  const date = new Date(Date.now() + duration);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}
