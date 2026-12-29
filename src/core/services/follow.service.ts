import {reportError} from './report-error';
import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, map, merge } from 'rxjs';

import type { EpochSecond } from '../types/datetime.types';
import type { UserID } from '../types/id.types';
import { toUUID } from '../utils/uuid.utils';
import { ApiService } from './api.service';
import { LoginService } from './login.service';
import { type RealtimeEvent, RealtimeService } from './realtime.service';
import { UserService } from './user.service';

const FOLLOW_SUMMARY_CACHE_TTL_MILLISECONDS = 5 * 60 * 1000;

interface CachedFollowSummary {
  readonly summary: UserFollowSummary;
  readonly validatedAt: number;
}

export interface UserFollowSummary {
  userID: UserID;
  isFollowing: boolean;
  requestPending?: boolean;
  followerCount: number;
  followingCount: number;
}

export interface UserFollowListItem {
  userID: UserID;
  followedAt?: EpochSecond;
}

export interface ListUserFollowsRequest {
  cursor?: string;
  limit?: number;
}

export interface ListUserFollowsResponse {
  items: UserFollowListItem[];
  cursor: string | null;
}

export interface UserFollowRelationshipChange {
  readonly type: 'followed' | 'unfollowed';
  readonly occurredAt: EpochSecond;
  readonly followerUserID: UserID;
  readonly followedUserID: UserID;
  readonly followedAt?: EpochSecond;
  readonly followedUserFollowerCount: number;
  readonly followerUserFollowingCount: number;
}

@Injectable({
  providedIn: 'root',
})
export class FollowService {
  private readonly ownFollowVersion = signal(0);
  readonly ownFollowRevision = this.ownFollowVersion.asReadonly();
  private readonly apiService = inject(ApiService);
  private readonly realtimeService = inject(RealtimeService);
  private readonly loginService = inject(LoginService);
  private readonly userService = inject(UserService);
  private readonly summaryCache = new Map<UserID, CachedFollowSummary>();
  private readonly summaryLoads = new Map<UserID, Promise<UserFollowSummary>>();

  readonly relationshipChanges = merge(
    this.realtimeService.onEvent('user.followed').pipe(
      map((event) => this.toRelationshipChange(event, 'followed')),
    ),
    this.realtimeService.onEvent('user.unfollowed').pipe(
      map((event) => this.toRelationshipChange(event, 'unfollowed')),
    ),
  ).pipe(
    filter((change): change is UserFollowRelationshipChange => change !== undefined),
  );

