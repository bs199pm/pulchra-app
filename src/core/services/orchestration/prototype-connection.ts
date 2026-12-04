import {centralConnectionRevision} from '../standard-library-bridge';
﻿import {DestroyRef, computed, inject, signal, type Signal} from '@angular/core';
import {PROTOTYPE_CLIENT, type PrototypeProfileState, type CommunitySummary, type PrototypeNodeStatus, type PrototypeSyncEvidence} from '@core/interfaces/prototype-api';
import {PrototypeWorkflow} from './prototype-workflow';

/** Presents explicit host/server operations; owns no peer worker or retry timer. */
export class PrototypeConnection {
  private readonly client = inject(PROTOTYPE_CLIENT);
  private readonly workflow = new PrototypeWorkflow();
  readonly busy = this.workflow.busy.asReadonly();
  readonly error = this.workflow.error.asReadonly();
  readonly message = this.workflow.message.asReadonly();
  readonly nodeState = signal<PrototypeNodeStatus | null>(null);
  readonly syncEvidenceState = signal<PrototypeSyncEvidence | null>(null);
  readonly automaticConnectionState = signal<'idle' | 'looking' | 'connected' | 'attention'>('idle');
  private pending: Promise<void> | undefined;
  private request: AbortController | undefined;
  private generation = 0;

  constructor(private readonly profileState: Signal<PrototypeProfileState | null>,
    _communitiesState: Signal<readonly CommunitySummary[]>) {
    inject(DestroyRef).onDestroy(() => this.stopConnectionObservation());
  }

  clear(): void {
    this.stopAutomaticConnection();
    this.nodeState.set(null);this.syncEvidenceState.set(null);
    this.workflow.error.set(null);this.workflow.message.set(null);
  }

  readonly isAuthenticated = computed(() => this.nodeState()?.phase === 'authenticated');
  readonly canStartConnection = computed(() => this.profileState() !== null && this.profileState()?.state !== 'locked' && !this.isAuthenticated());
  readonly connectionExplanation = computed(() => this.isAuthenticated()
    ? 'The host is authenticated with the server.'
    : this.automaticConnectionState() === 'looking' ? 'Connecting to the configured server.'
    : 'Check the configured server connection. Recipients can receive encrypted posts when they reconnect.');

  // Retained setup presentation is adapted separately from server connectivity.
  // Central connection receipts never supply a fabricated peer bootstrap.
  readonly bootstrap = computed(() => this.nodeState()?.bootstrap ?? null);
  readonly restartRequired = computed(() => this.bootstrap()?.phase === 'complete' && this.bootstrap()?.next_action === 'unlock_profile');
  readonly bootstrapComplete = computed(() => {
    const bootstrap=this.bootstrap();
    return bootstrap?.phase === 'complete' && (bootstrap.next_action === 'unlock_profile' || bootstrap.next_action === 'complete') && bootstrap.disposable;
  });
  readonly canCreateOffer = computed(() => this.profileState()?.state === 'ready' && this.isAuthenticated());
  readonly nextActionCopy = computed(() => this.bootstrapComplete() ? 'Setup is complete.' : 'Choose whether to create a community or join one.');

  connect(): Promise<void> {
    if(this.pending)return this.pending;
    const generation=this.generation,request=new AbortController();this.request=request;
    this.nodeState.set(null);this.syncEvidenceState.set(null);
    this.automaticConnectionState.set('looking');
    const operation=this.workflow.run(async()=>{
      const status=await this.client.connect(request.signal);
      if(generation!==this.generation||request.signal.aborted)return;
      this.nodeState.set(status);
      if(status.phase!=='authenticated')throw new Error('Server authentication is unavailable');
      this.automaticConnectionState.set('connected');
      centralConnectionRevision.update(value=>value+1);
      this.workflow.message.set('Connected to the configured server.');
    },'Pulchra could not authenticate with the configured server. Check the host configuration and try again.',()=>generation===this.generation)
      .then(()=>{if(generation===this.generation&&this.workflow.error())this.automaticConnectionState.set('attention');})
      .finally(()=>{if(this.pending===operation)this.pending=undefined;if(this.request===request)this.request=undefined;});
    this.pending=operation;return operation;
  }
  startAutomaticConnection(): void {
    if (!this.isAuthenticated()) void this.connect();
  }
  retryAutomaticConnection(): void {void this.connect();}
  connectSimply(): Promise<void> {return this.connect();}
  stopConnectionObservation(): void {
    this.generation++;this.request?.abort();this.request=undefined;this.pending=undefined;
  }
  stopAutomaticConnection(): void {
    this.stopConnectionObservation();this.automaticConnectionState.set('idle');
    // Cancels this renderer's operation only. The independent host keeps running.
  }
  async requestSync(): Promise<void> {
    const generation=this.generation;
    await this.workflow.run(async()=>{
      const evidence=await this.client.requestSync();
      if(generation!==this.generation)return;
      this.syncEvidenceState.set(evidence);
      this.workflow.message.set('Checked for community updates.');
    },undefined,()=>generation===this.generation);
  }
}
