import {ChannelCapture} from '@core/directives/channel-capture.directive';
import {channelIconsLoading} from '@core/services/channel-icon-queue';
import {AppNotificationService} from '@core/services/app-notification.service';
import {DatePipe} from '@angular/common';
import {CdkContextMenuTrigger} from '@angular/cdk/menu';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {PinnedChannelsService} from '@core/services/pinned-channels.service';
import {ChannelNotificationPreferencesService, NOTIFICATION_MUTE_DURATIONS} from '@core/services/channel-notification-preferences.service';
import {reportError} from '@core/services/report-error';
import {formatCallDuration} from '@core/services/call-duration';
import {afterRenderEffect, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChildren} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePhone, lucideTriangleAlert, lucideBell, lucideBellOff, lucideCheckCheck, lucideClock, lucidePin, lucidePinOff, lucideChevronRight, lucidePencil, lucidePlus, lucideCircleHelp, lucideMic, lucideMicOff, lucideVideo, lucideVideoOff, lucideScreenShare} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCollapsibleImports} from '@spartan-ng/helm/collapsible';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {HlmSidebarImports} from '@spartan-ng/helm/sidebar';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import type {BoardChannel, BoardChannelGroup} from '@core/interfaces/message-board';
import {communityChannelSections} from '@core/utils/community-channel-sections';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelName} from '@shared/components/channel-name/channel-name.component';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {MAX_CALL_PARTICIPANTS_V1, type CallActiveState} from '@core/interfaces/calls-v1';
import {UserDisplay} from '@shared/components/user-display/user-display.component';

type UnreadTarget = {protected?: boolean; count: number; button: HTMLButtonElement; distance: number};
type OffscreenUnread = {above?: UnreadTarget; below?: UnreadTarget};

