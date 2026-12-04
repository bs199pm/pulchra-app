import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  Input,
  signal,
  ViewChild,
} from '@angular/core';

import { CallService, type CallVideoTile } from '@core/services/call.service';
import { UserService, type UserID } from '@core/services/user.service';
import type { UUIDv4 } from '@core/types/id.types';
import { CallVideoTileDirective } from '@core/directives/call-video-tile.directive';
import { TooltipDirective } from '../../../overlay';
import { GoogleIconComponent } from '../../google-icon/google-icon';
import { UserDisplayComponent } from '../../user-display/user-display';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { Skeleton } from '../../skeleton/skeleton';

@Component({
  selector: 'channel-call-tab',
  templateUrl: './channel-call-tab.html',
  styleUrl: './channel-call-tab.css',
  imports: [
    CallVideoTileDirective,
    GoogleIconComponent,
    TooltipDirective,
    HlmButtonImports,
    HlmSpinnerImports,
    NgTemplateOutlet,
    UserDisplayComponent,
    Skeleton,
  ],
})
export class ChannelCallTabComponent {
  readonly callService = inject(CallService);
  private readonly userService = inject(UserService);
  private readonly document = inject(DOCUMENT);

  readonly focusedAttendeeID = signal<string | undefined>(undefined);
  readonly fullscreenAttendeeID = signal<string | undefined>(undefined);
  readonly focusedMember = computed(() => {
    const attendeeID = this.focusedAttendeeID();
    return attendeeID
      ? this.callService.roster().find(member => member.attendeeID === attendeeID)
      : undefined;
  });
  readonly hasPrimaryView = computed(() =>
    !!this.focusedMember() || !!this.callService.contentTile()
  );
  readonly hasFilmstripItems = computed(() => {
    const focusedMember = this.focusedMember();
    return (
      this.callService.roster().some(member => member.attendeeID !== focusedMember?.attendeeID)
      || (!!focusedMember && !!this.callService.contentTile())
    );
  });
  readonly lobbyParticipants = computed(() =>
    this.callService.participants().filter(participant => participant.connectionStatus === 'JOINED')
  );
  readonly participantSkeletons = Array.from({ length: 4 });

  @Input() channelName?: string;
  @Input() channelID?: UUIDv4;

  @ViewChild('callAudio') set callAudioElement(
    element: ElementRef<HTMLAudioElement> | undefined
  ) {
    if (element) {
      this.callService.bindAudioElement(element.nativeElement);
    }
  }

  readonly currentUserOwnsCall = () =>
    this.callService.displayedCall()?.createdByUserID === this.userService.myUser()?.userID;

  startChannelCall(): void {
    if (this.channelID) {
      void this.callService.startCall(this.channelID);
    }
  }

  joinChannelCall(): void {
    const callID = this.callService.displayedCall()?.callID;
    if (callID) {
      void this.callService.joinCall(callID);
    }
  }

  leaveChannelCall(): void {
    void this.callService.leaveCall();
  }

  endChannelCall(): void {
    void this.callService.endCall();
  }

  callVideoTileForUser(userID: UserID): CallVideoTile | undefined {
    return this.callService.videoTileForUser(userID);
  }

  focusParticipant(attendeeID: string): void {
    this.focusedAttendeeID.set(attendeeID);
  }

  showScreenShare(): void {
    this.focusedAttendeeID.set(undefined);
  }

  showParticipantGrid(event?: Event): void {
    event?.stopPropagation();
    this.focusedAttendeeID.set(undefined);
  }

  async toggleFullscreen(
    element: HTMLElement,
    attendeeID: string | undefined,
    event: Event
  ): Promise<void> {
    event.stopPropagation();

    if (this.document.fullscreenElement === element) {
      await this.document.exitFullscreen();
      return;
    }

    if (element.requestFullscreen) {
      await element.requestFullscreen();
      this.fullscreenAttendeeID.set(attendeeID);
      return;
    }

    const video = element.querySelector('video') as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    video?.webkitEnterFullscreen?.();
  }

  @HostListener('document:fullscreenchange')
  syncFullscreenState(): void {
    this.fullscreenAttendeeID.set(
      this.document.fullscreenElement?.getAttribute('data-attendee-id') ?? undefined
    );
  }

  isFullscreen(attendeeID: string): boolean {
    return this.fullscreenAttendeeID() === attendeeID;
  }

  formatCallDuration(durationSeconds: number): string {
    const hours = Math.floor(durationSeconds / 3600);
    const minutes = Math.floor((durationSeconds % 3600) / 60);
    const seconds = durationSeconds % 60;
    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
      : `${minutes}:${String(seconds).padStart(2, '0')}`;
  }
}
