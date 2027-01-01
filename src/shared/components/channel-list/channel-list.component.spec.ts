import {AppNotificationService} from '@core/services/app-notification.service';
import {PinnedChannelsService} from '@core/services/pinned-channels.service';
import {ChannelNotificationPreferencesService} from '@core/services/channel-notification-preferences.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {Component, computed, input, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import axe from 'axe-core';
import type {BoardChannel} from '@core/interfaces/message-board';
import type {CallLifecycleUpdate, CallPeerView} from '@core/interfaces/calls-v1';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserService} from '@core/services/user.service';
import {ChannelName} from '../channel-name/channel-name.component';
import {ChannelList} from './channel-list.component';

@Component({selector: 'channel-name', template: '{{ channelID() }}'})
class ChannelNameStub {
  readonly channelID = input('');
  readonly compact = input(false);
  readonly showDescription = input(true);
  readonly muteWhenRead = input(false);
}

beforeEach(() => TestBed.configureTestingModule({providers: [
  {provide: AppNotificationService, useValue: {sendAppNotification: vi.fn()}},
  {provide: PinnedChannelsService, useValue: {load: async () => true, preferences: () => ({channelIDs: []}), error: () => '', ready: () => true, saving: () => false, isPinned: () => false}},
  {provide: ChannelNotificationPreferencesService, useValue: {load: async () => true, error: () => '', ready: () => true, saving: () => false, isMuted: () => false}},
  {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide: CommunityProfileService, useValue: {isBot: () => false, retain: () => () => {}, accountID: () => undefined}},
]}));

