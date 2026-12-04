import {accountTransition} from './standard-library-bridge';
import {reportError} from './report-error';
import { Injectable, OnDestroy, computed, inject, signal, effect, untracked } from '@angular/core';
import { Subscription } from 'rxjs';

import { ApiService } from './api.service';
import { LoginService } from './login.service';
import { RealtimeEvent, RealtimeService } from './realtime.service';
import {
  UserService,
  type DisplayNameStyle,
  type UserProfilePicture,
} from './user.service';

import type { EpochSecond } from '../types/datetime.types';
import type { UserID } from '../types/id.types';
import { toUUID } from '../utils/uuid.utils';
import {centralHost} from '@core/runtime/central-host.mjs';



const BLOCK_STATUS_CACHE_TTL_MILLISECONDS = 30 * 60 * 1000;

export interface UserBlockStatus {
  userID: UserID;
  isBlockedByMe: boolean;
  interactionBlocked: boolean;
}

export interface BlockedUserListItem {
  userID: UserID;
  blockedAt?: EpochSecond;
  username?: string;
  displayName?: string;
  profilePicture?: UserProfilePicture;
  displayNameStyle?: DisplayNameStyle;
}

export interface ListBlockedUsersResponse {
  items: BlockedUserListItem[];
  cursor: string | null;
  relationshipUserIDs: UserID[];
}

@Injectable({ providedIn: 'root' })
export class BlockService implements OnDestroy {
  private readonly apiService = inject(ApiService);
  private readonly loginService = inject(LoginService);
  private readonly realtimeService = inject(RealtimeService);
  private readonly userService = inject(UserService);
  private readonly relationshipsSignal = signal<Readonly<Record<string, UserBlockStatus>>>({});
  private readonly blockedUsersSignal = signal<readonly BlockedUserListItem[]>([]);
  private readonly subscriptions = new Subscription();
  private readonly statusValidatedAt = new Map<UserID, number>();
  private readonly statusLoads = new Map<UserID, Promise<UserBlockStatus>>();
  private readonly statusRevisions = new Map<UserID, number>();
  private cacheGeneration = 0;

  readonly blockedUsers = this.blockedUsersSignal.asReadonly();
  readonly blockedUserCount = computed(() => this.blockedUsersSignal().length);

  constructor() {
    this.subscriptions.add(this.apiService.sessionChanged.subscribe(() => this.clear()));
    effect(()=>{
      const user=this.userService.myUser();
      untracked(()=>{
        if(!user){this.clear();return;}
        const transition=accountTransition;
        void this.listBlockedUsers().catch(error=>{if(transition===accountTransition)reportError(error,'block.central-bootstrap');});
      });
    });
    this.subscriptions.add(
      this.realtimeService.onEvent('user.blocked').subscribe(event => {
        this.applyRealtimeRelationship(event);
      })
    );
    this.subscriptions.add(
      this.realtimeService.onEvent('user.unblocked').subscribe(event => {
        this.applyRealtimeRelationship(event);
      })
    );
    this.subscriptions.add(
      this.loginService.authStateChanges.subscribe(authenticated => {
        if (!authenticated && !this.loginService.sessionActive()) this.clear();
      })
    );
  }

  statusFor(userID: string): UserBlockStatus | undefined {
    return this.relationshipsSignal()[toUUID(userID)];
  }

  isBlockedByMe(userID: string | null | undefined): boolean {
    return !!userID && this.statusFor(userID)?.isBlockedByMe === true;
  }

  isInteractionBlocked(userID: string | null | undefined): boolean {
    return !!userID && this.statusFor(userID)?.interactionBlocked === true;
  }

  async getBlockStatus(
    userID: string,
    options: { force?: boolean } = {},
  ): Promise<UserBlockStatus> {
    const normalizedUserID = toUUID(userID);
    const cached = this.statusFor(normalizedUserID);
    const validatedAt = this.statusValidatedAt.get(normalizedUserID) ?? 0;
    if (
      !options.force
      && cached
      && Date.now() - validatedAt < BLOCK_STATUS_CACHE_TTL_MILLISECONDS
    ) {
      return { ...cached };
    }
    const existingLoad = this.statusLoads.get(normalizedUserID);
    if (existingLoad) {
      return existingLoad;
    }
    const cacheGeneration = this.cacheGeneration;
    const statusRevision = this.statusRevisions.get(normalizedUserID) ?? 0;
    const load = this.apiService.get<{ block: unknown }>(
      `/users/${normalizedUserID}/block`
    ).then((payload) => {
      const status = this.toStatus(payload.block);
      if (
        cacheGeneration === this.cacheGeneration
        && statusRevision === (this.statusRevisions.get(normalizedUserID) ?? 0)
      ) {
        this.setStatus(status);
      }
      return { ...status };
    }).finally(() => {
      if (this.statusLoads.get(normalizedUserID) === load) {
        this.statusLoads.delete(normalizedUserID);
      }
    });
    this.statusLoads.set(normalizedUserID, load);
    return load;
  }

