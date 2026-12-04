import {reportError} from './report-error';
import {DestroyRef, inject, Injectable, InjectionToken} from '@angular/core';
import {listenStandardLibrary as listen} from './standard-library-events';
import {filter, map, Subject} from 'rxjs';

export const PROFILE_EVENT_LISTEN = new InjectionToken<typeof listen>('PROFILE_EVENT_LISTEN', {
  providedIn: 'root', factory: () => listen,
});

export interface RealtimeEvent<T = unknown> { eventID?: string; version?: number; channelID?: string; messageID?: string; type: string; payload: T; occurredAt: number; }
export interface ProfileWatchRequest {channelID: string; active: boolean; revision: number; subscriptionID: string;}
export interface ProfileTypingRequest {channelID: string; active: boolean; revision: number; sourceID: string;}

@Injectable({providedIn: 'root'})
export class RealtimeService {
  private readonly events = new Subject<RealtimeEvent>();
  readonly connectionOpened = new Subject<void>();
  readonly connectionClosed = new Subject<void>();
  private readonly viewedProfiles = new Set<string>();
  private session: string | null = null;
  private hostSession: string | null = null;
  private nativeReady = false;
  private transport?: (request: ProfileWatchRequest) => Promise<string>;
  private typingTransport?: (request: ProfileTypingRequest) => Promise<void>;
  private pendingTyping?: {request: ProfileTypingRequest; session: string | null};
  private typingDraining = false;
  private typingDrainID = 0;
  private watchedChannel?: string;
  private profileChannel?: string;
  private subscriptionID = crypto.randomUUID();
  private watchRevision = 0;
  private renewal?: ReturnType<typeof setInterval>;
  private readonly pendingWatches = new Map<string, {request: ProfileWatchRequest; session: string | null}>();
  private draining = false;
  private drainID = 0;
  private needsReconciliation = true;
  private stateVersion?: string;
  private profileVersion?: string;
  private profileNeedsReconciliation = false;
  private readonly retainedProfiles = new Map<string, {references: number; version?: string; reconcile: boolean}>();
  private retainedRenewal?: ReturnType<typeof setInterval>;

