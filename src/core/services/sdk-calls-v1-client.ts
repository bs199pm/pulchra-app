import {jsonByteLength} from '@core/services/sdk-json';
import {reportError} from '@core/services/report-error';
import {NATIVE_CALL_CHANGES} from './message-board-native-changes';
import {Subscription} from 'rxjs';
import {Injectable, Provider, inject} from '@angular/core';
import {
  CALLS_V1_CLIENT,
  MAX_CALL_PARTICIPANTS_V1,
  type CallActiveState,
  type CallLifecycleEvent,
  type CallLifecycleUpdate,
  type CallParticipant,
  type CallModerationAction,
  type CallParticipantState,
  type CallSessionDescriptor,
  type CallSignal,
  type CallsV1Client,
} from '@core/interfaces/calls-v1';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';


const CONTRACT = 'calls_v1';
const EXTENSION = 'pulchra.calls.v1';
const MAX_RESPONSE_BYTES = 1024 * 1024;

interface WireParticipant {
  identity_id: string;
  device_id: string;
}

interface WireSignal {
  revision: string;
  call_id: string;
  channel_id: string;
  generation: string;
  sender: WireParticipant;
  recipient: WireParticipant;
  signal_kind: CallSignal['kind'];
  payload: Record<string, unknown>;
}

interface WireSignalBatch {
  signals: WireSignal[];
  next_revision: string;
}

interface LifecycleSubscription {
  readonly channelID: string;
  revision: string;
  readonly listener: (update: CallLifecycleUpdate) => void;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => key in value) && Object.keys(value).every((key) => allowed.has(key));
}

function prepareRequest(kind: string, value: unknown): unknown {
  const body = ({
    contract: CONTRACT,
    message: {kind, args: {value}},
  });
  if (jsonByteLength(body) > 256 * 1024) throw new Error('calls_v1_request_rejected');
  return body;
}

function responseValue(raw: unknown, expectedKind: string): unknown {
  if (jsonByteLength(raw) > MAX_RESPONSE_BYTES) {
    throw new Error('calls_v1_response_rejected');
  }
  const value: unknown = raw;
  if (!record(value) || value['contract'] !== CONTRACT || !record(value['message'])) {
    throw new Error('calls_v1_response_rejected');
  }
  const message = value['message'];
  if (message['kind'] !== expectedKind || !record(message['args']) || !('value' in message['args'])) {
    throw new Error('calls_v1_response_rejected');
  }
  return message['args']['value'];
}

function participant(value: unknown): CallParticipant {
  if (!record(value) || !exactKeys(value, ['identity_id', 'device_id'])) {
    throw new Error('calls_v1_session_rejected');
  }
  const identityID = value['identity_id'];
  const deviceID = value['device_id'];
  if (
    typeof identityID !== 'string' || !/^profile_[0-9a-f]{64}$/.test(identityID) ||
    typeof deviceID !== 'string' || !/^device_[0-9a-f]{64}$/.test(deviceID)
  ) {
    throw new Error('calls_v1_session_rejected');
  }
  return {identityID, deviceID};
}

function wireParticipant(value: CallParticipant): WireParticipant {
  return {identity_id: value.identityID, device_id: value.deviceID};
}

function session(value: unknown): CallSessionDescriptor {
  if (!record(value) || !exactKeys(value, [
    'call_id',
    'channel_id',
    'generation',
    'local_participant',
    'participants',
    'rtc_configuration',
  ])) {
    throw new Error('calls_v1_session_rejected');
  }
  if (
    typeof value['call_id'] !== 'string' || !/^call_[0-9a-f]{64}$/.test(value['call_id']) ||
    typeof value['channel_id'] !== 'string' || !/^channel05_[0-9a-f]{64}$/.test(value['channel_id']) ||
    typeof value['generation'] !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value['generation']) ||
    !Array.isArray(value['participants']) ||
    value['participants'].length === 0 ||
    value['participants'].length > MAX_CALL_PARTICIPANTS_V1
  ) {
    throw new Error('calls_v1_session_rejected');
  }
  const localParticipant = participant(value['local_participant']);
  const participants = value['participants'].map(participant);
  if (new Set(participants.map((entry) => `${entry.identityID}:${entry.deviceID}`)).size !== participants.length) {
    throw new Error('calls_v1_session_rejected');
  }
  return {
    callID: value['call_id'],
    channelID: value['channel_id'],
    generation: value['generation'],
    localParticipant,
    participants: Object.freeze(participants),
    rtcConfiguration: rtcConfiguration(value['rtc_configuration']),
  };
}

