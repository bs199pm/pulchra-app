import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, untracked} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {CommunityManagementContext} from './community-management-context';
import {CleanupRequest, CleanupSettings, CommunityCleanupClient} from '@core/services/community-cleanup-client';
import {COMMUNITY_INFRASTRUCTURE_ERRORS} from '@core/services/community-infrastructure-errors';
import {newRequestId} from '@pulchra/standard-library/browser';

@Component({selector: 'app-community-cleanup', imports: [ReactiveFormsModule, HlmButtonImports, HlmInputImports, HlmCheckboxImports, HlmAlertDialogImports, HlmSelectImports],
  templateUrl: './community-cleanup.component.html', styleUrls: ['./management-section.css', './community-cleanup.component.css'], changeDetection: ChangeDetectionStrategy.OnPush})
export class CommunityCleanupComponent {
  private readonly nativeChanges = inject(MESSAGE_BOARD_NATIVE_CHANGES);
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityCleanupClient);
  private readonly destroy = inject(DestroyRef);
  protected readonly state = signal<CleanupSettings | null>(null);
  protected readonly channelLabel = (value: unknown): string => this.state()?.channels.find(channel => channel.id === value)?.name ?? (value ? 'Choose a channel' : 'All channels');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly status = signal('');
  protected readonly review = signal<{request: CleanupRequest; description: string} | null>(null);
  protected readonly pending = signal<CleanupRequest | null>(null);
  protected readonly form = new FormGroup({messages: new FormControl(false, {nonNullable: true}), images: new FormControl(false, {nonNullable: true}),
    reactions: new FormControl(false, {nonNullable: true}), attachments: new FormControl(false, {nonNullable: true}),
    days: new FormControl<number | null>(90, [Validators.min(1), Validators.max(36500)]), channel: new FormControl('', {nonNullable: true})});
  private epoch = 0;
  private reading = false;
  private readAgain = false;

  constructor() {
    effect(() => {this.context.scope(); untracked(() => {
      ++this.epoch; this.reading = false; this.busy.set(false); this.state.set(null); this.pending.set(null); this.review.set(null);
      this.error.set(''); this.status.set(''); this.form.reset({days: 90}); void this.load();
    });});
    effect(() => {
      const disabled = this.busy() || !!this.pending() || !!this.review() || !this.state();
      untracked(() => {if (disabled) this.form.disable({emitEvent: false}); else this.form.enable({emitEvent: false});});
    });
    const changes = this.nativeChanges.subscribe(() => void this.load());
    this.destroy.onDestroy(() => changes.unsubscribe());
  }
  hasUnsavedChanges(): boolean {return this.form.dirty || !!this.pending();}

  private async load(fresh = false): Promise<CleanupSettings | null> {
    const scope = this.context.scope(), epoch = this.epoch;
    if (!scope || this.busy() || this.destroy.destroyed) return null;
    if (this.reading && !fresh) {this.readAgain = true; return null;}
    this.readAgain = false;
    this.reading = true;
    const result = await this.client.request(scope.id, {kind: 'read_cleanup'});
    if (this.destroy.destroyed || epoch !== this.epoch || scope !== this.context.scope()) return null;
    this.reading = false;
    if (this.readAgain) void this.load();
    if (result.kind === 'cleanup') {this.state.set(result); return result;}
    if (result.kind === 'error' && result.code === 'unauthorized') {this.state.set(null); this.review.set(null); this.pending.set(null); this.form.reset();}
    return null;
  }

  protected async prepare(): Promise<void> {
    if (this.busy()) return;
    const pending = this.pending();
    if (pending) {await this.write(pending); return;}
    const value = this.form.getRawValue();
    const kinds = Number(value.messages) | Number(value.images) << 1 | Number(value.reactions) << 2 | Number(value.attachments) << 3;
    if (this.form.invalid || !kinds || value.days !== null && !Number.isInteger(value.days)) {this.error.set('Select data types and a whole number of days, or leave the age blank.'); return;}
    const state = await this.load(true);
    if (!state) {this.error.set('Could not prepare deletion. Try again.'); return;}
    if (value.channel && !state.channels.some(channel => channel.id === value.channel)) {this.error.set('Choose an available channel.'); return;}
    this.error.set(''); this.status.set('');
    const labels = [[1, 'Messages'], [2, 'Images'], [4, 'Reactions'], [8, 'Other attachments']] as const;
    const types = labels.filter(([bit]) => (kinds & bit) !== 0).map(([,label]) => label).join(', ');
    const channel = value.channel ? state.channels.find(channel => channel.id === value.channel)!.name : 'all channels';
    this.review.set({request: {kind: 'request_cleanup', operation_id: newRequestId(), expected_policy_revision: state.policy_revision,
      kinds, channel_id: value.channel || null, requested_ms: state.observed_ms, older_than_days: value.days},
      description: `${types} · ${value.days === null ? 'all existing data' : `older than ${value.days} days`} · ${channel}`});
  }

  protected async confirm(): Promise<void> {
    const review = this.review();
    if (!review || this.busy()) return;
    this.review.set(null);
    await this.write(review.request);
  }

  private async write(request: CleanupRequest): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy()) return;
    const epoch = ++this.epoch;
    this.reading = false; this.busy.set(true); this.pending.set(request); this.error.set('');
    const result = await this.client.request(scope.id, request);
    if (this.destroy.destroyed || epoch !== this.epoch || scope !== this.context.scope()) return;
    this.busy.set(false);
    if (result.kind === 'saved') {
      this.pending.set(null); this.form.reset({days: 90}); this.status.set('Deletion requested.'); this.context.notifyPolicyChange(); this.context.notifyResync();
      await this.load();
    } else {
      const code = result.kind === 'error' ? result.code : 'unavailable';
      if (code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);
      this.error.set(code === 'conflict' ? 'Community settings changed. Review the selection again.' : COMMUNITY_INFRASTRUCTURE_ERRORS[code]);
      await this.load();
    }
  }
}
