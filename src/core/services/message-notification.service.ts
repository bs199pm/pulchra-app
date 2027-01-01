import {activateNotification,notificationArtwork,notificationDestination,updateNotificationPresence} from '../runtime/client.mjs';
import {DOCUMENT} from '@angular/common';
import {DestroyRef, effect, inject, Injectable, InjectionToken, Injector} from '@angular/core';
import {ChannelNotificationPreferencesService} from './channel-notification-preferences.service';
import {Router} from '@angular/router';
import {AppNotificationService, type AppNotificationId} from './app-notification.service';
import {MessageBoardService} from './message-board.service';
import {MediaService} from './media.service';
import {ChannelService} from './channel.service';
import {LoginService} from './login.service';
import {listenStandardLibrary} from './standard-library-events';
import {listenWindowFocus} from './window-focus';
import {reportError} from './report-error';
import {playUiSound} from '../runtime/ui-sounds.mjs';
import {MessageNotificationToast, type MessageNotificationToastData} from '@shared/components/message-notification-toast/message-notification-toast.component';

export const NOTIFICATION_RUNTIME=new InjectionToken('NOTIFICATION_RUNTIME',{providedIn:'root',factory:()=>({activateNotification,updateNotificationPresence})});
export const APP_NOTIFICATION_LISTEN = new InjectionToken('APP_NOTIFICATION_LISTEN', {
  providedIn: 'root', factory: () => listenStandardLibrary,
});
interface NotificationSession {clientID: string; generation: string; authenticated: boolean;}
interface IncomingNotification {id: string; generation: string; data: MessageNotificationToastData;}
interface NotificationTarget {direct: boolean; channelID: string; messageID: string;}

