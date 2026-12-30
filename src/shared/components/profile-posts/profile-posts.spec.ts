import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import {ContentSharingService} from '@core/services/content-sharing.service';
import {NotificationCountService} from '@core/services/notification-count.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';
import {LoginService} from '@core/services/login.service';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {UserService} from '@core/services/user.service';
import {ActiveStories} from '@core/services/posts/active-stories';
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
import {estimateVideoEdit, hasPostVideoAudio, VideoTooLarge} from '@core/services/posts/post-video';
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

describe('Video size estimates after an edit', () => {
  const edit = {start: 1, end: 21, speed: 2, longEdge: 720, compression: 50, audioBitrate: 128000};
  const previous = {edit, bitrate: 800000, bytes: 1160000};

  it('adjusts the measured size for the output duration and the new audio rate', () => {
    expect(estimateVideoEdit({...edit, audioBitrate: 0}, previous.bitrate, previous)).toBe(1000000);
    expect(estimateVideoEdit({...edit, audioBitrate: 64000}, previous.bitrate, previous)).toBe(1080000);
  });

  it('keeps a measured bitrate floor for small changes and discards unrelated measurements', () => {
    const limited = {...previous, bytes: 2560000};
    expect(estimateVideoEdit({...edit, compression: 51}, 778124, limited)).toBe(limited.bytes);
    for (const change of [{start: 2}, {end: 8}, {speed: 1}, {longEdge: 500}, {compression: 75}]) {
      expect(estimateVideoEdit({...edit, ...change}, previous.bitrate, limited)).toBeNull();
    }
  });
});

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
        {provide: ActiveStories, useValue: {authorIDs:signal(new Set([USER_ID])),viewedAuthors:signal(new Set()),enteringAuthors:signal(new Set())}},
        {provide: MessageForwardingService, useValue: {}},
        {provide: PostShareDestinations, useValue: {}},
        {provide: ContentSharingService, useValue: {}},
        {provide: NotificationCountService, useValue: {observe: () => () => {}}},
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: AccountPresenceService, useValue: {retain: () => () => {}}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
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
            countVisible: vi.fn().mockResolvedValue(0),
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
            recoverAfterUploadFailure: vi.fn(() => { uploading.set(false); return null; }),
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

  it.runIf(typeof File.prototype.arrayBuffer === 'function')('shows and uploads 20 photos while the first is still pending', async () => {
    const {userEvent} = await import('vitest/browser');
    const composer = fixture.componentInstance;
    const png = document.createElement('canvas').toDataURL();
    const bytes = Uint8Array.from(atob(png.split(',')[1]), c => c.charCodeAt(0));
    const files = Array.from({length:20}, (_, i) => new File([bytes], i+'.png', {type:'image/png'}));
    const scopeId = 'scope_' + 'a'.repeat(52);
    let published: string[] | undefined;
    vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210', hostToken:'b'.repeat(64)});
    const originalFetch = window.fetch;
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, options?: RequestInit) => {
      const route = String(url);
      if (route.endsWith('/v1/posts/prepare')) return Response.json({scopeId,requestId:JSON.parse(String(options?.body)).requestId});
      if (route.endsWith('/v1/posts/publish')) {
        published = JSON.parse(String(options?.body)).attachments;
        return Response.json({scopeId,operationId:'operation',sequence:'1',followersOnly:true});
      }
      if (route.endsWith('/v1/server/session')) return Response.json({authenticated:true,identityId:USER_ID,deviceId:'device',expiresAt:'1'});
      return originalFetch(url, options);
    });
    let showFirst!: () => void, uploadFirst!: () => void;
    const preview = new Promise<void>(resolve => {showFirst = resolve;});
    const transfer = new Promise<void>(resolve => {uploadFirst = resolve;});
    const id = (file: File) => 'blob_' + String.fromCharCode(97 + parseInt(file.name)).repeat(52);
    Object.assign(TestBed.inject(MediaService), {
      prepareUploadFile: async (file: File) => file,
      APILoadMediaAssetByID: async () => ({url:png}),
      uploadCentralFile: async (_scope: string, file: File, _request: string, report: (n:number) => void, remote:boolean) => {
        if (file.name === '0.png') await (remote ? transfer : preview);
        report(100);
        return id(file);
      },
    });
    Object.assign(TestBed.inject(ApiService), {put:vi.fn()});
    const drafts = TestBed.runInInjectionContext(() => new PostDraftService());
    const posts = TestBed.runInInjectionContext(() => new PostService());
    vi.mocked(TestBed.inject(PostService).publishFiles).mockImplementation(posts.publishFiles.bind(posts));
    const service = TestBed.inject(PostDraftService);
    vi.mocked(service.save).mockImplementation(async (draft, ...args) => {
      await drafts.save(draft, ...args);
      vi.mocked(service.load).mockResolvedValue(draft);
    });
    composer.openComposer();
    await fixture.whenStable();
    try {
      await userEvent.upload(document.querySelector<HTMLInputElement>('.composer-add input')!, files);
      await vi.waitFor(() => expect(document.querySelectorAll('.composer-media figure img')).toHaveLength(20));
      await vi.waitFor(() => expect(document.querySelectorAll('.composer-media figure > .composer-media-status[role=status]')).toHaveLength(1));
      expect(composer.canSubmit()).toBe(false);
      showFirst();
      await vi.waitFor(() => expect(composer.canSubmit()).toBe(true));
      composer.setAudience('followers');
      await userEvent.click(document.querySelector<HTMLButtonElement>('.post-composer__footer button[type=submit]')!);
      const notifications = TestBed.inject(PostNotificationService);
      // Draft persistence and poster generation for all 20 photos precede transfer.
      await vi.waitFor(() => {
        expect(notifications.recoverAfterUploadFailure).not.toHaveBeenCalled();
        expect(document.querySelectorAll('.composer-file-progress[aria-label="Uploaded"]')).toHaveLength(19);
      }, {timeout: 10000});
      expect(TestBed.inject(PostNotificationService).uploadProgress()).toBe(95);
      expect(published).toBeUndefined();
      uploadFirst();
      await vi.waitFor(() => {
        expect(notifications.recoverAfterUploadFailure).not.toHaveBeenCalled();
        expect(composer.composerOpen()).toBe(false);
      }, {timeout: 5000});
      expect(published).toEqual(files.map(id));
    } finally {
      showFirst();
      uploadFirst();
      window.dispatchEvent(new Event('pagehide'));
    }
  });

  const videoPath = (import.meta as ImportMeta & {env?: Record<string, string>}).env?.['VITE_POST_VIDEO'];
  it.runIf(videoPath)('edits a real oversized video through the draft pipeline', async () => {
    const {page, userEvent} = await import('vitest/browser');
    const api = TestBed.inject(ApiService);
    Object.assign(api, {get: async () => null, put: vi.fn()});
    const upload = vi.fn().mockResolvedValue('video-id');
    Object.assign(TestBed.inject(MediaService), {
      prepareVideoUpload: MediaService.prototype.prepareVideoUpload,
      uploadCentralFile: upload, APILoadMediaAssetByID: async () => ({url:'/api/social-media/converted'}),
    });
    const service = TestBed.runInInjectionContext(() => new PostDraftService());
    vi.mocked(TestBed.inject(PostDraftService).save).mockImplementation(service.save.bind(service));
    vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210', hostToken:'b'.repeat(64)});
    const originalFetch = window.fetch;
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, options?: RequestInit) => {
      if (!String(url).endsWith('/v1/posts/prepare')) return originalFetch(url, options);
      return Response.json({requestId:JSON.parse(String(options?.body)).requestId, scopeId:'scope_' + 'a'.repeat(52)});
    });
    const composer = fixture.componentInstance;
    composer.openComposer();
    await fixture.whenStable();
    await userEvent.upload(document.querySelector<HTMLInputElement>('.composer-add input')!, videoPath!);
    await vi.waitFor(() => expect(composer.composerFiles()[0]?.processing).toBe(false), {timeout:85000});
    await fixture.whenStable();
    expect(document.querySelector('.composer-video'), document.querySelector('.composer-media')?.textContent).toBeTruthy();
    expect(composer.composerFiles()[0].tooLarge).toBe(true);
    expect(upload).not.toHaveBeenCalled();
    await userEvent.click(document.querySelector<HTMLButtonElement>('.composer-video')!);
    await vi.waitFor(() => expect(document.querySelector('.estimate ng-icon')).toBeTruthy());
    const estimate = document.querySelector<HTMLElement>('.video-editor hlm-dialog-footer .estimate')!;
    const sizeInMB = () => {
      const [amount, unit] = estimate.textContent.trim().split(' ');
      return Number(amount) * (unit === 'KB' ? 1 / 1024 : unit === 'GB' ? 1024 : 1);
    };
    expect(estimate.textContent.trim()).toMatch(/^\d+\.\d MB$/);
    expect(estimate.getBoundingClientRect().right).toBeLessThan(estimate.nextElementSibling!.getBoundingClientRect().left);
    await userEvent.hover(estimate.querySelector('[role="img"]')!);
    await vi.waitFor(() => expect(document.querySelector('[role="tooltip"]')?.textContent)
      .toContain('over the 100 MB limit'), {timeout:2500});
    const strip = document.querySelector<HTMLCanvasElement>('.filmstrip')!;
    await vi.waitFor(() => expect(strip.getContext('2d')!.getImageData(2,2,1,1).data[3]).toBe(255), {timeout:5000});
    const editor = document.querySelector<HTMLElement>('.video-editor')!;
    const tools = editor.querySelectorAll<HTMLButtonElement>('.video-tools button');
    const preview = editor.querySelector<HTMLVideoElement>('video')!;
    const originalViewport = [window.innerWidth, window.innerHeight] as const;
    const height = editor.offsetHeight;
    try {
      for (const [width, height] of [[390, 667], [1366, 768], [1440, 1080]]) {
        await page.viewport(width, height);
        await vi.waitFor(() => {
          expect(window.innerHeight).toBe(height);
          expect(editor.offsetHeight).toBeGreaterThanOrEqual(height - 36);
          const area = preview.closest<HTMLElement>('.preview')!;
          expect(getComputedStyle(area).backgroundColor).toBe('rgba(0, 0, 0, 0)');
          expect(getComputedStyle(preview).objectFit).toBe('contain');
          const ratio = preview.videoWidth / preview.videoHeight;
          const frameHeight = Math.min(preview.clientHeight, preview.clientWidth / ratio);
          expect(frameHeight).toBeCloseTo(Math.min(area.clientHeight, area.clientWidth / ratio), -1);
          if (ratio < 1 && height === 1080) expect(frameHeight).toBeGreaterThan(750);
          expect(editor.scrollHeight).toBeLessThanOrEqual(editor.clientHeight + 1);
          expect(editor.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
          expect(editor.querySelector('hlm-dialog-footer')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
        });
      }
    } finally {
      await page.viewport(...originalViewport);
      await vi.waitFor(() => {
        expect([window.innerWidth, window.innerHeight]).toEqual(originalViewport);
        expect(editor.offsetHeight).toBe(height);
      });
    }
    expect([...tools].map(button => button.textContent.trim())).toEqual(['Trim', 'Resolution', 'Quality', 'Audio', 'Speed']);
    const editedTools = () => [...tools].filter(tool => tool.querySelector('.edit-dot')).map(tool => tool.textContent.trim());
    const reset = () => editor.querySelector<HTMLButtonElement>('.reset-tool');
    expect(editedTools()).toEqual([]);
    expect(reset()).toBeNull();
    await userEvent.click(tools[3]);
    expect(editor.offsetHeight).toBe(height);
    expect(preview.muted).toBe(false);
    const originalSize = parseFloat(estimate.textContent);
    await userEvent.click(tools[4]);
    const speed = editor.querySelector<HTMLElement>('.setting [role=slider]')!;
    speed.focus();
    await userEvent.keyboard('{ArrowRight}');
    await vi.waitFor(() => expect(preview.playbackRate).toBe(1.25));
    expect(editedTools()).toEqual(['Speed']);
    expect(parseFloat(estimate.textContent)).toBeLessThan(originalSize);
    await userEvent.click(reset()!);
    expect(preview.playbackRate).toBe(1);
    expect(editedTools()).toEqual([]);
    await userEvent.click(tools[3]);
    const remove = editor.querySelector<HTMLElement>('#remove-video-audio')!;
    await userEvent.click(editor.querySelector('[brnSliderTrack]')!);
    const reducedSize = parseFloat(estimate.textContent);
    expect(reducedSize).toBeLessThan(originalSize);
    await userEvent.click(remove);
    expect(preview.muted).toBe(true);
    expect(parseFloat(estimate.textContent)).toBeLessThan(reducedSize);
    await userEvent.click(remove);
    expect(preview.muted).toBe(false);
    expect(parseFloat(estimate.textContent)).toBe(reducedSize);
    await userEvent.click(remove);
    expect(editedTools()).toEqual(['Audio']);
    await userEvent.click(reset()!);
    expect(preview.muted).toBe(false);
    expect(parseFloat(estimate.textContent)).toBe(originalSize);
    expect(editedTools()).toEqual([]);
    await userEvent.click(remove);
    await userEvent.click(tools[0]);
    const handle = (side:string) => document.querySelector<HTMLElement>('.trim-' + side)!;
    expect(document.querySelector('.trim .times')).toBeNull();
    const tooltip = (side:string) => getComputedStyle(handle(side), '::before').content;
    for (const side of ['start', 'end']) {
      expect(tooltip(side)).toBe('none');
      await userEvent.hover(handle(side));
      expect(tooltip(side)).toBe(JSON.stringify(handle(side).getAttribute('aria-valuetext')));
      await userEvent.hover(strip);
      expect(tooltip(side)).toBe('none');
    }
    let dragTime = '';
    handle('start').addEventListener('pointermove', event => {
      if (event.buttons) dragTime = tooltip('start');
    });
    await userEvent.dragAndDrop(handle('start'), strip, {targetPosition:{x:strip.clientWidth * .25, y:20}});
    expect(dragTime).toMatch(/\d+:\d\d\.\d/);
    await userEvent.dragAndDrop(handle('end'), strip, {targetPosition:{x:strip.clientWidth * .35, y:20}});
    await userEvent.hover(handle('end'));
    expect(tooltip('end')).toBe(JSON.stringify(handle('end').getAttribute('aria-valuetext')));
    const seconds = (side:string) => Number(handle(side).getAttribute('aria-valuenow'));
    expect(seconds('start')).toBeGreaterThan(40);
    expect(seconds('end')).toBeLessThan(90);
    expect(editedTools()).toEqual(['Trim', 'Audio']);
    expect(reset()).toBeNull();
    await vi.waitFor(() => expect(estimate.querySelector('ng-icon')).toBeNull());
    expect(sizeInMB()).toBeLessThan(100);
    const marker = document.querySelector<HTMLElement>('.timeline .playhead')!;
    expect(preview.controls).toBe(false);
    // A completed seek can land just inside the end of the trimmed range.
    preview.currentTime = seconds('end') - .001;
    await vi.waitFor(() => expect(preview.seeking).toBe(false), {timeout:5000});
    await userEvent.click(preview);
    await vi.waitFor(() => {
      expect(preview.paused).toBe(false);
      expect(preview.currentTime).toBeGreaterThan(seconds('start') + .2);
      expect(preview.currentTime).toBeLessThan(seconds('end') - .1);
      expect(parseFloat(marker.style.left)).toBeCloseTo(100 * preview.currentTime / preview.duration, 1);
    }, {timeout:5000});
    const initialPosition = parseFloat(marker.style.left);
    await vi.waitFor(() => expect(parseFloat(marker.style.left)).toBeGreaterThan(initialPosition));
    await userEvent.click(preview);
    expect(preview.paused).toBe(true);
    await vi.waitFor(() => expect(parseFloat(marker.style.left)).toBeCloseTo(100 * preview.currentTime / preview.duration, 2));
    const expectedDuration = seconds('end') - seconds('start');
    for (const index of [1, 2, 0, 1]) {
      await userEvent.click(tools[index]);
      expect(editor.offsetHeight).toBe(height);
      expect(tools[index].getAttribute('aria-pressed')).toBe('true');
      expect(strip.checkVisibility()).toBe(index === 0);
      expect(!!editor.querySelector('hlm-slider[aria-label="Resolution"]')).toBe(index === 1);
      expect(!!editor.querySelector('hlm-slider[aria-label="Quality"]')).toBe(index === 2);
    }
    const resolution = editor.querySelector<HTMLElement>('.setting')!;
    const originalResolution = `${preview.videoWidth} × ${preview.videoHeight}`;
    expect(resolution.textContent.trim()).toBe(originalResolution);
    const previousSize = sizeInMB();
    await userEvent.click(resolution.querySelector('[brnSliderTrack]')!);
    const [width, heightPx] = resolution.textContent.trim().split(' × ').map(Number);
    const longEdge = Math.max(width, heightPx);
    expect(longEdge).toBeGreaterThan(854);
    expect(longEdge).toBeLessThan(1280);
    expect(Math.abs(Math.min(width, heightPx) - longEdge * 9 / 16)).toBeLessThanOrEqual(1);
    expect(sizeInMB()).toBeLessThan(previousSize);
    expect(editedTools()).toEqual(['Trim', 'Resolution', 'Audio']);
    await userEvent.click(reset()!);
    expect(resolution.textContent.trim()).toBe(originalResolution);
    expect(editedTools()).toEqual(['Trim', 'Audio']);
    const changeTime = performance.now();
    await userEvent.click(resolution.querySelector('[brnSliderTrack]')!);
    await userEvent.click(tools[2]);
    await userEvent.click(tools[1]);
    expect(editor.querySelector('.setting')!.textContent.trim()).toBe(`${width} × ${heightPx}`);
    // Capture the last displayed estimate before the deadline, even if encoding continues.
    let earlyMB: number | undefined;
    await vi.waitFor(() => {
      if (performance.now() - changeTime < 5000 && !estimate.dataset['status']?.includes('Target')) {
        earlyMB = sizeInMB();
      }
      expect(estimate.getAttribute('aria-label')).toBe('File size');
    }, {timeout:15000});

    const measuredBytes = Number(estimate.dataset['bytes']);
    expect(measuredBytes).toBeGreaterThan(0);
    expect(earlyMB).toBeDefined();
    expect(Math.abs(earlyMB! * 1024 ** 2 / measuredBytes - 1)).toBeLessThanOrEqual(.05);
    expect(sizeInMB()).toBeCloseTo(measuredBytes / 1024 ** 2, 1);
    await userEvent.click(document.querySelector<HTMLButtonElement>('.video-editor hlm-dialog-footer button:last-child')!);
    await vi.waitFor(() => expect(composer.canSubmit()).toBe(true), {timeout:15000});
    expect(upload.mock.calls[0][1].size).toBe(measuredBytes);
    expect(upload.mock.calls[0][1].size).toBeLessThan(100 * 1024 * 1024);
    expect(await hasPostVideoAudio(upload.mock.calls[0][1])).toBe(false);
    const output = document.createElement('video');
    output.src = URL.createObjectURL(upload.mock.calls[0][1]);
    try {
      await vi.waitFor(() => expect(output.videoWidth).toBe(width));
      expect(output.videoHeight).toBe(heightPx);
      expect(Math.abs(output.duration - expectedDuration)).toBeLessThan(.2);
    } finally { URL.revokeObjectURL(output.src); }
    expect(document.querySelector('.composer-media [role=alert]')).toBeNull();
    expect(composer.composerOpen()).toBe(true);
    window.dispatchEvent(new Event('pagehide'));
  }, 110000);

  it('keeps only the oversized video editable above the open composer and blocks sharing', async () => {
    const composer = fixture.componentInstance;
    if (!URL.createObjectURL) {
      vi.stubGlobal('URL', class extends URL {
        static override createObjectURL() { return 'blob:video'; }
        static override revokeObjectURL() {}
      });
    }
    const photo = new File(['photo'], 'photo.png', {type:'image/png'});
    const source = new File(['video'], 'long.mp4', {type:'video/mp4'});
    vi.mocked(TestBed.inject(PostDraftService).save).mockImplementation(async (draft, ready, _, failed) => {
      for (const item of draft.media) {
        if (item.blob === source) failed?.(item.id, new VideoTooLarge());
        else ready?.(item.id, {url:'/api/social-media/converted'} as never);
      }
    });
    composer.addFiles([source, photo]);
    await fixture.whenStable();
    expect(document.querySelectorAll('.composer-media figure [role=alert]')).toHaveLength(1);
    expect(document.querySelector('.composer-media figure [role=alert]')?.textContent).toContain('100 MB');
    expect(composer.canSubmit()).toBe(false);
    document.querySelector<HTMLButtonElement>('.composer-video')!.click();
    await fixture.whenStable();
    expect(document.querySelector('.video-editor video')).toBeTruthy();
    const title = document.querySelector<HTMLElement>('.video-editor hlm-dialog-header h2')!;
    expect(title.textContent).toBe(`Edit ${source.name}`);
    expect(document.querySelector('.video-editor hlm-dialog-header p')).toBeNull();
    if (title.clientWidth) {
      const height = title.clientHeight;
      title.textContent = 'Edit ' + 'long-filename-'.repeat(20) + '.mp4';
      expect(title.clientHeight).toBe(height);
      expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
      expect(title.getBoundingClientRect().right).toBeLessThan(
        document.querySelector('.video-editor > button[hlmDialogClose]')!.getBoundingClientRect().left);
      title.textContent = `Edit ${source.name}`;
    }
    expect(composer.composerOpen()).toBe(true);
    const video = document.querySelector<HTMLVideoElement>('.video-editor video')!;
    Object.defineProperties(video, {videoWidth:{value:1920}, videoHeight:{value:1080}, duration:{value:500}});
    video.dispatchEvent(new Event('loadedmetadata'));
    await fixture.whenStable();
    const tools = document.querySelectorAll<HTMLButtonElement>('.video-tools button');
    expect(tools[0].getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelectorAll('.trim [role=slider]')).toHaveLength(2);
    const editor = video.closest<HTMLElement>('.video-editor')!;
    const preview = editor.querySelector<HTMLElement>('.preview')!;
    const layout = () => [editor.offsetHeight, preview.offsetHeight, tools[0].offsetTop];
    const beforeError = layout();
    video.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(preview.querySelector('[role=alert]')?.textContent).toBe('This video cannot be previewed on this device.');
    expect(editor.querySelector(':scope > [role=alert]')).toBeNull();
    expect(layout()).toEqual(beforeError);
    const filmstripHeight = document.querySelector<HTMLElement>('.video-editor .filmstrip')!.offsetHeight;
    tools[1].click();
    await fixture.whenStable();
    const resolution = document.querySelector('.video-editor .setting')!;
    expect(resolution.clientHeight).toBe(filmstripHeight);
    const thumb = resolution.querySelector<HTMLElement>('[role=slider]')!;
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft', bubbles:true}));
    await fixture.whenStable();
    expect(resolution.textContent.trim()).toBe('1918 × 1078');
    expect(preview.querySelector('[role=alert]')).toBeTruthy();
    tools[2].click();
    await fixture.whenStable();
    const setting = document.querySelector('.video-editor .setting')!;
    expect(setting.clientHeight).toBe(filmstripHeight);
    const bitrate = setting.textContent.trim();
    expect(tools[2].textContent.trim()).toBe('Quality');
    expect(setting.querySelector('.reset-tool')?.getAttribute('aria-label')).toBe('Reset Quality');
    expect(bitrate).toMatch(/^\d+\.\d{2} Mbps$/);
    if (tools[2].offsetWidth) {
      const {userEvent} = await import('vitest/browser');
      const footer = document.querySelector('.video-editor hlm-dialog-footer')!;
      const rowHeight = footer.getBoundingClientRect().top - setting.getBoundingClientRect().bottom;
      expect(rowHeight).toBeLessThanOrEqual(4 * parseFloat(getComputedStyle(document.documentElement).fontSize));
      for (const tool of tools) {
        expect(tool.scrollHeight).toBeLessThanOrEqual(tool.clientHeight);
        expect(tool.scrollWidth).toBeLessThanOrEqual(tool.clientWidth);
        await userEvent.hover(tool);
        await vi.waitFor(() => expect(getComputedStyle(tool).backgroundColor).not.toBe('rgba(0, 0, 0, 0)'));
        expect(tools[2].getAttribute('aria-pressed')).toBe('true');
      }
      await userEvent.hover(setting);
      await vi.waitFor(() => {
        const selected = getComputedStyle(tools[2]);
        expect(selected.color).not.toBe(getComputedStyle(tools[0]).color);
        expect(selected.backgroundColor).toBe('rgba(0, 0, 0, 0)');
        expect(selected.borderTopColor).toBe('rgba(0, 0, 0, 0)');
      });
    }
    const estimate = document.querySelector('.video-editor hlm-dialog-footer .estimate')!;
    expect(estimate.querySelector('ng-icon')).toBeTruthy();
    const range = document.querySelector<HTMLElement>('.video-editor hlm-slider [role=slider]')!;
    range.dispatchEvent(new KeyboardEvent('keydown', {key:'End', bubbles:true}));
    await fixture.whenStable();
    expect(parseFloat(setting.textContent)).toBeGreaterThan(parseFloat(bitrate));
    expect(estimate.textContent.trim()).toMatch(/^1\.\d+ GB$/);
    expect(estimate.querySelector('ng-icon')).toBeTruthy();
    expect(tools[2].querySelector('.edit-dot')).toBeTruthy();
    setting.querySelector<HTMLButtonElement>('.reset-tool')!.click();
    await fixture.whenStable();
    expect(setting.textContent.trim()).toBe(bitrate);
    expect(tools[2].querySelector('.edit-dot')).toBeNull();
    expect(tools[1].querySelector('.edit-dot')).toBeTruthy();
    range.dispatchEvent(new KeyboardEvent('keydown', {key:'Home', bubbles:true}));
    await fixture.whenStable();
    expect(parseFloat(setting.textContent)).toBeLessThan(parseFloat(bitrate));
    expect(estimate.querySelector('ng-icon')).toBeNull();
    expect(estimate.textContent.trim()).toMatch(/^\d+\.\d MB$/);
    tools[0].click();
    await fixture.whenStable();
    const endHandle = document.querySelector('.trim-end')!;
    endHandle.dispatchEvent(new KeyboardEvent('keydown', {key:'Home', bubbles:true}));
    await fixture.whenStable();
    expect(estimate.textContent.trim()).toMatch(/^\d+\.\d KB$/);
    expect(estimate.querySelector('ng-icon')).toBeNull();
    endHandle.dispatchEvent(new KeyboardEvent('keydown', {key:'End', bubbles:true}));
    await fixture.whenStable();
    expect(tools[0].querySelector('.edit-dot')).toBeNull();
    expect(estimate.textContent.trim()).toMatch(/^\d+\.\d MB$/);
    const edited = new File(['small'], 'long.mp4', {type:'video/mp4'});
    composer.applyVideoEdit(composer.composerFiles()[0], edited);
    await fixture.whenStable();
    expect(composer.composerFiles().map(item => item.file)).toEqual([edited, photo]);
    expect(composer.canSubmit()).toBe(true);
    expect(document.querySelector('.composer-media [role=alert]')).toBeNull();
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
      expect.objectContaining({description:'Finish this later', media:[]}),
      expect.any(Function), expect.any(Function), expect.any(Function));
    const tile = fixture.nativeElement.querySelector('.post-tile--draft') as HTMLButtonElement;
    expect(tile.textContent.trim()).toBe('Draft');
    const label = tile.querySelector<HTMLElement>('.post-tile__metrics')!;
    if (tile.offsetWidth) {
      const bounds = tile.getBoundingClientRect();
      const rect = label.getBoundingClientRect();
      expect(rect.right).toBeCloseTo(bounds.right - parseFloat(getComputedStyle(label).right), 0);
      expect(rect.top).toBeCloseTo(bounds.top + parseFloat(getComputedStyle(label).top), 0);
    }
    tile.click();
    await fixture.whenStable();
    expect(component.composerOpen()).toBe(true);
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
    vi.unstubAllGlobals();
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

  it('keeps the themed cover skeleton visible through media processing until the image loads', async () => {
    const cover = {mediaID: 'blob_' + 'a'.repeat(52), mimeType: 'image/png', url: '',
      uploadStatus: 'processing'} as ProfilePost['media'][number];
    const asset = signal<typeof cover | undefined>(undefined);
    Object.assign(TestBed.inject(MediaService), {getMediaAssetByID: asset, APILoadMediaAssetByID: async () => asset()});
    const root = fixture.nativeElement as HTMLElement;
    root.style.setProperty('--profile-loading-fill', 'rgb(80, 20, 35)');
    fixture.componentInstance.posts.set([{...POST, media: [cover, {...cover, mediaID: 'blob_' + 'b'.repeat(52)} as typeof cover]}]);
    await fixture.whenStable();
    const tile = root.querySelector<HTMLElement>('.post-tile')!;
    const skeleton = tile.querySelector('app-skeleton')!;
    expect(skeleton).toBeTruthy();
    asset.set(cover);
    await fixture.whenStable();
    expect(tile.textContent).not.toContain('Media processing');
    expect(tile.querySelector('app-skeleton')).toBe(skeleton);
    expect(tile.querySelector('.post-tile__count')?.textContent.trim()).toBe('2');
    if (tile.offsetWidth) expect(getComputedStyle(skeleton).backgroundColor).toBe('rgb(80, 20, 35)');
    asset.set({...cover, uploadStatus: 'ready', url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>'});
    await fixture.whenStable();
    if (!tile.offsetWidth) tile.querySelector('img')?.dispatchEvent(new Event('load'));
    await vi.waitFor(() => expect(tile.querySelector('img.loaded')).toBeTruthy());
    expect(tile.querySelector('app-skeleton')).toBeNull();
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

  it('keeps the owner context menu off visitor and reorder tiles', async () => {
    const component = fixture.componentInstance;
    const rightClick = () => fixture.nativeElement.querySelector('.post-tile').dispatchEvent(
      new MouseEvent('contextmenu', {button: 2, bubbles: true, cancelable: true}),
    );
    fixture.componentRef.setInput('ownProfile', false);
    await fixture.whenStable();
    expect(rightClick()).toBe(true);
    expect(document.querySelector('[role="menu"][aria-label="Post actions"]')).toBeNull();
    fixture.componentRef.setInput('ownProfile', true);
    await fixture.whenStable();
    await component.beginReordering();
    await fixture.whenStable();
    expect(component.reordering()).toBe(true);
    expect(rightClick()).toBe(true);
    expect(document.querySelector('[role="menu"][aria-label="Post actions"]')).toBeNull();
  });

  it('opens a centered selected-post stage above the action drawer after a touch long press', () => {
    vi.useFakeTimers();
    const component = fixture.componentInstance;
    const tile = fixture.nativeElement.querySelector('.post-tile') as HTMLButtonElement;
    // Synthetic touch events do not register an active pointer in Chromium.
    vi.spyOn(tile, 'setPointerCapture').mockImplementation(() => {});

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
    fixture.detectChanges();
    tile.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
    expect(document.querySelector('[role="menu"][aria-label="Post actions"]')).toBeNull();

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
    vi.spyOn(tile, 'setPointerCapture').mockImplementation(() => {});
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
    vi.spyOn(tile, 'setPointerCapture').mockImplementation(() => {});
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

    expect(setPinned).toHaveBeenCalledWith(POST_ID, true, expect.objectContaining({postID: POST_ID, pinned: false}));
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

  it.runIf(typeof Element.prototype.animate === 'function').each([false, true])('expands a cropped post tile and returns to the visible post after scrolling: %s', async scroll => {
    const poster = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="teal"/></svg>');
    const photo = {mediaID: 'blob_' + 'a'.repeat(52), mimeType: 'image/png', url: poster, uploadStatus:'ready'} as ProfilePost['media'][number];
    Object.assign(TestBed.inject(MediaService), {getMediaAssetByID: () => photo, APILoadMediaAssetByID: async () => photo});
    const first: ProfilePost = {...POST, postID:'00000000-0000-7000-8000-000000000003' as ProfilePost['postID'], media:[photo], posters:[poster]};
    fixture.componentInstance.posts.set([first, {...POST, media:[photo], posters:[poster]}]);
    await fixture.whenStable();
    const tile = fixture.nativeElement.querySelectorAll('.post-tile')[1] as HTMLButtonElement;
    await tile.querySelector('img')!.decode();
    const origin = tile.getBoundingClientRect();
    const route = TestBed.inject(ActivatedRoute);
    vi.mocked(TestBed.inject(Router).navigate).mockImplementation(async (_, options) => {
      (route.queryParamMap as BehaviorSubject<ReturnType<typeof convertToParamMap>>).next(convertToParamMap(options?.queryParams ?? {}));
      return true;
    });
    tile.click();
    await vi.waitFor(() => expect(document.querySelector('.post-viewer-dialog post-feed')).toBeTruthy());
    const panel = document.querySelector<HTMLElement>('.post-viewer-dialog')!;
    const card = panel.querySelector<HTMLElement>(`[data-post-id="${POST_ID}"]`)!;
    const media = card.querySelector<HTMLElement>('.post-media-slide media-display')!;
    const controls = ['.post-card__body', '.post-stats', '.post-media-actions'].map(selector => card.querySelector(selector)!);
    const stationary = [panel, ...controls];
    const bounds = () => stationary.map(element => element.getBoundingClientRect().toJSON());
    const layout = bounds();
    expect(panel.getAnimations()).toHaveLength(0);
    const motion = media.getAnimations().find(animation => animation.effect?.getTiming().duration === 300);
    expect(motion).toBeDefined();
    const backdrop = panel.querySelector<HTMLElement>('.post-viewer-backdrop')!;
    expect(getComputedStyle(panel).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    const reveals = [...controls, backdrop].map(element => element.getAnimations()[0]);
    const seek = (time: number) => {
      for (const animation of [motion!, ...reveals]) {
        animation.pause();
        animation.currentTime = time;
      }
    };
    const opacity = () => controls.map(element => Number(getComputedStyle(element).opacity));
    seek(0);
    expect(getComputedStyle(backdrop).opacity).toBe('0');
    expect(opacity()).toEqual([0, 0, 0]);
    const start = media.getBoundingClientRect();
    expect(bounds()).toEqual(layout);
    expect(start.left + start.width / 2).toBeCloseTo(origin.left + origin.width / 2, 0);
    expect(start.top + start.height / 2).toBeCloseTo(origin.top + origin.height / 2, 0);
    expect(getComputedStyle(media).clipPath).toContain('inset');
    seek(150);
    expect(Number(getComputedStyle(backdrop).opacity)).toBeGreaterThan(0);
    expect(Number(getComputedStyle(backdrop).opacity)).toBeLessThan(1);
    expect(opacity()).toEqual([0, 0, 0]);
    expect(bounds()).toEqual(layout);
    expect(media.getBoundingClientRect().toJSON()).not.toEqual(start.toJSON());
    seek(250);
    expect(opacity().every(value => value > 0 && value < 1)).toBe(true);
    expect(bounds()).toEqual(layout);
    for (const animation of [motion!, ...reveals]) animation.finish();
    await Promise.all([motion!, ...reveals].map(animation => animation.finished));
    expect(opacity()).toEqual([1, 1, 1]);
    expect(getComputedStyle(backdrop).opacity).toBe('1');
    expect(getComputedStyle(panel).transform).toBe('none');
    expect(getComputedStyle(panel).clipPath).toBe('none');
    expect(bounds()).toEqual(layout);
    expect(getComputedStyle(media).transform).toBe('none');
    expect(getComputedStyle(media).clipPath).toBe('none');

    const target = scroll ? fixture.nativeElement.querySelector('.post-tile') as HTMLButtonElement : tile;
    const targetCard = scroll ? panel.querySelector<HTMLElement>(`[data-post-id="${first.postID}"]`)! : card;
    const targetMedia = targetCard.querySelector<HTMLElement>('.post-media-slide media-display')!;
    if (scroll) {
      await target.querySelector('img')!.decode();
      const feed = panel.querySelector<HTMLElement>('.post-feed')!;
      expect(feed.scrollTop).toBeGreaterThan(0);
      const moved = new Promise(resolve => feed.addEventListener('scroll', resolve, {once:true}));
      feed.scrollTop = 0;
      await moved;
      await fixture.whenStable();
    }
    const targetBounds = target.getBoundingClientRect();
    targetCard.querySelector<HTMLButtonElement>('[aria-label="Close posts"]')!.click();
    await fixture.whenStable();
    const exit = targetMedia.getAnimations().find(animation => animation.effect?.getTiming().duration === 260);
    expect(exit).toBeDefined();
    const closing = panel.getAnimations({subtree:true}).filter(animation =>
      animation.effect?.getTiming().duration === 260);
    for (const animation of closing) {
      animation.pause();
      animation.currentTime = 130;
    }
    expect(getComputedStyle(panel).transform).toBe('none');
    expect(Number(getComputedStyle(backdrop).opacity)).toBeGreaterThan(0);
    expect(Number(getComputedStyle(backdrop).opacity)).toBeLessThan(1);
    expect(targetMedia.getBoundingClientRect().width).toBeLessThan(layout[0].width);
    exit!.currentTime = 260;
    const end = targetMedia.getBoundingClientRect();
    expect(end.left + end.width / 2).toBeCloseTo(targetBounds.left + targetBounds.width / 2, 0);
    expect(end.top + end.height / 2).toBeCloseTo(targetBounds.top + targetBounds.height / 2, 0);
    for (const animation of closing) animation.finish();
    await vi.waitFor(() => expect(panel.isConnected).toBe(false));
  });

  it('shows a full story ring without a presence dot on the profile feed author', async () => {
    fixture.componentInstance.posts.set([POST]);
    fixture.componentInstance.selectedPostID.set(POST_ID);
    const selector = '.post-viewer-dialog .post-media-user';
    await vi.waitFor(() => expect(document.querySelector(selector + ' .story-ring')).toBeTruthy());
    expect(getComputedStyle(document.querySelector(selector + ' .story-ring')!).clipPath).toBe('none');
    expect(document.querySelector(selector + ' .status-indicator')).toBeNull();
  });

  it('carries the profile colors into the post viewer and clears them for an unthemed profile', async () => {
    fixture.componentRef.setInput('profileTheme', {
      accentColor: '#ee3355', secondaryAccentColor: '#ff8877', controlTextColor: '#ffffdd',
    });
    fixture.componentInstance.posts.set([]);
    fixture.componentInstance.selectedPostID.set(POST_ID);
    await vi.waitFor(() => expect(document.querySelector('.post-viewer-dialog post-feed')).toBeTruthy());
    const viewer = document.querySelector<HTMLElement>('.post-viewer-dialog post-feed')!;
    expect(viewer.classList.contains('profile-post-viewer--themed')).toBe(true);
    expect(viewer.style.getPropertyValue('--profile-accent')).toBe('#ee3355');
    expect(viewer.style.getPropertyValue('--profile-secondary-accent')).toBe('#ff8877');
    expect(viewer.style.getPropertyValue('--profile-control-text')).toBe('#ffffdd');
    fixture.componentRef.setInput('profileTheme', null);
    await fixture.whenStable();
    expect(viewer.classList.contains('profile-post-viewer--themed')).toBe(false);
    expect(viewer.style.getPropertyValue('--profile-accent')).toBe('');
  });

  it('closes the post viewer before desktop menu reordering begins', async () => {
    const component = fixture.componentInstance;
    component.selectedPostID.set(POST_ID);

    await component.beginReorderingFromPostMenu();

    expect(component.selectedPostID()).toBeNull();
    expect(component.reordering()).toBe(true);
  });
});