function rtcConfiguration(value: unknown): RTCConfiguration {
  if (!record(value) || !exactKeys(value, ['iceServers'], ['iceTransportPolicy'])) {
    throw new Error('calls_v1_rtc_configuration_rejected');
  }
  if (!Array.isArray(value['iceServers']) || value['iceServers'].length > 4) {
    throw new Error('calls_v1_rtc_configuration_rejected');
  }
  const iceServers = value['iceServers'].map(iceServer);
  const iceTransportPolicy = value['iceTransportPolicy'];
  if (iceTransportPolicy !== undefined && iceTransportPolicy !== 'all' && iceTransportPolicy !== 'relay') {
    throw new Error('calls_v1_rtc_configuration_rejected');
  }
  return {
    iceServers,
    ...(iceTransportPolicy === undefined ? {} : {iceTransportPolicy}),
  };
}

function iceServer(value: unknown): RTCIceServer {
  if (!record(value) || !exactKeys(value, ['urls'], ['username', 'credential'])) {
    throw new Error('calls_v1_rtc_configuration_rejected');
  }
  const rawUrls = typeof value['urls'] === 'string' ? [value['urls']] : value['urls'];
  if (!Array.isArray(rawUrls) || rawUrls.length === 0 || rawUrls.length > 4) {
    throw new Error('calls_v1_rtc_configuration_rejected');
  }
  const urls = rawUrls.map((url) => {
    if (typeof url !== 'string' || url.length > 1024 || /[\u0000-\u001f\u007f]/.test(url)) {
      throw new Error('calls_v1_rtc_configuration_rejected');
    }
    return url;
  });
  const allStun = urls.every((url) => url.startsWith('stun:'));
  const allTurn = urls.every((url) => url.startsWith('turn:') || url.startsWith('turns:'));
  if (!allStun && !allTurn) throw new Error('calls_v1_rtc_configuration_rejected');
  const username = value['username'];
  const credential = value['credential'];
  if (allTurn) {
    if (!boundedCredential(username, 256) || !boundedCredential(credential, 512)) {
      throw new Error('calls_v1_rtc_configuration_rejected');
    }
  } else if (username !== undefined || credential !== undefined) {
    throw new Error('calls_v1_rtc_configuration_rejected');
  }
  return {
    urls: typeof value['urls'] === 'string' ? urls[0] as string : urls,
    ...(allTurn ? {username: username as string, credential: credential as string} : {}),
  };
}