describe('sidebar voice participants', () => {
  const channel = (channelID: string, permissions = 65, callingEnabled = true): BoardChannel => ({
    channelID, kind: 'board', name: channelID, description: null, nsfw: false, permissions: permissions ? permissions | 1024 : 0, callingEnabled,
  });
  const channels = signal([channel('general'), channel('lounge'), channel('disabled', 1, false), channel('restricted', 0)]);
  const connected = signal(true);
  const inCall = signal(false);
  const microphone = signal(true);
  const peers = signal<readonly CallPeerView[]>([]);
  const duration = signal(0);
  const channelViewers = signal<ReadonlyMap<string, readonly string[]>>(new Map());
  const listeners = new Map<string, (update: CallLifecycleUpdate) => void>();
  const stops = new Map<string, ReturnType<typeof vi.fn>>();
  const observeCall = vi.fn((id: string, listener: (update: CallLifecycleUpdate) => void) => {
    listeners.set(id, listener);
    const stop = vi.fn();
    stops.set(id, stop);
    return stop;
  });
  const update = (channelID: string, people: string[]): CallLifecycleUpdate => ({
    events: [], resyncRequired: false,
    activeCall: people.length ? {
      channelID, callID: 'call', generation: '1', startedBy: {identityID: people[0], deviceID: 'device'},
      participants: people.map((identityID, index) => ({identityID, deviceID: `device${index}`})),
    } : null,
  });

  beforeEach(() => {
    connected.set(true);
    inCall.set(false); microphone.set(true); peers.set([]); duration.set(0);
    channelViewers.set(new Map());
    channels.set([channel('general'), channel('lounge'), channel('disabled', 1, false), channel('restricted', 0)]);
    listeners.clear(); stops.clear(); observeCall.mockClear();
    TestBed.configureTestingModule({providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},provideRouter([]),
      {provide: CallRuntimeService, useValue: {peerViews: peers, durationSeconds: duration, initialize: vi.fn(async () => true), observeCall, inCall,
        phase: () => inCall() ? 'active' : 'idle',
        startCall: vi.fn(async () => true), joinCall: vi.fn(async () => true), leaveCall: vi.fn(async () => {inCall.set(false);}),
        localParticipant: () => inCall() ? {identityID:'local',deviceID:'device0'} : null,
        activeChannelID: () => 'general', microphoneEnabled: microphone, cameraEnabled: () => false, screenSharing: () => false}},
      {provide: UserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
      {provide: MessageBoardService, useValue: {
        channelLoadState: signal('ready'), channelRecoveryAttempts: signal(0),
        channelViewers, connected, boardChannels: channels, communityChannels: computed(() => channels().filter(channel => !channel.internal)), channelGroups: () => [], selectedChannel: () => channels()[0],
        canManageChannelGroups: () => false, canCreateChannels: () => false, currentUser: () => null,
        canOpenChannel: (channel: BoardChannel) => ((channel.permissions ?? 0) & 1025) === 1025,
        hasChannelPermission: (id: string, bits: number) => ((channels().find(row => row.channelID === id)?.permissions ?? 0) & bits) === bits,
        userByID: (userID: string) => ({userID, displayName: userID, username: userID, status: 'online'}),
      }},
    ]}).overrideComponent(ChannelList, {
      remove: {imports: [ChannelName]}, add: {imports: [ChannelNameStub]},
    });
  });

  it('collapses through the dropline and toggles through call info without selecting a channel', async () => {
    const fixture=TestBed.createComponent(ChannelList);await fixture.whenStable();
    listeners.get('general')!(update('general',['Alice','Bob']));
    await fixture.whenStable();
    const selected=vi.fn();fixture.componentInstance.channelSelected.subscribe(selected);
    const root:HTMLElement=fixture.nativeElement;
    const tree=root.querySelector<HTMLElement>('.voice-tree')!;
    const info=root.querySelector<HTMLButtonElement>('.voice-info')!;
    expect(tree.hidden).toBe(false);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    root.querySelector<HTMLButtonElement>('.voice-dropline')!.click();await fixture.whenStable();
    expect(tree.hidden).toBe(true);expect(info.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(info);
    info.querySelector<HTMLElement>('.voice-seat-count')!.click();await fixture.whenStable();
    expect(tree.hidden).toBe(false);expect(info.getAttribute('aria-expanded')).toBe('true');
    info.click();await fixture.whenStable();expect(tree.hidden).toBe(true);
    expect(selected).not.toHaveBeenCalled();
    expect(root.querySelector('button button')).toBeNull();
  });

  it('loads call state for the opened menu even before connecting', async () => {
    connected.set(false);
    channels.set([channel('general', 65), channel('lounge', 65)]);
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    expect(observeCall).not.toHaveBeenCalled();
    await fixture.componentInstance.prepareMenu(channels()[0]);
    await fixture.whenStable();
    expect(observeCall).toHaveBeenCalledExactlyOnceWith('general', expect.any(Function));
    listeners.get('general')!(update('general', []));
    expect(fixture.componentInstance.quickJoinDisabled('general')).toBe(false);
  });

  it('offers quick join only with voice access and outside the current call', async () => {
    channels.set([channel('general', 65), channel('lounge', 65), channel('disabled', 65, false), channel('restricted', 1)]);
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    expect(channels().map(row => fixture.componentInstance.canQuickJoin(row))).toEqual([true, true, false, false]);
    inCall.set(true);
    expect(channels().map(row => fixture.componentInstance.canQuickJoin(row))).toEqual([false, true, false, false]);
  });

  it('waits for call metadata, starts audio only, and prevents duplicate quick joins', async () => {
    channels.set([channel('general', 65)]);
    const fixture = TestBed.createComponent(ChannelList);
    const list = fixture.componentInstance;
    const calls = TestBed.inject(CallRuntimeService);
    await fixture.whenStable();
    await list.joinVoiceChat(channels()[0]);
    expect(calls.startCall).not.toHaveBeenCalled();
    listeners.get('general')!(update('general', []));
    let finish!: (joined: boolean) => void;
    vi.mocked(calls.startCall).mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const pending = list.joinVoiceChat(channels()[0]);
    await list.joinVoiceChat(channels()[0]);
    expect(calls.startCall).toHaveBeenCalledExactlyOnceWith('general', false);
    finish(false); await pending;
    expect(list.quickJoinPending()).toBe(false);
    expect(TestBed.inject(AppNotificationService).sendAppNotification).toHaveBeenCalledExactlyOnceWith({
      message: 'Could not join voice chat. Please try again.', level: 'error',
    });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Could not join voice chat');
    expect(fixture.nativeElement.textContent).not.toContain('Retry settings');
    await list.joinVoiceChat(channels()[0]);
    expect(calls.startCall).toHaveBeenCalledTimes(2);
    expect(TestBed.inject(AppNotificationService).sendAppNotification).toHaveBeenCalledTimes(1);
  });

  it('moves from another channel into an existing call without enabling video', async () => {
    channels.set([channel('general', 65), channel('lounge', 65)]);
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    listeners.get('lounge')!(update('lounge', ['remote']));
    inCall.set(true);
    const calls = TestBed.inject(CallRuntimeService);
    await fixture.componentInstance.joinVoiceChat(channels()[1]);
    expect(calls.leaveCall).toHaveBeenCalledOnce();
    expect(calls.joinCall).toHaveBeenCalledExactlyOnceWith('lounge', false);
    expect(vi.mocked(calls.leaveCall).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(calls.joinCall).mock.invocationCallOrder[0]);
    expect(calls.startCall).not.toHaveBeenCalled();
  });

  it('shows the live local microphone in a solo call without native device metadata', async () => {
    connected.set(false); inCall.set(true);
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    listeners.get('general')!(update('general', []));
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.voice-media [aria-label="Microphone on"]')).not.toBeNull();
    microphone.set(false);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.voice-media [aria-label="Muted"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.voice-media [aria-label="Microphone on"]')).toBeNull();
  });

  it('hides internal discussions while keeping similarly named ordinary channels', async () => {
    channels.set([channel('general'), {...channel('Report discussion private'), internal: true}, channel('Report discussion club')]);
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).not.toContain('Report discussion private');
    expect(root.textContent).toContain('Report discussion club');
    expect([...listeners.keys()]).toEqual(['Report discussion club', 'general']);
    channels.update(rows => [...rows, {...channel('new internal discussion'), internal: true}]);
    await fixture.whenStable();
    expect(root.textContent).not.toContain('new internal discussion');
    fixture.destroy();
  });

  it('caps channel viewers at three shared avatars, counts overflow and removes departed viewers', async () => {
    const fixture = TestBed.createComponent(ChannelList);
    channelViewers.set(new Map([['general', ['Alice', 'Bob', 'Carol', 'Dave', 'Eve']]]));
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('.channel-viewer-avatar').length).toBe(3);
    expect(root.querySelectorAll('.channel-viewer-avatar .profile-picture-container').length).toBe(3);
    expect(root.querySelector('.channel-viewer-overflow')?.textContent).toBe('+2');
    expect(root.querySelector('.channel-viewers')?.getAttribute('aria-label')).toContain('5');
    expect(root.querySelector('.channel-viewers .status-indicator')).toBeNull();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    channelViewers.set(new Map([['general', ['Alice', 'Bob']]]));
    await fixture.whenStable();
    expect(root.querySelectorAll('.channel-viewer-avatar').length).toBe(2);
    expect(root.querySelector('.channel-viewer-overflow')).toBeNull();
    channelViewers.set(new Map());
    await fixture.whenStable();
    expect(root.querySelector('.channel-viewers')).toBeNull();
    fixture.destroy();
  });

  it('shows avatars and names under each occupied channel, deduplicates devices and removes departing users', async () => {
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect([...listeners.keys()]).toEqual(['general', 'lounge']);
    expect(root.querySelector('.voice-participants')).toBeNull();
    expect(root.querySelector('.voice-seat-count')).toBeNull();
    listeners.get('lounge')!(update('lounge', ['Alice', 'Bob', 'Alice']));
    await fixture.whenStable();
    const list = root.querySelector('[aria-label="In voice call in lounge"]')!;
    expect(list.querySelectorAll('user-display').length).toBe(2);
    expect(root.querySelector('.voice-seat-count')?.textContent?.trim()).toBe('3/24');
    expect(root.querySelector('.voice-seat-count')?.getAttribute('aria-label')).toBe('3 of 24 voice seats occupied');
    expect(list.querySelectorAll('.profile-picture-container').length).toBe(2);
    expect(list.textContent).toContain('Alice');
    expect(list.textContent).toContain('Bob');
    expect(root.querySelector('[aria-label="In voice call in general"]')).toBeNull();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    listeners.get('lounge')!(update('lounge', ['Alice', 'Bob']));
    await fixture.whenStable();
    expect(list.querySelectorAll('user-display').length).toBe(2);
    expect(root.querySelector('.voice-seat-count')?.textContent?.trim()).toBe('2/24');
    listeners.get('lounge')!(update('lounge', ['Bob']));
    await fixture.whenStable();
    expect(list.querySelectorAll('user-display').length).toBe(1);
    expect(list.textContent).not.toContain('Alice');
    expect(root.querySelector('.voice-seat-count')?.textContent?.trim()).toBe('1/24');
    listeners.get('lounge')!(update('lounge', Array.from({length: 24}, (_, index) => `User ${index}`)));
    await fixture.whenStable();
    expect(root.querySelector('.voice-seat-count--full')?.textContent?.trim()).toBe('24/24');
    listeners.get('lounge')!(update('lounge', []));
    await fixture.whenStable();
    expect(root.querySelector('.voice-participants')).toBeNull();
    expect(root.querySelector('.voice-seat-count')).toBeNull();
    fixture.destroy();
    expect(stops.get('general')).toHaveBeenCalledOnce();
    expect(stops.get('lounge')).toHaveBeenCalledOnce();
  });

  it('keeps shared radio metadata and duration after leaving the local call', async () => {
    vi.useFakeTimers({toFake: ['Date', 'setInterval', 'clearInterval']});
    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    const fixture=TestBed.createComponent(ChannelList);
    try {
      await fixture.whenStable();
      const call=update('general',['radio']).activeCall!;
      call.startedAtUnixMs=Date.now()-61000;
      call.participantStates=[{participant:call.participants[0],microphoneEnabled:true,cameraEnabled:false,screenSharing:false,
        activity:{name:'Pulchra Radio',icon:'data:image/png;base64,iVBORw0KGgo='}}];
      listeners.get('general')!({events:[],resyncRequired:false,activeCall:call});
      inCall.set(true);duration.set(1);
      await fixture.whenStable();
      const root:HTMLElement=fixture.nativeElement;
      expect(root.querySelector('.voice-duration')?.textContent).toBe('1:01');
      inCall.set(false);peers.set([]);
      await vi.advanceTimersByTimeAsync(1000);await fixture.whenStable();
      expect(root.querySelector('img[alt="Pulchra Radio"]')).not.toBeNull();
      expect(root.querySelector('.voice-duration')?.textContent).toBe('1:02');
      inCall.set(true);duration.set(0);await fixture.whenStable();
      expect(root.querySelector('.voice-duration')?.textContent).toBe('1:02');
    } finally {fixture.destroy();vi.useRealTimers();}
  });

  it('ticks the shared call duration and updates compact media indicators across multiple devices', async () => {
    vi.useFakeTimers({toFake: ['Date', 'setInterval', 'clearInterval']});
    vi.setSystemTime(new Date('2026-09-10T12:00:00Z'));
    const fixture = TestBed.createComponent(ChannelList);
    try {
      await fixture.whenStable();
      const call = update('general', ['Alice', 'Alice', 'Bob']).activeCall!;
      call.startedAtUnixMs = Date.now() - 3_661_000;
      call.participantStates = call.participants.map((participant, index) => ({
        participant, microphoneEnabled: index === 1, cameraEnabled: index === 1, screenSharing: index === 1,
      }));
      listeners.get('general')!({events: [], resyncRequired: false, activeCall: call});
      await fixture.whenStable();
      const root: HTMLElement = fixture.nativeElement;
      expect(root.querySelector('.voice-duration')?.textContent).toBe('1:01:01');
      expect(root.querySelectorAll('.voice-participant').length).toBe(2);
      const alice = root.querySelectorAll('.voice-participant')[0];
      expect(alice.querySelector('[aria-label="Microphone on"]')).not.toBeNull();
      expect(alice.querySelector('[aria-label^="Camera "]')).toBeNull();
      expect(alice.querySelector('[aria-label="Sharing screen"]')).not.toBeNull();
      const bob = root.querySelectorAll('.voice-participant')[1];
      expect(bob.querySelector('[aria-label="Muted"]')).not.toBeNull();
      expect(bob.querySelector('[aria-label="Camera off"]')).not.toBeNull();
      call.participantStates = call.participantStates!.map(state => ({...state,
        activity: state.participant.identityID === call.participants[0].identityID
          ? {name: 'Pulchra Radio', icon: 'data:image/png;base64,iVBORw0KGgo='} : null}));
      listeners.get('general')!({events: [], resyncRequired: false, activeCall: {...call}});
      await fixture.whenStable();
      expect(alice.querySelector('img[alt="Pulchra Radio"]')).not.toBeNull();
      expect(alice.querySelector('[aria-label="Sharing screen"]')).toBeNull();

      await vi.advanceTimersByTimeAsync(2_000);
      await fixture.whenStable();
      expect(root.querySelector('.voice-duration')?.textContent).toBe('1:01:03');
      // A missing device update must not falsely claim that all microphones are muted.
      listeners.get('general')!({events: [], resyncRequired: false, activeCall: {
        ...call, participantStates: call.participantStates.slice(0, 1),
      }});
      await fixture.whenStable();
      expect(alice.querySelector('[aria-label="Microphone status unavailable"]')).not.toBeNull();
      expect(alice.querySelector('[aria-label="Sharing screen"]')).toBeNull();
      listeners.get('general')!(update('general', []));
      await fixture.whenStable();
      expect(root.querySelector('.voice-duration')).toBeNull();
      expect(root.querySelector('.voice-media')).toBeNull();
    } finally { fixture.destroy(); vi.useRealTimers(); }
  });

  it('clears stale participants on community changes and disconnect, ignoring late callbacks', async () => {
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    const stale = listeners.get('general')!;
    stale(update('general', ['Alice']));
    await fixture.whenStable();
    channels.update(value => value.map(entry => ({...entry, name: 'Renamed'})));
    await fixture.whenStable();
    expect(observeCall).toHaveBeenCalledTimes(2);
    channels.set([channel('new-community')]);
    await fixture.whenStable();
    expect(stops.get('general')).toHaveBeenCalledOnce();
    stale(update('general', ['Alice']));
    expect(fixture.componentInstance.voiceParticipants().size).toBe(0);
    expect(fixture.componentInstance.voiceSeats().size).toBe(0);
    listeners.get('new-community')!(update('general', ['Alice']));
    expect(fixture.componentInstance.voiceParticipants().size).toBe(0);
    listeners.get('new-community')!(update('new-community', ['Bob']));
    await fixture.whenStable();
    connected.set(false);
    await fixture.whenStable();
    expect(fixture.componentInstance.voiceParticipants().size).toBe(0);
    expect(stops.get('new-community')).toHaveBeenCalledOnce();
    fixture.destroy();
  });

  it('allows roster-only subscriptions and clears participants when roster access is revoked', async () => {
    channels.set([channel('observer', 1 | 16384), channel('joiner', 65), channel('view-only', 1)]);
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    expect([...listeners.keys()]).toEqual(['joiner', 'observer']);
    const oldListener = listeners.get('observer')!;
    oldListener(update('observer', ['Alice']));
    await fixture.whenStable();
    expect(fixture.componentInstance.voiceParticipants().get('observer')).toEqual(['Alice']);
    channels.set([channel('observer', 1), channel('joiner', 65), channel('view-only', 1)]);
    await fixture.whenStable();
    expect(stops.get('observer')).toHaveBeenCalledOnce();
    oldListener(update('observer', ['Alice']));
    expect(fixture.componentInstance.voiceParticipants().has('observer')).toBe(false);
    fixture.destroy();
  });

  it('limits initial call reads and gives the channel menu priority', async () => {
    channels.set(Array.from({length: 12}, (_, index) => channel('room-' + index)));
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    expect(observeCall).toHaveBeenCalledTimes(4);
    await fixture.componentInstance.prepareMenu(channels()[9]);
    await fixture.whenStable();
    expect(listeners.has('room-9')).toBe(true);
    expect(observeCall).toHaveBeenCalledTimes(5);
    for (const [id, listener] of [...listeners]) listener(update(id, []));
    await fixture.whenStable();
    expect(observeCall).toHaveBeenCalledTimes(9);
    fixture.destroy();
  });

  it('retains existing voice subscriptions and participants while channels are added', async () => {
    const fixture = TestBed.createComponent(ChannelList);
    await fixture.whenStable();
    const generalStop = stops.get('general')!;
    const loungeStop = stops.get('lounge')!;
    listeners.get('general')!(update('general', ['Alice']));
    for (let index = 0; index < 10; index++) {
      channels.update(rows => [...rows, channel(`new-${index}`)]);
      await fixture.whenStable();
      listeners.get(`new-${index}`)!(update(`new-${index}`, []));
    }
    expect(observeCall).toHaveBeenCalledTimes(12);
    expect(generalStop).not.toHaveBeenCalled();
    expect(loungeStop).not.toHaveBeenCalled();
    expect(fixture.componentInstance.voiceParticipants().get('general')).toEqual(['Alice']);
    expect(TestBed.inject(CallRuntimeService).initialize).toHaveBeenCalledOnce();
    fixture.destroy();
    expect(generalStop).toHaveBeenCalledOnce();
    expect(loungeStop).toHaveBeenCalledOnce();
  });

  it('waits for negotiation and does not subscribe if the sidebar closes during the handshake', async () => {
    let finish!: (ready: boolean) => void;
    TestBed.overrideProvider(CallRuntimeService, {useValue: {
      inCall: () => false, observeCall, initialize: () => new Promise<boolean>(resolve => finish = resolve),
    }});
    const fixture = TestBed.createComponent(ChannelList);
    fixture.detectChanges();
    expect(observeCall).not.toHaveBeenCalled();
    fixture.destroy();
    finish(true);
    await Promise.resolve();
    expect(observeCall).not.toHaveBeenCalled();
  });
});
