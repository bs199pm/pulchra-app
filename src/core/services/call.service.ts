import {Injectable, signal} from '@angular/core';
import type {UserID, UUIDv4} from '../types/id.types';

export interface CallRosterMember {attendeeID: string; userID: UserID; muted: boolean; volume: number; signalStrength: number; activeSpeaker: boolean;}
export interface CallVideoTile {tileID: number; attendeeID: string; userID?: UserID; isContent: boolean; localTile: boolean; active: boolean; paused: boolean;}
export interface ChannelCall {callID: UUIDv4; channelID: UUIDv4; createdByUserID: UserID; activeParticipantCount: number; status: 'ACTIVE' | 'ENDING' | 'ENDED';}
export interface CallParticipant {userID: UserID; attendeeID: string; connectionStatus: 'AUTHORIZED' | 'JOINED' | 'LEFT'; audioMuted: boolean; videoEnabled: boolean; screenShareEnabled: boolean;}
export interface CallDisplaySource {id: string; name: string; thumbnailDataURL: string;}

/** Profile channels currently negotiate text/media only. The copied call tab
 * remains behind callingEnabled; no AWS SDK or fabricated call is exposed. */
@Injectable({providedIn: 'root'})
export class CallService {
  readonly activeCall = signal<ChannelCall | null>(null);
  readonly displayedCall = this.activeCall.asReadonly();
  readonly joinedCall = this.activeCall.asReadonly();
  readonly participants = signal<readonly CallParticipant[]>([]);
  readonly roster = signal<readonly CallRosterMember[]>([]);
  readonly contentTile = signal<CallVideoTile | undefined>(undefined);
  readonly displaySources = signal<readonly CallDisplaySource[]>([]);
  readonly connectionState = signal<'idle' | 'joining' | 'connecting' | 'connected' | 'leaving' | 'error'>('idle');
  readonly error = signal<string | null | undefined>(null);
  readonly deviceWarning = signal<string | null>(null);
  readonly audioMuted = signal(true);
  readonly videoEnabled = signal(false);
  readonly screenShareEnabled = signal(false);
  readonly loadingDisplaySources = signal(false);
  readonly connectionPoor = signal(false);
  readonly isJoined = signal(false);
  readonly durationSeconds = signal(0);
  watchChannel(_channelID: UUIDv4): void {}
  stopWatching(): void {}
  bindAudioElement(_element: HTMLAudioElement): void {}
  bindVideoTile(_tileID: number, _element: HTMLVideoElement): void { this.unavailable(); }
  unbindVideoTile(_tileID: number, _element?: HTMLVideoElement): void {}
  videoTileForUser(_userID: UserID): CallVideoTile | undefined { return undefined; }
  startCall(_channelID: UUIDv4): void { this.unavailable(); }
  joinCall(_callID: UUIDv4): void { this.unavailable(); }
  leaveCall(): void { this.unavailable(); }
  endCall(): void { this.unavailable(); }
  toggleAudio(): void { this.unavailable(); }
  toggleVideo(): void { this.unavailable(); }
  toggleScreenShare(): void { this.unavailable(); }
  selectDisplaySource(_id: string): void { this.unavailable(); }
  cancelDisplaySourceSelection(): void { this.displaySources.set([]); }
  private unavailable(): void { this.error.set('Calls are not available in profile chats.'); }
}