function boundedCredential(value: unknown, maximum: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximum
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function lifecycleEvent(value: unknown): CallLifecycleEvent {
  if (!record(value) || !exactKeys(value, [
    'revision', 'call_id', 'channel_id', 'generation', 'participant', 'event_kind',
  ])) {
    throw new Error('calls_v1_events_rejected');
  }
  const revision = value['revision'];
  const callID = value['call_id'];
  const channelID = value['channel_id'];
  const generation = value['generation'];
  const kind = value['event_kind'];
  if (
    typeof revision !== 'string' || !/^[1-9][0-9]{0,19}$/.test(revision) ||
    typeof callID !== 'string' || !/^call_[0-9a-f]{64}$/.test(callID) ||
    typeof channelID !== 'string' || !/^channel05_[0-9a-f]{64}$/.test(channelID) ||
    typeof generation !== 'string' || !/^[1-9][0-9]{0,19}$/.test(generation) ||
    !['started', 'joined', 'left', 'ended', 'muted', 'camera_disabled', 'removed'].includes(String(kind))
  ) {
    throw new Error('calls_v1_events_rejected');
  }
  return {
    revision,
    callID,
    channelID,
    generation,
    participant: value['participant'] === null ? null : participant(value['participant']),
    kind: kind as CallLifecycleEvent['kind'],
  };
}

function activeCall(value: unknown): CallActiveState {
  if (!record(value) || !exactKeys(value, [
    'call_id', 'channel_id', 'generation', 'started_by', 'participants',
  ], ['started_at_unix_ms', 'participant_states', 'can_moderate'])) {
    throw new Error('calls_v1_events_rejected');
  }
  const callID = value['call_id'];
  const channelID = value['channel_id'];
  const generation = value['generation'];
  if (
    typeof callID !== 'string' || !/^call_[0-9a-f]{64}$/.test(callID) ||
    typeof channelID !== 'string' || !/^channel05_[0-9a-f]{64}$/.test(channelID) ||
    typeof generation !== 'string' || !/^[1-9][0-9]{0,19}$/.test(generation) ||
    !Array.isArray(value['participants']) ||
    value['participants'].length === 0 || value['participants'].length > MAX_CALL_PARTICIPANTS_V1
  ) {
    throw new Error('calls_v1_events_rejected');
  }
  const participants = value['participants'].map(participant);
  if (new Set(participants.map((entry) => `${entry.identityID}:${entry.deviceID}`)).size !== participants.length) {
    throw new Error('calls_v1_events_rejected');
  }
  return {
    callID,
    channelID,
    generation,
    startedBy: participant(value['started_by']),
    participants: Object.freeze(participants),
    ...(value['started_at_unix_ms'] === undefined ? {} : {startedAtUnixMs: timestamp(value['started_at_unix_ms'])}),
    ...(value['participant_states'] === undefined ? {} : {participantStates: participantStates(value['participant_states'], participants)}),
    canModerate: value['can_moderate'] === true,
  };
}

function timestamp(value: unknown): number {
  if (typeof value !== 'string' || !/^[0-9]{1,16}$/.test(value)) throw new Error('calls_v1_details_rejected');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > Date.now() + 120_000) throw new Error('calls_v1_details_rejected');
  return parsed;
}

function participantStates(value: unknown, roster: readonly CallParticipant[]): readonly CallParticipantState[] {
  if (!Array.isArray(value) || value.length > roster.length) throw new Error('calls_v1_details_rejected');
  const seen = new Set<string>();
  return Object.freeze(value.map(row => {
    if (!record(row) || !exactKeys(row, ['participant', 'joined_at_unix_ms', 'microphone_enabled', 'camera_enabled', 'screen_sharing'], ['mute_requested', 'camera_off_requested', 'activity'])) throw new Error('calls_v1_details_rejected');
    for (const field of ['mute_requested', 'camera_off_requested']) {
      if (row[field] !== undefined && typeof row[field] !== 'boolean') throw new Error('calls_v1_details_rejected');
    }
    const person = participant(row['participant']);
    const key = `${person.identityID}:${person.deviceID}`;
    if (seen.has(key) || !roster.some(member => member.identityID === person.identityID && member.deviceID === person.deviceID)) throw new Error('calls_v1_details_rejected');
    seen.add(key);
    for (const field of ['microphone_enabled', 'camera_enabled', 'screen_sharing']) {
      if (row[field] !== null && typeof row[field] !== 'boolean') throw new Error('calls_v1_details_rejected');
    }
    const activity = row['activity'];
    if (activity != null && (!record(activity) || !exactKeys(activity, ['name', 'icon'])
      || typeof activity['name'] !== 'string' || !activity['name'].trim() || new TextEncoder().encode(activity['name']).length > 128
      || /[\u0000-\u001f\u007f-\u009f]/u.test(activity['name']) || typeof activity['icon'] !== 'string'
      || activity['icon'].length > 2048 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(activity['icon']))) throw new Error('calls_v1_details_rejected');
    return {activity: activity == null ? null : {name: activity['name'] as string, icon: activity['icon'] as string}, participant: person, muteRequested: row['mute_requested'] === true, cameraOffRequested: row['camera_off_requested'] === true, joinedAtUnixMs: timestamp(row['joined_at_unix_ms']), microphoneEnabled: row['microphone_enabled'] as boolean | null,
      cameraEnabled: row['camera_enabled'] as boolean | null, screenSharing: row['screen_sharing'] as boolean | null};
  }));
}

