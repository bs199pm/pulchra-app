import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {DOCUMENT} from '@angular/common';
import {ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReplicationClient, ReplicationOperation, ReplicationPolicyState, validReplicationPolicy} from '@core/services/community-replication-client';
import {COMMUNITY_INFRASTRUCTURE_ERRORS} from '@core/services/community-infrastructure-errors';
import {reportOperationId} from '@core/interfaces/community-reports-api';

@Component({selector:'app-community-replication-policy',imports:[ReactiveFormsModule,HlmButtonImports,HlmInputImports],templateUrl:'./community-replication-policy.component.html',styleUrls:['./management-section.css','./community-replication-policy.component.css'],changeDetection:ChangeDetectionStrategy.OnPush})
export class CommunityReplicationPolicyComponent {
  private readonly nativeChanges = inject(MESSAGE_BOARD_NATIVE_CHANGES);
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityReplicationClient);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  protected readonly value = signal<ReplicationPolicyState | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly readError = signal('');
  protected readonly pending = signal<Extract<ReplicationOperation, {kind:'save_replication_policy'}> | null>(null);
  protected readonly form = new FormGroup({desired_copies:new FormControl(2, {nonNullable:true, validators:[Validators.required, Validators.min(1), Validators.max(3)]})});
  private epoch = 0;
  private reading = false;
  private readAgain = false;

  constructor() {
    effect(() => {
      const disabled = this.busy() || !!this.pending() || !this.value()?.can_manage;
      untracked(() => {
        if (this.form.disabled !== disabled) {
          if (disabled) this.form.disable({emitEvent:false});
          else this.form.enable({emitEvent:false});
        }
      });
    });
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => void this.load());
    effect(() => {
      this.context.scope();
      untracked(() => {
        ++this.epoch;
        this.reading = false;
        this.value.set(null);
        this.busy.set(false);
        this.pending.set(null);
        this.error.set('');
        this.readError.set('');
        this.form.reset();
        void this.load();
      });
    });
    const update = () => void this.load();
    const changes = this.nativeChanges.subscribe(update);
    this.document.addEventListener('visibilitychange', update);
    this.destroy.onDestroy(() => {
      changes.unsubscribe();
      this.document.removeEventListener('visibilitychange', update);
    });
  }

  hasUnsavedChanges(): boolean { return this.form.dirty || !!this.pending(); }

  private async load(): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy() || this.pending() || this.destroy.destroyed || this.document.visibilityState === 'hidden') return;
    if (this.reading) {this.readAgain = true; return;}
    this.readAgain = false;
    const epoch = this.epoch;
    this.reading = true;
    const result = await this.client.request(scope.id, {kind:'read_replication_policy'});
    if (this.destroy.destroyed || epoch !== this.epoch || scope !== this.context.scope()) return;
    this.reading = false;
    if (result.kind === 'replication_policy') {
      this.value.set(result.value);
      // Refresh revisions and permissions without overwriting an active edit.
      if (!this.form.dirty || !result.value.can_manage) this.form.reset({desired_copies:result.value.value.desired_copies});
      this.readError.set('');
    } else {
      const code = result.kind === 'error' ? result.code : 'unavailable';
      this.readError.set(COMMUNITY_INFRASTRUCTURE_ERRORS[code]);
      if (code === 'unauthorized') { this.value.set(null); this.form.reset(); }
    }
    if (this.readAgain) void this.load();
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    const pending = this.pending();
    if (pending) { await this.write(pending); return; }
    const state = this.value();
    if (!state?.can_manage) return;
    const value = {...state.value, ...this.form.getRawValue()};
    if (this.form.invalid || !validReplicationPolicy(value)) {
      this.error.set('Choose 1 to 3 device copies.');
      this.form.markAllAsTouched();
      return;
    }
    await this.write({kind:'save_replication_policy', operation_id:reportOperationId(), expected_policy_revision:state.policy_revision, expected_revision:state.revision, value});
  }

  private async write(op: Extract<ReplicationOperation, {kind:'save_replication_policy'}>): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy()) return;
    const epoch = ++this.epoch;
    this.reading = false;
    this.pending.set(op);
    this.busy.set(true);
    this.error.set('');
    const result = await this.client.request(scope.id, op);
    if (this.destroy.destroyed || epoch !== this.epoch || scope !== this.context.scope()) return;
    this.busy.set(false);
    if (result.kind === 'replication_policy_saved') {
      this.pending.set(null);
      this.form.markAsPristine();
      await this.load();
    } else {
      const code = result.kind === 'error' ? result.code : 'unavailable';
      if (code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);
      if (code === 'conflict') await this.load();
      if (this.destroy.destroyed || epoch !== this.epoch || scope !== this.context.scope()) return;
      this.error.set(code === 'conflict' ? 'Settings changed. Review your value and save again.' : COMMUNITY_INFRASTRUCTURE_ERRORS[code]);
      if (code === 'unauthorized') { this.value.set(null); this.form.reset(); }
    }
  }
}
