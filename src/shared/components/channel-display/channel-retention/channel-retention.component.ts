import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked} from '@angular/core';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunityCleanupClient, type CleanupRequest, type CleanupSettings} from '@core/services/community-cleanup-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {accountTransition} from '@core/services/standard-library-bridge';
import {newRequestId} from '@pulchra/standard-library/browser';
import {NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';

@Component({
  selector: 'app-channel-retention',
  imports: [HlmInputImports, HlmSwitchImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!denied()) {
      <section aria-labelledby="channel-retention-heading">
        <div class="setting-row">
          <div class="description">
            <h3 id="channel-retention-heading">Data retention</h3>
            <p>Automatically delete old messages, attachments, and reactions from this channel.</p>
          </div>
          @if (state()) {
            <hlm-switch inputId="channel-retention-enabled" aria-label="Automatically delete old content"
              [checked]="enabled()" [disabled]="disabled() || busy() || !!pending()"
              (checkedChange)="enabled.set($event); dirty.set(true); notice.set('')" />
          }
        </div>
        @if (state()) {
          @if (enabled()) {
            <div class="setting-row retention-age">
            <label for="channel-retention-days">Delete content older than (days)</label>
            <input hlmInput id="channel-retention-days" type="number" min="1" max="36500" step="1"
              [value]="days()" [disabled]="disabled() || busy() || !!pending()"
              (input)="days.set($any($event.target).value); dirty.set(true); notice.set('')" />
            </div>
            @if (!valid()) { <p role="alert">Enter a whole number from 1 to 36,500 days.</p> }
          }

        } @else if (!error()) { <p>Loading retention policy...</p> }
        @if (error()) { <p role="alert">{{error()}}</p> }
        @if (notice()) { <p role="status">{{notice()}}</p> }
      </section>
    }
  `,
  styles: `:host{display:block}section{display:grid;gap:.5rem}.setting-row{display:flex;align-items:center;justify-content:space-between;gap:1.5rem}.description{display:grid;gap:.25rem;min-width:0}h3,p{margin:0}h3{font-size:.875rem;font-weight:500}p{color:var(--muted-foreground);font-size:.875rem;line-height:1.5}hlm-switch{flex-shrink:0}.retention-age{flex-wrap:wrap}.retention-age label{font-size:.875rem;font-weight:500}.retention-age input{width:16rem;max-width:100%;margin-left:auto}`,
})
export class ChannelRetentionComponent {
  readonly channelID = input.required<string>();
  readonly active = input(true);
  readonly disabled = input(false);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly client = inject(CommunityCleanupClient);
  private readonly destroy = inject(DestroyRef);
  private readonly changes = inject(NATIVE_CATALOG_CHANGES);
  private readonly community = computed(() => this.prototype.activeCommunity()?.community_id);
  private readonly identity = computed(() => {const profile = this.prototype.profile();
    return profile?.state === 'ready' ? `${profile.identity_id}:${profile.device_id}` : null;});
  private readonly scope = computed(() => ({community: this.community(),
    channel: this.channelID().replace(/^channel05_/, ''), account: accountTransition, identity: this.identity()}));
  readonly state = signal<CleanupSettings | null>(null);
  readonly denied = signal(false);
  readonly enabled = signal(false);
  readonly days = signal('30');
  readonly dirty = signal(false);
  readonly busy = signal(false);
  readonly pending = signal<CleanupRequest | null>(null);
  readonly error = signal('');
  readonly notice = signal('');
  readonly valid = computed(() => !this.enabled() || /^\d+$/.test(this.days()) && Number(this.days()) >= 1 && Number(this.days()) <= 36500);
  private readEpoch = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = 1000;
  private clearRetry(): void {
    clearTimeout(this.retryTimer); this.retryTimer = undefined;
  }
  private retryAutomatically(): void {
    this.clearRetry();
    if (!this.active() || this.destroy.destroyed) return;
    const scope=this.scope();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if(!this.active() || this.destroy.destroyed || scope!==this.scope())return;
      if (this.pending()) void this.save(); else void this.load();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, 30000);
  }
  private readonly refreshRequested = signal(false);
  constructor() {
    effect(() => {this.scope(); untracked(() => {
      this.clearRetry();this.retryDelay=1000;
      this.refreshRequested.set(false);
      this.state.set(null); this.denied.set(false); this.dirty.set(false); this.busy.set(false);
      this.pending.set(null); this.error.set(''); this.notice.set(''); void this.load();
    });});
    effect(() => {const active = this.active(); untracked(() => {
      if (!active) {this.clearRetry();return;}
      if (this.pending()) void this.save(); else void this.load();
    });});
    effect(() => {
      if (!this.refreshRequested() || this.busy() || !this.active()) return;
      untracked(() => {this.refreshRequested.set(false);if (this.pending()) void this.save();else void this.load();});
    });
    const sub = this.changes.subscribe(scopes => {
      const scope=this.scope();
      if (scopes===null || scopes.includes(scope.channel) || scopes.includes(scope.community??'')) this.refreshRequested.set(true);
    });
    this.destroy.onDestroy(() => {sub.unsubscribe();this.clearRetry();});
  }
  async load(): Promise<void> {
    const scope = this.scope(), epoch = ++this.readEpoch;
    if (!scope.community || !this.active() || this.pending()) return;
    this.clearRetry();
    const result = await this.client.request(scope.community, {kind: 'read_channel_retention', channel_id: scope.channel});
    if (this.destroy.destroyed || scope !== this.scope() || epoch !== this.readEpoch) return;
    if (result.kind === 'cleanup') {
      this.retryDelay=1000;this.state.set(result); this.denied.set(false); this.error.set('');
      if (!this.dirty()) this.reset();
    } else if (result.kind === 'error' && result.code === 'unauthorized') {
      this.state.set(null); this.denied.set(true); this.pending.set(null); this.dirty.set(false);
    } else {
      this.error.set('Retention policy is unavailable.');
      if(result.kind==='error' && result.code==='unavailable')this.retryAutomatically();
    }
  }
  reset(): void {
    const days = this.state()?.retention_days?.[this.scope().channel] ?? null;
    this.enabled.set(days !== null); this.days.set(String(days ?? 30)); this.dirty.set(false); this.notice.set('');
  }
  async save(): Promise<void> {
    const scope = this.scope(), state = this.state();
    if (!scope.community || !state || this.busy() || !this.valid()) return;
    const request = this.pending() ?? {kind: 'request_cleanup', recurring: true, operation_id: newRequestId(),
      expected_policy_revision: state.policy_revision, kinds: 15, channel_id: scope.channel,
      requested_ms: state.observed_ms, older_than_days: this.enabled() ? Number(this.days()) : null} satisfies CleanupRequest;
    this.clearRetry();this.pending.set(request); this.busy.set(true); this.error.set(''); this.notice.set(''); ++this.readEpoch;
    const result = await this.client.request(scope.community, request);
    if (this.destroy.destroyed || scope !== this.scope()) return;
    this.busy.set(false);
    if (result.kind === 'saved') {
      this.retryDelay=1000;this.pending.set(null); this.dirty.set(false); await this.load();
      if (scope === this.scope() && !this.destroy.destroyed) this.notice.set('Retention policy saved.');
    } else {
      const code = result.kind === 'error' ? result.code : 'unavailable';
      if (code === 'unavailable' || code === 'commit_ambiguous') {
        this.error.set('Connection interrupted. Your changes will be retried automatically.');
        this.retryAutomatically();
        return;
      }
      this.pending.set(null);
      if (code === 'conflict' || code === 'unauthorized') await this.load();
      if (scope === this.scope() && !this.destroy.destroyed) this.error.set(code === 'conflict'
        ? 'Settings changed. Review your retention policy and save again.' : 'The retention policy could not be saved. Your changes are still here.');
    }
  }
}
