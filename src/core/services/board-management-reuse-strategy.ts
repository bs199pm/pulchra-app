import {DestroyRef, effect, inject, Injectable, Injector} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ActivatedRouteSnapshot, BaseRouteReuseStrategy, DetachedRouteHandle, destroyDetachedRouteHandle, Router} from '@angular/router';
import {MessageBoardService} from './message-board.service';
import {CommunityAccessEvents} from './community-access-events';
import {accountTransition} from './standard-library-bridge';

/** Keep one decoded board view during management and profile visits. */
@Injectable()
export class BoardManagementReuseStrategy extends BaseRouteReuseStrategy {
  // Resolve the router and boards after router construction to avoid a DI cycle.
  private readonly injector = inject(Injector);
  private retained: {handle: DetachedRouteHandle; session: string} | null = null;

  constructor() {
    super();
    effect(() => {
      const session = this.session();
      if (this.retained && this.retained.session !== session) this.discard();
    });
    inject(CommunityAccessEvents).changes.pipe(takeUntilDestroyed()).subscribe(() => this.discard());
    inject(DestroyRef).onDestroy(() => this.discard());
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
    if (route.routeConfig?.path !== 'a/c/:communityId' || !this.session()) return false;
    const target = this.injector.get(Router).currentNavigation()?.finalUrl?.root.children['primary']?.segments;
    const community = this.injector.get(MessageBoardService).prototype.activeCommunity()?.community_id;
    return target?.[0]?.path === 'profile'
      || target?.[0]?.path === 'a' && target[1]?.path === 'u'
      || target?.[0]?.path === 'a' && target[1]?.path === 'c'
        && target[2]?.path === community && target[3]?.path === 'community-management';
  }

  override store(_route: ActivatedRouteSnapshot, handle: DetachedRouteHandle | null): void {
    // Angular passes null when it takes ownership of the view on reattachment.
    if (!handle) { this.retained = null; return; }
    this.discard();
    const session = this.session();
    if (session) this.retained = {handle, session};
    else destroyDetachedRouteHandle(handle);
  }

  override shouldAttach(route: ActivatedRouteSnapshot): boolean {
    if (this.retained && this.retained.session !== this.session()) this.discard();
    return route.routeConfig?.path === 'a/c/:communityId' && route.paramMap.get('communityId') === this.injector.get(MessageBoardService).prototype.activeCommunity()?.community_id && this.retained !== null;
  }

  override retrieve(route: ActivatedRouteSnapshot): DetachedRouteHandle | null {
    return this.shouldAttach(route) ? this.retained!.handle : null;
  }

  override shouldReuseRoute(future: ActivatedRouteSnapshot, current: ActivatedRouteSnapshot): boolean {
    if (this.retained) {
      const destination = future.root.firstChild;
      const path = destination?.routeConfig?.path;
      const community = this.injector.get(MessageBoardService).prototype.activeCommunity()?.community_id;
      if (path !== 'a/c/:communityId' && path !== 'profile' && path !== 'a/u/:userID' && path !== 'a/u/:username/settings'
        && !(path === 'a/c/:communityId/community-management'
        && destination?.paramMap.get('communityId') === community)) this.discard();
    }
    return super.shouldReuseRoute(future, current);
  }

  private discard(): void {
    const retained = this.retained;
    this.retained = null;
    if (retained) destroyDetachedRouteHandle(retained.handle);
  }
}
