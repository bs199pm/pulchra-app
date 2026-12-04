import type {connectCentralHost} from '@pulchra/standard-library/central';
import type {CallParticipant} from '../interfaces/calls-v1';
export function openCentralVoice(host:ReturnType<typeof connectCentralHost>,scopeId:string,
  tracks:(kind:'audio'|'video')=>MediaStreamTrack|null,callbacks:{
    onPeers(rows:{participant:CallParticipant;remoteStream:MediaStream|null}[]):void;
    onMusic(device:string,stream:MediaStream|null):void;
    onMusicParticipant?(device:string,participant:CallParticipant|null):void;
    onActivity?(device:string,value:{activity:import('@pulchra/standard-library/call-activity').CentralCallActivity;participant:CallParticipant}|null):void;
    onEnd(error:unknown):void; onError(error:unknown):void;
  },resume?:{identity:string;callId:string},signal?:AbortSignal):Promise<{callId:string;startedAtUnixMs:number;identity:{identityId:string;deviceId:string};readonly generation:number;publishMedia(state:{microphoneEnabled:boolean;cameraEnabled:boolean;screenSharing:boolean}):Promise<void>;sender(kind:'audio'|'video'):RTCRtpSender|undefined;close():Promise<void>}>;
