import {inject, Injectable, signal} from '@angular/core';
import {ApiInfo, NodeStatus} from '@core/interfaces/app-api';
import {accountTransition} from '@core/services/standard-library-bridge';
import {LOCAL_HOST_ACCOUNT, PULCHRA_AUTHENTICATION_CLIENT} from './authentication-client';

export type SessionResume =
  | {kind: 'ready'; api_info: ApiInfo | null; node: NodeStatus | null}
  | {kind: 'pin_required' | 'hello_failed' | 'rejected' | 'sign_in_required'};

/** One in-flight resume per local session; authentication remains host-owned. */
@Injectable({providedIn: 'root'})
export class SessionService {
  private readonly account = inject(LOCAL_HOST_ACCOUNT);
  private readonly authentication = inject(PULCHRA_AUTHENTICATION_CLIENT);
  private readonly phaseState = signal<'shielded' | 'resuming' | 'ready' | 'sign_in_required'>('shielded');
  readonly phase = this.phaseState.asReadonly();
  private generation = 0;
  private pending: Promise<SessionResume> | null = null;
  private pendingTransition = -1;

  invalidate(): void {
    this.generation++;
    this.pending = null;
    this.phaseState.set('shielded');
  }

  resume(mode: 'authenticated' | 'focus', pin: string | null = null): Promise<SessionResume> {
    if (this.pending && this.pendingTransition === accountTransition) return this.pending;
    const generation = this.generation;
    // Focus verification invalidates prior account work synchronously. Capture
    // its resulting transition, so our own verification is not discarded.
    const operation = this.resumeFromHost(mode, pin);
    const transition = accountTransition;
    this.pendingTransition = transition;
    this.phaseState.set('resuming');
    const request = operation.then(value => {
      if (generation !== this.generation || transition !== accountTransition) return {kind:'sign_in_required'} as const;
      this.phaseState.set(value.kind === 'ready' ? 'ready' : value.kind === 'sign_in_required' ? 'sign_in_required' : 'shielded');
      return value;
    }).catch(error => {
      if (generation !== this.generation || transition !== accountTransition) return {kind:'sign_in_required'} as const;
      this.phaseState.set('shielded');
      throw error;
    }).finally(() => { if (this.pending === request) this.pending = null; });
    this.pending = request;
    return request;
  }

  private async resumeFromHost(mode: 'authenticated' | 'focus', pin: string | null): Promise<SessionResume> {
    if (mode === 'focus') {
      const verified = await this.authentication.verifyFocusUnlock(pin);
      if (verified.kind !== 'verified') return verified;
    }
    const state = await this.account().session();
    if (state.phase === 'locked' || state.phase === 'focus_required') return {kind:'sign_in_required'};
    if (state.phase !== 'authenticated') throw new Error('Invalid native session response');
    // V2 authenticates the account, not a legacy selected-community Core.
    // Community data is read separately through its typed SDK APIs.
    return {kind:'ready', api_info:null, node:null};
  }
}