  constructor() {
    const destroy = inject(DestroyRef);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let stopResync: (() => void) | undefined;
    let stopSession: (() => void) | undefined;
    destroy.onDestroy(() => { disposed = true; this.pendingTyping = undefined; this.typingDrainID += 1;
      clearInterval(this.renewal); clearInterval(this.retainedRenewal); unlisten?.(); stopResync?.(); stopSession?.(); this.events.complete(); });
    // The SDK host tags pushed batches with its account generation, not the
    // renderer's request/cache token. The stream announces this before each batch.
    void inject(PROFILE_EVENT_LISTEN)<{generation: string; authenticated: boolean}>('pulchra-notification-session', event => {
      this.hostSession = event.payload?.authenticated && typeof event.payload.generation === 'string'
        ? `control-${event.payload.generation}` : null;
    }).then(stop => {if (disposed) stop(); else stopSession = stop;});
    void inject(PROFILE_EVENT_LISTEN)('pulchra-social-resync', () => {
      // Local recovery signal for account readers whose changes may have been
      // missed during disconnection; it is not a remote profile mutation.
      if (this.session !== null && this.hostSession !== null) {
        this.events.next({type:'profile.resync',payload:null,occurredAt:Date.now()});
      }
      this.needsReconciliation = true;
      this.profileNeedsReconciliation = true;
      if (this.watchedChannel) this.queueWatch(this.watchedChannel, true);
      for (const [channelID, retained] of this.retainedProfiles) {
        retained.reconcile = true;
        if (channelID !== this.watchedChannel) this.queueWatch(channelID, true);
      }
    }).then(stop => {if (disposed) stop(); else stopResync = stop;});
    // This hint contains no account data. Readers reload using the current session.
    void inject(PROFILE_EVENT_LISTEN)('pulchra-inbox-changed', () => {
      if(this.session!==null)this.publish({type:'profile.notifications.changed',occurredAt:Math.floor(Date.now()/1000),payload:{}});
    }).then(stop=>{if(disposed)stop();else destroy.onDestroy(stop);});
    void inject(PROFILE_EVENT_LISTEN)<{session: string; events: RealtimeEvent[]}>('pulchra-social-changed', event => {
      if (this.session === null || this.hostSession === null || event.payload?.session !== this.hostSession ||
        !Array.isArray(event.payload.events) || event.payload.events.length > 128) return;
      for (const value of event.payload.events) this.publish(value);
    })
      .then(stop => { if (disposed) stop(); else {
        unlisten = stop; this.nativeReady = true; this.connectionOpened.next();
        if (this.profileChannel) this.send({action: 'channel.watch', channelID: this.profileChannel});
        for (const channelID of this.retainedProfiles.keys()) if (channelID !== this.watchedChannel) this.queueWatch(channelID, true);
      } })
      .catch((caughtError) => {reportError(caughtError,'realtime.service.ts:57');return this.connectionClosed.next();});
  }
  onEvent<T = unknown>(type: string) {
    return this.events.pipe(filter(event => event.type === type), map(event => event as RealtimeEvent<T>));
  }
  setSession(session: string | null): void {
    if (session === this.session) return;
    clearInterval(this.renewal);
    clearInterval(this.retainedRenewal);
    this.retainedProfiles.clear();
    this.pendingWatches.clear();
    this.pendingTyping = undefined;
    this.typingDraining = false;
    this.typingDrainID += 1;
    this.draining = false;
    this.drainID += 1;
    this.watchedChannel = undefined;
    this.profileChannel = undefined;
    this.viewedProfiles.clear();
    this.subscriptionID = crypto.randomUUID();
    this.watchRevision = 0;
    this.stateVersion = undefined;
    this.profileVersion = undefined;
    this.profileNeedsReconciliation = false;
    this.needsReconciliation = true;
    this.session = session;
    this.hostSession = null;
    this.connectionClosed.next();
    if (this.isConnected()) this.connectionOpened.next();
  }
  setTransport(transport: (request: ProfileWatchRequest) => Promise<string>): void { this.transport = transport; }
  setTypingTransport(transport: (request: ProfileTypingRequest) => Promise<void>): void { this.typingTransport = transport; }
  reconcileOnNextRenewal(channelID: string): void {
    if (this.watchedChannel === channelID) this.needsReconciliation = true;
  }
  reconcileProfileOnNextRenewal(channelID: string): void {
    if (this.watchedChannel === channelID) this.profileNeedsReconciliation = true;
    const retained = this.retainedProfiles.get(channelID);
    if (retained) retained.reconcile = true;
  }
  isConnected(): boolean { return this.session !== null && this.nativeReady && this.transport !== undefined; }
  setProfileChannel(channelID: string | undefined): void {
    if (this.profileChannel === channelID) return;
    const previous = this.profileChannel;
    this.profileChannel = channelID;
    if (previous) this.send({action: 'channel.unwatch', channelID: previous});
    if (channelID) this.send({action: 'channel.watch', channelID});
  }
  retainProfileChannel(channelID: string): () => void {
    const session = this.session;
    let retained = this.retainedProfiles.get(channelID);
    if (!retained) {
      if (this.retainedProfiles.size >= 16) throw new Error('Too many displayed profile owners.');
      retained = {references: 0, reconcile: true};
      this.retainedProfiles.set(channelID, retained);
    }
    retained.references += 1;
    if (retained.references === 1 && this.isConnected()) this.queueWatch(channelID, true);
    if (this.retainedProfiles.size === 1 && retained.references === 1) {
      this.retainedRenewal = setInterval(() => {
        if (this.isConnected()) for (const id of this.retainedProfiles.keys()) {
          if (id !== this.watchedChannel) this.queueWatch(id, true);
        }
      }, 30_000);
    }
    let released = false;
    return () => {
      if (released || session !== this.session) return;
      released = true;
      const current = this.retainedProfiles.get(channelID);
      if (!current || --current.references > 0) return;
      this.retainedProfiles.delete(channelID);
      if (channelID !== this.watchedChannel && this.isConnected()) this.queueWatch(channelID, false);
      if (this.retainedProfiles.size === 0) clearInterval(this.retainedRenewal);
    };
  }
  send(message: {action: string; channelID?: string; active?: boolean; revision?: number}): boolean {
    if (message.action === 'typing.update') {
      if (!this.isConnected() || !this.typingTransport || !message.channelID || this.watchedChannel !== message.channelID
        || typeof message.active !== 'boolean' || !Number.isSafeInteger(message.revision) || message.revision! < 1) return false;
      this.pendingTyping = {session: this.session, request: {channelID: message.channelID,
        active: message.active, revision: message.revision!, sourceID: this.subscriptionID}};
      if (!this.typingDraining) { this.typingDraining = true; void this.drainTyping(++this.typingDrainID); }
      return true;
    }
    if (!this.isConnected() || !message.channelID || !['channel.watch', 'channel.unwatch'].includes(message.action)) return false;
    if (message.action === 'channel.unwatch') {
      if (this.profileChannel === message.channelID) return true;
      if (this.watchedChannel !== message.channelID) return true;
      clearInterval(this.renewal);
      this.watchedChannel = undefined;
      if (!this.retainedProfiles.has(message.channelID)) this.queueWatch(message.channelID, false);
    } else {
      if (this.watchedChannel !== message.channelID) {
        this.needsReconciliation = true; this.stateVersion = undefined;
        this.profileVersion = undefined; this.profileNeedsReconciliation = false;
      }
      if (this.watchedChannel && this.watchedChannel !== message.channelID && !this.retainedProfiles.has(this.watchedChannel)) this.queueWatch(this.watchedChannel, false);
      this.watchedChannel = message.channelID;
      clearInterval(this.renewal);
      this.queueWatch(message.channelID, true);
      this.renewal = setInterval(() => { if (this.watchedChannel) this.queueWatch(this.watchedChannel, true); }, 30_000);
    }
    return true;
  }
  private queueWatch(channelID: string, active: boolean): void {
    const session = this.session;
    const request = {channelID, active, revision: ++this.watchRevision, subscriptionID: this.subscriptionID};
    this.pendingWatches.set(channelID, {request, session});
    // Bound the primary lease plus retained embed owners and their releases.
    // Older leases expire natively;
    // an offline endpoint must not accumulate an unbounded renewal queue.
    while (this.pendingWatches.size > 34) this.pendingWatches.delete(this.pendingWatches.keys().next().value!);
    if (this.draining) return;
    this.draining = true;
    void this.drainWatches(++this.drainID);
  }
  private async drainTyping(id: number): Promise<void> {
    try {
      while (id === this.typingDrainID && this.pendingTyping) {
        const {request, session} = this.pendingTyping;
        this.pendingTyping = undefined;
        if (session !== this.session || !this.typingTransport) continue;
        if (request.active && this.watchedChannel !== request.channelID) continue;
        try { await this.typingTransport(request); } catch (caughtError) {reportError(caughtError,'realtime.service.ts:190'); /* Expiring presence is not retried. */ }
      }
    } finally { if (id === this.typingDrainID) this.typingDraining = false; }
  }
  private async drainWatches(id: number): Promise<void> {
    try { while (id === this.drainID && this.pendingWatches.size > 0) {
      const [channelID, {request, session}] = this.pendingWatches.entries().next().value!;
      this.pendingWatches.delete(channelID);
      if (session !== this.session || !this.transport) continue;
      try {
        const version = await this.transport(request);
        const retained = this.retainedProfiles.get(channelID);
        if (session === this.session && request.active && retained && this.watchedChannel !== channelID) {
          const profileVersion = version.split('|')[1];
          if (profileVersion !== retained.version || retained.reconcile) {
            retained.version = profileVersion;
            retained.reconcile = false;
            this.publish({type: 'profile.account.changed', channelID, occurredAt: Math.floor(Date.now() / 1000), payload: {channelID}});
          }
        }
        if (session === this.session && request.active && this.watchedChannel === channelID) {
          const [chatVersion, profileVersion] = version.split('|');
          const changed = chatVersion !== this.stateVersion || this.needsReconciliation;
          const profileChanged = profileVersion !== undefined &&
            (profileVersion !== this.profileVersion || this.profileNeedsReconciliation);
          this.stateVersion = chatVersion;
          this.profileVersion = profileVersion;
          this.profileNeedsReconciliation = false;
          this.needsReconciliation = false;
          if (profileChanged) this.publish({type: 'profile.account.changed', channelID, occurredAt: Math.floor(Date.now() / 1000), payload: {channelID}});
          if (changed) this.publish({type: 'profile.chat.changed', channelID, occurredAt: Math.floor(Date.now() / 1000),
              payload: {channelID, messageIDs: [], refresh: true}});
        }
      } catch (caughtError) {reportError(caughtError,'realtime.service.ts:223');
        if (session === this.session && this.watchedChannel === channelID) this.needsReconciliation = true;
        if (session === this.session) {
          const retained = this.retainedProfiles.get(channelID);
          if (retained) retained.reconcile = true;
        }
      }
    } } finally { if (id === this.drainID) this.draining = false; }
  }
  publish(event: RealtimeEvent): void {
    const chatChanged = event?.type === 'profile.chat.changed' || event?.type === 'direct.chat.changed';
    if (event?.type === 'profile.chat.changed' && event.channelID !== this.watchedChannel
      && event.channelID && this.retainedProfiles.has(event.channelID)) {
      if (event.payload && typeof event.payload === 'object' && 'profileChanged' in event.payload && event.payload.profileChanged === true) {
        this.events.next({...event, type: 'profile.account.changed', payload: {channelID: event.channelID}});
      }
      return;
    }
    if (chatChanged && event.payload && typeof event.payload === 'object') {
      const payload = event.payload as {typingEvents?: RealtimeEvent[]; messageIDs?: unknown; refresh?: unknown; profileChanged?: unknown};
      if (Array.isArray(payload.typingEvents) && payload.typingEvents.length <= 16) {
        for (const typing of payload.typingEvents) if (typing.type === 'typing.changed' && typing.channelID === event.channelID) this.events.next(typing);
      }
      if (payload.refresh === false && Array.isArray(payload.messageIDs) && payload.messageIDs.length === 0 && payload.profileChanged !== true) return;
    }
    if (event?.type === 'profile.chat.changed' && event.payload && typeof event.payload === 'object'
      && 'profileChanged' in event.payload && event.payload.profileChanged === true) {
      this.events.next({...event, type: 'profile.account.changed', payload: {channelID: event.channelID}});
      const payload = event.payload as {messageIDs?: unknown; refresh?: unknown};
      if (payload.refresh === false && Array.isArray(payload.messageIDs) && payload.messageIDs.length === 0) return;
    }
    if (event && typeof event.type === 'string' && 'payload' in event) this.events.next(event);
  }
  setViewedProfile(id: string | undefined): void { if (id) this.viewedProfiles.add(id); }
  clearViewedProfile(id: string): void { this.viewedProfiles.delete(id); }
}
