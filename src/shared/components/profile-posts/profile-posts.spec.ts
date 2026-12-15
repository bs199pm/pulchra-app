import {LoginService} from '@core/services/login.service';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {UserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {MediaService} from '@core/services/media.service';
import {ApiService} from '@core/services/api.service';
import {CentralHostError} from '@pulchra/standard-library/browser';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject, EMPTY } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PostDraftService } from '@core/services/posts/post-draft.service';
import { PostNotificationService } from '@core/services/posts/post-notification.service';
import { PostService, type ProfilePost } from '@core/services/posts/post.service';
import { RealtimeService } from '@core/services/realtime.service';
import { UserSettingsService } from '@core/services/user-settings.service';
import { OverlayService } from '../../overlay/overlay.service';
import { ReportDialogService } from '../report-dialog/report-dialog.service';
import { ProfilePostsComponent } from './profile-posts';

const USER_ID = '00000000-0000-7000-8000-000000000001';
const POST_ID = '00000000-0000-7000-8000-000000000002';

const POST = {
  userID: USER_ID,
  postID: POST_ID,
  description: 'A test post',
  audience: 'anyone',
  state: 'posted',
  progress: 100,
  media: [],
  reactionCount: 0,
  reactionSummaries: {},
  viewerReactions: [],
  pinned: false,
  createdAt: 1_700_000_000,
  updatedAt: 1_700_000_000,
  postedAt: 1_700_000_000,
} as unknown as ProfilePost;

