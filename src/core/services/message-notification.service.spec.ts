import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {Subject} from 'rxjs';
import {AppNotificationService} from './app-notification.service';
import {MessageNotificationService, APP_NOTIFICATION_LISTEN, NOTIFICATION_RUNTIME} from './message-notification.service';
import {MessageBoardService} from './message-board.service';
import {ChannelService} from './channel.service';
import {LoginService} from './login.service';
import {ChannelNotificationPreferencesService} from './channel-notification-preferences.service';

describe('incoming notification presentation', () => {
  const activateNotification=vi.fn(), updateNotificationPresence=vi.fn();
  const id = '11111111-1111-4111-8111-111111111111';
  let receive: Map<string, (event: {payload: unknown}) => void>;
  let authenticated: ReturnType<typeof signal<boolean>>;
  let opening: ReturnType<typeof signal<boolean>>;
  let notifications: {sendAppNotification: ReturnType<typeof vi.fn>; dismissAppNotification: ReturnType<typeof vi.fn>};
  let router: {url: string; events: Subject<unknown>; navigate: ReturnType<typeof vi.fn>};
  let service: MessageNotificationService;
  const refreshPreferences = vi.fn().mockResolvedValue(true);
  const emit = (name: string, payload: unknown) => receive.get(name)!({payload});
  const session = (generation = 'one') => emit('pulchra-notification-session', {clientID: id, generation, authenticated: true});
  const incoming = (generation = 'one') => emit('pulchra-app-notification', {id, generation, data: {displayName: 'Bob', preview: 'Hello', channelName: 'General', direct: false, anonymous: false}});
  beforeEach(() => {
    receive = new Map(); authenticated = signal(true);
    opening = signal(false);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    refreshPreferences.mockClear();
    notifications = {sendAppNotification: vi.fn().mockReturnValue('toast'), dismissAppNotification: vi.fn()};
    router = {url: '/profile', events: new Subject(), navigate: vi.fn().mockResolvedValue(true)};
    vi.mocked(updateNotificationPresence).mockReset().mockResolvedValue(undefined);
    vi.mocked(activateNotification).mockReset().mockResolvedValue({direct:false,channelID:'channel',messageID:'message'});
    TestBed.configureTestingModule({providers: [
      {provide: AppNotificationService, useValue: notifications}, {provide: Router, useValue: router},
      {provide: MessageBoardService, useValue: {selectedChannel: signal(null),prototype:{boardOpening:opening}}},
      {provide: ChannelService, useValue: {selectedChannel: signal(null)}},
      {provide: LoginService, useValue: {authenticated,account:signal('Alice')}},
      {provide: ChannelNotificationPreferencesService, useValue: {refresh:refreshPreferences}},
      {provide: NOTIFICATION_RUNTIME,useValue:{activateNotification,updateNotificationPresence}},
      {provide: APP_NOTIFICATION_LISTEN, useValue: async (name: string, callback: (event: {payload: unknown}) => void) => {receive.set(name, callback); return () => receive.delete(name);}},
    ]});
    service = TestBed.inject(MessageNotificationService); service.start(); service.start(); TestBed.tick(); session();
  });
  afterEach(() => {vi.restoreAllMocks();TestBed.resetTestingModule(); vi.unstubAllGlobals();});
  it('uses the central app service and navigates through the authorized click target', async () => {
    incoming();
    expect(notifications.sendAppNotification).toHaveBeenCalledOnce();
    expect(notifications.sendAppNotification.mock.calls[0][0].message).toBe('Hello');
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
    await service.activateNotification(id);
    expect(router.navigate).toHaveBeenCalledWith(['/message-boards'], {queryParams: {selectedChannelID: 'channel', selectedMessageID: 'message', channelTab: 'messages'}});
  });
  it('dismisses replaced toasts and rejects stale events and actions after account replacement', async () => {
    incoming(); const activate = notifications.sendAppNotification.mock.calls[0][0].inApp.custom.inputs.onActivate;
    session('two'); incoming(); activate();
    expect(notifications.dismissAppNotification).toHaveBeenCalledWith('toast');
    expect(notifications.sendAppNotification).toHaveBeenCalledOnce();
    expect(router.navigate).not.toHaveBeenCalled();
  });
  it('does not present while locked and clears the active toast on disconnect', () => {
    incoming(); emit('pulchra-native-disconnected', null); incoming();
    expect(notifications.sendAppNotification).toHaveBeenCalledOnce();
    session(); authenticated.set(false); TestBed.tick(); incoming();
    expect(notifications.sendAppNotification).toHaveBeenCalledOnce();
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  });
  it('does not report presence for a signed-out session, and resumes after authentication', async () => {
    await Promise.resolve();
    authenticated.set(false); TestBed.tick();
    vi.mocked(updateNotificationPresence).mockClear();
    emit('pulchra-notification-session', {clientID:id,generation:'locked',authenticated:false});
    router.events.next({});
    expect(updateNotificationPresence).not.toHaveBeenCalled();
    authenticated.set(true); TestBed.tick();
    expect(updateNotificationPresence).not.toHaveBeenCalled();
    session('unlocked');
    expect(updateNotificationPresence).toHaveBeenCalledOnce();
  });
  it('starts notification discovery after the opening board without another navigation',async()=>{
    await Promise.resolve();
    updateNotificationPresence.mockClear();
    opening.set(true); TestBed.tick();
    router.url='/a/c/community';
    router.events.next({});
    session('new');
    expect(updateNotificationPresence).not.toHaveBeenCalled();
    opening.set(false); TestBed.tick();
    expect(updateNotificationPresence).toHaveBeenCalledOnce();
  });
  it('drops queued presence when the session disconnects', async () => {
    await Promise.resolve();
    let resolve!: () => void;
    vi.mocked(updateNotificationPresence).mockImplementationOnce(() => new Promise<void>(done => {resolve=done;}));
    vi.mocked(updateNotificationPresence).mockClear();
    router.events.next({});
    router.events.next({});
    emit('pulchra-native-disconnected', null);
    resolve();
    await Promise.resolve(); await Promise.resolve();
    expect(updateNotificationPresence).toHaveBeenCalledOnce();
  });
  it('does not navigate to an expired or revoked target', async () => {
    vi.mocked(activateNotification).mockResolvedValue(null);
    await service.activateNotification(id);
    expect(router.navigate).not.toHaveBeenCalled();
  });
  it('refreshes account mute settings and dismisses only a matching visible toast', () => {
    incoming(); notifications.dismissAppNotification.mockClear();
    emit('pulchra-notification-muted', ['different']);
    expect(notifications.dismissAppNotification).not.toHaveBeenCalled();
    emit('pulchra-notification-muted', [id]);
    expect(notifications.dismissAppNotification).toHaveBeenCalledWith('toast');
    expect(refreshPreferences).toHaveBeenCalledTimes(2);
  });
  it('resolves a cold-launch notification before the first event-stream session arrives', async () => {
    emit('pulchra-native-disconnected', null);
    await service.activateNotification(id);
    expect(router.navigate).toHaveBeenCalledOnce();
  });
  it('rejects a click response if the account changes while it is in flight', async () => {
    let resolve!: (value: Response) => void;
    const response = new Promise<Response>(done => {resolve = done;});
    vi.mocked(activateNotification).mockReturnValue(response);
    const activation = service.activateNotification(id);
    session('two');
    resolve(new Response(JSON.stringify({target:{direct:true,channelID:'dm',messageID:'message'}})));
    await activation;
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
