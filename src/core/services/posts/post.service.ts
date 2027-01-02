import {reportError} from '../report-error';
import {newRequestId} from '@pulchra/standard-library/browser';
import {centralHost} from '@core/runtime/central-host.mjs';
import {postRequestId} from './post-request-id';
import {createPostPoster, postBody, posterBudget, readPostBody} from './post-poster';
import {forEachPostMedia} from './post-media-batch';
import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject } from 'rxjs';

import type { EpochSecond } from '../../types/datetime.types';
import type { UUIDv4, UUIDv7 } from '../../types/id.types';
import { toEpochSecond } from '../../utils/datetime.utils';
import { toUUID, toUUIDv4, toUUIDv7 } from '../../utils/uuid.utils';
import { ApiService, type ProfilePostListing } from '../api.service';
import { MediaAsset, MediaService } from '../media.service';
import { UserService } from '../user.service';
import { RealtimeService, type RealtimeEvent } from '../realtime.service';

const VIEW_WINDOW_SECONDS = 86_400;
const OTHER_PROFILE_POST_CACHE_TTL_MILLISECONDS = 5 * 60 * 1000;
const MAX_OWN_PROFILE_POSTS = 128;
const FEED_CACHE_TTL_MILLISECONDS = 5 * 60 * 1000;

interface CachedPostView {
  readonly viewCount: number | null;
  readonly expiresAt: number;
}

interface CachedProfilePostPage {
  readonly response: ListPostsResponse;
  readonly validatedAt: number;
}

interface ProfilePostsChangedPayload {
  readonly userID?: unknown;
}

interface FeedUpdatedPayload {
  readonly postSortKey?: unknown;
}

export type PostAudience = 'anyone' | 'followers';
export type PostState = 'processing' | 'posted';
export type PostSort = 'curated' | 'age' | 'reactions';
export type PostSortDirection = 'asc' | 'desc';
export type FeedScope = 'following' | 'global';
export type FeedRanking = FeedScope | `${FeedScope}-oldest` | `${FeedScope}-most-reactions`;
export type PostMediaProcessingStage =
  | 'reserved'
  | 'uploading'
  | 'uploaded'
  | 'verified'
  | 'normalizing'
  | 'normalized'
  | 'thumbnailing'
  | 'ready'
  | 'failed';

export interface PostMediaItem extends MediaAsset {
  position: number;
  processingProgress: number;
  processingStage: PostMediaProcessingStage;
  processingUpdatedAt: EpochSecond;
}

export interface ProfilePost {
  scopeId?: string;
  scopeRevision?: number;
  nsfw?: boolean;
  spoilered?: boolean;
  userID: string;
  postID: UUIDv7;
  description: string;
  posters?: readonly string[];
  audience: PostAudience;
  state: PostState;
  progress: number;
  position: number | null;
  media: readonly PostMediaItem[];
  reactionCount: number;
  shareCount: number;
  viewCount: number | null;
  sharingEnabled: boolean;
  reactionSummaries: Readonly<Record<string, number>>;
  viewerReactions: readonly string[];
  pinned: boolean;
  createdAt: EpochSecond;
  updatedAt: EpochSecond;
  postedAt?: EpochSecond;
}

export interface PostUploadManifest {
  mimeType: string;
  fileSizeBytes: number;
  checksumSHA256: string;
}

export interface PostUploadReservation {
  position: number;
  mediaID: UUIDv4;
  uploadUrl: string;
  uploadHeaders: Readonly<Record<string, string>>;
}

export interface ListPostsRequest {
  cacheUntilChanged?: boolean;
  listing?: ProfilePostListing;
  cursor?: string | null;
  limit?: number;
  sort?: PostSort;
  direction?: PostSortDirection;
  force?: boolean;
}

export interface ListPostsResponse {
  pinnedItems: readonly ProfilePost[];
  items: readonly ProfilePost[];
  cursor: string | null;
}

export interface ListFeedRequest {
  cursor?: string | null;
  limit?: number;
  scope?: FeedRanking;
  postID?: string | null;
}

export interface ListFeedResponse {
  items: readonly ProfilePost[];
  cursor: string | null;
  readThrough: string | null;
  readThroughByPostID: Readonly<Record<string, string>>;
}

export interface FeedCacheSnapshot {
  readonly scope: FeedScope;
  readonly items: readonly ProfilePost[];
  readonly cursor: string | null;
  readonly readThroughByPostID: Readonly<Record<string, string>>;
  readonly selectedPostID: string | null;
  readonly newPostsAvailable: boolean;
  readonly validatedAt: number;
}

export interface FeedStatus {
  readonly hasUnread: boolean;
  readonly latestPostSortKey: string | null;
  readonly lastReadPostSortKey: string | null;
}

export interface ReorderedPostPosition {
  readonly postID: UUIDv7;
  readonly position: number;
}

@Injectable({ providedIn: 'root' })
export class PostService {
  async listStories(signal: AbortSignal) {
    const session = this.api.sessionToken();
    const items = [];
    let after = '';
    do {
      const page = await centralHost().post.feed({scope:'stories', after}, {signal});
      signal.throwIfAborted();
      if (session !== this.api.sessionToken()) throw Error('Account changed.');
      for (const item of page.items) {
        const postedAt = Number(item.sortKey.split('#')[0]);
        const expires = postedAt + 86_400_000;
        if (expires > Date.now()) items.push({...item, postedAt, expires});
      }
      if (!page.next || page.next === after) break;
      after = page.next;
    } while (after);
    return items;
  }