  async blockUser(userID: string): Promise<UserBlockStatus> {
    const normalizedUserID = toUUID(userID);
    const payload = await this.apiService.post<{ block: unknown }>(
      `/users/${normalizedUserID}/block`,
      {}
    );
    const status = this.toStatus(payload.block);
    this.setStatus(status);
    return status;
  }

  async unblockUser(userID: string): Promise<UserBlockStatus> {
    const normalizedUserID = toUUID(userID);
    const payload = await this.apiService.delete<{ block: unknown }>(
      `/users/${normalizedUserID}/block`
    );
    const status = this.toStatus(payload.block);
    await this.refreshVisibleUserProfile(status, true);
    this.setStatus(status);
    this.blockedUsersSignal.update(items =>
      items.filter(item => item.userID !== normalizedUserID)
    );
    return status;
  }

  async listBlockedUsers(
    request: { limit?: number; cursor?: string } = {}
  ): Promise<ListBlockedUsersResponse> {
    const generation=this.cacheGeneration,host=centralHost();
    const limit=request.limit??100;
    if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error('Invalid blocked-users page size.');
    const identity=(await host.server.session()).identityId;
    const items:BlockedUserListItem[]=[];
    let cursor=request.cursor??'';
    do{
      const page=await host.social.edges({identityId:identity,kind:'blocks',after:cursor,limit:Math.min(4,limit-items.length)});
      if(page.next===undefined||generation!==this.cacheGeneration)throw new Error('The account session changed.');
      for(const id of page.items){
        if(!/^pid_[a-z2-7]{51}[aq]$/.test(id)||items.some(item=>item.userID===id))throw new Error('Invalid blocked identity.');
        items.push({userID:id as UserID});
      }
      if(page.next!==null&&(page.next===cursor||page.items.length===0))throw new Error('Invalid blocked-users cursor.');
      cursor=page.next??'';
    }while(cursor&&items.length<limit);
    if(generation!==this.cacheGeneration)throw new Error('The account session changed.');
    const response:ListBlockedUsersResponse={items,cursor:cursor||null,relationshipUserIDs:[]};
    this.blockedUsersSignal.update(current => {
      const items = request.cursor ? [...current, ...response.items] : response.items;
      return Array.from(new Map(items.map(item => [item.userID, item])).values());
    });
    response.items.forEach(item => this.setStatus({
      userID: item.userID,
      isBlockedByMe: true,
      interactionBlocked: true
    }));
    response.relationshipUserIDs.forEach(userID => {
      if (!this.isBlockedByMe(userID)) {
        this.setStatus({ userID, isBlockedByMe: false, interactionBlocked: true });
      }
    });
    return response;
  }

  clear(): void {
    this.cacheGeneration += 1;
    this.relationshipsSignal.set({});
    this.blockedUsersSignal.set([]);
    this.statusValidatedAt.clear();
    this.statusLoads.clear();
    this.statusRevisions.clear();
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  private applyRealtimeRelationship(event: RealtimeEvent): void {
    try {
      const status = this.toStatus(event.payload);
      this.setStatus(status);
      if (status.isBlockedByMe && event.type === 'user.blocked') {
        void this.listBlockedUsers().catch((caughtError) => {reportError(caughtError,'block.service.ts:216');return undefined;});
      }
      if (event.type === 'user.unblocked') {
        void this.refreshVisibleUserProfile(status);
      }
    } catch (caughtError) {reportError(caughtError,'block.service.ts:221');
      return;
    }
  }

  private async refreshVisibleUserProfile(
    status: UserBlockStatus,
    force = false
  ): Promise<void> {
    if (
      status.interactionBlocked
      || (!force && this.userService.getUserByID(status.userID))
    ) {
      return;
    }

    await this.userService.getUserProfile(status.userID).catch((caughtError) => {reportError(caughtError,'block.service.ts:237');return undefined;});
  }

  private setStatus(status: UserBlockStatus): void {
    this.statusRevisions.set(
      status.userID,
      (this.statusRevisions.get(status.userID) ?? 0) + 1,
    );
    this.statusValidatedAt.set(status.userID, Date.now());
    this.relationshipsSignal.update(current => ({
      ...current,
      [status.userID]: status
    }));
    if (!status.isBlockedByMe) {
      this.blockedUsersSignal.update(items =>
        items.filter(item => item.userID !== status.userID)
      );
    }
  }

  private toStatus(value: unknown): UserBlockStatus {
    if (!value || typeof value !== 'object') {
      throw new Error('User block API returned an invalid relationship.');
    }
    const status = value as Record<string, unknown>;
    if (typeof status['isBlockedByMe'] !== 'boolean'
      || typeof status['interactionBlocked'] !== 'boolean') {
      throw new Error('User block API returned an invalid relationship state.');
    }
    return {
      userID: toUUID(status['userID'] as string),
      isBlockedByMe: status['isBlockedByMe'],
      interactionBlocked: status['interactionBlocked']
    };
  }

}
