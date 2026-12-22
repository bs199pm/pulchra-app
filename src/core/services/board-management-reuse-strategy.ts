import {ApiService} from './api.service';
import {UserService} from './user.service';
import {DestroyRef, effect, inject, Injectable, Injector, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ActivatedRouteSnapshot, BaseRouteReuseStrategy, DetachedRouteHandle, destroyDetachedRouteHandle, Router} from '@angular/router';
import {MessageBoardService} from './message-board.service';
import {CommunityAccessEvents} from './community-access-events';
import {accountTransition} from './standard-library-bridge';

const PROFILE = 'a/u/:userID';
const SETTINGS = 'a/u/:username/settings';

/** A board can stay detached while its profile visitor opens their own settings. */
@Injectable()
export class BoardManagementReuseStrategy extends BaseRouteReuseStrategy {
  // Resolve the router and boards after router construction to avoid a DI cycle.
  private readonly injector = inject(Injector);
  private retained: {handle: DetachedRouteHandle; session: string} | null = null;

  private readonly editing = signal<{
    handle: DetachedRouteHandle;
    username: string;
    session: string;
  } | null>(null);

  constructor() {
    super();
    effect(() => {
      const session = this.session();
      if (this.retained && this.retained.session !== session) this.discard();
    });
    inject(CommunityAccessEvents).changes.pipe(takeUntilDestroyed()).subscribe(() => this.discard());
    effect(() => {
      const view = this.editing();
      if (view && view.session !== this.profileSession(view.username)) this.discardProfile();
    });
    inject(DestroyRef).onDestroy(() => {
      this.discardProfile();
      this.discard();
    });
  }

  private session(): string | null {
    const boards = this.injector.get(MessageBoardService);
    const profile = boards.prototype.profile();
    const community = boards.prototype.activeCommunity()?.community_id;
    const channel = boards.selectedChannel();
    if (boards.ui.view.lock().phase !== 'unlocked' || !profile || !community || channel?.internal) return null;
    return JSON.stringify([accountTransition, profile.identity_id, profile.device_id, profile.network_id, community, channel?.channelID]);
  }

  override shouldDetach(route: ActivatedRouteSnapshot): boolean {
    const target = this.injector.get(Router).currentNavigation()?.finalUrl?.root.children['primary']?.segments;
    if (route.routeConfig?.path === PROFILE) {
      const username = route.paramMap.get('userID');
      return !!username && route.queryParamMap.get('tab') !== 'chat'
        && target?.length === 4 && target[0].path === 'a' && target[1].path === 'u'
        && target[2].path === username && target[3].path === 'settings'
        && this.profileSession(username) !== null;
    }
    if (route.routeConfig?.path !== 'a/c/:communityId' || !this.session()) return false;
    const community = this.injector.get(MessageBoardService).prototype.activeCommunity()?.community_id;
    return target?.[0]?.path === 'profile'
      || target?.[0]?.path === 'a' && target[1]?.path === 'u'
      || target?.[0]?.path === 'a' && target[1]?.path === 'c'
        && target[2]?.path === community && target[3]?.path === 'community-management';
  }

  override store(route: ActivatedRouteSnapshot, handle: DetachedRouteHandle | null): void {
    if (route.routeConfig?.path === PROFILE) {
      if (!handle) {
        this.editing.set(null);
        return;
      }
      this.discardProfile();
      const username = route.paramMap.get('userID')!;
      const session = this.profileSession(username);
      if (session) this.editing.set({handle, username, session});
      else destroyDetachedRouteHandle(handle);
      return;
    }
    // Angular passes null when it takes ownership of the view on reattachment.
    if (!handle) { this.retained = null; return; }
    this.discard();
    const session = this.session();
    if (session) this.retained = {handle, session};
    else destroyDetachedRouteHandle(handle);
  }

  override shouldAttach(route: ActivatedRouteSnapshot): boolean {
    if (route.routeConfig?.path === PROFILE) {
      const view = this.editing();
      return !!view && route.paramMap.get('userID') === view.username && view.session === this.profileSession(view.username);
    }
    if (this.retained && this.retained.session !== this.session()) this.discard();
    return route.routeConfig?.path === 'a/c/:communityId' && route.paramMap.get('communityId') === this.injector.get(MessageBoardService).prototype.activeCommunity()?.community_id && this.retained !== null;
  }

  override retrieve(route: ActivatedRouteSnapshot): DetachedRouteHandle | null {
    if (!this.shouldAttach(route)) return null;
    return route.routeConfig?.path === PROFILE ? this.editing()!.handle : this.retained!.handle;
  }

  override shouldReuseRoute(future: ActivatedRouteSnapshot, current: ActivatedRouteSnapshot): boolean {
    const destination = future.root.firstChild;
    const path = destination?.routeConfig?.path;
    const view = this.editing();
    if (view && !(path === SETTINGS && destination?.paramMap.get('username') === view.username)
        && !(path === PROFILE && destination?.paramMap.get('userID') === view.username)) this.discardProfile();
    if (this.retained) {
      const community = this.injector.get(MessageBoardService).prototype.activeCommunity()?.community_id;
      if (path !== 'a/c/:communityId' && path !== 'profile' && path !== 'a/u/:userID' && path !== 'a/u/:username/settings'
        && !(path === 'a/c/:communityId/community-management'
        && destination?.paramMap.get('communityId') === community)) this.discard();
    }
    return super.shouldReuseRoute(future, current);
  }

  private profileSession(username: string): string | null {
    const user = this.injector.get(UserService).myUser();
    if (user?.username !== username) return null;
    return JSON.stringify([this.injector.get(ApiService).sessionToken(), user.userID]);
  }

  private discardProfile(): void {
    const view = this.editing();
    if (!view) return;
    this.editing.set(null);
    destroyDetachedRouteHandle(view.handle);
  }

  private discard(): void {
    const retained = this.retained;
    this.retained = null;
    if (retained) destroyDetachedRouteHandle(retained.handle);
  }
}