function lifecycleUpdate(value: unknown): {update: CallLifecycleUpdate; nextRevision: string} {
  if (!record(value) || !exactKeys(value, [
    'events', 'next_revision', 'resync_required', 'active_call',
  ])) {
    throw new Error('calls_v1_events_rejected');
  }
  const nextRevision = value['next_revision'];
  if (
    !Array.isArray(value['events']) || value['events'].length > 64 ||
    typeof nextRevision !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(nextRevision) ||
    typeof value['resync_required'] !== 'boolean'
  ) {
    throw new Error('calls_v1_events_rejected');
  }
  return {
    nextRevision,
    update: {
      events: Object.freeze(value['events'].map(lifecycleEvent)),
      activeCall: value['active_call'] === null ? null : activeCall(value['active_call']),
      resyncRequired: value['resync_required'],
    },
  };
}

function signal(value: WireSignal): CallSignal {
  const common = {
    callID: value.call_id,
    channelID: value.channel_id,
    generation: value.generation,
    sender: participant(value.sender),
    recipient: participant(value.recipient),
  };
  switch (value.signal_kind) {
    case 'offer':
    case 'answer':
    case 'renegotiate':
      return {...common, kind: value.signal_kind, description: value.payload['description'] as RTCSessionDescriptionInit};
    case 'ice_candidate':
      return {...common, kind: value.signal_kind, candidate: value.payload['candidate'] as RTCIceCandidateInit};
    case 'media_state':
      return {
        ...common,
        kind: value.signal_kind,
        microphoneEnabled: value.payload['microphoneEnabled'] === true,
        cameraEnabled: value.payload['cameraEnabled'] === true,
        screenSharing: value.payload['screenSharing'] === true,
      };
  }
}

@Injectable()
export class SdkCallsV1Client implements CallsV1Client {
  private readonly invoke = inject(SDK_REQUEST);
  private readonly listeners = new Set<(value: CallSignal) => void>();
  private revision: string | null = null;
  private signalEpoch = 0;
  private readonly changes = inject(NATIVE_CALL_CHANGES);
  private events: Subscription | null = null;
  private signalAgain = false;
  private readonly pendingLifecycle = new Set<string>();
  private readonly failedChannels = new Set<string>();
  private retrySignals = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = 250;
  private polling = false;
  private readonly lifecycleSubscriptions = new Set<LifecycleSubscription>();
  private lifecyclePolling = false;
  private controlsSupported = false;
  private readonly details = new Map<string, {checkedAt: number; active: CallActiveState | null}>();
  private detailsEpoch = 0;
  private readonly pendingDetails = new Map<string, {epoch: number; active: boolean}>();
  private readonly readingDetails = new Map<string, number>();
  private signalTail: Promise<void> = Promise.resolve();

  private async call<T>(kind: string, value: unknown, expectedKind: string): Promise<T> {
    const result = responseValue(
      await this.invoke<unknown>('call.request', prepareRequest(kind, value)),
      expectedKind,
    ) as T;
    if (['start_request', 'join_request', 'leave_request', 'end_request', 'local_media_request', 'moderate_request'].includes(kind)) {
      this.refreshLifecycle();
    }
    return result;
  }

