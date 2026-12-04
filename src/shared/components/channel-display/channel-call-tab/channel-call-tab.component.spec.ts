import {ApiService} from '@core/services/api.service';
import {Subject} from 'rxjs';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {UserService as AccountUserService} from '@core/services/user.service';
import {signal} from '@angular/core';
import {By} from '@angular/platform-browser';
import {HlmTooltip} from '@spartan-ng/helm/tooltip';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import type {BoardUser} from '@core/interfaces/message-board';
import type {CallActiveState, CallLifecycleUpdate, CallPeerView} from '@core/interfaces/calls-v1';
import {CallPopout} from '@shared/components/call-popout/call-popout.component';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelCallTab, callGrid} from './channel-call-tab.component';
import type {CallActivity} from '@core/interfaces/call-activity-view';

beforeEach(() => TestBed.configureTestingModule({providers: [
  {provide: ApiService, useValue: {sessionChanged: new Subject(), get: async () => ({}), put: async () => ({})}},
  {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide: CommunityProfileService, useValue: {isBot: () => false, retain: () => () => {}, accountID: () => undefined}},
]}));

describe('ChannelCallTab connection readiness', () => {
  it('renegotiates when opening the voice tab after the peer connects', async () => {
    let connected = false;
    const phase = signal('idle');
    const initialize = vi.fn(async () => {
      phase.set(connected ? 'idle' : 'unavailable');
      return connected;
    });
    TestBed.configureTestingModule({
      imports: [ChannelCallTab],
      providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
        {provide: CallRuntimeService, useValue: {initialize, phase, inCall: () => false, observeCall: () => () => undefined}},
        {provide: MessageBoardService, useValue: {hasChannelPermission: () => true,boardChannels: () => [], unreadCountForChannel: () => 0, selectedChannel: () => null, currentUser: () => null}},
      ],
    }).overrideComponent(ChannelCallTab, {set: {template: '{{ calls.phase() }}'}});
    const fixture = TestBed.createComponent(ChannelCallTab);
    fixture.componentRef.setInput('channelID', 'channel_test');
    fixture.componentRef.setInput('active', false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(initialize).not.toHaveBeenCalled();

    fixture.componentRef.setInput('active', true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('unavailable');

    fixture.componentRef.setInput('active', false);
    fixture.detectChanges();
    connected = true;
    fixture.componentRef.setInput('active', true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('idle');
    expect(initialize).toHaveBeenCalledTimes(2);
  });
});

describe('Call participant names and presentation', () => {
  const local = signal<BoardUser>({userID: 'profile05_local', username: 'alice-login', displayName: 'Alice Display', status: 'online'});
  const remote = signal<BoardUser | null>(null);
  const peer: CallPeerView = {
    participant: {identityID: 'profile_remote', deviceID: 'device_remote'},
    connectionState: 'connected', relayInUse: false, speaking: false,
    microphoneEnabled: true, cameraEnabled: false, screenSharing: false,
    connectionPoor: false, remoteStream: null,
  };
  beforeEach(() => {
    remote.set({userID: 'profile05_remote', username: 'bob-login', displayName: 'Bob Display', status: 'online'});
    TestBed.configureTestingModule({
      imports: [ChannelCallTab, CallPopout],
      providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
        provideRouter([]),
        {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
        {provide: MessageBoardService, useValue: {hasChannelPermission: () => true,boardChannels: () => [], unreadCountForChannel: () => 0, selectedChannel: () => null, currentUser: local, userByID: () => remote()}},
        {provide: CallRuntimeService, useValue: {
          observeCall: () => () => undefined, canModerate: signal(false),
          initialize: async () => true, reactions: signal([]), phase: signal('active'), inCall: signal(true),
          activeChannelID: signal('channel_test'), peerViews: signal([peer]),
          localScreenStream:signal(null),localStream: signal(null), error: signal(null), connectionPoor: signal(false),
          relayInUse: signal(false), devicePending: signal(false), localAudioLevel: signal(0), localSpeaking: signal(false), durationSeconds: signal(65), microphoneEnabled: signal(true),
          cameraEnabled: signal(false), screenSharing: signal(false), canEndCall: signal(true),
        }},
      ],
    });
  });

  it('opens personal volume from the participant menu without moderation permission', async () => {
    const fixture = TestBed.createComponent(ChannelCallTab);
    fixture.componentRef.setInput('channelID', 'channel_test');
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.call-tile-actions call-participant-volume button')).toBeNull();
    element.querySelector<HTMLButtonElement>('[aria-label="Manage Bob Display"]')!.click();
    await fixture.whenStable();
    const volumeItem = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent?.includes('Volume for you'))!;
    expect(volumeItem).toBeDefined();
    volumeItem.click();
    await fixture.whenStable();
    expect(document.querySelector('[role="dialog"][aria-label="Volume for Bob Display"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"] input[type="range"]')).not.toBeNull();
  });

  it('renders shared display names for the local tile, remote grid and focused participant', async () => {
    const fixture = TestBed.createComponent(ChannelCallTab);
    fixture.componentRef.setInput('channelID', 'channel_test');
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.call-tile--local .call-nameplate user-display')?.textContent?.trim()).toBe('Alice Display');
    expect(element.querySelector('.call-tile:not(.call-tile--local) .call-nameplate user-display')?.textContent?.trim()).toBe('Bob Display');
    expect(element.querySelector('[aria-label="Focus Bob Display"]')).not.toBeNull();
    fixture.componentInstance.focusPeer(peer);
    await fixture.whenStable();
    expect(element.querySelector('.call-tile--primary .display-name')?.textContent?.trim()).toBe('Bob Display');
    remote.update(user => ({...user!, displayName: 'Bob Updated'}));
    await fixture.whenStable();
    expect(element.querySelector('.call-tile--primary .display-name')?.textContent?.trim()).toBe('Bob Updated');
    expect(element.querySelector('.call-route')).toBeNull();
    expect(element.querySelector('.call-heading p, .call-privacy-note')).toBeNull();
    expect(element.textContent).not.toContain('Participant remote');
    expect(element.textContent).not.toContain('WebRTC');
    expect(element.textContent).not.toContain('DTLS-SRTP');
  });

  it('uses the same reactive display name and shared unknown-user fallback in the popout', async () => {
    const fixture = TestBed.createComponent(CallPopout);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.call-popout-nameplate user-display')?.textContent?.trim()).toBe('Bob Display');
    remote.set(null);
    await fixture.whenStable();
    expect(element.querySelector('.call-popout-nameplate .display-name')?.textContent?.trim()).toBe('Unknown user');
    expect(element.textContent).not.toContain('Participant remote');
  });
});


describe('Adaptive call stage and lobby', () => {
  const makePeer = (id: number): CallPeerView => ({participant: {identityID: `profile_${id}`, deviceID: `device_${id}`},
    connectionState: 'connected', relayInUse: false, speaking: false, microphoneEnabled: true, cameraEnabled: false,
    screenSharing: false, connectionPoor: false, remoteStream: null});
  function setup(joined = true, count = 0) {
    let listener: ((update: CallLifecycleUpdate) => void) | undefined;
    const unsubscribe = vi.fn();
    const peers = signal(Array.from({length: count}, (_, index) => makePeer(index)));
    const calls = {
      initialize: vi.fn(async () => true), observeCall: vi.fn((_channel: string, callback: (update: CallLifecycleUpdate) => void) => { listener = callback; return unsubscribe; }),
      reactions: signal([]), phase: signal(joined ? 'active' : 'idle'), initializationFailure: signal<string | null>(null), inCall: signal(joined), activeChannelID: signal(joined ? 'channel_test' : null), peerViews: peers,
      localScreenStream:signal(null),localStream: signal(null), error: signal(null), connectionPoor: signal(false), relayInUse: signal(false), devicePending: signal(false), localAudioLevel: signal(0), localSpeaking: signal(false), durationSeconds: signal(65),
      microphoneEnabled: signal(true), cameraEnabled: signal(false), screenSharing: signal(false), canModerate: signal(false), canStart: signal(!joined),
      startCall: vi.fn(async () => true), joinCall: vi.fn(async () => true), moderate: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({imports: [ChannelCallTab, CallPopout], providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},provideRouter([]),
        {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
      {provide: MessageBoardService, useValue: {hasChannelPermission: () => true,boardChannels: () => [], unreadCountForChannel: () => 0, selectedChannel: () => null, currentUser: () => ({userID: 'me', displayName: 'Me'}), userByID: () => ({userID: 'member', displayName: 'Member'})}},
      {provide: CallRuntimeService, useValue: calls},
    ]});
    const fixture = TestBed.createComponent(ChannelCallTab);
    fixture.componentRef.setInput('channelID', 'channel_test');
    return {fixture, calls, peers, unsubscribe, update: (activeCall: CallActiveState | null) => listener?.({activeCall, events: [], resyncRequired: false})};
  }

  it('recovers a failed availability check automatically without joining and stops retrying when inactive', async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']});
    const {fixture, calls, update} = setup(false);
    let available = false;
    calls.initialize.mockImplementation(async () => {
      calls.phase.set(available ? 'idle' : 'unavailable');
      calls.initializationFailure.set(available ? null : 'The host could not complete call negotiation with community peers (HTTP 503).');
      return available;
    });
    try {
      fixture.detectChanges();
      await Promise.resolve();
      fixture.detectChanges();
      expect(calls.initialize).toHaveBeenCalledTimes(1);
      expect(fixture.nativeElement.textContent).not.toContain('Try again');
      expect(fixture.nativeElement.textContent).toContain('HTTP 503');
      expect(fixture.nativeElement.textContent).toContain('Retrying automatically');
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls.initialize).toHaveBeenCalledTimes(2);
      available = true;
      await vi.advanceTimersByTimeAsync(2000);
      update(null);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('No one is here yet');
      expect(calls.observeCall).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10000);
      expect(calls.initialize).toHaveBeenCalledTimes(3);
      expect(calls.startCall).not.toHaveBeenCalled();
      expect(calls.joinCall).not.toHaveBeenCalled();

      fixture.componentRef.setInput('active', false);
      fixture.detectChanges();
      available = false;
      fixture.componentRef.setInput('active', true);
      fixture.detectChanges();
      await Promise.resolve();
      fixture.componentRef.setInput('active', false);
      fixture.detectChanges();
      const attempts = calls.initialize.mock.calls.length;
      await vi.advanceTimersByTimeAsync(30000);
      expect(calls.initialize).toHaveBeenCalledTimes(attempts);
    } finally { fixture.destroy(); vi.useRealTimers(); }
  });

  it('keeps focus and call presentation when the focus shield destroys and recreates the view', async () => {
    const {fixture} = setup(true, 3);
    await fixture.whenStable();
    fixture.componentInstance.focusPeer(makePeer(1));
    fixture.destroy();
    const restored = TestBed.createComponent(ChannelCallTab);
    restored.componentRef.setInput('channelID', 'channel_test');
    await restored.whenStable();
    expect(restored.componentInstance.focusedTile()?.key).toBe('profile_1:device_1');
    expect(restored.nativeElement.querySelectorAll('.call-tile')).toHaveLength(1);
    restored.componentRef.setInput('active', false); await restored.whenStable();
    restored.componentRef.setInput('active', true); await restored.whenStable();
    expect(restored.componentInstance.focusedTile()?.key).toBe('profile_1:device_1');
  });

  it('silences the live video property so only the volume-controlled audio sink plays', async () => {
    const {fixture, peers} = setup(true, 1);
    peers.set([{...makePeer(0), screenSharing: true, remoteStream: {getVideoTracks: () => [{}]} as unknown as MediaStream}]);
    await fixture.whenStable();
    const video: HTMLVideoElement = fixture.nativeElement.querySelector('video');
    expect(video.muted).toBe(true);
  });

  it('renders the HTML in the peer tile immediately and keeps it mounted when focused or fullscreen', async () => {
    const {fixture, peers} = setup(true, 1);
    const activity = {page: {title: 'Music player', html: '<h1>Music</h1>'}, onEvent: () => () => {}} as unknown as CallActivity;
    peers.set([{...makePeer(0), activity, screenSharing: true,
      remoteStream: {getVideoTracks: () => [{}]} as unknown as MediaStream}]);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const layout = fixture.componentInstance.tileLayout()!;
    expect(layout.map(tile => [tile.key, tile.column, tile.row])).toEqual([
      ['local', 1, 1], ['profile_0:device_0', 2, 1],
    ]);
    const tile = root.querySelector('.call-tile--activity') as HTMLElement;
    const frame = tile.querySelector('iframe');
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame?.getAttribute('srcdoc')).toBeNull();
    expect(frame?.getAttribute('src')).toBe('/call-activity/index.html');
    expect(tile.querySelector('video')).toBeNull();
    expect(root.textContent).not.toContain('Open activity');
    expect(root.textContent).not.toContain('Close activity');
    expect(root.querySelector('.activity-panel')).toBeNull();
    expect(root.querySelector('.call-controls')).toBeNull();
    expect(fixture.componentInstance.controls()).toBeDefined();
    (tile.querySelector('[aria-label="Focus Member"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(root.querySelectorAll('.call-tile')).toHaveLength(1);
    expect(root.querySelector('iframe')).toBe(frame);
    fixture.componentRef.setInput('active', false); await fixture.whenStable();
    expect(root.querySelector('iframe')).toBeNull();
    const popout = TestBed.createComponent(CallPopout);
    // TestBed removes previous fixture roots; both views stay connected in the app.
    document.body.append(root);
    await popout.whenStable();
    expect(popout.nativeElement.querySelector('call-activity-panel iframe')).toBe(frame);
    expect(popout.nativeElement.querySelector('.call-popout-preview video')).toBeNull();
    expect(popout.nativeElement.querySelector('.call-popout-return')).toBeNull();
    expect(popout.nativeElement.querySelector('button.call-popout-channel')).not.toBeNull();
    popout.destroy();
    fixture.componentRef.setInput('active', true); await fixture.whenStable();
    const restoredFrame = root.querySelector('iframe');
    expect(restoredFrame).toBe(frame);
    tile.requestFullscreen = vi.fn(async () => {});
    (tile.querySelector('[aria-label="View participant fullscreen"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(tile.requestFullscreen).toHaveBeenCalledOnce();
    expect(root.querySelector('iframe')).toBe(restoredFrame);
    peers.set([]); await fixture.whenStable();
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('shows the native activity identity beside the peer name and updates when it clears', async () => {
    const {fixture, peers, update} = setup(true, 1);
    peers.set([{...makePeer(0), screenSharing: true}]);
    await fixture.whenStable();
    const activity = {name: 'Pulchra Radio', icon: 'data:image/png;base64,aGVsbG8='};
    const state: CallActiveState = {callID: 'call_test', channelID: 'channel_test', generation: '1',
      startedBy: makePeer(0).participant, participants: [makePeer(0).participant],
      participantStates: [{participant: makePeer(0).participant, microphoneEnabled: true,
        cameraEnabled: false, screenSharing: false, activity}]};
    update(state);
    await fixture.whenStable();
    const nameplate: HTMLElement = fixture.nativeElement.querySelector('.call-tile:not(.call-tile--local) .call-nameplate');
    expect(nameplate.querySelector('img')?.getAttribute('alt')).toBe(activity.name);
    expect(nameplate.querySelector('img')?.getAttribute('src')).toBe(activity.icon);
    expect(nameplate.querySelector('[aria-label="Sharing screen"]')).toBeNull();
    update({...state, participantStates: state.participantStates!.map(row => ({...row, activity: null}))});
    await fixture.whenStable();
    expect(nameplate.querySelector('img')).toBeNull();
    expect(nameplate.querySelector('[aria-label="Sharing screen"]')).not.toBeNull();
  });

  it('fills the grid for an audio-only participant and exposes controls for the header', async () => {
    const {fixture} = setup();
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('.call-tile')).toHaveLength(1);
    expect(fixture.componentInstance.tileLayout()[0]).toMatchObject({column: 1, row: 1});
    expect(root.querySelector('.call-tile--compact')).toBeNull();
    expect(root.querySelector('.call-self-label')).toBeNull();
    expect(root.querySelector('.call-controls')).toBeNull();
    expect(fixture.componentInstance.controls()).toBeDefined();
    expect(root.textContent).not.toContain('Channel call');
    expect(root.textContent).not.toContain('Waiting for participants');
    expect(root.querySelector('[aria-label="End call for everyone"]')).toBeNull();
    expect(fixture.debugElement.queryAll(By.directive(HlmTooltip)).length).toBeGreaterThan(1);
  });

  it('pages at twelve tiles and clamps the page after participants leave', async () => {
    const {fixture, peers} = setup(true, 24);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('.call-tile')).toHaveLength(12);
    expect(fixture.componentInstance.pageCount()).toBe(3);
    fixture.componentInstance.changePage(2);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('.call-tile')).toHaveLength(1);
    peers.set([makePeer(0)]);
    await fixture.whenStable();
    expect(fixture.componentInstance.currentPage()).toBe(0);
    expect(fixture.nativeElement.querySelectorAll('.call-tile')).toHaveLength(2);
  });

  it('splits two people left/right and three into a stacked left column and full right column', async () => {
    const {fixture, peers} = setup(true, 1);
    await fixture.whenStable();
    expect(fixture.componentInstance.tileLayout().map(tile => [tile.column, tile.row])).toEqual([[1, 1], [2, 1]]);
    peers.set([makePeer(0), makePeer(1)]);
    await fixture.whenStable();
    expect(fixture.componentInstance.tileLayout().map(tile => [tile.column, tile.row])).toEqual([[1, 1], [2, 1], [1, 2]]);
    expect(callGrid(12)).toEqual({columns: 4, rows: 3});
  });

  it('shows avatar tiles with one overlaid join button and media status, and detaches when hidden', async () => {
    const {fixture, calls, update, unsubscribe} = setup(false);
    await fixture.whenStable();
    expect(calls.startCall).not.toHaveBeenCalled();
    update({callID: 'call_test', channelID: 'channel_test', generation: '1', startedBy: makePeer(1).participant,
      participants: [makePeer(1).participant], startedAtUnixMs: Date.now() - 65_000,
      participantStates: [{participant: makePeer(1).participant, microphoneEnabled: false, cameraEnabled: true, screenSharing: true}]});
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('button')).toHaveLength(1);
    expect(root.querySelector('.call-join')?.textContent).toContain('Join call');
    expect(root.querySelectorAll('.call-lobby .call-tile')).toHaveLength(1);
    expect(root.querySelector('[aria-label="Microphone off"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Camera on"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Sharing screen"]')).not.toBeNull();
    await fixture.componentInstance.join();
    expect(calls.joinCall).toHaveBeenCalledWith('channel_test', false);
    expect(calls.startCall).not.toHaveBeenCalled();
    fixture.componentRef.setInput('active', false);
    await fixture.whenStable();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('replaces the lobby with a permission notice when roster access is denied', async () => {
    const {fixture, calls} = setup(false);
    vi.spyOn(TestBed.inject(MessageBoardService), 'hasChannelPermission').mockReturnValue(false);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[role="status"]')?.textContent).toContain("You don't have permission to view the call roster in this channel.");
    expect(root.querySelector('.call-lobby')).toBeNull();
    expect(root.querySelector('.call-join')).toBeNull();
    expect(root.textContent).not.toContain('No one is here yet');
    await fixture.componentInstance.join();
    expect(calls.startCall).not.toHaveBeenCalled();
    expect(calls.joinCall).not.toHaveBeenCalled();
  });

  it('shows the roster without joining controls for a roster-only observer', async () => {
    const {fixture, calls, update} = setup(false);
    vi.spyOn(TestBed.inject(MessageBoardService), 'hasChannelPermission').mockImplementation((_id, bit) => bit === 1 || bit === 16384);
    await fixture.whenStable();
    update({callID: 'call', channelID: 'channel_test', generation: '1',
      startedBy: makePeer(0).participant, participants: [makePeer(0).participant]});
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('.call-lobby .call-tile').length).toBe(1);
    expect(root.querySelector('.call-join')).toBeNull();
    expect(root.textContent).toContain("don't have permission to join");
    await fixture.componentInstance.join();
    expect(calls.startCall).not.toHaveBeenCalled();
    expect(calls.joinCall).not.toHaveBeenCalled();
  });

  it('uses the same join button to start an empty call and never enables the camera implicitly', async () => {
    const {fixture, calls, update} = setup(false);
    await fixture.whenStable();
    update(null);
    await fixture.whenStable();
    await fixture.componentInstance.join();
    expect(calls.startCall).toHaveBeenCalledWith('channel_test', false);
    expect(calls.joinCall).not.toHaveBeenCalled();
  });

  it('renders moderation actions only for authorized members', async () => {
    const {fixture, calls} = setup(true, 1);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('[aria-label="Manage Member"]').click();
    await fixture.whenStable();
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain('Remove from call');
    calls.canModerate.set(true);
    await fixture.whenStable();
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('Remove from call');
  });

  it('keeps every remote audio sink mounted when the popout is hidden', async () => {
    const {fixture, peers} = setup(true, 13);
    const streams = peers().map((peer, index) => ({...peer, remoteStream: {getVideoTracks: () => []} as unknown as MediaStream}));
    peers.set(streams);
    const popout = TestBed.createComponent(CallPopout);
    popout.componentRef.setInput('activeChannelID', 'channel_test');
    popout.componentRef.setInput('activeChannelTab', 'vc');
    await popout.whenStable();
    await fixture.whenStable();
    const sinks = [...popout.nativeElement.querySelectorAll('.call-peer-audio')];
    expect(sinks).toHaveLength(13);
    expect(popout.nativeElement.querySelector('.call-popout')).toBeNull();
    fixture.componentInstance.changePage(1);
    await fixture.whenStable();
    expect([...popout.nativeElement.querySelectorAll('.call-peer-audio')]).toEqual(sinks);
  });
});
