import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiService } from './api.service';
import { FollowService } from './follow.service';
import { LoginService } from './login.service';
import { RealtimeService, type RealtimeEvent } from './realtime.service';
import { UserService } from './user.service';

describe('FollowService', () => {
  const userID = '00000000-0000-7000-8000-000000000001';
  const apiService = {
    sessionChanged: new Subject<void>(),
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  };
  const followedEvents = new Subject<RealtimeEvent>();
  const unfollowedEvents = new Subject<RealtimeEvent>();
  const blockedEvents = new Subject<RealtimeEvent>();
  const unblockedEvents = new Subject<RealtimeEvent>();
  const authStateChanges = new Subject<boolean>();
  let service: FollowService;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        FollowService,
        { provide: ApiService, useValue: apiService },
        { provide: LoginService, useValue: { authStateChanges } },
        { provide: UserService, useValue: { myUser: () => ({ userID }) } },
        {
          provide: RealtimeService,
          useValue: {
            onEvent: vi.fn((type: string) =>
              type === 'user.followed' ? followedEvents : type === 'user.unfollowed' ? unfollowedEvents
                : type === 'user.blocked' ? blockedEvents : unblockedEvents
            ),
          },
        },
      ],
    });
    service = TestBed.inject(FollowService);
  });

  it('loads a strongly authoritative follow summary', async () => {
    apiService.get.mockResolvedValue({
      follow: {
        userID,
        isFollowing: true,
        followerCount: 12,
        followingCount: 4,
      },
    });

    await expect(service.getFollowSummary(userID)).resolves.toEqual({
      userID,
      isFollowing: true,
      requestPending: false,
      followerCount: 12,
      followingCount: 4,
    });
    expect(apiService.get).toHaveBeenCalledWith(`/users/${userID}/follow`);
  });

  it('reuses a cached follow summary until a forced reconciliation', async () => {
    apiService.get.mockResolvedValue({
      follow: {
        userID,
        isFollowing: false,
        followerCount: 12,
        followingCount: 4,
      },
    });

    await service.getFollowSummary(userID);
    await service.getFollowSummary(userID);
    await service.getFollowSummary(userID, { force: true });

    expect(apiService.get).toHaveBeenCalledTimes(2);
  });

  it('invalidates follow summaries on a session change without a boolean auth change', async () => {
    apiService.get.mockResolvedValueOnce({follow: {userID, isFollowing: true, followerCount: 1, followingCount: 0}})
      .mockResolvedValueOnce({follow: {userID, isFollowing: false, followerCount: 1, followingCount: 0}});
    await expect(service.getFollowSummary(userID)).resolves.toMatchObject({isFollowing: true});
    apiService.sessionChanged.next();
    await expect(service.getFollowSummary(userID)).resolves.toMatchObject({isFollowing: false});
    expect(apiService.get).toHaveBeenCalledTimes(2);
  });

  it('follows, unfollows, and removes followers through idempotent relationship routes', async () => {
    apiService.post.mockResolvedValue({
      follow: { userID, isFollowing: true, followerCount: 1, followingCount: 0 },
    });
    apiService.delete.mockResolvedValue({
      follow: { userID, isFollowing: false, followerCount: 0, followingCount: 0 },
    });

    await expect(service.followUser(userID)).resolves.toMatchObject({ isFollowing: true });
    await expect(service.unfollowUser(userID)).resolves.toMatchObject({ isFollowing: false });
    await expect(service.removeFollower(userID)).resolves.toMatchObject({ isFollowing: false });
    expect(apiService.post).toHaveBeenCalledWith(`/users/${userID}/follow`);
    expect(apiService.delete).toHaveBeenCalledWith(`/users/${userID}/follow`);
    expect(apiService.delete).toHaveBeenCalledWith(`/users/me/followers/${userID}`);
  });

  it('lists relationships with cursor pagination', async () => {
    apiService.get.mockResolvedValue({
      items: [{ userID, followedAt: 1_700_000_000 }],
      cursor: 'next-page',
    });

    await expect(
      service.listFollowers(userID, { limit: 25, cursor: 'current-page' }),
    ).resolves.toEqual({
      items: [{ userID, followedAt: 1_700_000_000 }],
      cursor: 'next-page',
    });
    expect(apiService.get).toHaveBeenCalledWith(`/users/${userID}/followers`, {
      query: { limit: 25, cursor: 'current-page' },
    });
  });

  it('validates followed and unfollowed realtime relationship events', () => {
    const changes: unknown[] = [];
    const subscription = service.relationshipChanges.subscribe((change) => changes.push(change));

    followedEvents.next({
      eventID: 'followed-1',
      type: 'user.followed',
      occurredAt: 1_700_000_000,
      payload: {
        followerUserID: userID,
        followedUserID: '00000000-0000-7000-8000-000000000002',
        followedAt: 1_700_000_000,
        followedUserFollowerCount: 13,
        followerUserFollowingCount: 5,
      },
    });
    unfollowedEvents.next({
      eventID: 'unfollowed-1',
      type: 'user.unfollowed',
      occurredAt: 1_700_000_001,
      payload: {
        followerUserID: userID,
        followedUserID: '00000000-0000-7000-8000-000000000002',
        followedUserFollowerCount: 12,
        followerUserFollowingCount: 4,
      },
    });
    followedEvents.next({
      eventID: 'invalid-followed',
      type: 'user.followed',
      occurredAt: 1_700_000_002,
      payload: { followerUserID: 'invalid' },
    });

    expect(changes).toEqual([
      {
        type: 'followed',
        occurredAt: 1_700_000_000,
        followerUserID: userID,
        followedUserID: '00000000-0000-7000-8000-000000000002',
        followedAt: 1_700_000_000,
        followedUserFollowerCount: 13,
        followerUserFollowingCount: 5,
      },
      {
        type: 'unfollowed',
        occurredAt: 1_700_000_001,
        followerUserID: userID,
        followedUserID: '00000000-0000-7000-8000-000000000002',
        followedUserFollowerCount: 12,
        followerUserFollowingCount: 4,
      },
    ]);
    subscription.unsubscribe();
  });

  it('rejects malformed counts returned by the API', async () => {
    apiService.get.mockResolvedValue({
      follow: { userID, isFollowing: false, followerCount: -1, followingCount: 0 },
    });

    await expect(service.getFollowSummary(userID)).rejects.toThrow(
      'invalid follower count',
    );
  });
});