  async readStory(operationId: string, identityId: string) {
    const post = await this.lookupPost(operationId, identityId, false);
    if (post.media.length !== 1) throw Error('Invalid story.');
    return post;
  }

  publishStory(id: string, file: File, signal: AbortSignal, progress: (percent: number) => void) {
    return this.publishFiles(id, '', 'anyone', [file], {}, progress, signal, undefined, true);
  }

  async publishFiles(draftId: string, description: string, audience: PostAudience, files: readonly File[], warnings: {nsfw?: boolean;spoilered?: boolean}, onProgress: (percent: number, index?: number, filePercent?: number) => void, signal?: AbortSignal, onCommitting?: () => void, story = false): Promise<void> {
    const session=this.api.sessionToken(),host=centralHost();
    const current=()=>{signal?.throwIfAborted();if(session!==this.api.sessionToken())throw Error('The post account session changed.');};
    if(files.length<1||files.length>20)throw Error('A post requires 1Ã¢â‚¬â€œ20 attachments.');
    const manifests: PostUploadManifest[] = [];
    const posters: string[] = [];
    await forEachPostMedia(files, async (file, index) => {
      current();
      manifests[index] = await this.manifest(file);
      current();
      if (!story) posters[index] = await createPostPoster(file, posterBudget(description, files.length, index));
    });
    current();
    const text = story ? 'Story' : postBody(description, posters);
    const requestId=await postRequestId(story ? 'story' : 'publish',draftId,text,audience,warnings.nsfw===true,warnings.spoilered===true,manifests);current();
    const preparation = {requestId, ...(story ? {story:true} : {draftId}), text, followersOnly: audience === 'followers', nsfw: warnings.nsfw === true, spoilered: warnings.spoilered === true};
    const prepared = await host.post.prepare(preparation);current();
    const attachments:string[]=[];
    const totalBytes = manifests.reduce((sum, manifest) => sum + manifest.fileSizeBytes, 0);
    const uploadedBytes = files.map(() => 0);
    let failure: Error | undefined;
    await forEachPostMedia(files, async (file, index) => {
      current();
      const uploadId=await postRequestId('publish-file',requestId,index);current();
      const fileBytes = manifests[index].fileSizeBytes;
      try {
        const attachment = await this.media.uploadCentralFile(prepared.scopeId, file, uploadId, percent => {
          current();
          uploadedBytes[index] = fileBytes * percent / 100;
          const bytes = uploadedBytes.reduce((sum, sent) => sum + sent, 0);
          onProgress(Math.floor(100 * bytes / totalBytes), index, percent);
        }, true, signal);
        current();
        attachments[index] = attachment;
        uploadedBytes[index] = fileBytes;
      } catch (error) {
        current();
        failure ??= new Error(`${file.name}: ${error instanceof Error ? error.message : 'Upload failed.'}`, {cause: error});
      }
    });
    if (failure) throw failure;
    // The host builds the public copy from local history. A batch of file
    // reservations and commits can span several history pages before the post.
    if (audience === 'anyone') {
      let more: boolean;
      do {
        const page = await host.message.sync(prepared.scopeId, {catchUp:true});
        current();
        if (!('hasMore' in page)) throw Error('Post history is unavailable. Retry to finish publishing.');
        more = page.hasMore;
      } while (more);
    }
    current();
    onCommitting?.();
    await host.post.publish({requestId,attachments});current();
    if (story) return;
    const own=(await host.server.session()).identityId;current();
    onProgress(100);
    this.invalidateProfilePosts(own);
    this.profilePostsChangedSubject.next({userID: own, published: true});
  }
  private readonly pendingChanges = new Map<string,{requestId:string;revision:number}>();
  private readonly api = inject(ApiService);
  private readonly media = inject(MediaService);
  private readonly users = inject(UserService);
  private readonly ownProfilePosts = new Map<string, ProfilePost>();
  private readonly realtime = inject(RealtimeService, { optional: true });
  private readonly cachedViews = new Map<string, CachedPostView>();
  private readonly viewRequests = new Map<string, Promise<number | null>>();
  private readonly cachedProfilePostPages = new Map<string, CachedProfilePostPage>();
  private readonly profilePostPageRequests = new Map<string, Promise<ListPostsResponse>>();
  private readonly profilePostCacheRevisions = new Map<string, number>();
  private readonly cachedFeeds = new Map<FeedScope, FeedCacheSnapshot>();
  private readonly feedPageRequests = new Map<string, Promise<ListFeedResponse>>();
  private readonly profilePostsChangedSubject = new Subject<{userID: string; published?: boolean}>();
  private viewCacheGeneration = 0;
  readonly profilePostsChanged = this.profilePostsChangedSubject.asObservable();

