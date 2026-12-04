import {CallActivityViewsService} from '@core/services/call-activity-views.service';
import {ElementRef} from '@angular/core';
import {ChannelName} from '@shared/components/channel-name/channel-name.component';
import {CallActivityPanel} from '@shared/components/channel-display/channel-call-tab/call-activity-panel.component';
import {CallPeerAudio} from '@shared/directives/call-peer-audio.directive';
import {CallParticipantVolume} from '@shared/components/call-participant-volume/call-participant-volume.component';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChangeDetectionStrategy, Component, computed, inject, input, output, signal} from '@angular/core';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import type {CallPeerView} from '@core/interfaces/calls-v1';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideExternalLink, lucideMic, lucideMicOff, lucidePhoneOff, lucideUsers} from '@ng-icons/lucide';
import {UserDisplay} from '@shared/components/user-display/user-display.component';

@Component({
  selector: 'call-popout',
  imports: [CallActivityPanel, ChannelName, CallPeerAudio, CallParticipantVolume, HlmTooltipImports, HlmButtonImports, NgIcon, UserDisplay],
  templateUrl: './call-popout.component.html',
  styleUrl: './call-popout.component.scss',
  providers: [provideIcons({lucideExternalLink, lucideMic, lucideMicOff, lucidePhoneOff, lucideUsers})],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CallPopout {
  private readonly activityViews=inject(CallActivityViewsService);
  private readonly element=inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private activityLayout:unknown[]=[];
  ngDoCheck():void{
    const layout=[this.visible(),this.activePeer()?.activity];
    if(layout.some((value,i)=>value!==this.activityLayout[i])){
      this.activityViews.parkWithin(this.element);this.activityLayout=layout;
    }
  }
  readonly calls = inject(CallRuntimeService);
  readonly boards = inject(MessageBoardService);
  readonly activeChannelID = input<string | null>(null);
  readonly activeChannelTab = input<string>('messages');
  readonly returnToCall = output<string>();
  readonly position = signal({x: 1, y: 1});
  readonly dragging = signal(false);
  private drag: {id: number; x: number; y: number; left: number; top: number} | null = null;
  private suppressReturn = false;

  private bounds(header: HTMLElement) {
    const tile = header.parentElement!;
    const gap = parseFloat(getComputedStyle(tile).getPropertyValue('--popout-gap'));
    const top = gap + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--desktop-titlebar-height')) || 0);
    return {left: gap, top, width: Math.max(1, innerWidth - tile.offsetWidth - 2 * gap),
      height: Math.max(1, innerHeight - tile.offsetHeight - top - gap)};
  }

  beginDrag(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('.call-popout-controls')) return;
    const rect = (event.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
    this.suppressReturn = false;
    this.drag = {id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top};
    ((event.target as Element).closest('.call-popout-channel') ?? event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  moveDrag(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    if (!this.dragging() && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    const header = event.currentTarget as HTMLElement;
    this.dragging.set(true);
    this.suppressReturn = true;
    const bounds = this.bounds(header);
    const clamp = (value: number) => Math.max(0, Math.min(1, value));
    this.position.set({x: clamp((drag.left + event.clientX - drag.x - bounds.left) / bounds.width),
      y: clamp((drag.top + event.clientY - drag.y - bounds.top) / bounds.height)});
  }

  endDrag(event: PointerEvent): void {
    if (!this.drag || this.drag.id !== event.pointerId) return;
    this.drag = null;
    if (!this.dragging()) return;
    const header = event.currentTarget as HTMLElement;
    const {width, height} = this.bounds(header), {x, y} = this.position();
    const distances = [x * width, (1 - x) * width, y * height, (1 - y) * height];
    const edge = distances.indexOf(Math.min(...distances));
    this.position.set({x: edge === 0 ? 0 : edge === 1 ? 1 : x, y: edge === 2 ? 0 : edge === 3 ? 1 : y});
    this.dragging.set(false);
    if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId);
  }

  dockWithKeyboard(event: KeyboardEvent): void {
    if (!event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const {x, y} = this.position();
    this.position.set({x: event.key === 'ArrowLeft' ? 0 : event.key === 'ArrowRight' ? 1 : x,
      y: event.key === 'ArrowUp' ? 0 : event.key === 'ArrowDown' ? 1 : y});
  }
  readonly visible = computed(() => {
    const callChannelID = this.calls.activeChannelID();
    return this.calls.inCall()
      && callChannelID !== null
      && (callChannelID !== this.activeChannelID() || this.activeChannelTab() !== 'vc');
  });
  readonly activePeer = computed<CallPeerView | null>(() => {
    const peers = this.calls.peerViews();
    return peers.find((peer) => peer.activity?.page)
      ?? peers.find((peer) => peer.speaking)
      ?? peers.find((peer) => this.hasVideo(peer.remoteStream))
      ?? peers[0]
      ?? null;
  });

  openCall(event?: MouseEvent): void {
    if (event?.detail && this.suppressReturn) return;
    const channelID = this.calls.activeChannelID();
    if (channelID !== null) this.returnToCall.emit(channelID);
  }

  hasVideo(stream: MediaStream | null): boolean {
    return (stream?.getVideoTracks().length ?? 0) > 0;
  }

  formatDuration(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
  }
}
