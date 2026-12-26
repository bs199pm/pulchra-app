import {updateCommunityPresence} from '../runtime/client.mjs';
import {LoginService} from './login.service';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {reportError} from '@core/services/report-error';
import {DOCUMENT} from '@angular/common';
import {computed, DestroyRef, effect, inject, Injectable, InjectionToken, Injector, signal} from '@angular/core';
import {CallRuntimeService} from './call-runtime.service';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {PresenceVisibilityService} from './presence-visibility.service';
import {listenStandardLibrary} from './standard-library-events';

export const PUBLISH_PRESENCE=new InjectionToken('PUBLISH_PRESENCE',{providedIn:'root',factory:()=>updateCommunityPresence});
const AWAY_AFTER_MS = 5 * 60 * 1_000;
export const COMMUNITY_PRESENCE_LISTEN = new InjectionToken('COMMUNITY_PRESENCE_LISTEN', {providedIn:'root',factory:()=>listenStandardLibrary});

/** Account-wide activity tracking, independent of the currently displayed page. */
@Injectable({providedIn: 'root'})
export class CommunityPresenceService {
  private readonly document = inject(DOCUMENT);
  private readonly calls = inject(CallRuntimeService);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly injector = inject(Injector);
  // LoginService uses the board's account identity; resolve after construction,
  // when activity is evaluated, to avoid the board -> presence -> login cycle.
  private get login(): LoginService { return this.injector.get(LoginService); }
  private readonly visibility = inject(PresenceVisibilityService);
  private readonly publish=inject(PUBLISH_PRESENCE);
  private readonly listen = inject(COMMUNITY_PRESENCE_LISTEN);
  private readonly away = signal(true);
  private readonly activity = signal<number | null>(null);
  private readonly client = signal<{clientID:string;generation:string;authenticated:boolean}|null>(null,
    {equal:(a,b)=>a?.clientID===b?.clientID && a?.generation===b?.generation && a?.authenticated===b?.authenticated});
  private readonly channelView = signal<{channelID: string; scope: string | null} | null>(null);
  // Community navigation conceals the view without withdrawing account presence.
  private readonly accountActive = computed(() => this.login.authenticated()
    || this.ui.changingCommunity() && this.client()?.authenticated === true);

  viewChannel(channelID: string): () => void {
    const view = {channelID, scope: this.scope()};
    this.channelView.set(view);
    return () => { if (this.channelView() === view) this.channelView.set(null); };
  }

  private lastActivityAt: number | null = null;
  private activityIdentity: string | null = null;
  private readonly renewal=signal(0);
  private publication = Promise.resolve();
  private readonly scope = computed(() => {
    const profile = this.prototype.profile();
    return profile?.state === 'ready' && profile.network_id
      ? `${profile.identity_id}:${profile.network_id}` : null;
  });
  readonly localStatus = computed(() => {
    if (this.visibility.visible() === null) return null;
    if (!this.accountActive()) return 'offline';
    if (this.visibility.visible() === false) return 'offline';
    return this.calls.inCall() ? 'busy' : this.away() ? 'away' : 'online';
  });

  constructor() {
    const destroy = inject(DestroyRef);
    let disposed = false;
    destroy.onDestroy(()=>{disposed=true;});
    void this.listen<{clientID:string;generation:string;authenticated:boolean}>('pulchra-notification-session',event=>this.client.set(event.payload))
      .then(stop=>{if(disposed)stop();else destroy.onDestroy(stop);});
    void this.listen('pulchra-native-disconnected',()=>this.client.set(null))
      .then(stop=>{if(disposed)stop();else destroy.onDestroy(stop);});
    const checkActivity = () => {
      this.away.set(this.document.hidden || !this.document.hasFocus() || this.lastActivityAt === null
        || Date.now() - this.lastActivityAt >= AWAY_AFTER_MS);
      this.activity.set(this.lastActivityAt);
    };
    const recordActivity = () => {
      if (this.document.hidden || !this.document.hasFocus() || !this.accountActive()) return;
      this.activityIdentity = this.prototype.profile()?.identity_id ?? null;
      this.lastActivityAt = Date.now();
      // Publish immediately on resuming, then coalesce ongoing interactions to five seconds.
      if (this.away()) checkActivity();
    };
    const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    for (const event of activityEvents) this.document.addEventListener(event, recordActivity, {passive: true, capture: true});
    this.document.addEventListener('visibilitychange', checkActivity);
    this.document.defaultView?.addEventListener('blur', checkActivity);
    this.document.defaultView?.addEventListener('focus', checkActivity);
    const timer = setInterval(checkActivity, 5_000);
    destroy.onDestroy(() => {
      clearInterval(timer);
      for (const event of activityEvents) this.document.removeEventListener(event, recordActivity, true);
      this.document.removeEventListener('visibilitychange', checkActivity);
      this.document.defaultView?.removeEventListener('blur', checkActivity);
      this.document.defaultView?.removeEventListener('focus', checkActivity);
    });
    let retryDelay = 1_000;
    effect(onCleanup => {
      const scope = this.scope(); // Republish when switching communities.
      const client = this.client();
      const communityID = scope ? this.prototype.activeCommunity()?.community_id ?? null : null;
      const audience = this.prototype.communities().filter(row=>row.admission_state==='active').map(row=>row.community_id).sort().join(',');
      const view = this.channelView();
      const presence = this.localStatus();
      if(presence && presence!=='offline')this.renewal();
      const activity = this.accountActive() ? this.activity() : this.lastActivityAt;
      const lastActiveAt = this.activityIdentity === this.prototype.profile()?.identity_id ? activity : null;
      if (presence === null || !client?.authenticated || presence === 'offline') retryDelay = 1_000;
      if (presence === null || !client?.authenticated) return;
      const channel = presence !== 'offline' && view?.scope === scope ? view.channelID : null;
      let cancelled = false;
      let expiry:ReturnType<typeof setTimeout>|undefined;
      const renew = () => this.renewal.update(n => n + 1);
      onCleanup(() => {
        cancelled = true;
        clearTimeout(expiry);
        this.document.defaultView?.removeEventListener('online', renew);
      });
      // Serialize transitions so a late Busy update cannot overwrite the status after leaving.
      this.publication = this.publication.then(async () => {
        if (cancelled) return;
        const until=await this.publish({...client,communityID,audience,presence,channelID:channel,lastActiveAt});
        if (cancelled) return;
        retryDelay = 1_000;
        if(until!==undefined && Number.isFinite(until) && presence!=='offline')
          expiry=setTimeout(renew,Math.max(1,until-Date.now()));
      }).catch((caughtError) => {
        if(cancelled)return;
        reportError(caughtError,'community-presence.publish');
        if (presence === 'offline') return;
        const transient = caughtError?.code === 'transport' || caughtError?.code === 'unavailable'
          || [502, 503, 504].includes(caughtError?.status);
        expiry = setTimeout(renew, transient ? retryDelay : 30_000);
        if (transient) {
          retryDelay = Math.min(30_000, retryDelay * 2);
          this.document.defaultView?.addEventListener('online', renew, {once:true});
        }
      });
    });
  }
}