  constructor() {
    this.api.sessionChanged
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.pendingChanges.clear();
        this.viewCacheGeneration += 1;
        this.openingListing = undefined;
        this.cachedViews.clear();
        this.viewRequests.clear();
        this.cachedProfilePostPages.clear();
        this.ownProfilePosts.clear();
        this.profilePostPageRequests.clear();
        this.profilePostCacheRevisions.clear();
        this.cachedFeeds.clear();
        this.feedPageRequests.clear();
      });
    this.realtime?.onEvent('profile.resync').pipe(takeUntilDestroyed()).subscribe(() => {
      this.cachedProfilePostPages.clear();
      this.profilePostPageRequests.clear();
    });
    for (const event of ['user.followed', 'user.unfollowed'] as const) {
      this.realtime?.onEvent<{followerUserID?: string; followedUserID?: string}>(event)
        .pipe(takeUntilDestroyed()).subscribe(({payload}) => {
          if (payload?.followerUserID && payload.followerUserID === this.users.myUser()?.userID && payload.followedUserID) {
            this.invalidateProfilePosts(payload.followedUserID);
          }
        });
    }
    for (const event of ['user.blocked', 'user.unblocked', 'post.posted', 'profile.posts.changed'] as const) {
      this.realtime?.onEvent<ProfilePostsChangedPayload>(event)
        .pipe(takeUntilDestroyed()).subscribe(change => this.applyProfilePostsChanged(change));
    }
    this.realtime?.onEvent<FeedUpdatedPayload>('feed.updated')
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.markCachedFeedUpdated('following'));
  }

  private openingListing?: {identityId: string; session: string; page: Promise<ProfilePostListing>};

  async countVisible(userID: string, signal: AbortSignal, onSecondPage?: (cursor: string, page: ProfilePostListing) => void): Promise<number> {
    // The host filters listings by viewer before paging. Count only scope IDs,
    // without waiting for encrypted post bodies, attachments or reactions.
    const identityId = toUUID(userID);
    const host = centralHost();
    const session = this.api.sessionToken();
    const scopes = new Set<string>();
    const first = this.openingListing;
    let after = '';
    let index = 0;
    do {
      signal.throwIfAborted();
      const page = !after && first?.identityId === identityId && first.session === session
        ? await first.page
        : await host.post.list({identityId, after, sort: 'curated', direction: 'asc'}, {signal});
      signal.throwIfAborted();
      if (session !== this.api.sessionToken()) throw Error('The post account session changed.');
      if (index++ === 1 && page.items.length) onSecondPage?.(after, page);
      for (const item of page.items) scopes.add(item.scopeId);
      if (page.next && page.next === after) throw Error('Repeated profile post cursor.');
      after = page.next ?? '';
    } while (after);
    return scopes.size;
  }

  async list(userID: string, request: ListPostsRequest = {}): Promise<ListPostsResponse> {
    const normalizedUserID = toUUID(userID);
    const initialPage = request.cursor == null;
    const cacheKey = this.profilePostCacheKey(
      normalizedUserID,
      request.sort ?? 'curated',
      request.direction ?? 'desc',
      request.limit,
    );
    if (initialPage && !request.force) {
      const cached = this.cachedProfilePostPages.get(cacheKey);
      if (
        cached
        && (request.cacheUntilChanged || normalizedUserID === this.users.myUser()?.userID
          || Date.now() - cached.validatedAt < OTHER_PROFILE_POST_CACHE_TTL_MILLISECONDS)
      ) {
        return this.cloneListPostsResponse(cached.response);
      }
    }
    const cacheRevision = this.profilePostCacheRevisions.get(normalizedUserID) ?? 0;
    const requestKey = `${cacheKey}:${request.cursor ?? ''}:${cacheRevision}`;
    const existingRequest = this.profilePostPageRequests.get(requestKey);
    if (existingRequest) {
      return existingRequest;
    }
    const cacheGeneration = this.viewCacheGeneration;
    const opening = initialPage && normalizedUserID.startsWith('pid_') && request.sort === 'curated' && request.direction === 'asc' && !request.force
      ? {identityId: normalizedUserID, session: this.api.sessionToken(),
         page: centralHost().post.list({identityId: normalizedUserID, after: '', sort: 'curated', direction: 'asc'})}
      : undefined;
    if (opening) this.openingListing = opening;
    const load = this.api.get<{ pinnedItems?: unknown; items: unknown; cursor: unknown }>(
      `/users/${normalizedUserID}/posts`,
      {
        profilePostListing: opening?.page ?? (request.listing && Promise.resolve(request.listing)),
        query: {
          cursor: request.cursor,
          limit: request.limit,
          sort: request.sort ?? 'curated',
          direction: request.direction ?? 'desc',
        },
      },
    ).then((payload) => {
      if (!Array.isArray(payload.items)) {
        throw new Error('Posts API returned an invalid item list.');
      }
      const response = {
        pinnedItems: (Array.isArray(payload.pinnedItems) ? payload.pinnedItems : [])
          .map((value) => this.toPost(value)),
        items: payload.items.map((value) => this.toPost(value)),
        cursor: this.cursor(payload.cursor),
      };
      if (
        this.profilePostPageRequests.get(requestKey) === load
        && cacheGeneration === this.viewCacheGeneration
        && cacheRevision === (this.profilePostCacheRevisions.get(normalizedUserID) ?? 0)
      ) {
        if (initialPage) this.cachedProfilePostPages.set(cacheKey, {response, validatedAt: Date.now()});
        this.rememberOwnPosts([...response.pinnedItems, ...response.items]);
      }
      return this.cloneListPostsResponse(response);
    }).finally(() => {
      if (this.openingListing === opening) this.openingListing = undefined;
      if (this.profilePostPageRequests.get(requestKey) === load) {
        this.profilePostPageRequests.delete(requestKey);
      }
    });
    this.profilePostPageRequests.set(requestKey, load);
    return load;
  }

  async listAfterPublication(userID: string, current: readonly ProfilePost[], sort: PostSort, direction: PostSortDirection, pageSize: number): Promise<ListPostsResponse> {
    const revision = this.profilePostCacheRevisions.get(userID);
    const existing = new Map(current.flatMap(post => post.scopeId ? [[post.scopeId, post] as const] : []));
    const session = this.api.sessionToken();
    const items: ProfilePost[] = [];
    let cursor: string | null = null;
    const limit = Math.max(pageSize, current.length + 1);
    do {
      const page: {items: ProfilePost[]; cursor: string | null} = await this.api.get(`/users/${toUUID(userID)}/posts`, {
        query: {cursor, sort, direction, limit: Math.min(pageSize, limit - items.length)},
        existingProfilePosts: existing,
      });
      if (session !== this.api.sessionToken()) throw Error('The post account session changed.');
      for (const post of page.items) {
        items.push(post.scopeId && existing.get(post.scopeId) === post ? post : this.toPost(post));
      }
      if (page.cursor && page.cursor === cursor) throw Error('Repeated profile post cursor.');
      cursor = page.cursor;
    } while (cursor && items.length < limit);
    if (revision === this.profilePostCacheRevisions.get(userID)) this.rememberOwnPosts(items);
    return {pinnedItems: [], items, cursor};
  }

  private rememberOwnPosts(posts: readonly ProfilePost[]): void {
    const owner = this.users.myUser()?.userID;
    for (const post of posts) {
      if (post.userID !== owner || post.state !== 'posted') continue;
      this.ownProfilePosts.delete(post.postID);
      this.ownProfilePosts.set(post.postID, post);
      if (this.ownProfilePosts.size > MAX_OWN_PROFILE_POSTS) {
        this.ownProfilePosts.delete(this.ownProfilePosts.keys().next().value!);
      }
    }
  }

  invalidateProfilePosts(userID: string, notify = false): void {
    const normalizedUserID = toUUID(userID);
    for (const [id, post] of this.ownProfilePosts) {
      if (post.userID === normalizedUserID) this.ownProfilePosts.delete(id);
    }
    if (this.openingListing?.identityId === normalizedUserID) this.openingListing = undefined;
    this.profilePostCacheRevisions.set(
      normalizedUserID,
      (this.profilePostCacheRevisions.get(normalizedUserID) ?? 0) + 1,
    );
    const prefix = `${normalizedUserID}:`;
    for (const key of this.cachedProfilePostPages.keys()) {
      if (key.startsWith(prefix)) {
        this.cachedProfilePostPages.delete(key);
      }
    }
    if (notify) {
      this.profilePostsChangedSubject.next({userID: normalizedUserID});
    }
  }

  async listFeed(request: ListFeedRequest = {}, onFirstPost?: (post: ProfilePost) => void): Promise<ListFeedResponse> {
    const scope = request.scope ?? 'following';
    const postID = request.postID == null ? null : toUUIDv7(request.postID);
    const requestKey = JSON.stringify([
      scope,
      request.cursor ?? null,
      request.limit ?? null,
      postID,
    ]);
    const existingRequest = this.feedPageRequests.get(requestKey);
    if (existingRequest) {
      return existingRequest.then((response) => this.cloneFeedResponse(response));
    }

    const session=this.api.sessionToken();
    const load = (async()=>{
      const page=await centralHost().post.feed({scope,after:request.cursor??'',...(postID?{operationId:postID}:{})})
        .catch(async error => {
          // Older hosts may reject ranked feeds. Only an empty first page is identical in every order.
          if (session !== this.api.sessionToken() || request.cursor || postID || scope === 'global' || scope === 'following') throw error;
          const source = scope.startsWith('following-') ? 'following' : 'global';
          const newest = await centralHost().post.feed({scope:source, after:''});
          if (newest.items.length || newest.next) throw error;
          return newest;
        });
      if(session!==this.api.sessionToken())throw Error('The feed account session changed.');
      // Each page has at most four entries. Keep server order while opening independent scopes.
      let pending = true;
      const reads = page.items.map(async (entry, index) => {
        // The live feed chooses membership and order. Reuse only our own
        // hydrated posts, never a shared embed or another author's content.
        const cached = this.ownProfilePosts.get(entry.operationId);
        const post = cached && cached.userID === entry.identityId
          && entry.identityId === this.users.myUser()?.userID
          ? cached : await this.lookupPost(entry.operationId, entry.identityId, false);
        // Start visible media before slower offscreen posts finish opening.
        if (index === 0 && pending && session === this.api.sessionToken()) onFirstPost?.(post);
        return post;
      });
      const items = await Promise.all(reads).finally(() => { pending = false; });
      if(session!==this.api.sessionToken())throw Error('The feed account session changed.');
      return {items,cursor:page.next??null,readThrough:page.readThrough??null,
        readThroughByPostID:Object.fromEntries(page.items.filter(entry=>page.readThrough&&this.feedKeyCompare(entry.sortKey,page.readThrough)<=0).map(entry=>[entry.operationId,entry.sortKey]))} satisfies ListFeedResponse;
    })()
      .finally(() => {
        if (this.feedPageRequests.get(requestKey) === load) {
          this.feedPageRequests.delete(requestKey);
        }
      });
    this.feedPageRequests.set(requestKey, load);
    return load.then((response) => this.cloneFeedResponse(response));
  }

  cachedFeed(scope: FeedScope): FeedCacheSnapshot | null {
    const cached = this.cachedFeeds.get(scope);
    return cached ? this.cloneFeedCache(cached) : null;
  }

  isCachedFeedFresh(scope: FeedScope): boolean {
    const cached = this.cachedFeeds.get(scope);
    return !!cached
      && Date.now() - cached.validatedAt < FEED_CACHE_TTL_MILLISECONDS;
  }

  cacheFeed(snapshot: FeedCacheSnapshot): void {
    this.cachedFeeds.set(snapshot.scope, this.cloneFeedCache(snapshot));
  }

  clearCachedFeeds(): void {
    this.cachedFeeds.clear();
  }

  private markCachedFeedUpdated(scope: FeedScope): void {
    const cached = this.cachedFeeds.get(scope);
    if (!cached) return;
    this.cachedFeeds.set(scope, {
      ...cached,
      newPostsAvailable: true,
    });
  }

  async feedStatus(): Promise<FeedStatus> {
    const session=this.api.sessionToken(),page=await centralHost().post.feed({scope:'following'});
    if(session!==this.api.sessionToken())throw Error('The feed account session changed.');
    const latest=page.items[0]?.sortKey??null,read=page.readThrough??null;
    return {hasUnread:latest!==null&&(read===null||this.feedKeyCompare(latest,read)>0),latestPostSortKey:latest,lastReadPostSortKey:read};
  }

  async markFeedRead(through: string | null): Promise<FeedStatus> {
    const session=this.api.sessionToken();await centralHost().post.markFeedRead({through});
    if(session!==this.api.sessionToken())throw Error('The feed account session changed.');return this.feedStatus();
  }

  async processing(): Promise<ProfilePost | null> {
    // The central path finishes local sealing/upload before publication. An
    // interrupted attempt remains a protected draft, not a peer processing job.
    return null;
  }

  async getEmbed(postID: string, ownerID?: string): Promise<ProfilePost> {
    return this.lookupPost(postID,ownerID,true);
  }
  private async lookupPost(postID:string,ownerID:string|undefined,sharing:boolean):Promise<ProfilePost>{
    if(!ownerID)throw Error('The post owner is required.');
    const session=this.api.sessionToken();
    const payload=await this.api.get<{items:unknown[]}>(`/users/${toUUID(ownerID)}/posts`,{query:{operationId:toUUIDv7(postID)}});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    if(payload.items.length!==1)throw Error('The post is unavailable.');
    const post=this.toPost(payload.items[0]);
    if(sharing)await centralHost().post.preview({scopeId:this.scope(post)});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    if(post.postID!==postID||post.userID!==ownerID||sharing&&!post.sharingEnabled)throw Error('The post cannot be shared.');
    return post;
  }

  private scope(post?: ProfilePost): string {
    if (!post?.scopeId || !/^scope_[a-z2-7]{51}[aq]$/.test(post.scopeId)) throw Error('The post scope is unavailable. Refresh the gallery.');
    return post.scopeId;
  }

  private change(key: string, revision: number): {requestId:string;revision:number} {
    const prior=this.pendingChanges.get(key);if(prior)return prior;
    if(!Number.isSafeInteger(revision)||revision<0)throw Error('Invalid post revision.');
    if(this.pendingChanges.size>=32)throw Error('Too many pending post changes.');
    const pending={requestId:newRequestId(),revision};this.pendingChanges.set(key,pending);return pending;
  }

  private async refreshPost(post: ProfilePost, session: string): Promise<ProfilePost> {
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    const read=await centralHost().post.read({scopeId:this.scope(post)});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    if(read.historyPending||!read.message||read.updatedAtMs==null)throw Error('Post history is still synchronizing.');
    const updated={...post,...readPostBody(read.message.text),nsfw:read.nsfw===true,spoilered:read.spoilered===true,
      reactionCount:Number(read.reactionCount),shareCount:Number(read.shareCount),sharingEnabled:read.sharingEnabled,
      pinned:read.message.pinState?.active===true,updatedAt:toEpochSecond(Math.floor(read.updatedAtMs/1000)) as EpochSecond};
    this.invalidateProfilePosts(post.userID);return updated;
  }

  async setAudience(postID: string, audience: PostAudience, post?: ProfilePost): Promise<ProfilePost> {
    const scopeId=this.scope(post),session=this.api.sessionToken(),key=JSON.stringify([session,postID,'audience',audience]);
    const pending=this.change(key,post!.scopeRevision!);
    const receipt=await centralHost().post.audience({requestId:pending.requestId,scopeId,revision:pending.revision,followersOnly:audience==='followers'});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    await centralHost().message.sync(scopeId);
    const updated=await this.refreshPost({...post!,audience,scopeRevision:Number(receipt.revision)},session);
    this.pendingChanges.delete(key);return updated;
  }

  async edit(postID: string, changes: {description: string; nsfw: boolean; spoilered: boolean}, post?: ProfilePost): Promise<ProfilePost> {
    const scopeId=this.scope(post),session=this.api.sessionToken(),host=centralHost(),key=JSON.stringify([session,postID,'edit',changes]);
    const read=await host.post.read({scopeId});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    if(!read.message)throw Error('Post history is still synchronizing.');
    const pending=this.change(key,Number(read.message.objectRevision));
    const text = postBody(changes.description, readPostBody(read.message.text).posters);
    await host.post.edit({requestId:pending.requestId,scopeId,operationId:postID,objectRevision:pending.revision,text,nsfw:changes.nsfw,spoilered:changes.spoilered});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    await host.message.sync(scopeId);
    const updated=await this.refreshPost(post!,session);this.pendingChanges.delete(key);return updated;
  }

  async setPinned(postID: string, pinned: boolean, post?: ProfilePost): Promise<ProfilePost> {
    const scopeId=this.scope(post),session=this.api.sessionToken(),host=centralHost(),key=JSON.stringify([session,postID,'pin',pinned]);
    const read=await host.post.read({scopeId});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    if(!read.message)throw Error('Post history is still synchronizing.');
    const pending=this.change(key,Number(read.message.pinState?.revision??'0'));
    await host.message.pin({requestId:pending.requestId,scopeId,operationId:postID,revision:pending.revision,active:pinned});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    await host.message.sync(scopeId);
    const updated=await this.refreshPost(post!,session);this.pendingChanges.delete(key);return updated;
  }

  async reorder(posts: readonly ProfilePost[]): Promise<readonly ReorderedPostPosition[]> {
    const session=this.api.sessionToken(),scopeIds=posts.map(post=>this.scope(post));
    const result=await centralHost().post.order({scopeIds});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    if(JSON.stringify(result.scopeIds)!==JSON.stringify(scopeIds))throw Error('Invalid post order receipt.');
    return posts.map((post,position)=>({postID:post.postID,position}));
  }

  async remove(postID: string, post?: ProfilePost): Promise<void> {
    const scopeId=this.scope(post),session=this.api.sessionToken(),host=centralHost(),key=JSON.stringify([session,postID,'delete']);
    let pending=this.pendingChanges.get(key);
    if(!pending){
      const read=await host.post.read({scopeId});
      if(session!==this.api.sessionToken())throw Error('The post account session changed.');
      if(!read.message)throw Error('Post history is still synchronizing.');
      pending=this.change(key,Number(read.message.objectRevision));
    }
    await host.message.remove({requestId:pending.requestId,scopeId,operationId:postID,objectRevision:pending.revision});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    this.pendingChanges.delete(key);this.invalidateProfilePosts(post!.userID);
  }

  async retryMedia(
    postID: string,
    mediaID: string,
  ): Promise<{ post: ProfilePost; upload: PostUploadReservation | null }> {
    const payload = await this.api.post<{ post: unknown; upload?: unknown }>(
      `/users/me/posts/${toUUIDv7(postID)}/media/${toUUIDv4(mediaID)}/retry`,
      {},
    );
    const post = this.toPost(payload.post);
    this.invalidateProfilePosts(post.userID);
    return {
      post,
      upload: payload.upload == null ? null : this.toUpload(payload.upload),
    };
  }

  async removeMedia(postID: string, mediaID: string): Promise<ProfilePost | null> {
    const payload = await this.api.delete<{ post: unknown }>(
      `/users/me/posts/${toUUIDv7(postID)}/media/${toUUIDv4(mediaID)}`,
    );
    if (payload.post === null) {
      this.cachedProfilePostPages.clear();
      this.ownProfilePosts.clear();
      return null;
    }
    const post = this.toPost(payload.post);
    this.invalidateProfilePosts(post.userID);
    return post;
  }

  async setReaction(
    postID: string,
    emoji: string,
    reacted: boolean,
    post?: ProfilePost,
  ): Promise<Pick<ProfilePost, 'reactionCount' | 'reactionSummaries'>> {
    const scopeId=this.scope(post),host=centralHost(),session=this.api.sessionToken(),key=JSON.stringify([session,postID,'reaction',emoji,reacted]);
    let pending=this.pendingChanges.get(key);
    if(!pending){const state=await host.message.reactions({scopeId,operationId:postID,reaction:emoji});
      if(session!==this.api.sessionToken())throw Error('The post account session changed.');
      if(!('ownReaction' in state)||!state.ownReaction)throw Error('Reaction state unavailable.');
      pending=this.change(key,Number(state.ownReaction.revision));}
    await host.message.react({requestId:pending.requestId,scopeId,operationId:postID,revision:pending.revision,reaction:emoji,active:reacted});
    if(session!==this.api.sessionToken())throw Error('The post account session changed.');
    const reactions=await this.api.namedReactions(scopeId,postID),reactionSummaries=Object.fromEntries(Object.entries(reactions).map(([label,actors])=>[label,actors.length]));
    this.pendingChanges.delete(key);return {reactionCount:Object.values(reactionSummaries).reduce((a,b)=>a+b,0),reactionSummaries};
  }

  async recordView(postID: string, post?: ProfilePost): Promise<number | null> {
    const normalizedPostID = toUUIDv7(postID);
    const now = Math.floor(Date.now() / 1_000);
    const cached = this.cachedViews.get(normalizedPostID);
    if (cached && now < cached.expiresAt) {
      return cached.viewCount;
    }
    if (cached) {
      this.cachedViews.delete(normalizedPostID);
    }

    const pending = this.viewRequests.get(normalizedPostID);
    if (pending) return pending;

    const request = this.recordViewFromApi(normalizedPostID, this.viewCacheGeneration, post);
    this.viewRequests.set(normalizedPostID, request);
    try {
      return await request;
    } finally {
      if (this.viewRequests.get(normalizedPostID) === request) {
        this.viewRequests.delete(normalizedPostID);
      }
    }
  }

  private async recordViewFromApi(
    postID: string,
    generation: number,
    post?: ProfilePost,
  ): Promise<number | null> {
    const payload=await centralHost().post.view({scopeId:this.scope(post)});
    if(generation!==this.viewCacheGeneration)throw Error('The post account session changed.');
    const viewCount = payload.viewCount === null ? null : Number(payload.viewCount);
    if (viewCount !== null && (!Number.isSafeInteger(viewCount) || viewCount < 0)) {
      throw new Error('Posts API returned an invalid view count.');
    }

    if (payload.lastIncrementedAt !== null) {
      const lastIncrementedAt = Number(payload.lastIncrementedAt);
      if (!Number.isSafeInteger(lastIncrementedAt) || lastIncrementedAt < 0) {
        throw new Error('Posts API returned an invalid last-view timestamp.');
      }
      if (generation === this.viewCacheGeneration) {
        this.cachedViews.set(postID, {
          viewCount,
          expiresAt: lastIncrementedAt + VIEW_WINDOW_SECONDS,
        });
      }
    }
    return viewCount;
  }

  async manifest(file: File): Promise<PostUploadManifest> {
    file = await this.media.prepareUploadFile(file);
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const bytes = new Uint8Array(digest);
    let binary = '';
    bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
    return {
      mimeType: file.type,
      fileSizeBytes: file.size,
      checksumSHA256: btoa(binary),
    };
  }

  private toPost(value: unknown): ProfilePost {
    if (!value || typeof value !== 'object') {
      throw new Error('Posts API returned an invalid post.');
    }
    const item = value as Record<string, unknown>;
    const mediaValues = Array.isArray(item['media']) ? item['media'] : [];
    const post: ProfilePost = {
      ...(typeof item['scopeId'] === 'string' ? {scopeId: item['scopeId'], scopeRevision: Number(item['scopeRevision'])} : {}),
      userID: toUUID(String(item['userID'] ?? '')),
      postID: toUUIDv7(String(item['postID'] ?? '')),
      ...readPostBody(String(item['description'] ?? '')),
      audience: this.audience(item['audience']),
      nsfw: item['nsfw'] === true,
      spoilered: item['spoilered'] === true,
      state: item['state'] === 'posted' ? 'posted' : 'processing',
      progress: this.progress(item['progress']),
      position: this.position(item['position']),
      media: mediaValues.map((media) => this.toMedia(media)),
      reactionCount: Math.max(0, Number(item['reactionCount'] ?? 0)),
      shareCount: Math.max(0, Number(item['shareCount'] ?? 0)),
      viewCount: item['viewCount'] === null
        ? null
        : Math.max(0, Number(item['viewCount'] ?? 0)),
      sharingEnabled: item['sharingEnabled'] !== false,
      reactionSummaries: this.summaries(item['reactionSummaries']),
      viewerReactions: Array.isArray(item['viewerReactions'])
        ? item['viewerReactions'].filter((emoji): emoji is string => typeof emoji === 'string')
        : [],
      pinned: item['pinned'] === true,
      createdAt: toEpochSecond(Number(item['createdAt'])) as EpochSecond,
      updatedAt: toEpochSecond(Number(item['updatedAt'] ?? item['createdAt'])) as EpochSecond,
      ...(item['postedAt'] == null
        ? {}
        : { postedAt: toEpochSecond(Number(item['postedAt'])) as EpochSecond }),
    };
    post.media.forEach((item) => this.media.upsertMediaAsset(this.asset(item)));
    return post;
  }

  private profilePostCacheKey(
    userID: string,
    sort: PostSort,
    direction: PostSortDirection,
    limit: number | undefined,
  ): string {
    return `${userID}:${sort}:${direction}:${limit ?? 'default'}`;
  }

  private cloneListPostsResponse(response: ListPostsResponse): ListPostsResponse {
    return {
      pinnedItems: [...response.pinnedItems],
      items: [...response.items],
      cursor: response.cursor,
    };
  }

  private cloneFeedResponse(response: ListFeedResponse): ListFeedResponse {
    return {
      items: [...response.items],
      cursor: response.cursor,
      readThrough: response.readThrough,
      readThroughByPostID: { ...response.readThroughByPostID },
    };
  }

  private cloneFeedCache(snapshot: FeedCacheSnapshot): FeedCacheSnapshot {
    return {
      scope: snapshot.scope,
      items: [...snapshot.items],
      cursor: snapshot.cursor,
      readThroughByPostID: { ...snapshot.readThroughByPostID },
      selectedPostID: snapshot.selectedPostID,
      newPostsAvailable: snapshot.newPostsAvailable,
      validatedAt: snapshot.validatedAt,
    };
  }

  private applyProfilePostsChanged(
    event: RealtimeEvent<ProfilePostsChangedPayload>,
  ): void {
    const userID = event.payload?.userID;
    if (typeof userID !== 'string') {
      return;
    }
    try {
      this.invalidateProfilePosts(userID, event.type === 'profile.posts.changed');
    } catch (caughtError) {reportError(caughtError,'post.service.ts:617');
      // Ignore malformed realtime payloads without disrupting later events.
    }
  }

  private feedKeyCompare(a:string,b:string):number{
    this.postSortKey(a);this.postSortKey(b);
    if(a.slice(0,20)!==b.slice(0,20))return a.slice(0,20)>b.slice(0,20)?1:-1;
    const alphabet='abcdefghijklmnopqrstuvwxyz234567';
    for(let i=24;i<a.length;i++){const difference=alphabet.indexOf(a[i])-alphabet.indexOf(b[i]);if(difference)return difference;}
    return 0;
  }

  private postSortKey(value: unknown): string | null {
    if (value == null) return null;
    if (typeof value !== 'string') {
      throw new Error('Feed API returned an invalid post sort key.');
    }
    const separator = value.indexOf('#');
    const postedAt = value.slice(0, separator);
    const postID = value.slice(separator + 1);
    if (separator !== 20 || !/^\d{20}$/.test(postedAt)) {
      throw new Error('Feed API returned an invalid post sort key.');
    }
    return `${postedAt}#${toUUIDv7(postID)}`;
  }

  private readThroughByPostID(value: unknown): Readonly<Record<string, string>> {
    if (value == null) return {};
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Feed API returned invalid per-post read cursors.');
    }
    return Object.fromEntries(Object.entries(value).map(([postID, through]) => {
      const normalizedPostID = toUUIDv7(postID);
      const normalizedThrough = this.postSortKey(through);
      if (!normalizedThrough || !normalizedThrough.endsWith(`#${normalizedPostID}`)) {
        throw new Error('Feed API returned an invalid per-post read cursor.');
      }
      return [normalizedPostID, normalizedThrough];
    }));
  }

  private toMedia(value: unknown): PostMediaItem {
    if (!value || typeof value !== 'object') {
      throw new Error('Posts API returned invalid media.');
    }
    const item = value as Record<string, unknown>;
    return {
      position: Math.max(0, Number(item['position'] ?? 0)),
      processingProgress: this.progress(item['processingProgress']),
      processingStage: this.processingStage(item['processingStage']),
      processingUpdatedAt: toEpochSecond(Number(item['processingUpdatedAt'] ?? 0)) as EpochSecond,
      ...this.media.createMediaAsset({
        mediaID: String(item['mediaID'] ?? ''),
        url: String(item['url'] ?? ''),
        thumbnailUrl: String(item['thumbnailUrl'] ?? ''),
        mimeType: String(item['mimeType'] ?? ''),
        fileSizeBytes: Number(item['fileSizeBytes'] ?? 0),
        ...(item['checksumSHA256'] == null ? {} : {checksumSHA256: String(item['checksumSHA256'])}),
        uploadStatus: String(item['uploadStatus'] ?? 'pending'),
        ...(item['thumbnailStatus'] == null ? {} : {thumbnailStatus: String(item['thumbnailStatus'])}),
        spoilered: item['spoilered'] === true,
        ...(item['imageWidthPixels'] == null || item['imageHeightPixels'] == null
          ? {}
          : {
              imageWidthPixels: Number(item['imageWidthPixels']),
              imageHeightPixels: Number(item['imageHeightPixels']),
            }),
      }),
    };
  }

  private position(value: unknown): number | null {
    if (value == null) return null;
    const position = Number(value);
    if (!Number.isSafeInteger(position) || position < 0) {
      throw new Error('Posts API returned an invalid post position.');
    }
    return position;
  }

  private asset(item: PostMediaItem): MediaAsset {
    const { position: _position, ...asset } = item;
    return asset;
  }

  private toUpload(value: unknown): PostUploadReservation {
    const item = value as Record<string, unknown>;
    if (!item || typeof item !== 'object' || typeof item['uploadUrl'] !== 'string') {
      throw new Error('Posts API returned an invalid upload reservation.');
    }
    const headers = item['uploadHeaders'];
    if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
      throw new Error('Posts API returned invalid upload headers.');
    }
    return {
      position: Number(item['position']),
      mediaID: toUUIDv4(String(item['mediaID'] ?? '')),
      uploadUrl: item['uploadUrl'],
      uploadHeaders: Object.fromEntries(
        Object.entries(headers).map(([name, value]) => [name, String(value)]),
      ),
    };
  }

  private audience(value: unknown): PostAudience {
    if (value !== 'anyone' && value !== 'followers') {
      throw new Error('Posts API returned an invalid audience.');
    }
    return value;
  }

  private progress(value: unknown): number {
    const progress = Number(value ?? 0);
    return Number.isFinite(progress) ? Math.min(100, Math.max(0, Math.round(progress))) : 0;
  }

  private processingStage(value: unknown): PostMediaProcessingStage {
    switch (value) {
      case 'reserved':
      case 'uploading':
      case 'uploaded':
      case 'verified':
      case 'normalizing':
      case 'normalized':
      case 'thumbnailing':
      case 'ready':
      case 'failed':
        return value;
      default:
        return 'reserved';
    }
  }

  private summaries(value: unknown): Readonly<Record<string, number>> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(value)
        .map(([emoji, count]) => [emoji, Math.max(0, Number(count))] as const)
        .filter(([, count]) => count > 0),
    );
  }

  private cursor(value: unknown): string | null {
    if (value == null) return null;
    if (typeof value !== 'string' || !value) throw new Error('Posts API returned an invalid cursor.');
    return value;
  }
}

export function postContentWarning(post: ProfilePost): string {
  return [post.nsfw ? "NSFW" : "", post.spoilered || post.media.some(media => media.spoilered) ? "Spoiler" : ""].filter(Boolean).join(" / ");
}