describe('ProfilePostsComponent mobile post actions', () => {
  let fixture: ComponentFixture<ProfilePostsComponent>;
  let overlays: OverlayService;
  let setPinned: ReturnType<typeof vi.fn>;
  let reorder: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const progress = signal(0);
    const uploading = signal(false);
    const queryParamMap = new BehaviorSubject(convertToParamMap({}));
    setPinned = vi.fn().mockResolvedValue({ ...POST, pinned: true });
    reorder = vi.fn().mockImplementation(async (posts: readonly ProfilePost[]) =>
      posts.map((post, index) => ({ postID:post.postID, position:index })),
    );

    TestBed.configureTestingModule({
      imports: [ProfilePostsComponent],
      providers: [
        {provide: MessageForwardingService, useValue: {}},
        {provide: LoginService, useValue: {authenticated: signal(true)}},
        {provide: UserService, useValue: {myUser: signal(null), getUserByID: () => undefined}},
        {provide: ChannelService, useValue: {channels: signal([]), channelMembers: signal([])}},
        {provide: MediaService, useValue: {getMediaAssetByID: () => undefined}},
        {provide: ApiService, useValue: {sessionToken: signal('test-session'), sessionChanged: EMPTY, get: async () => ({})}},
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap,
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
        },
        {
          provide: Router,
          useValue: { navigate: vi.fn().mockResolvedValue(true) },
        },
        {
          provide: PostService,
          useValue: {
            list: vi.fn().mockResolvedValue({ pinnedItems: [], items: [], cursor: null }),
            profilePostsChanged: EMPTY,
            invalidateProfilePosts: vi.fn(),
            publishFiles: vi.fn(),
            setPinned,
            setAudience: vi.fn(),
            edit: vi.fn(),
            reorder,
            remove: vi.fn(),
          },
        },
        {
          provide: PostDraftService,
          useValue: {
            load: vi.fn().mockResolvedValue(null),
            loadMetadata: vi.fn().mockResolvedValue(null),
            save: vi.fn().mockResolvedValue(undefined),
            clear: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: PostNotificationService,
          useValue: {
            active: uploading, uploading, uploadProgress: progress,
            beginUpload: () => { progress.set(0); uploading.set(true); }, updateUploadProgress: (value: number) => progress.set(value),
            complete: () => uploading.set(false), cancelledUpload: () => uploading.set(false),
          },
        },
        {
          provide: RealtimeService,
          useValue: { onEvent: vi.fn().mockReturnValue(EMPTY) },
        },
        {
          provide: UserSettingsService,
          useValue: {
            getOwnUserSettings: vi.fn().mockResolvedValue({ postsPermission: 'anyone' }),
          },
        },
        {
          provide: ReportDialogService,
          useValue: { open: vi.fn() },
        },
      ],
    });

    overlays = TestBed.inject(OverlayService);
    fixture = TestBed.createComponent(ProfilePostsComponent);
    fixture.componentRef.setInput('userID', USER_ID);
    fixture.componentRef.setInput('ownProfile', true);
    fixture.componentRef.setInput('canReorder', true);
    await fixture.whenStable();

    fixture.componentInstance.posts.set([POST]);
    await fixture.whenStable();
  });

  it('shows upload progress on Share post until publication finishes', async () => {
    const file = new File(['test'], 'photo.webp', {type: 'image/webp'});
    const draft = {id: 'draft', description: '', audience: 'anyone' as const, createdAt: 1, updatedAt: 1,
      media: [{id: 'photo', name: file.name, type: file.type, blob: file}]};
    vi.mocked(TestBed.inject(PostDraftService).load).mockResolvedValue(draft);
    let finish!: () => void;
    let progress!: Parameters<PostService['publishFiles']>[5];
    vi.mocked(TestBed.inject(PostService).publishFiles).mockImplementation(async (...args) => {
      progress = args[5];
      await new Promise<void>(resolve => { finish = resolve; });
    });
    const composer = fixture.componentInstance;
    composer.composerFiles.set([{id: 'photo', file, previewUrl: ''}]);
    composer.posts.set([]);
    composer.composerOpen.set(true);
    await fixture.whenStable();
    const button = document.querySelector<HTMLButtonElement>('.post-composer__footer button[type=submit]')!;
    expect(button.textContent?.trim()).toBe('Share post');
    button.click();
    await vi.waitFor(() => expect(progress).toBeTypeOf('function'));
    const badge = document.querySelector<HTMLElement>('.composer-file-progress')!;
    expect(badge.getAttribute('aria-label')).toBe('Waiting to upload');
    expect(badge.textContent?.trim()).toBe('');
    expect(badge.querySelector('ng-icon')).toBeTruthy();
    progress(55, 0, 55);
    await fixture.whenStable();
    expect(badge.textContent?.trim()).toBe('55%');
    expect(badge.getBoundingClientRect().width).toBeLessThan(badge.closest('figure')!.getBoundingClientRect().width);
    expect(button.disabled).toBe(true);
    expect(button.querySelector('hlm-spinner')).toBeTruthy();
    expect(button.textContent?.trim()).toBe('55% uploaded');
    progress(100, 0, 100);
    await fixture.whenStable();
    expect(badge.getAttribute('aria-label')).toBe('Uploaded');
    expect(badge.textContent?.trim()).toBe('');
    document.querySelector<HTMLButtonElement>('.post-composer-dialog button[hlmDialogClose]')!.click();
    await vi.waitFor(() => expect(composer.composerOpen()).toBe(false));
    const pending = () => fixture.nativeElement.querySelector('.pending-upload-status');
    expect(pending().textContent.trim()).toBe('Publishing post…');
    expect(fixture.nativeElement.querySelector('.posts-empty')).toBeNull();

    fixture.nativeElement.querySelector('.post-tile--pending').click();
    await fixture.whenStable();
    expect(document.querySelector('.composer-remove-button')).toBeNull();
    expect(document.querySelector<HTMLFieldSetElement>('.audience-choice')?.disabled).toBe(true);
    expect(document.querySelector('.composer-file-progress')?.getAttribute('aria-label')).toBe('Uploaded');
    finish();
    await vi.waitFor(() => expect(pending()).toBeNull());
  });

  it('saves a description-only draft and reopens it without publishing', async () => {
    const component = fixture.componentInstance;
    component.openComposer();
    component.onDescriptionInput('Finish this later');
    await fixture.whenStable();
    const save = Array.from(document.querySelectorAll<HTMLButtonElement>('.post-composer__footer button'))
      .find(button => button.textContent.trim() === 'Save as draft')!;
    save.click();
    await vi.waitFor(() => expect(component.composerOpen()).toBe(false));
    expect(TestBed.inject(PostDraftService).save).toHaveBeenCalledWith(
      expect.objectContaining({description:'Finish this later', media:[]}), expect.any(Function), expect.any(Function));
    fixture.nativeElement.querySelector('.post-tile--draft').click();
    await fixture.whenStable();
    expect(component.composerModel().description).toBe('Finish this later');
    expect(TestBed.inject(PostService).publishFiles).not.toHaveBeenCalled();
  });

  it.each([true, false])('reopens an upload after returning to the profile and cancels it (discard=%s)', async discard => {
    const owner = fixture.componentInstance;
    const file = new File(['sample'], 'sample.webp', {type:'image/webp'});
    owner.composerFiles.set([{id:'photo', file, previewUrl:''}]);
    vi.mocked(TestBed.inject(PostDraftService).load).mockResolvedValue({
      id:'draft', description:'', audience:'anyone', createdAt:1, updatedAt:1,
      media:[{id:'photo', name:file.name, type:file.type, blob:file}],
    });
    vi.mocked(TestBed.inject(PostService).publishFiles).mockImplementation(async (...args) => {
      args[5](55, 0, 55);
      await new Promise<void>((_, reject) => args[6]!.addEventListener('abort', () => reject(args[6]!.reason), {once:true}));
    });
    const publishing = owner.publish();
    await vi.waitFor(() => expect(owner.uploadLabel()).toBe('55% uploaded'));
    fixture.destroy();
    fixture = TestBed.createComponent(ProfilePostsComponent);
    fixture.componentRef.setInput('userID', USER_ID);
    fixture.componentRef.setInput('ownProfile', true);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('.post-tile--pending').click();
    await fixture.whenStable();
    expect(document.querySelector('.composer-file-progress')?.textContent.trim()).toBe('55%');
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.post-composer__footer button'))
      .find(b => b.textContent.trim() === (discard ? 'Delete draft' : 'Cancel upload'))!;
    button.click();
    await publishing;
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.post-tile--pending')).toBeNull();
    expect(fixture.componentInstance.hasDraftTile()).toBe(!discard);
    expect(TestBed.inject(PostDraftService).clear).toHaveBeenCalledTimes(discard ? 1 : 0);
  });

  it('keeps a rejected edit available to retry and validates the description limit', async () => {
    const component = fixture.componentInstance;
    const edit = vi.mocked(TestBed.inject(PostService).edit);
    component.editPost(POST);
    component.updateEdit({description: 'x'.repeat(501)});
    await component.savePostEdit();
    expect(edit).not.toHaveBeenCalled();
    component.updateEdit({description: '**Updated**', nsfw: true, spoilered: true});
    edit.mockRejectedValueOnce(new Error('Offline'));
    await component.savePostEdit();
    expect(component.editingPost()).toEqual(POST);
    expect(component.editModel().description).toBe('**Updated**');
    expect(component.posts()).toEqual([POST]);
    edit.mockResolvedValueOnce({...POST, ...component.editModel()});
    await component.savePostEdit();
    expect(component.editingPost()).toBeNull();
    expect(component.posts()[0]).toMatchObject({postID: POST_ID, description: '**Updated**', nsfw: true, spoilered: true});
  });

  it('keeps existing tiles mounted while refreshing after a post change', async () => {
    const component = fixture.componentInstance;
    const tile = fixture.nativeElement.querySelector('.post-tile');
    let resolve!: (value: unknown) => void;
    vi.mocked(TestBed.inject(PostService).list).mockReturnValueOnce(new Promise(done => { resolve = done; }) as never);
    component.refresh();
    fixture.detectChanges();
    expect(component.loading()).toBe(false);
    expect(fixture.nativeElement.querySelector('.post-tile')).toBe(tile);
    expect(fixture.nativeElement.querySelector('.post-grid--loading')).toBeNull();
    resolve({pinnedItems: [], items: [POST, {...POST, postID: 'second-post'}], cursor: null});
    await fixture.whenStable();
    expect(component.posts()).toHaveLength(2);
    expect(fixture.nativeElement.querySelector('.post-tile')).toBe(tile);
  });

  it('shows a visitor the post when the initial encrypted read becomes available', async () => {
    vi.useFakeTimers();
    try {
      const unavailable = Object.assign(new CentralHostError(), {status: 503});
      const list = vi.mocked(TestBed.inject(PostService).list);
      list.mockRejectedValueOnce(unavailable).mockResolvedValueOnce({pinnedItems: [], items: [POST], cursor: null});
      fixture.componentRef.setInput('ownProfile', false);
      fixture.componentRef.setInput('userID', '00000000-0000-7000-8000-000000000002');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1000);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.post-tile')).not.toBeNull();
      expect(fixture.componentInstance.loading()).toBe(false);
      expect(fixture.componentInstance.loadFailed()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains existing posts when a background refresh fails', async () => {
    vi.mocked(TestBed.inject(PostService).list).mockRejectedValueOnce(new Error('Offline'));
    fixture.componentInstance.refresh();
    await fixture.whenStable();
    expect(fixture.componentInstance.posts()).toEqual([POST]);
    expect(fixture.componentInstance.loadFailed()).toBe(false);
    expect(fixture.nativeElement.querySelector('.post-grid--loading')).toBeNull();
  });

  it('accepts iPhone media without browser MIME types and keeps the 20-file limit', () => {
    const component = fixture.componentInstance;
    component.addFiles([
      new File(['heic'], 'PHOTO.HEIC'),
      new File(['heif'], 'photo.heif', {type: 'application/octet-stream'}),
      new File(['mov'], 'VIDEO.MOV'),
      new File(['text'], 'notes.txt'),
    ]);
    expect(component.composerFiles().map(item => item.file.type))
      .toEqual(['image/heic', 'image/heif', 'video/quicktime']);
    component.addFiles(Array.from({length: 20}, (_, i) => new File(['heic'], `${i}.HEIC`)));
    expect(component.composerFiles()).toHaveLength(20);
  });

  it('exempts Add media picker focus loss and releases it on cancel or selection', async () => {
    fixture.componentInstance.openComposer();
    await fixture.whenStable();
    const input = document.querySelector('.post-composer-dialog input[type=file]') as HTMLInputElement;
    input.addEventListener('click', event => event.preventDefault());
    const tracker = TestBed.inject(NativeDialogTracker);
    for (const outcome of ['cancel', 'change']) {
      input.click();
      expect(tracker.blurExempt()).toBe(true);
      input.dispatchEvent(new Event(outcome));
      await Promise.resolve();
      expect(tracker.blurExempt()).toBe(false);
    }
  });

  it('shows processing until the draft pipeline supplies a converted preview', async () => {
    const drafts = TestBed.inject(PostDraftService);
    vi.mocked(drafts.save).mockImplementation(async (draft, ready) => {
      ready?.(draft.media[0].id, {url:'/api/social-media/converted', mimeType:'image/webp'} as never);
    });
    const component = fixture.componentInstance;
    component.addFiles([new File(['heic'], 'PHOTO.HEIC')]);
    expect(component.composerFiles()[0].processing).toBe(true);
    expect(component.composerFiles()[0].previewUrl).toBe('');
    await fixture.whenStable();
    expect(component.composerFiles()[0].processing).toBe(false);
    expect(component.composerFiles()[0].previewUrl).toBe('/api/social-media/converted');
  });

  afterEach(() => {
    overlays.closeAll();
    fixture.destroy();
    vi.useRealTimers();
  });

  it('does not autosave the previous account after a delayed metadata read', async () => {
    const drafts = TestBed.inject(PostDraftService);
    let complete!: (value: null) => void;
    vi.mocked(drafts.loadMetadata).mockReturnValue(new Promise(resolve => { complete = resolve; }));
    fixture.componentInstance.composerModel.set({description: 'Private previous account text', audience: 'followers'});
    fixture.componentInstance.onDescriptionInput('Private previous account text');
    vi.spyOn(TestBed.inject(ApiService), 'sessionToken').mockReturnValue('another-account-session');
    complete(null);
    await fixture.whenStable();
    expect(drafts.save).not.toHaveBeenCalled();
  });

  it('closes the deleted post even if a live refresh selects another post during deletion', async () => {
    const component = fixture.componentInstance;
    Object.assign(TestBed.inject(ActivatedRoute).snapshot, {queryParamMap: convertToParamMap({postID: POST_ID})});
    component.selectedPostID.set(POST_ID);
    component.postPendingDeletion.set(POST);
    vi.mocked(TestBed.inject(PostService).remove).mockImplementation(async () => {
      component.selectedPostID.set('00000000-0000-7000-8000-000000000003');
    });
    await component.confirmDelete();
    expect(component.selectedPostID()).toBeNull();
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([], expect.objectContaining({queryParams: {postID: null}}));
  });

  it('opens a centered selected-post stage above the action drawer after a touch long press', async () => {
    vi.useFakeTimers();
    const component = fixture.componentInstance;
    const tile = fixture.nativeElement.querySelector('.post-tile') as HTMLButtonElement;

    component.onPostPointerDown({
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      pointerId: 1,
      clientX: 40,
      clientY: 40,
      currentTarget: tile,
    } as unknown as PointerEvent, POST);
    vi.advanceTimersByTime(component.longPressDuration);
    await fixture.whenStable();

    expect(component.postActionsOpen()).toBe(true);
    expect(component.actionPost()).toBe(POST);
    expect(overlays.entries()).toHaveLength(1);
    expect(overlays.entries()[0].config).toMatchObject({
      position: 'center',
      panelClass: 'post-actions-overlay',
      width: '100dvw',
      height: '100dvh',
      ariaLabel: 'Post actions',
    });
    expect(overlays.entries()[0].config).not.toHaveProperty('backdropSpotlightAnchor');

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    component.onPostTileClick(click, POST);
    expect(click.defaultPrevented).toBe(true);
  });

  it('cancels the long press when the touch moves', () => {
    vi.useFakeTimers();
    const component = fixture.componentInstance;
    const tile = fixture.nativeElement.querySelector('.post-tile') as HTMLButtonElement;
    const pointerDown = {
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      pointerId: 2,
      clientX: 20,
      clientY: 20,
      currentTarget: tile,
    } as unknown as PointerEvent;

    component.onPostPointerDown(pointerDown, POST);
    component.onPostPointerMove({
      pointerId: 2,
      clientX: 40,
      clientY: 40,
    } as PointerEvent);
    vi.advanceTimersByTime(component.longPressDuration);

    expect(component.postActionsOpen()).toBe(false);
    expect(overlays.entries()).toHaveLength(0);
  });

  it('waits for the reverse transition before running a post mutation', async () => {
    vi.useFakeTimers();
    const component = fixture.componentInstance;
    const tile = fixture.nativeElement.querySelector('.post-tile') as HTMLButtonElement;
    vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue({
      left: 20,
      top: 120,
      width: 100,
      height: 133,
      right: 120,
      bottom: 253,
      x: 20,
      y: 120,
      toJSON: () => ({}),
    });

    component.onPostPointerDown({
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      pointerId: 3,
      clientX: 40,
      clientY: 140,
      currentTarget: tile,
    } as unknown as PointerEvent, POST);
    vi.advanceTimersByTime(component.longPressDuration);

    const preview = document.createElement('div');
    preview.dataset['postActionsPreview'] = POST_ID;
    vi.spyOn(preview, 'getBoundingClientRect').mockReturnValue({
      left: 120,
      top: 220,
      width: 160,
      height: 213,
      right: 280,
      bottom: 433,
      x: 120,
      y: 220,
      toJSON: () => ({}),
    });
    let finishPreview!: () => void;
    const previewFinished = new Promise<void>((resolve) => {
      finishPreview = resolve;
    });
    const previewAnimation = {
      cancel: vi.fn(),
      finished: previewFinished,
    } as unknown as Animation;
    Object.defineProperties(preview, {
      animate: { value: vi.fn().mockReturnValue(previewAnimation) },
      getAnimations: { value: vi.fn().mockReturnValue([]) },
    });

    const drawer = document.createElement('div');
    drawer.dataset['postActionsDrawer'] = POST_ID;
    const drawerAnimation = {
      cancel: vi.fn(),
      finished: Promise.resolve(),
    } as unknown as Animation;
    Object.defineProperties(drawer, {
      animate: { value: vi.fn().mockReturnValue(drawerAnimation) },
      getAnimations: { value: vi.fn().mockReturnValue([]) },
    });
    document.body.append(preview, drawer);

    const pinAction = component.togglePinFromPostActions();
    await Promise.resolve();

    expect(setPinned).not.toHaveBeenCalled();

    finishPreview();
    await pinAction;

    expect(setPinned).toHaveBeenCalledWith(POST_ID, true);
    expect(component.postActionsOpen()).toBe(false);

    preview.remove();
    drawer.remove();
  });

  it('reorders unpinned posts, saves them, and restores a cancelled edit', async () => {
    const component = fixture.componentInstance;
    const second = {
      ...POST,
      postID: '00000000-0000-7000-8000-000000000003',
    } as ProfilePost;
    component.posts.set([POST, second]);

    await component.beginReordering();
    component.reorderPosts({
      item: { data: POST },
      previousIndex: 0,
      currentIndex: 1,
    } as never);

    expect(component.posts().map((post) => post.postID)).toEqual([second.postID, POST_ID]);
    expect(component.hasReorderChanges()).toBe(true);
    await expect(component.saveReordering()).resolves.toBe(true);
    expect(reorder).toHaveBeenCalledWith([second, POST]);
    expect(component.reordering()).toBe(false);

    await component.beginReordering();
    component.reorderPosts({
      item: { data: second },
      previousIndex: 0,
      currentIndex: 1,
    } as never);
    component.cancelReordering();
    expect(component.posts().map((post) => post.postID)).toEqual([second.postID, POST_ID]);
  });

  it('keeps pinned posts locked during reorder mode', async () => {
    const component = fixture.componentInstance;
    const pinned = { ...POST, pinned: true } as ProfilePost;
    const second = {
      ...POST,
      postID: '00000000-0000-7000-8000-000000000003',
    } as ProfilePost;
    component.posts.set([pinned, second]);

    await component.beginReordering();
    component.reorderPosts({
      item: { data: pinned },
      previousIndex: 0,
      currentIndex: 1,
    } as never);

    expect(component.posts()).toEqual([pinned, second]);
  });

  it('closes the post viewer before desktop menu reordering begins', async () => {
    const component = fixture.componentInstance;
    component.selectedPostID.set(POST_ID);

    await component.beginReorderingFromPostMenu();

    expect(component.selectedPostID()).toBeNull();
    expect(component.reordering()).toBe(true);
  });
});