@Component({
  selector: 'channel-list',
  imports: [ChannelCapture, DatePipe, CdkContextMenuTrigger, HlmDropdownMenuImports, NgIcon, HlmButtonImports, HlmCollapsibleImports, HlmEmptyImports, HlmSidebarImports, HlmTooltipImports, ChannelName, UserDisplay],
  providers: [provideIcons({lucidePhone, lucideTriangleAlert, lucideBell, lucideBellOff, lucideCheckCheck, lucideClock, lucidePin, lucidePinOff, lucideChevronRight, lucidePencil, lucidePlus, lucideCircleHelp, lucideMic, lucideMicOff, lucideVideo, lucideVideoOff, lucideScreenShare})],
  templateUrl: './channel-list.component.html',
  styleUrls: ['../../styles/sidebar-category.scss', './channel-list.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelList {
  readonly boards = inject(MessageBoardService);
  readonly scrollWindow = input<HTMLElement | null>(null);
  readonly offscreen = signal<OffscreenUnread>({}, {
    equal: (a, b) => a.above?.protected === b.above?.protected && a.below?.protected === b.below?.protected
      && a.above?.button === b.above?.button && a.above?.count === b.above?.count
      && a.below?.button === b.below?.button && a.below?.count === b.below?.count,
  });
  private readonly channelNames = viewChildren(ChannelName);
  private readonly channelButtons = viewChildren<ElementRef<HTMLButtonElement>>('channelButton');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  scrollToUnread(target: UnreadTarget): void {
    target.button.scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: 'center', inline: 'nearest',
    });
    target.button.focus({preventScroll: true});
  }

  readonly pins = inject(PinnedChannelsService);
  readonly notifications = inject(ChannelNotificationPreferencesService);
  readonly muteOptions = NOTIFICATION_MUTE_DURATIONS;
  readonly pinnedChannelsEditRequested = output<void>();
  readonly readPending = signal(false);
  readonly collapsedVoiceChannels = signal<ReadonlySet<string>>(new Set());
  toggleVoiceParticipants(channelID: string): void {
    this.collapsedVoiceChannels.update(current => {
      const next = new Set(current);
      if (next.has(channelID)) next.delete(channelID); else next.add(channelID);
      return next;
    });
  }
  collapseVoiceParticipants(channelID: string, event: MouseEvent): void {
    const row = (event.currentTarget as HTMLElement).closest('li');
    this.collapsedVoiceChannels.update(current => new Set([...current, channelID]));
    row?.querySelector<HTMLButtonElement>('.voice-info')?.focus({preventScroll: true});
  }
  private readonly appNotifications = inject(AppNotificationService);

  private notifyError(message: string): void {
    this.appNotifications.sendAppNotification({message, level: 'error'});
  }
  readonly pinnedChannels = computed(() => {
    const channels = new Map(this.boards.communityChannels().map(channel => [channel.channelID, channel]));
    return this.pins.preferences().channelIDs.flatMap(id => channels.get(id) ?? []);
  });

  private readonly menuChannelID = signal<string | null>(null);

  async prepareMenu(channel?: BoardChannel): Promise<void> {
    if (channel) this.menuChannelID.set(channel.channelID);
    await Promise.all([this.pins.load(), this.notifications.load()]);
  }

  async restoreWarning(channel: BoardChannel): Promise<void> {
    if (!await this.boards.restoreNsfwWarning(channel)) {
      this.notifyError(this.boards.warningPreferences.error() || 'Could not restore the NSFW warning. Please try again.');
    }
  }

  async readAll(channelID: string): Promise<void> {
    if (this.readPending() || this.boards.unreadCountForChannel(channelID) === 0) return;
    this.readPending.set(true);
    try {
      if (!await this.boards.markAllChannelMessagesRead(channelID)) this.notifyError('Could not mark this channel as read. Please try again.');
    } catch (error) {
      reportError(error, 'channel-list.read-all');
      this.notifyError('Could not mark this channel as read. Please try again.');
    } finally { this.readPending.set(false); }
  }

  private readonly calls = inject(CallRuntimeService);
  readonly quickJoinPending = signal(false);
  private readonly voiceReady = signal<ReadonlySet<string>>(new Set());

  canQuickJoin(channel: BoardChannel): boolean {
    return this.boards.canOpenChannel(channel) && channel.callingEnabled !== false && this.boards.hasChannelPermission(channel.channelID, 65)
      && !(this.calls.inCall() && this.calls.activeChannelID() === channel.channelID);
  }

  quickJoinDisabled(channelID: string): boolean {
    return this.quickJoinPending() || !this.voiceReady().has(channelID)
      || !['idle', 'active'].includes(this.calls.phase())
      || (this.voiceSeats().get(channelID) ?? 0) >= this.voiceSeatLimit;
  }

  async joinVoiceChat(channel: BoardChannel): Promise<void> {
    if (!this.canQuickJoin(channel) || this.quickJoinDisabled(channel.channelID)) return;
    this.quickJoinPending.set(true);
    try {
      if (this.calls.inCall()) await this.calls.leaveCall();
      const current = this.boards.communityChannels().find(row => row.channelID === channel.channelID);
      if (!current || !this.canQuickJoin(current)) return;
      const joined = this.voiceCalls().has(channel.channelID)
        ? await this.calls.joinCall(channel.channelID, false)
        : await this.calls.startCall(channel.channelID, false);
      if (!joined) this.notifyError('Could not join voice chat. Please try again.');
      else this.voiceChatJoined.emit(current);
    } catch (error) {
      reportError(error, 'channel-list.quick-join');
      this.notifyError('Could not join voice chat. Please try again.');
    } finally { this.quickJoinPending.set(false); }
  }
  private readonly observedCalls = signal<ReadonlyMap<string, CallActiveState>>(new Map());
  private readonly voiceCalls = computed(() => {
    const calls = new Map<string, Pick<CallActiveState, 'channelID' | 'participants' | 'participantStates' | 'startedAtUnixMs'>>(this.observedCalls());
    if (!this.calls.inCall()) return calls;
    const id = this.calls.activeChannelID();
    const local = this.calls.localParticipant();
    if (id && local) {
      const observed = calls.get(id);
      const participants = [local, ...this.calls.peerViews().map(peer => peer.participant)];
      const live = this.calls.peerViews();
      calls.set(id, {...observed, channelID: id, participants, participantStates: [
        ...(observed?.participantStates ?? []).filter(state => !live.some(peer => peer.participant.deviceID === state.participant.deviceID)),
        ...live.map(peer => ({participant: peer.participant, microphoneEnabled: peer.microphoneEnabled,
          cameraEnabled: peer.cameraEnabled, screenSharing: peer.screenSharing,
          activity: observed?.participantStates?.find(state => state.participant.deviceID === peer.participant.deviceID)?.activity})),
      ]});
    }
    return calls;
  });
  readonly voiceSeats = computed(() => new Map([...this.voiceCalls()].map(([id, call]) => [id, call.participants.length])));
  readonly voiceParticipants = computed(() => new Map([...this.voiceCalls()].filter(([,call]) => call.participants.length)
    .map(([id, call]) => [id, [...new Set(call.participants.map(person => person.identityID))]])));
  private readonly now = signal(Date.now());
  private readonly hasTimedCalls = computed(() => [...this.voiceCalls().values()].some(call => call.startedAtUnixMs !== undefined));
  readonly voiceDurations = computed(() => new Map([...this.voiceCalls()].flatMap(([id, call]) =>
    call.startedAtUnixMs === undefined ? [] : [[id, formatCallDuration(Math.max(0, Math.floor((this.now() - call.startedAtUnixMs) / 1000)))] as const])));
  readonly voiceMedia = computed(() => new Map([...this.voiceCalls()].map(([id, call]) => {
    const local = this.calls.localParticipant();
    if (local && this.calls.activeChannelID() === id) {
      // This device's live state is authoritative, even before native metadata
      // arrives. Preserve other devices so the per-user aggregation stays valid.
      call = {...call, participantStates: [
        ...(call.participantStates ?? []).filter(state => state.participant.identityID !== local.identityID || state.participant.deviceID !== local.deviceID),
        {...call.participantStates?.find(state => state.participant.identityID === local.identityID && state.participant.deviceID === local.deviceID), participant: local, microphoneEnabled: this.calls.microphoneEnabled(), cameraEnabled: this.calls.cameraEnabled(), screenSharing: this.calls.screenSharing()},
      ]};
    }
    return [id, voiceMediaByUser(call)];
  })));
  readonly voiceSeatLimit = MAX_CALL_PARTICIPANTS_V1;
  private readonly voiceChannels = computed(() => this.boards.communityChannels()
      .filter(channel => channel.callingEnabled !== false && ((channel.permissions ?? 0) & 1) !== 0)
      .filter(channel => ((channel.permissions ?? 0) & (64 | 16384)) !== 0)
      .filter(channel => this.boards.connected() || this.calls.inCall() || channel.channelID === this.menuChannelID())
      .map(channel => channel.channelID).sort()
    , {equal: (left, right) => left.length === right.length && left.every((id, index) => id === right[index])});
  readonly sectionExpansion = signal<ReadonlyMap<string, boolean>>(new Map());
  readonly channelSelected = output<BoardChannel>();
  readonly voiceChatJoined = output<BoardChannel>();
  readonly channelCreateRequested = output<BoardChannelGroup | null>();
  readonly channelGroupEditRequested = output<BoardChannelGroup | null>();
  readonly sections = computed(() => {
    return [
      ...(this.pinnedChannels().length ? [{key: 'pinned', label: 'Pinned channels', group: null as BoardChannelGroup | null, channels: this.pinnedChannels()}] : []),
      ...communityChannelSections(this.boards.communityChannels(), this.boards.channelGroups()),
    ];
  });

  constructor() {
    afterRenderEffect(onCleanup => {
      const viewport = this.scrollWindow();
      const buttons = this.channelButtons();
      const expanded = this.sectionExpansion();
      const rows = viewport ? this.channelNames().flatMap((name, index) => {
        const count = name.unreadCount();
        const button = buttons[index].nativeElement;
        if (!count || expanded.get(button.dataset['section']!) === false) return [];
        return [{id: name.channelID(), count, button, protectedRow: name.channel()?.captureProtection}];
      }) : [];
      if (!viewport || !rows.length) {
        this.offscreen.set({});
        return;
      }

      let frame = 0;
      const measure = () => {
        frame = 0;
        const bounds = viewport.getBoundingClientRect();
        const targets = new Map<string, UnreadTarget>();
        for (const {id, count, button, protectedRow} of rows) {
          const rect = button.getBoundingClientRect();
          if (!rect.height || !rect.width) continue;
          const distance = rect.bottom <= bounds.top ? rect.top - bounds.top
            : rect.top >= bounds.bottom ? rect.bottom - bounds.bottom : 0;
          // A pin and its original row represent the same messages. Prefer
          // the visible copy, then the closest one in either direction.
          const previous = targets.get(id);
          if (!previous || Math.abs(distance) < Math.abs(previous.distance)) {
            targets.set(id, {button, count, distance, protected: protectedRow});
          }
        }
        const next: OffscreenUnread = {};
        for (const target of targets.values()) {
          if (!target.distance) continue;
          const side = target.distance < 0 ? 'above' : 'below';
          const old = next[side];
          const nearest = old && Math.abs(old.distance) < Math.abs(target.distance) ? old : target;
          next[side] = {...nearest, protected: old?.protected || target.protected, count: (old?.count ?? 0) + target.count};
        }
        this.offscreen.set(next);
      };
      const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
      const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
      resize?.observe(viewport);
      resize?.observe(this.host.nativeElement);
      viewport.addEventListener('scroll', schedule, {passive: true});
      schedule();
      onCleanup(() => {
        cancelAnimationFrame(frame);
        viewport.removeEventListener('scroll', schedule);
        resize?.disconnect();
      });
    });

    effect(() => {
      const error = this.pins.error() || this.notifications.error();
      if (error) untracked(() => this.notifyError(error));
    });
    void this.pins.load();
    effect(onCleanup => {
      if (!this.hasTimedCalls()) return;
      this.now.set(Date.now());
      const clock = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(clock));
    });
    const subscriptions = new Map<string, {active: boolean; stop: () => void}>();
    let negotiation: Promise<boolean> | undefined;
    inject(DestroyRef).onDestroy(() => {
      for (const entry of subscriptions.values()) { entry.active = false; entry.stop(); }
      subscriptions.clear();
    });
    // Let the rendered rows request their icons before starting call observers.
    afterRenderEffect(() => {
      const channels = new Set(this.voiceChannels());
      const loadingIcons = this.boards.prototype?.boardOpening?.() || channelIconsLoading();
      const readyChannels = this.voiceReady();
      const menu = this.menuChannelID();
      const active = this.calls.inCall() ? this.calls.activeChannelID() : null;
      const selected = this.boards.selectedChannel()?.channelID;
      untracked(() => {
        for (const [id, entry] of subscriptions) {
          if (channels.has(id)) continue;
          entry.active = false; entry.stop(); subscriptions.delete(id);
          this.observedCalls.update(previous => { const next = new Map(previous); next.delete(id); return next; });
          this.voiceReady.update(previous => { const next = new Set(previous); next.delete(id); return next; });
        }
        if (!subscriptions.size) negotiation = undefined;
        // Keep existing calls live and let explicit actions bypass the queue.
        if (!channels.size) return;
        // Each observer opens a roster and active-call read. Leave room for
        // history and the first send, replenishing slots on initial snapshots.
        const pending = [...subscriptions.keys()].filter(id => !readyChannels.has(id)).length;
        let slots = loadingIcons ? 0 : Math.max(0, 4 - pending);
        const added = [...channels].filter(id => {
          if (subscriptions.has(id)) return false;
          if (id === menu || id === active) return true;
          if (loadingIcons) return false;
          if (id !== selected && slots <= 0) return false;
          slots--;
          return true;
        });
        if (!added.length) return;
        negotiation ??= this.calls.initialize().catch((caughtError) => {reportError(caughtError,'channel-list.component.ts:98');return false;});
        for (const channelID of added) {
          const entry = {active: true, stop: () => {}};
          subscriptions.set(channelID, entry);
          void negotiation.then(ready => {
            if (!entry.active) return;
            if (!ready) { entry.active = false; subscriptions.delete(channelID); negotiation = undefined; return; }
            // Preserve other channels' subscriptions and call metadata as the
            // directory grows. Unsubscription invalidates late callbacks.
            entry.stop = this.calls.observeCall(channelID, update => {
              if (!entry.active) return;
              this.voiceReady.update(previous => previous.has(channelID) ? previous : new Set([...previous, channelID]));
              const active = update.activeCall;
              this.observedCalls.update(previous => {
                if (!active && !previous.has(channelID)) return previous;
                const next = new Map(previous);
                if (active?.channelID === channelID) next.set(channelID, active);
                else next.delete(channelID);
                return next;
              });

            });
          });
        }
      });
    });
  }

  setExpanded(key: string, expanded: boolean): void {
    this.sectionExpansion.update((states) => {
      const next = new Map(states);
      next.set(key, expanded);
      return next;
    });
  }

  selectChannel(channel: BoardChannel): void {
    if (this.boards.canOpenChannel(channel)) {
      this.boards.selectChannel(channel);
      this.channelSelected.emit(channel);
    }
  }
}