  async negotiate(): Promise<boolean> {
    try {
      const value = await this.call<{extension: string; controls?: boolean}>(
        'handshake_request',
        {extension: EXTENSION},
        'handshake_response',
      );
      if (!record(value) || value.extension !== EXTENSION) {
        throw Object.assign(new Error('The host did not negotiate pulchra.calls.v1.'), {code: 'calls_protocol_mismatch'});
      }
      this.controlsSupported = value.controls === true;
      return true;
    } catch (caughtError) {
      this.controlsSupported = false;
      throw caughtError;
    }
  }

  async start(channelID: string): Promise<CallSessionDescriptor> {
    return this.enter('start_request', channelID);
  }

  async join(channelID: string): Promise<CallSessionDescriptor> {
    return this.enter('join_request', channelID);
  }

  private async enter(kind: 'start_request' | 'join_request', channelID: string): Promise<CallSessionDescriptor> {
    const epoch = ++this.signalEpoch;
    this.revision = null;
    // Lock/purge advances the native signal floor. Ask for an authoritative
    // head BEFORE joining, so subsequent offers and ICE are never skipped.
    const snapshot = lifecycleUpdate(await this.call<unknown>('events_request', {
      channel_id: channelID, after_revision: '18446744073709551615',
    }, 'events_response'));
    const descriptor = session(await this.call<unknown>(kind, {channel_id: channelID}, 'session_response'));
    if (epoch === this.signalEpoch) {
      this.revision = snapshot.nextRevision;
      void this.poll();
    }
    return descriptor;
  }

  async leave(callID: string, generation: string): Promise<void> {
    await this.call('leave_request', {call_id: callID, generation}, 'ack_response');
  }

  async end(callID: string, generation: string): Promise<void> {
    await this.call('end_request', {call_id: callID, generation}, 'ack_response');
  }

  async publishLocalMedia(callID: string, generation: string, microphone: boolean, camera: boolean, screen: boolean): Promise<void> {
    if (!this.controlsSupported) return;
    await this.call('local_media_request', {call_id: callID, generation, microphone, camera, screen}, 'ack_response');
  }

  async moderate(callID: string, generation: string, target: CallParticipant, action: CallModerationAction): Promise<void> {
    if (!this.controlsSupported) throw new Error('call_controls_unavailable');
    await this.call('moderate_request', {call_id: callID, generation, participant: wireParticipant(target), action}, 'ack_response');
  }

  async sendSignal(value: CallSignal): Promise<void> {
    const payload = value.kind === 'ice_candidate'
      ? {candidate: value.candidate}
      : value.kind === 'media_state'
        ? {
            microphoneEnabled: value.microphoneEnabled,
            cameraEnabled: value.cameraEnabled,
            screenSharing: value.screenSharing,
          }
        : {description: value.description};
    const send = this.signalTail.then(() => this.call<void>('signal_request', {
      call_id: value.callID,
      channel_id: value.channelID,
      generation: value.generation,
      sender: wireParticipant(value.sender),
      recipient: wireParticipant(value.recipient),
      signal_kind: value.kind,
      payload,
    }, 'ack_response'));
    // Native sequence numbers cover the whole delivery, including its ACK.
    // ICE callbacks and SDP/media-state changes must not overtake each other.
    this.signalTail = send.catch((caughtError) => {reportError(caughtError,'sdk-calls-v1-client.ts:436');return undefined;});
    await send;
  }