/** Presents bridge-owned incoming notifications and reports which conversation is being viewed. */
@Injectable({providedIn: 'root'})
export class MessageNotificationService {
  private readonly appNotifications = inject(AppNotificationService);
  private readonly boards = inject(MessageBoardService);
  private readonly channels = inject(ChannelService);
  private readonly login = inject(LoginService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly runtime=inject(NOTIFICATION_RUNTIME);
  private readonly listen = inject(APP_NOTIFICATION_LISTEN);
  private readonly destroy = inject(DestroyRef);
  private session?: NotificationSession;
  private activeToast?: AppNotificationId;
  private activeNotificationID?: string;
  private readonly injector = inject(Injector);
  private focused = this.document.hasFocus();
  private started = false;
  private disposed = false;
  private pendingPresence?: object;
  private sendingPresence = false;

  constructor() {
    effect(() => {
      if (!this.login.authenticated()) this.dismiss();
      this.boards.selectedChannel(); this.channels.selectedChannel();
      this.reportPresence();
    });
    this.destroy.onDestroy(() => {this.disposed = true; this.dismiss();});
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const subscribe = <T>(name: string, receive: (payload: T) => void) => {
      void this.listen<T>(name, event => receive(event.payload)).then(stop => {
        if (this.disposed) stop(); else this.destroy.onDestroy(stop);
      });
    };
    subscribe<NotificationSession>('pulchra-notification-session', session => {
      if (session.generation !== this.session?.generation || !session.authenticated) this.dismiss();
      this.session = session; this.reportPresence();
    });
    subscribe<IncomingNotification>('pulchra-app-notification', notification => {
      if (!this.login.authenticated() || !this.session?.authenticated || notification.generation !== this.session.generation) return;
      this.dismiss();
      const id = this.appNotifications.sendAppNotification({message: notification.data.preview,
        inApp: {position: 'top-center', duration: 5000, custom: {component: MessageNotificationToast,
          inputs: {data: {...notification.data, notificationID: notification.id}, onDismiss: () => this.appNotifications.dismissAppNotification(id), onActivate: () => {
            this.appNotifications.dismissAppNotification(id);
            if (notification.generation === this.session?.generation) void this.activateNotification(notification.id);
          }},
        }},
      });
      this.activeToast = id;
      this.activeNotificationID = notification.id;
      playUiSound('notification');
    });
    subscribe('pulchra-notification-reset', () => this.dismiss());
    subscribe<string[]>('pulchra-notification-muted', ids => {
      if (this.activeNotificationID && ids.includes(this.activeNotificationID)) this.dismiss();
      void this.injector.get(ChannelNotificationPreferencesService).refresh();
    });
    subscribe('pulchra-native-disconnected', () => {this.session = undefined; this.pendingPresence = undefined; this.dismiss();});
    const target = this.document.defaultView;
    if (target) this.destroy.onDestroy(listenWindowFocus(target, target.pulchraDesktop?.window ?? null, focused => {
      this.focused = focused; this.reportPresence();
    }));
    const desktop=target?.pulchraDesktop?.notifications;
    if(desktop)this.destroy.onDestroy(desktop.onRequest(async(method,request)=>{
      if(!this.login.authenticated()||!this.session?.authenticated)return null;
      if(method==='artwork')return notificationArtwork(request.id);
      if(method!=='mute')return null;
      const destination=notificationDestination(request.id);
      if(!destination||typeof request.duration!=='number')return false;
      const prefs=this.injector.get(ChannelNotificationPreferencesService);
      if(!await prefs.load()||notificationDestination(request.id)!==destination)return false;
      return request.scope==='community'&&destination.community?prefs.setCommunityMute(destination.community,request.duration):
        request.scope==='channel'?prefs.setMute(destination.channelID,request.duration):false;
    }));
    const navigation = this.router.events.subscribe(() => this.reportPresence());
    this.destroy.onDestroy(() => navigation.unsubscribe());
  }

  async activateNotification(id: string): Promise<void> {
    if (!this.login.authenticated() || !/^[0-9a-f-]{36}$/.test(id)) return;
    const session = this.session?.generation;
    const account = this.login.account();
    try {
      const target = await this.runtime.activateNotification(id) as NotificationTarget | null;
      if (!target || !this.login.authenticated() || account !== this.login.account()
          || session !== undefined && session !== this.session?.generation) return;
      await this.router.navigate([target.direct ? '/a/dm' : '/message-boards'], {queryParams: {
        selectedChannelID: target.channelID, selectedMessageID: target.messageID, channelTab: 'messages',
      }});
    } catch (error) {reportError(error, 'notification_activate');}
  }

  private dismiss(): void {
    if (this.activeToast !== undefined) this.appNotifications.dismissAppNotification(this.activeToast);
    this.activeToast = undefined;
    this.activeNotificationID = undefined;
  }

  private reportPresence(): void {
    // Track this even if the session callback has not arrived yet. Releasing
    // the login hold must report presence without another navigation.
    const opening = this.boards.prototype?.boardOpening?.();
    if (!this.started || !this.session?.authenticated || !this.login.authenticated() || this.disposed) {
      this.pendingPresence = undefined;
      return;
    }
    const route = this.router.url.split(/[?#]/u)[0];
    // Router navigation reports the landing view after authentication.
    // Avoid scanning every channel for notifications while login is still open.
    if (route === '/login' || opening) return;
    const direct = route === '/a/dm';
    const channelID = direct ? this.channels.selectedChannel()?.channelID
      : (/^\/a\/c\/[^/]+$/u.test(route) || ['/message-boards', '/a/home', '/content'].includes(route)) ? this.boards.selectedChannel()?.channelID : null;
    this.pendingPresence = {clientID: this.session.clientID, generation: this.session.generation,
      focused: this.focused && !this.document.hidden && this.login.authenticated(), direct, channelID: channelID ?? null,
      loadNotificationImage:(id:string)=>this.loadNotificationImage(id),
      isCurrent:()=>!this.disposed && this.login.authenticated() && route===this.router.url.split(/[?#]/u)[0] && (!channelID || channelID===(direct?this.channels.selectedChannel()?.channelID:this.boards.selectedChannel()?.channelID))};
    if (!this.sendingPresence) void this.sendPresence();
  }

  private async loadNotificationImage(id:string):Promise<string|undefined> {
    const asset=await this.injector.get(MediaService).APILoadMediaAssetByID(id);
    if(!asset.mimeType.startsWith('image/'))return;
    const image=this.document.createElement('img');
    image.src=asset.url;
    await image.decode();
    const scale=Math.min(1,96/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=this.document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d');
    if(!context)return;
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/png');
  }

  private async sendPresence(): Promise<void> {
    this.sendingPresence = true;
    try {
      while (this.pendingPresence && !this.disposed) {
        const presence = this.pendingPresence; this.pendingPresence = undefined;
        if (!this.session?.authenticated || !this.login.authenticated()) continue;
        try {await this.runtime.updateNotificationPresence(presence);}
        catch(error){if(this.session?.authenticated && this.login.authenticated() && (error as {name?:string}).name!=='AbortError')reportError(error,'notification_delivery');}
      }
    } finally {this.sendingPresence = false;}
  }

}
