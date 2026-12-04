import {CallActivityViewsService} from '@core/services/call-activity-views.service';
import {ElementRef} from '@angular/core';
import {SoundboardComponent} from '@shared/components/soundboard.component';
import {EmojiPanelComponent} from '@shared/components/emoji-panel/emoji-panel';
import {ClickPopoverDirective} from '@shared/overlay';
import {EmojiDisplayComponent} from '@shared/components/emoji-display/emoji-display';
import {AppNotificationService} from '@core/services/app-notification.service';
import {CallViewState} from '@core/services/call-view-state.service';
import {CallAudioPlaybackService} from '@core/services/call-audio-playback.service';
import {reportError} from '@core/services/report-error';
import {CallActivityPanel} from './call-activity-panel.component';
import {formatCallDuration} from '@core/services/call-duration';
import {CallParticipantVolume} from '@shared/components/call-participant-volume/call-participant-volume.component';
import {DOCUMENT, NgTemplateOutlet} from '@angular/common';
import {HlmSwitch, HlmSwitchImports} from '@spartan-ng/helm/switch';
import {
  ChangeDetectionStrategy,
  afterNextRender,
  Injector,
  Component,
  TemplateRef,
  viewChild,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import type {CallActiveState, CallModerationAction, CallPeerView} from '@core/interfaces/calls-v1';
import {WEBRTC_PLATFORM} from '@core/interfaces/calls-v1';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideTriangleAlert, lucideMusic, lucideSmilePlus, lucideChevronDown, lucideChevronLeft, lucideChevronRight, lucideCircleHelp, lucideEllipsis, lucideFocus, lucideGrid2X2, lucideMaximize, lucideMic, lucideMicOff, lucidePhone, lucidePhoneOff, lucideScreenShare, lucideScreenShareOff, lucideUserMinus, lucideUsers, lucideVideo, lucideVideoOff, lucideVolume2, lucideWifiOff, lucideX} from '@ng-icons/lucide';
import {UserDisplay} from '@shared/components/user-display/user-display.component';