  subscribeSignals(listener: (signal: CallSignal) => void): () => void {
    this.listeners.add(listener);
    this.observe(); void this.poll();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.revision = null;
        this.signalEpoch++;
      }
      this.stopIfIdle();
    };
  }

  subscribeLifecycle(channelID: string, listener: (update: CallLifecycleUpdate) => void): () => void {
    const subscription: LifecycleSubscription = {channelID, revision: '0', listener};
    this.lifecycleSubscriptions.add(subscription);
    this.observe(); void this.pollLifecycle([channelID]);
    return () => {
      this.lifecycleSubscriptions.delete(subscription);
      if (![...this.lifecycleSubscriptions].some(value => value.channelID === channelID)) {
        this.details.delete(channelID);
        this.failedChannels.delete(channelID);
        this.pendingLifecycle.delete(channelID);
        this.pendingDetails.delete(channelID);
      }
      this.stopIfIdle();
    };
  }

  private observe(): void {
    if (this.events) return;
    this.events = this.changes.subscribe(() => {
      this.retryDelay=250;
      void this.poll(); this.refreshLifecycle();
    });
  }

  private refreshLifecycle(): void {
    this.detailsEpoch++;
    this.details.clear();
    void this.pollLifecycle();
  }

  private stopIfIdle(): void {
    if (this.listeners.size || this.lifecycleSubscriptions.size) return;
    this.events?.unsubscribe(); this.events=null;
    clearTimeout(this.retry); this.retry=undefined;
    this.signalAgain=false; this.pendingLifecycle.clear();
    this.failedChannels.clear(); this.retrySignals=false;
    this.pendingDetails.clear(); this.detailsEpoch++;
  }

  private queueDetails(channelID: string, epoch: number, active: boolean): void {
    if (this.readingDetails.get(channelID) === epoch) return;
    this.pendingDetails.set(channelID, {epoch, active});
    this.readDetails();
  }

  private readDetails(): void {
    while (this.readingDetails.size < 2 && this.pendingDetails.size) {
      const entries = [...this.pendingDetails];
      const next = entries.find(([id, value]) => value.active && !this.readingDetails.has(id))
        ?? entries.find(([id]) => !this.readingDetails.has(id));
      if (!next) return;
      const [channelID, {epoch}] = next;
      this.pendingDetails.delete(channelID);
      if (epoch !== this.detailsEpoch || ![...this.lifecycleSubscriptions].some(sub => sub.channelID === channelID)) continue;
      this.readingDetails.set(channelID, epoch);
      void (async () => {
        try {
          const raw = await this.call<unknown>('details_request', {channel_id: channelID}, 'details_response');
          if (epoch !== this.detailsEpoch) return;
          const active = raw === null ? null : activeCall(raw);
          if (active && active.channelID !== channelID) throw new Error('call_details_scope');
          if ([...this.lifecycleSubscriptions].some(sub => sub.channelID === channelID)) {
            this.details.set(channelID, {checkedAt: Date.now(), active});
          }
        } catch (caughtError) {reportError(caughtError,'sdk-calls-v1-client.ts:details');
          if (epoch !== this.detailsEpoch) return;
          this.recover(caughtError, channelID);
          this.details.set(channelID, {checkedAt: Date.now(), active: null});
        } finally {
          this.readingDetails.delete(channelID);
          this.readDetails();
          // Re-read the local roster before merging remote metadata. A late
          // discovery response must never restore a departed participant.
          if (epoch === this.detailsEpoch) void this.pollLifecycle([channelID]);
        }
      })();
    }
  }

  private recover(error: unknown, channelID?: string): void {
    // A denied channel is not a transport outage. A native community/access
    // change invalidates details and retries it through observe().
    if (typeof error === 'object' && error !== null && 'status' in error && error.status === 403) return;
    if (channelID === undefined) this.retrySignals=true;
    else this.failedChannels.add(channelID);
    if (this.retry !== undefined || !this.events) return;
    this.retry=setTimeout(() => {
      this.retry=undefined;
      const channels=[...this.failedChannels]; this.failedChannels.clear();
      for (const id of channels) this.details.delete(id);
      if (this.retrySignals) {this.retrySignals=false;void this.poll();}
      void this.pollLifecycle(channels);
    },this.retryDelay);
    this.retryDelay=Math.min(this.retryDelay*2,5000);
  }

  private async poll(): Promise<void> {
    if (this.listeners.size === 0 || this.revision === null) return;
    if (this.polling) {this.signalAgain=true;return;}
    this.signalAgain=false;
    this.polling = true;
    const epoch = this.signalEpoch;
    try {
      const batch = await this.call<WireSignalBatch>(
        'signals_request',
        {after_revision: this.revision},
        'signals_response',
      );
      if (epoch !== this.signalEpoch) return;
      this.revision = batch.next_revision;
      if(batch.signals.length === 64)this.signalAgain=true;
      for (const value of batch.signals.map(signal)) {
        for (const listener of this.listeners) listener(value);
      }
    } catch (caughtError) {reportError(caughtError,'sdk-calls-v1-client.ts:500');
      // Retry failures only; an idle connected stream makes no reads.
      if (epoch === this.signalEpoch) this.recover(caughtError);
    } finally {
      this.polling = false;
      if(this.signalAgain)void this.poll();
    }
  }

  private async pollLifecycle(channelIDs: Iterable<string> = new Set([...this.lifecycleSubscriptions].map(sub => sub.channelID))): Promise<void> {
    if (this.lifecycleSubscriptions.size === 0) return;
    for (const id of channelIDs) this.pendingLifecycle.add(id);
    if (this.lifecyclePolling || !this.pendingLifecycle.size) return;
    this.lifecyclePolling = true;
    // Collect subscriptions and synchronous invalidations into one bounded pass.
    await Promise.resolve();
    try {
      const pollChannel = async (channelID: string) => {
        const epoch = this.detailsEpoch;
        const subscriptions = [...this.lifecycleSubscriptions].filter(value => value.channelID === channelID);
        if (!subscriptions.length) return;
        const after = subscriptions.reduce((value, sub) => BigInt(sub.revision) < BigInt(value) ? sub.revision : value, subscriptions[0]!.revision);
        try {
          const value = lifecycleUpdate(await this.call<unknown>('events_request', {after_revision: after, channel_id: channelID}, 'events_response'));
          if (epoch !== this.detailsEpoch) return;
          // Native local snapshots include authorized media state. Only an
          // unknown lobby needs the separate remote discovery path.
          if (this.controlsSupported && !value.update.activeCall?.participantStates) {
            const details = this.details.get(channelID);
            if (!details) {
              this.queueDetails(channelID, epoch, value.update.activeCall !== null);
              // Pending discovery is not evidence that a previously visible
              // call ended. Native membership can be delivered immediately.
              if (!value.update.activeCall && !value.update.events.some(event => event.kind === 'ended')) return;
            }
            const active = value.update.activeCall;
            if (!active && details?.active && !value.update.events.some(event => event.kind === 'ended' && event.callID === details.active?.callID)) {
              value.update = {...value.update, activeCall: details.active};
            }

            if (active && details?.active?.callID === active.callID && details.active.generation === active.generation) {
              value.update = {...value.update, activeCall: {...details.active, participants: active.participants,
                participantStates: details.active.participantStates?.filter(state => active.participants.some(person => person.identityID === state.participant.identityID && person.deviceID === state.participant.deviceID))}};
            }
          }
          for (const subscription of subscriptions) {
            if (!this.lifecycleSubscriptions.has(subscription)) continue;
            const events = value.update.events.filter(event => BigInt(event.revision) > BigInt(subscription.revision));
            subscription.revision = value.nextRevision;
            subscription.listener({...value.update, events});
          }
        } catch (caughtError) {reportError(caughtError,'sdk-calls-v1-client.ts:553');
          // Preserve cursors on connection/validation failures.
          this.recover(caughtError, channelID);
        }
      };
      // Local event reads must not queue behind remote peer discovery. Each
      // has its own bounded pair of workers; metadata arrives separately.
      await Promise.all(Array.from({length: Math.min(2, this.pendingLifecycle.size)}, async () => {
        while (this.pendingLifecycle.size) {
          const channelID = this.pendingLifecycle.values().next().value!;
          this.pendingLifecycle.delete(channelID);
          await pollChannel(channelID);
        }
      }));
    } finally {
      this.lifecyclePolling = false;
      if(this.pendingLifecycle.size)void this.pollLifecycle([]);
    }
  }
}

export function provideSdkCallsV1Client(): Provider[] {
  return [
    SdkCallsV1Client,
    {provide: CALLS_V1_CLIENT, useExisting: SdkCallsV1Client},
  ];
}
