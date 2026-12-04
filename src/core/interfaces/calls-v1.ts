import type {CallActivity} from '@core/interfaces/call-activity-view';
import {inject, InjectionToken} from '@angular/core';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {ScreenSharePickerService} from '@shared/components/channel-display/channel-call-tab/screen-share-picker';

// calls_v1 protocol limit: MAX_CALL_PARTICIPANTS_V1 in pm_call/calls_v1.rs.
// Each connected device occupies a participant seat.
export const MAX_CALL_PARTICIPANTS_V1 = 24;

export type CallPhase =
  | 'idle'
  | 'requesting_media'
  | 'connecting'
  | 'active'
  | 'held'
  | 'ending'
  | 'unavailable';

export type CallSignalKind =
  | 'offer'
  | 'answer'
  | 'ice_candidate'
  | 'renegotiate'
  | 'media_state';

export interface CallParticipant {
  identityID: string;
  deviceID: string;
}

export interface CallSessionDescriptor {
  callID: string;
  channelID: string;
  generation: string;
  localParticipant: CallParticipant;
  participants: readonly CallParticipant[];
  rtcConfiguration: RTCConfiguration;
}

export type CallLifecycleEventKind = 'started' | 'joined' | 'left' | 'ended' | 'muted' | 'camera_disabled' | 'removed';

export interface CallLifecycleEvent {
  revision: string;
  callID: string;
  channelID: string;
  generation: string;
  participant: CallParticipant | null;
  kind: CallLifecycleEventKind;
}

export interface CallActiveState {
  callID: string;
  channelID: string;
  generation: string;
  startedBy: CallParticipant | null;
  participants: readonly CallParticipant[];
  startedAtUnixMs?: number;
  participantStates?: readonly CallParticipantState[];
  canModerate?: boolean;
}

export interface CallParticipantState {
  activity?: {readonly name: string; readonly icon: string} | null;
  muteRequested?: boolean;
  cameraOffRequested?: boolean;
  participant: CallParticipant;
  microphoneEnabled: boolean | null;
  cameraEnabled: boolean | null;
  screenSharing: boolean | null;
  joinedAtUnixMs?: number;
}

export type CallModerationAction = 'mute' | 'disable_camera' | 'remove';

export interface CallLifecycleUpdate {
  events: readonly CallLifecycleEvent[];
  activeCall: CallActiveState | null;
  resyncRequired: boolean;
}

export type CallSignal =
  | {
      callID: string;
      channelID: string;
      generation: string;
      sender: CallParticipant;
      recipient: CallParticipant;
      kind: 'offer' | 'answer' | 'renegotiate';
      description: RTCSessionDescriptionInit;
    }
  | {
      callID: string;
      channelID: string;
      generation: string;
      sender: CallParticipant;
      recipient: CallParticipant;
      kind: 'ice_candidate';
      candidate: RTCIceCandidateInit;
    }
  | {
      callID: string;
      channelID: string;
      generation: string;
      sender: CallParticipant;
      recipient: CallParticipant;
      kind: 'media_state';
      microphoneEnabled: boolean;
      cameraEnabled: boolean;
      screenSharing: boolean;
    };

export interface CallsV1Client {
  negotiate(): Promise<boolean>;
  start(channelID: string): Promise<CallSessionDescriptor>;
  join(channelID: string): Promise<CallSessionDescriptor>;
  leave(callID: string, generation: string): Promise<void>;
  end(callID: string, generation: string): Promise<void>;
  publishLocalMedia?(callID: string, generation: string, microphone: boolean, camera: boolean, screen: boolean): Promise<void>;
  moderate?(callID: string, generation: string, participant: CallParticipant, action: CallModerationAction): Promise<void>;
  sendSignal(signal: CallSignal): Promise<void>;
  subscribeSignals(listener: (signal: CallSignal) => void): () => void;
  subscribeLifecycle(channelID: string, listener: (update: CallLifecycleUpdate) => void): () => void;
}

export const CALLS_V1_CLIENT = new InjectionToken<CallsV1Client>('CALLS_V1_CLIENT');

export interface WebRtcPlatform {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  stopDisplayMedia?(): void;
  getDisplayMedia(constraints: DisplayMediaStreamOptions): Promise<MediaStream>;
  createPeerConnection(configuration: RTCConfiguration): RTCPeerConnection;
}

export const WEBRTC_PLATFORM = new InjectionToken<WebRtcPlatform>('WEBRTC_PLATFORM', {
  providedIn: 'root',
  factory: () => {
    const dialogs = inject(NativeDialogTracker);
    const picker = inject(ScreenSharePickerService);
    return {
      getUserMedia: (constraints) => dialogs.run(() => navigator.mediaDevices.getUserMedia(constraints)),
      stopDisplayMedia: () => picker.stop(),
      getDisplayMedia: (constraints) => dialogs.run(() => picker.capture(constraints)),
      createPeerConnection: (configuration) => new RTCPeerConnection(configuration),
    };
  },
});

export interface CallPeerView {
  activity?: CallActivity | null;
  participant: CallParticipant;
  connectionState: RTCPeerConnectionState;
  relayInUse: boolean | null;
  speaking: boolean;
  audioLevel?: number;
  microphoneEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  connectionPoor: boolean;
  remoteStream: MediaStream | null;
}