@Component({
  selector: 'channel-call-tab',
  imports: [HlmSwitchImports, SoundboardComponent, ClickPopoverDirective, EmojiPanelComponent, EmojiDisplayComponent, NgTemplateOutlet, CallActivityPanel, CallParticipantVolume, HlmAlertImports, HlmButtonImports, HlmTooltipImports, HlmDropdownMenuImports, HlmEmptyImports, HlmSpinnerImports, NgIcon, UserDisplay],
  templateUrl: './channel-call-tab.component.html',
  styleUrl: './channel-call-tab.component.scss',
  providers: [provideIcons({lucideTriangleAlert, lucideMusic, lucideSmilePlus, lucideChevronDown, lucideChevronLeft, lucideChevronRight, lucideCircleHelp, lucideEllipsis, lucideFocus, lucideGrid2X2, lucideMaximize, lucideMic, lucideMicOff, lucidePhone, lucidePhoneOff, lucideScreenShare, lucideScreenShareOff, lucideUserMinus, lucideUsers, lucideVideo, lucideVideoOff, lucideVolume2, lucideWifiOff, lucideX})],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelCallTab {
  private readonly activityViews=inject(CallActivityViewsService);
  private readonly element=inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private activityLayout:unknown[]=[];
  ngDoCheck():void{
    const layout=[this.active(),...(this.joinedHere()?this.visibleTiles():[]).flatMap(tile=>[tile.key,tile.peer?.activity])];
    if(layout.length!==this.activityLayout.length || layout.some((value,i)=>value!==this.activityLayout[i])){
      this.activityViews.parkWithin(this.element);this.activityLayout=layout;
    }
  }
  readonly calls = inject(CallRuntimeService);
  readonly boards = inject(MessageBoardService);
  private readonly document = inject(DOCUMENT);
  readonly channelID = input.required<string>();
  readonly active = input(true);
  readonly controls = viewChild<TemplateRef<unknown>>('controls');
  readonly pending = signal(false);
  readonly callingEnabled = computed(() => this.boards.boardChannels().find(channel => channel.channelID === this.channelID())?.callingEnabled !== false);
  readonly canJoin = computed(() => this.boards.hasChannelPermission(this.channelID(), 64));
  readonly canViewRoster = computed(() => this.boards.hasChannelPermission(this.channelID(), 1)
    && (this.canJoin() || this.boards.hasChannelPermission(this.channelID(), 16384)));
  readonly viewState = inject(CallViewState);
  readonly focusedPeerKey = this.viewState.focusedPeerKey;
  readonly pageIndex = this.viewState.pageIndex;
  readonly lobby = signal<CallActiveState | null>(null);
  readonly lobbyReady = signal(false);
  readonly now = signal(Date.now());
  readonly mediaPending = signal(false);
  readonly devices = signal<MediaDeviceInfo[]>([]);
  readonly devicesLoading = signal(false);
  private readonly mediaPlatform = inject(WEBRTC_PLATFORM);
  readonly previewOpen = signal(false);
  readonly previewStream = signal<MediaStream | null>(null);
  readonly previewError = signal('');
  private readonly audioPlayback = inject(CallAudioPlaybackService);
  private readonly injector = inject(Injector);
  readonly audioPreviewOpen = signal(false);
  readonly audioPreviewReady = signal(false);
  readonly audioPreviewLevel = signal(0);
  readonly audioPreviewPeak = signal(0);
  readonly audioLevelSegments = Array.from({length: 32}, (_, index) => index);
  readonly audioLevelDescription = computed(() => `${Math.round(this.audioPreviewLevel() * 100)} percent, peak ${Math.round(this.audioPreviewPeak() * 100)} percent`);
  private audioPeakUntil = 0;
  readonly audioPreviewError = signal('');
  private audioPreviewStream: MediaStream | null = null;
  readonly deviceGroups = [
    {kind: 'audioinput' as const, label: 'Microphone'},
    {kind: 'audiooutput' as const, label: 'Speaker'},
  ];
  devicesFor(kind: MediaDeviceKind): MediaDeviceInfo[] { return this.devices().filter(device => device.kind === kind && device.deviceId && device.deviceId !== 'default'); }
  selectedDevice(kind: MediaDeviceKind): string {
    return kind === 'audioinput' ? this.calls.microphoneDevice() : kind === 'audiooutput' ? this.calls.speakerDevice() : this.calls.cameraDevice();
  }
  async refreshDevices(): Promise<void> {
    this.devicesLoading.set(true);
    try { this.devices.set(await navigator.mediaDevices.enumerateDevices()); }
    catch (error) { reportError(error, 'call.enumerate-devices'); this.notifications.sendAppNotification({level: 'error', message: 'Could not load microphones, speakers, and cameras.'}); }
    finally { this.devicesLoading.set(false); }
  }
  private readonly notifications = inject(AppNotificationService);
  readonly joinedHere = computed(() => this.calls.inCall() && this.calls.activeChannelID() === this.channelID());
  readonly connectionStatus = computed(() => {
    const peers = this.calls.peerViews();
    if (!peers.length) return {bars: 0, tone: 'neutral', label: 'In call alone — connection quality is not available yet'};
    if (peers.some(peer => ['failed', 'disconnected', 'closed'].includes(peer.connectionState))) {
      return {bars: 0, tone: 'poor', label: 'Call connection interrupted'};
    }
    if (this.calls.connectionPoor() || peers.some(peer => peer.connectionPoor)) {
      return {bars: 1, tone: 'poor', label: 'Poor call connection — high latency or packet loss'};
    }
    if (peers.some(peer => peer.connectionState !== 'connected')) {
      return {bars: 2, tone: 'pending', label: 'Connecting to call participants'};
    }
    return {bars: 3, tone: 'good', label: 'Call connected — no connection problems detected'};
  });
  readonly tiles = computed(() => [
    {key: 'local', peer: null as CallPeerView | null},
    ...this.calls.peerViews().map(peer => ({key: this.peerKey(peer), peer})),
  ]);
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.tiles().length / 12)));
  readonly currentPage = computed(() => Math.min(this.pageIndex(), this.pageCount() - 1));
  readonly focusedTile = computed(() => this.tiles().find(tile => tile.key === this.focusedPeerKey()) ?? null);
  readonly visibleTiles = computed(() => {
    const focused = this.focusedTile();
    return focused ? [focused] : this.tiles().slice(this.currentPage() * 12, (this.currentPage() + 1) * 12);
  });
  readonly grid = computed(() => callGrid(this.visibleTiles().length));
  readonly tileLayout = computed(() => layoutCallTiles(this.visibleTiles()));
  readonly joining = signal(false);
  readonly lobbyPageIndex = signal(0);
  readonly lobbyPageCount = computed(() => Math.max(1, Math.ceil((this.lobby()?.participants.length ?? 0) / 12)));
  readonly lobbyPage = computed(() => Math.min(this.lobbyPageIndex(), this.lobbyPageCount() - 1));
  readonly lobbyTiles = computed(() => layoutCallTiles((this.lobby()?.participants ?? []).slice(this.lobbyPage() * 12, (this.lobbyPage() + 1) * 12)));
  readonly lobbyDuration = computed(() => this.lobby()?.startedAtUnixMs === undefined ? null
    : Math.max(0, Math.floor((this.now() - this.lobby()!.startedAtUnixMs!) / 1000)));

  constructor() {
    effect(onCleanup => {
      if (!this.audioPreviewOpen()) return;
      if (!this.joinedHere() || !this.active()) { this.closeAudioPreview(); return; }
      const constraints = this.calls.microphoneConstraints();
      let cancelled = false;
      let stream: MediaStream | null = null;
      let stop: (() => void) | undefined;
      this.audioPreviewReady.set(false);
      this.audioPreviewError.set('');
      this.audioPreviewLevel.set(0);
      this.audioPreviewPeak.set(0);
      this.audioPeakUntil = 0;
      void this.mediaPlatform.getUserMedia({audio: constraints, video: false}).then(media => {
        if (cancelled) { media.getTracks().forEach(track => track.stop()); return; }
        stream = media;
        if (!media.getAudioTracks().length) throw new Error('No microphone available');
        this.audioPreviewStream = media;
        stop = this.audioPlayback.observeSpeaking(media, (_speaking, level) => {
          this.audioPreviewLevel.set(level);
          const now = performance.now();
          if (level >= this.audioPreviewPeak() || now >= this.audioPeakUntil) {
            this.audioPreviewPeak.set(level);
            this.audioPeakUntil = now + 1500;
          }
        });
        this.audioPreviewReady.set(true);
      }).catch(() => {
        if (!cancelled) this.audioPreviewError.set('Could not preview this microphone. Check its connection and microphone permission.');
      });
      onCleanup(() => {
        cancelled = true;
        stop?.();
        stream?.getTracks().forEach(track => track.stop());
        if (this.audioPreviewStream === stream) this.audioPreviewStream = null;
      });
    });
    effect(onCleanup => {
      const open = this.previewOpen();
      const joined = this.joinedHere();
      const active = this.active();
      if (!open) return;
      if (!joined || !active || this.calls.cameraEnabled()) {
        this.closeCameraPreview();
        return;
      }
      const device = this.calls.cameraDevice();
      let cancelled = false;
      let stream: MediaStream | null = null;
      this.previewError.set('');
      this.previewStream.set(null);
      void this.mediaPlatform.getUserMedia({audio: false, video: device ? {deviceId: {exact: device}} : true})
        .then(media => {
          if (cancelled) { media.getTracks().forEach(track => track.stop()); return; }
          stream = media;
          if (!media.getVideoTracks().length) throw new Error('No camera available');
          this.previewStream.set(media);
          void this.refreshDevices();
        }).catch(() => {
          if (!cancelled) this.previewError.set('Could not access this camera. Check its connection and camera permission.');
        });
      onCleanup(() => {
        cancelled = true;
        stream?.getTracks().forEach(track => track.stop());
      });
    });
    effect(() => {
      if (!this.joining() || this.pending()) return;
      const peers = this.calls.peerViews();
      if (!this.joinedHere() || (this.calls.phase() === 'active' &&
        (!peers.length || peers.some(peer => peer.connectionState === 'connected')))) this.joining.set(false);
    });
    effect(() => { this.channelID(); this.lobbyPageIndex.set(0); });
    const notifications = inject(AppNotificationService);
    effect(() => {
      const error = this.calls.error?.();
      if (!error || !this.active()) return;
      untracked(() => {
        notifications.sendAppNotification({level: 'error', message: this.errorCopy(error)});
        this.calls.dismissError();
      });
    });
    effect((onCleanup) => {
      if (!this.joinedHere()) return;
      const refresh = () => void this.refreshDevices();
      navigator.mediaDevices?.addEventListener('devicechange', refresh);
      onCleanup(() => navigator.mediaDevices?.removeEventListener('devicechange', refresh));
    });
    effect((onCleanup) => {
      const active = this.active();
      const channel = this.channelID();
      const enabled = this.callingEnabled();
      this.lobby.set(null);
      this.lobbyReady.set(false);
      if (!active || !enabled || !this.canViewRoster()) return;
      let cancelled = false;
      let stop: (() => void) | undefined;
      let retryTimer: ReturnType<typeof setTimeout> | undefined;
      let retryDelay = 1000;
      const clock = setInterval(() => this.now.set(Date.now()), 1000);
      const connect = async () => {
        const ready = await this.calls.initialize().catch(error => {
          reportError(error, 'channel-call-tab.initialize');
          return false;
        });
        if (cancelled) return;
        if (!ready) {
          retryTimer = setTimeout(() => void connect(), retryDelay);
          retryDelay = Math.min(retryDelay * 2, 10000);
          return;
        }
        stop = this.calls.observeCall(channel, update => {
          if (cancelled) return;
          this.lobby.set(update.activeCall?.channelID === channel ? update.activeCall : null);
          this.lobbyReady.set(true);
        });
      };
      untracked(() => void connect());
      onCleanup(() => { cancelled = true; clearTimeout(retryTimer); stop?.(); clearInterval(clock); });
    });

  }

  async join(): Promise<void> {
    if (!this.canJoin() || this.joining() || this.pending() || !this.lobbyReady() || !this.calls.canStart() || !this.callingEnabled()) return;
    this.joining.set(true);
    this.pending.set(true);
    try {
      if (this.lobby()) await this.calls.joinCall(this.channelID(), false);
      else await this.calls.startCall(this.channelID(), false);
    } finally {
      this.pending.set(false);
    }
  }

  changePage(offset: number): void {
    this.pageIndex.set(Math.max(0, Math.min(this.pageCount() - 1, this.currentPage() + offset)));
  }

  elapsedSince(timestamp: number): number { return Math.max(0, Math.floor((this.now() - timestamp) / 1000)); }

  participantState(identityID: string, deviceID: string) {
    return this.lobby()?.participantStates?.find(state => state.participant.identityID === identityID && state.participant.deviceID === deviceID);
  }

  async moderate(peer: CallPeerView, action: CallModerationAction): Promise<void> {
    if (this.pending()) return;
    this.pending.set(true);
    try { await this.calls.moderate(peer.participant, action); }
    finally { this.pending.set(false); }
  }

  async toggleCamera(): Promise<void> {
    if (this.mediaPending()) return;
    this.closeCameraPreview();
    this.mediaPending.set(true);
    try { await this.calls.setCameraEnabled(!this.calls.cameraEnabled()); }
    finally { this.mediaPending.set(false); }
  }

  openCameraPreview(): void {
    if (this.calls.cameraEnabled()) return;
    this.previewOpen.set(true);
    void this.refreshDevices();
  }

  openAudioPreview(): void {
    this.audioPlayback.prepare();
    this.audioPreviewOpen.set(true);
  }

  async changeNoiseSuppression(enabled: boolean, control: HlmSwitch): Promise<void> {
    await this.calls.setNoiseSuppression(enabled);
    // Let both switch layers render the user's change before restoring a rejected value.
    afterNextRender(() => control.writeValue(this.calls.noiseSuppression()), {injector: this.injector});
  }

  closeAudioPreview(): void {
    this.audioPreviewStream?.getTracks().forEach(track => track.stop());
    this.audioPreviewStream = null;
    this.audioPreviewOpen.set(false);
    this.audioPreviewReady.set(false);
    this.audioPreviewLevel.set(0);
    this.audioPreviewPeak.set(0);
    this.audioPeakUntil = 0;
  }

  closeCameraPreview(): void {
    this.previewStream()?.getTracks().forEach(track => track.stop());
    this.previewStream.set(null);
    this.previewOpen.set(false);
  }

  async setScreenAudio(enabled: boolean, control: HlmSwitch): Promise<void> {
    if (this.mediaPending()) return;
    this.mediaPending.set(true);
    try { await this.calls.setScreenAudioEnabled(enabled); }
    finally {
      this.mediaPending.set(false);
      afterNextRender(() => control.writeValue(this.calls.screenAudioEnabled()), {injector: this.injector});
    }
  }

  async toggleScreen(): Promise<void> {
    if (this.mediaPending()) return;
    this.mediaPending.set(true);
    try {
      if (this.calls.screenSharing()) await this.calls.stopScreenShare();
      else await this.calls.startScreenShare();
    } finally { this.mediaPending.set(false); }
  }

  focusPeer(peer: CallPeerView | null): void {
    this.focusedPeerKey.set(peer === null ? null : this.peerKey(peer));
  }

  async toggleFullscreen(element: HTMLElement): Promise<void> {
    if (this.document.fullscreenElement === element) {
      await this.document.exitFullscreen();
    } else if (element.requestFullscreen) {
      await element.requestFullscreen();
    }
  }

  hasVideo(stream: MediaStream | null): boolean {
    return (stream?.getVideoTracks().length ?? 0) > 0;
  }

  peerKey(peer: CallPeerView): string {
    return `${peer.participant.identityID}:${peer.participant.deviceID}`;
  }

  participantName(identityID: string): string {
    return this.boards.userByID(identityID)?.displayName ?? 'Unknown user';
  }

  readonly formatDuration = formatCallDuration;

  errorCopy(value: string): string {
    switch (value) {
      case 'removed_from_call': return 'A moderator removed you from this call.';
      case 'call_ended': return 'The call has ended.';
      case 'moderation_failed': return 'The participant action could not be completed. Your permissions or the call may have changed.';
      case 'call_media_unavailable': return 'Your microphone or camera could not start. You joined with both off and can still listen. Use the call controls to retry.';
      case 'camera_permission_denied': return 'Pulchra could not access your camera.';
      case 'camera_unavailable': return 'No camera is available.';
      case 'noise_suppression_failed': return 'Could not change noise suppression for this microphone.';
      case 'screen_permission_denied': return 'Screen sharing was cancelled or permission was denied.';
      case 'screen_capture_unavailable': return 'Screen capture is unavailable. No screen or window could be captured.';
      case 'speaker_selection_failed': return 'Could not switch speakers. Check that the output device is connected and available.';
      case 'input_selection_failed': return 'Could not switch input devices. Check the device connection and microphone or camera permission.';
      case 'screen_capture_failed': return 'Screen sharing could not start. See debug.log and background.log for capture details.';
      case 'signal_rejected': return 'A call update was rejected. The media session may need to reconnect.';
      case 'call_start_failed': return 'The call could not be started or joined.';
      default: return 'The call is temporarily unavailable.';
    }
  }
}

// Grow a balanced grid, capped at four columns and three people per column.
export function callGrid(count: number): {columns: number; rows: number} {
  const columns = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(count))));
  return {columns, rows: Math.max(1, Math.ceil(count / columns))};
}

function layoutCallTiles<T>(tiles: readonly T[]) {
  const columns = callGrid(tiles.length).columns;
  return tiles.map((tile, index) => {
    const column = index % columns;
    const count = Math.ceil((tiles.length - column) / columns);
    return {...tile, column: column + 1, row: Math.floor(index / columns) + 1,
      left: `calc((100% + var(--tile-gap)) * ${column / columns})`,
      top: `calc((100% + var(--tile-gap)) * ${Math.floor(index / columns) / count})`,
      width: `calc((100% - var(--tile-gap) * ${columns - 1}) / ${columns})`,
      height: `calc((100% - var(--tile-gap) * ${count - 1}) / ${count})`};
  });

}