  constructor() {
    this.apiService.sessionChanged.pipe(takeUntilDestroyed()).subscribe(() => this.clearCache());
    merge(this.realtimeService.onEvent('user.blocked'), this.realtimeService.onEvent('user.unblocked'))
      .pipe(takeUntilDestroyed()).subscribe(() => this.clearCache());
    this.relationshipChanges
      .pipe(takeUntilDestroyed())
      .subscribe((change) => this.applyRelationshipChange(change));
    this.loginService.authStateChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.clearCache());
  }

  getCachedFollowSummary(userID: string): UserFollowSummary | undefined {
    const normalizedUserID = toUUID(userID);
    const cached = this.summaryCache.get(normalizedUserID);
    if (
      !cached
      || Date.now() - cached.validatedAt >= FOLLOW_SUMMARY_CACHE_TTL_MILLISECONDS
    ) {
      return undefined;
    }
    return { ...cached.summary };
  }

  async getFollowSummary(
    userID: string,
    options: { force?: boolean } = {},
  ): Promise<UserFollowSummary> {
    const normalizedUserID = toUUID(userID);
    if (!options.force) {
      const cached = this.getCachedFollowSummary(normalizedUserID);
      if (cached) {
        return cached;
      }
    }
    const existingLoad = this.summaryLoads.get(normalizedUserID);
    if (existingLoad) {
      return existingLoad;
    }
    const load: Promise<UserFollowSummary> = this.apiService.get<{ follow: unknown }>(
      `/users/${normalizedUserID}/follow`,
    ).then((payload) => {
      const summary = this.toFollowSummary(payload.follow);
      return this.summaryLoads.get(normalizedUserID) === load
        ? this.cacheSummary(summary)
        : summary;
    })
      .finally(() => {
        if (this.summaryLoads.get(normalizedUserID) === load) {
          this.summaryLoads.delete(normalizedUserID);
        }
      });
    this.summaryLoads.set(normalizedUserID, load);
    return load;
  }

  async followUser(userID: string): Promise<UserFollowSummary> {
    const normalizedUserID = toUUID(userID);
    const payload = await this.apiService.post<{ follow: unknown }>(
      `/users/${normalizedUserID}/follow`,
    );
    return this.cacheRelationshipResult(payload.follow);
  }

  async unfollowUser(userID: string): Promise<UserFollowSummary> {
    const normalizedUserID = toUUID(userID);
    const payload = await this.apiService.delete<{ follow: unknown }>(
      `/users/${normalizedUserID}/follow`,
    );
    return this.cacheRelationshipResult(payload.follow);
  }

  async removeFollower(userID: string): Promise<UserFollowSummary> {
    const normalizedUserID = toUUID(userID);
    const payload = await this.apiService.delete<{ follow: unknown }>(
      `/users/me/followers/${normalizedUserID}`,
    );
    return this.cacheRelationshipResult(payload.follow);
  }

  clearCache(): void {
    this.summaryCache.clear();
    this.summaryLoads.clear();
  }

  listFollowers(
    userID: string,
    request: ListUserFollowsRequest = {},
  ): Promise<ListUserFollowsResponse> {
    return this.listUserFollows(userID, 'followers', request);
  }

  listFollowing(
    userID: string,
    request: ListUserFollowsRequest = {},
  ): Promise<ListUserFollowsResponse> {
    return this.listUserFollows(userID, 'following', request);
  }

  listRequests(userID: string, tab: 'followers' | 'following', cursor?: string) {
    return this.listUserFollows(userID, tab === 'followers' ? 'requests' : 'sentRequests', {cursor, limit: 4});
  }

  async resolveRequest(userID: UserID, action: 'approve' | 'reject' | 'cancel'): Promise<void> {
    const path = `/users/me/follow-requests/${toUUID(userID)}`;
    if (action === 'cancel') await this.apiService.delete(path);
    else await this.apiService.post(path, {approve: action === 'approve'});
    this.clearCache();
    this.ownFollowVersion.update(version => version + 1);
  }

  private async listUserFollows(
    userID: string,
    relationship: 'followers' | 'following' | 'requests' | 'sentRequests',
    request: ListUserFollowsRequest,
  ): Promise<ListUserFollowsResponse> {
    const normalizedUserID = toUUID(userID);
    const payload = await this.apiService.get<{
      items: unknown;
      cursor: unknown;
    }>(`/users/${normalizedUserID}/${relationship}`, {
      query: {
        cursor: request.cursor,
        limit: request.limit,
      },
    });

    if (!Array.isArray(payload.items)) {
      throw new Error('User follow API returned an invalid list.');
    }

    return {
      items: payload.items.map((item) => this.toFollowListItem(item)),
      cursor: this.toCursor(payload.cursor),
    };
  }

  private toFollowSummary(value: unknown): UserFollowSummary {
    if (!value || typeof value !== 'object') {
      throw new Error('User follow API returned an invalid summary.');
    }

    const summary = value as Partial<UserFollowSummary>;
    if (typeof summary.isFollowing !== 'boolean') {
      throw new Error('User follow API returned an invalid following state.');
    }

    return {
      userID: toUUID(String(summary.userID ?? '')),
      isFollowing: summary.isFollowing,
      requestPending: summary.requestPending === true,
      followerCount: this.toCount(summary.followerCount, 'follower'),
      followingCount: this.toCount(summary.followingCount, 'following'),
    };
  }

  private toRelationshipChange(
    event: RealtimeEvent,
    type: UserFollowRelationshipChange['type'],
  ): UserFollowRelationshipChange | undefined {
    if (!event.payload || typeof event.payload !== 'object') {
      return undefined;
    }

    const payload = event.payload as Record<string, unknown>;
    const followedAt = payload['followedAt'];
    if (
      !Number.isSafeInteger(event.occurredAt) ||
      event.occurredAt < 0 ||
      (type === 'followed' && (!Number.isSafeInteger(followedAt) || Number(followedAt) < 0))
    ) {
      return undefined;
    }

    try {
      return {
        type,
        occurredAt: event.occurredAt as EpochSecond,
        followerUserID: toUUID(String(payload['followerUserID'] ?? '')),
        followedUserID: toUUID(String(payload['followedUserID'] ?? '')),
        ...(type === 'followed' ? { followedAt: Number(followedAt) as EpochSecond } : {}),
        followedUserFollowerCount: this.toCount(
          payload['followedUserFollowerCount'],
          'follower',
        ),
        followerUserFollowingCount: this.toCount(
          payload['followerUserFollowingCount'],
          'following',
        ),
      };
    } catch (caughtError) {reportError(caughtError,'follow.service.ts:254');
      return undefined;
    }
  }

  private cacheRelationshipResult(value: unknown): UserFollowSummary {
    const summary = this.toFollowSummary(value);
    const viewer = this.userService.myUser()?.userID;
    if (viewer) {
      this.summaryCache.delete(viewer);
      this.summaryLoads.delete(viewer);
    }
    this.summaryLoads.delete(summary.userID);
    this.ownFollowVersion.update(version => version + 1);
    return this.cacheSummary(summary);
  }

  private cacheSummary(summary: UserFollowSummary): UserFollowSummary {
    const cached = { ...summary };
    this.summaryCache.set(summary.userID, {
      summary: cached,
      validatedAt: Date.now(),
    });
    return { ...cached };
  }

  private applyRelationshipChange(change: UserFollowRelationshipChange): void {
    const viewerUserID = this.userService.myUser()?.userID;
    const followedSummary = this.summaryCache.get(change.followedUserID);
    if (followedSummary) {
      this.cacheSummary({
        ...followedSummary.summary,
        followerCount: change.followedUserFollowerCount,
        ...(viewerUserID === change.followerUserID
          ? { isFollowing: change.type === 'followed' }
          : {}),
      });
    }
    const followerSummary = this.summaryCache.get(change.followerUserID);
    if (followerSummary) {
      this.cacheSummary({
        ...followerSummary.summary,
        followingCount: change.followerUserFollowingCount,
      });
    }
  }

  private toFollowListItem(value: unknown): UserFollowListItem {
    if (!value || typeof value !== 'object') {
      throw new Error('User follow API returned an invalid list item.');
    }

    const item = value as Partial<UserFollowListItem>;
    const followedAt = item.followedAt;
    if (followedAt !== undefined && (!Number.isSafeInteger(followedAt) || Number(followedAt) < 0)) {
      throw new Error('User follow API returned an invalid follow timestamp.');
    }

    return {
      userID: toUUID(String(item.userID ?? '')),
      ...(followedAt === undefined ? {} : {followedAt: Number(followedAt) as EpochSecond}),
    };
  }

  private toCount(value: unknown, label: string): number {
    if (!Number.isSafeInteger(value) || Number(value) < 0) {
      throw new Error(`User follow API returned an invalid ${label} count.`);
    }
    return Number(value);
  }

  private toCursor(value: unknown): string | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== 'string') {
      throw new Error('User follow API returned an invalid cursor.');
    }
    return value;
  }
}