interface VoiceMediaIndicator { icon: string; label: string; image?: string; }

/** One row per identity: any enabled device wins; missing device state stays unknown. */
export function voiceMediaByUser(call: Pick<CallActiveState, 'participants' | 'participantStates'>): ReadonlyMap<string, readonly VoiceMediaIndicator[]> {
  const users = new Map<string, readonly VoiceMediaIndicator[]>();
  for (const identity of new Set(call.participants.map(person => person.identityID))) {
    const states = call.participants.filter(person => person.identityID === identity).map(person =>
      call.participantStates?.find(state => state.participant.identityID === identity && state.participant.deviceID === person.deviceID));
    const enabled = (field: 'microphoneEnabled' | 'cameraEnabled' | 'screenSharing') =>
      states.some(state => state?.[field] === true) ? true : states.every(state => state?.[field] === false) ? false : null;
    const mic = enabled('microphoneEnabled');
    const camera = enabled('cameraEnabled');
    const activity = states.find(state => state?.activity)?.activity;
    const indicators: VoiceMediaIndicator[] = [
      {icon: mic === null ? 'lucideCircleHelp' : mic ? 'lucideMic' : 'lucideMicOff', label: mic === null ? 'Microphone status unavailable' : mic ? 'Microphone on' : 'Muted'},
      activity ? {icon: '', image: activity.icon, label: activity.name} : enabled('screenSharing')
        ? {icon: 'lucideScreenShare', label: 'Sharing screen'}
        : {icon: camera === null ? 'lucideCircleHelp' : camera ? 'lucideVideo' : 'lucideVideoOff', label: camera === null ? 'Camera status unavailable' : camera ? 'Camera on' : 'Camera off'},
    ];
    users.set(identity, indicators);
  }
  return users;
}
