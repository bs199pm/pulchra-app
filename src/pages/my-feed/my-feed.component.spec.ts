import {ActiveStories} from '@core/services/posts/active-stories';
import {StoryViews} from '@core/services/posts/story-views';
import {mediaDuration} from '@core/utils/gallery-duration';
import {prepareStoryMedia} from '@core/services/posts/story-media';
import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import {ContentSharingService} from '@core/services/content-sharing.service';
import {NotificationCountService} from '@core/services/notification-count.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';
import {LoginService} from '@core/services/login.service';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {UserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {EmojiService} from '@core/services/emoji.service';
import {MediaService} from '@core/services/media.service';
import {ApiService} from '@core/services/api.service';
import { TestBed } from '@angular/core/testing';
import { RealtimeService } from '@core/services/realtime.service';
import {signal} from '@angular/core';
import {provideRouter} from '@angular/router';
import {EMPTY} from 'rxjs';
import {expect, it, vi} from 'vitest';
import {centralHost} from '@core/runtime/central-host.mjs';
import {PostService} from '@core/services/posts/post.service';
import {ReportDialogService} from '@shared/components/report-dialog/report-dialog.service';
import {MyFeedComponent} from './my-feed.component';
import {UserDisplayComponent} from '@shared/components/user-display/user-display';
import {OverlayHostComponent} from '@shared/overlay/overlay-host';
import {FeedPreferences} from './feed-preferences';

it.runIf(typeof ResizeObserver !== 'undefined')('renders authorized global posts, pages on scroll and clears them on account change', async ({onTestFinished}) => {
  vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
  const host = centralHost();
  let storyChanged!: () => void;
  vi.spyOn(host.post, 'storyChanges').mockImplementation(async function* (options) {
    while (!options?.signal?.aborted) {
      await new Promise<void>(resolve => {
        storyChanged = resolve;
        options?.signal?.addEventListener('abort', () => resolve(), {once:true});
      });
      if (!options?.signal?.aborted) yield;
    }
  });
  onTestFinished(() => {vi.restoreAllMocks(); host.disconnect(); vi.unstubAllGlobals();});
  const sessionToken = signal('follower');
  const entries = ['a','b','c','d','e'].map((letter,i) => ({
    identityId:'pid_'+letter.repeat(51)+'a', operationId:'op_'+letter.repeat(51)+'a',
    sortKey:String(100-i).padStart(20,'0')+'#op_'+letter.repeat(51)+'a',
  }));
  const feed = vi.spyOn(host.post, 'feed').mockImplementation(async request => {
    const visible = sessionToken()==='follower' ? entries : entries.slice(0,1);
    const items = visible.slice(request.after ? 4 : 0, request.after ? 5 : 4);
    return {items,next:items.length===4 ? items[3].sortKey : null,readThrough:null};
  });
  const clip = {mediaID:'blob_'+'c'.repeat(51)+'a',mimeType:'video/webm',uploadStatus:'ready',url:''};
  const photo = {mediaID:'blob_'+'a'.repeat(52),mimeType:'image/png',uploadStatus:'ready',
    url:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="teal"/></svg>')};
  const storyID = 'blob_'+'d'.repeat(51)+'a';
  const storyPhoto = signal({...photo,mediaID:storyID,url:''});
  const asset = (id:string) => id===storyID ? storyPhoto() : id===clip.mediaID ? clip : photo;
  let releaseFourth!: () => void;
  const fourthReady = new Promise<void>(resolve => { releaseFourth = resolve; });
  const get = vi.fn(async (route:string, options:{query:{operationId:string}}) => {
    const entry = entries.find(item => item.operationId===options.query.operationId)!;
    expect(route).toBe('/users/'+entry.identityId+'/posts');
    if (entry === entries[3]) await fourthReady;
    return {items:[{userID:entry.identityId,postID:entry.operationId,media:[photo, {...photo, mediaID:'blob_'+'b'.repeat(51)+'a'}],state:'posted',
      audience:entry===entries[0]?'anyone':'followers',description:'Sample post',createdAt:1700000000,updatedAt:1700000000}]};
  });
  const samples = [
    {displayName:'Luna', profileTheme:previewTheme('#9355ff', '#72edff', 125), status:'online', displayNameStyle:{
      effect:'gradient', type:'horizontal', animationSpeed:5, letterSpacing:.4,
      colorStop1:'#c495ff', colorStop2:'#85e5ff', font:'permanent-marker'}},
    {displayName:'miso after midnight', status:'away'},
    {displayName:'Kai', profileTheme:previewTheme('#ff6033', '#ffe588', 15), status:'busy', displayNameStyle:{
      effect:'solid', font:'unifrakturcook', colorStop1:'#ffda95', letterSpacing:.5,
      glowColor:'#ff9955', glowRadius:4, glowIntensity:65}},
    {displayName:'juniper', profileTheme:previewTheme('#119d82', '#b9f887', 215), status:'offline'},
    {displayName:'KitsuneInTheMoonlight', status:'online', displayNameStyle:{
      effect:'gradient', type:'horizontal', animationSpeed:0, letterSpacing:0,
      colorStop1:'#ff99c8', colorStop2:'#e0b1ff'}},
    {displayName:'nova', profileTheme:previewTheme('#2375ff', '#64ffdc', 70), status:'online', displayNameStyle:{
      effect:'solid', font:'press-start-2p', colorStop1:'#90eed7', letterSpacing:0}},
    {displayName:'sakura', profileTheme:previewTheme('#ec5796', '#ffd1c1', 155), status:'away'},
    {displayName:'river', status:'online'},
    {displayName:'wren', status:'busy'},
    {displayName:'ember', profileTheme:previewTheme('#f73554', '#ffb83e', 25), status:'away'},
    {displayName:'indigo', status:'online'},
    {displayName:'mochi', status:'offline'},
    {displayName:'aspen', profileTheme:previewTheme('#739bff', '#e6ffff', 305), status:'away'},
    {displayName:'atlas', status:'busy'},
    {displayName:'pippin', status:'online'},
    {displayName:'sol', status:'offline'},
    {displayName:'bear', status:'online'},
    {displayName:'isla', status:'offline'},
    {displayName:'echo', status:'busy'},
    {displayName:'dawn', status:'away'},
  ].map((user,i) => ({...user,userID:'pid_'+String.fromCharCode(97+i).repeat(51)+'a',
    profilePicture:{imageMediaID:photo.mediaID}}));
  const loadUserSummaries = vi.fn().mockResolvedValue(samples);
  const myUser = signal<{userID:string; displayName:string; profilePicture?:{imageMediaID:string}} | null>(null);
  const sendDM = vi.fn().mockResolvedValue({});
  const invite = vi.fn();
  const direct = {channelID:'scope_'+'d'.repeat(52)};
  const channels = signal<typeof direct[]>([]);
  TestBed.configureTestingModule({providers:[
    provideRouter([]),
    {provide: MessageForwardingService, useValue: {}},
    {provide: PostShareDestinations, useValue: {}},
    {provide: ContentSharingService, useValue: {}},
    {provide: NotificationCountService, useValue: {observe: () => () => {}}},
    {provide: PresenceService, useValue: {statusForUser: (id:string) => samples.find(user => user.userID===id)?.status ?? 'offline'}},
    {provide: AccountPresenceService, useValue: {retain: () => () => {}}},
    {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    {provide: LoginService, useValue: {authenticated: signal(true)}},
    ActiveStories,
    {provide:StoryViews, useValue:{read:async () => [], mark:vi.fn().mockResolvedValue(undefined)}},
    {provide: UserService, useValue: {myUser, getUserByID: () => undefined, loadUserSummaries}},
    {provide: FeedPreferences, useValue: {read: async () => sessionToken() === 'follower' ? 'global' : 'following-most-reactions'}},
    {provide: MessageService, useValue: {createMessageInApi:sendDM}},
    {provide: MessageBoardService, useValue: {hasCommunityPermission: () => false, prototype: {activeCommunity: signal(null)}}},
    {provide: EmojiService, useValue: {favoriteEmojiSlugs: signal([]), recordUsage: vi.fn(),
      getImageUrl: () => '', retainImage: () => {}}},
    {provide: ChannelService, useValue: {channels, channelMembers: signal([]),
      refreshDirectChannels:vi.fn(), createChannelInApi:vi.fn().mockResolvedValue(direct),
      addChannelMemberInApi:invite, directMessagePictureUserID:()=>entries[0].identityId}},

    {provide:ApiService,useValue:{get,sessionToken,sessionChanged:EMPTY}},
    {provide:RealtimeService,useValue:{onEvent:()=>EMPTY}},
    {provide:ReportDialogService,useValue:{open:vi.fn()}},
    {provide:MediaService,useValue:{createMediaAsset:({mediaID}:{mediaID:string})=>({...photo,mediaID}),upsertMediaAsset:vi.fn(),getMediaAssetByID:asset,APILoadMediaAssetByID:async(id:string)=>asset(id)}},
  ]});
  vi.spyOn(TestBed.inject(PostService),'recordView').mockResolvedValue(null);
  const initialStories = samples.map(user => ({
    identityId:user.userID,operationId:'op_'+user.userID.slice(4),sortKey:'',postedAt:Date.now()-19*3600000,expires:Date.now()+5*3600000
  }));
  const second = {...initialStories[0], operationId:'op_'+'z'.repeat(51)+'a'};
  const listStories = vi.spyOn(TestBed.inject(PostService),'listStories').mockResolvedValue(initialStories);
  TestBed.createComponent(OverlayHostComponent).detectChanges();
  const started = performance.now();
  const fixture = TestBed.createComponent(MyFeedComponent);
  const root:HTMLElement = fixture.nativeElement;
  root.style.height='500px';
  const ids = () => Array.from(root.querySelectorAll('[data-post-id]'), el => el.getAttribute('data-post-id'));
  // A slow offscreen post must not hold back the first visible image.
  try {
    await vi.waitFor(() => {
      expect(ids()[0]).toBe(entries[0].operationId);
      expect(root.querySelector('.post-card--loading')).toBeNull();
      expect(root.querySelector<HTMLImageElement>('.post-preview img')?.naturalWidth).toBeGreaterThan(0);
    }, {timeout: 3000});
    console.info('First feed image in browser fixture (ms)', Math.round(performance.now() - started));
  } finally {
    releaseFourth();
  }
  await fixture.whenStable();
  await vi.waitFor(()=>expect(ids()).toEqual(entries.slice(0,4).map(e=>e.operationId)));
  expect(root.querySelector('.post-feed')?.scrollTop).toBe(0);
  expect(feed).toHaveBeenCalledWith({scope:'global',after:''});
  expect(loadUserSummaries).toHaveBeenCalledWith(entries.slice(0,4).map(e=>e.identityId));
  expect(root.querySelector('[aria-label="Close posts"]')).toBeNull();
  const scroll = root.querySelector<HTMLElement>('.post-feed')!;
  await vi.waitFor(() => expect(scroll.querySelector('.post-media-user .story-ring')).toBeTruthy());
  expect(getComputedStyle(scroll.querySelector('.post-media-user .story-ring')!).clipPath).toBe('none');
  expect(scroll.querySelector('.post-media-user .status-indicator')).toBeNull();
  const stories = root.querySelector<HTMLElement>('app-story-preview ul')!;
  await vi.waitFor(() => expect(stories.querySelector('.story media-display')).toBeTruthy());
  const avatars = Array.from(stories.querySelectorAll<HTMLElement>('.avatar:not(.own) media-display'));
  expect(getComputedStyle(avatars[0]).borderWidth).toBe('0px');
  expect(stories.querySelector('.own .status-indicator')).toBeNull();
  const rings = avatars.slice(0, 3).map(image => getComputedStyle(image.closest('.avatar')!.querySelector('.story-ring')!).backgroundImage);
  expect(rings[0]).toContain('125deg');
  expect(stories.querySelector('.story-ring-enter')).toBeNull();
  expect(rings[1]).toContain('40deg');
  expect(rings[2]).toContain('15deg');
  const presenceCutout = getComputedStyle(stories.querySelector('.story .story-ring')!).clipPath;
  const checkBadge = (badge: Element, bounds: DOMRect) => {
    const rect = badge.getBoundingClientRect();
    expect(rect.width).toBeCloseTo(bounds.width * .28, 0);
    expect(rect.height).toBeCloseTo(bounds.height * .28, 0);
    expect(rect.right).toBeCloseTo(bounds.right - bounds.width * .06, 0);
    expect(rect.bottom).toBeCloseTo(bounds.bottom - bounds.height * .06, 0);
  };
  const statuses = new Set<string>();
  for (const image of avatars) {
    const frame = image.closest('.avatar')!;
    const dot = frame.querySelector<HTMLElement>('user-display .status-indicator')!;
    statuses.add(dot.dataset['status']!);
    expect(dot.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(getComputedStyle(image.closest('.pfp')!).clipPath).not.toBe('none');
    const ring = getComputedStyle(frame.querySelector('.story-ring')!);
    expect(ring.maskComposite).toMatch(/^intersect/);
    expect(ring.maskImage).toContain('radial-gradient');
    expect(getComputedStyle(frame).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    const bounds = frame.getBoundingClientRect();
    expect(ring.maskImage).toContain('90.625%');
    const picture = getComputedStyle(image.closest('.pfp')!);
    expect(picture.maskImage).toContain('radial-gradient');
    expect(picture.clipPath).toBe(ring.clipPath);
    checkBadge(dot, bounds);
  }
  expect(statuses).toEqual(new Set(['online', 'away', 'busy', 'offline']));
  expect(stories.querySelector('.own img[src="/logo-colorized.png"]')).toBeNull();
  expect(stories.querySelector('.own .pfp')!.getBoundingClientRect().width)
    .toBeCloseTo(stories.querySelector('.avatar')!.getBoundingClientRect().width, 0);
  expect(avatars.length).toBeGreaterThan(1);

  // The normal panel limit depends on viewport width, even inside a wider test host.
  root.style.setProperty('--profile-panel-max-width', '912px');
  root.style.width = '912px';
  expect(stories.scrollWidth).toBeGreaterThan(stories.clientWidth);
  expect(getComputedStyle(stories).scrollbarWidth).toBe('none');
  const fades = () => ['--fade-left', '--fade-right'].map(side => getComputedStyle(stories).getPropertyValue(side));
  await vi.waitFor(() => expect(fades()).toEqual(['0px', '32px']));
  stories.dispatchEvent(new WheelEvent('wheel', {deltaY:120, cancelable:true}));
  expect(stories.scrollLeft).toBeGreaterThan(0);
  await vi.waitFor(() => expect(fades()).toEqual(['32px', '32px']));
  stories.scrollLeft = stories.scrollWidth;
  await vi.waitFor(() => expect(fades()).toEqual(['32px', '0px']));
  stories.dispatchEvent(new WheelEvent('wheel', {deltaY:-stories.scrollWidth, cancelable:true}));
  expect(stories.scrollLeft).toBe(0);
  await vi.waitFor(() => expect(fades()).toEqual(['0px', '32px']));
  expect(stories.getBoundingClientRect().bottom).toBeLessThanOrEqual(scroll.getBoundingClientRect().top);
  for (const width of ['912px', '360px']) {
    root.style.width = width;
    const names = stories.querySelectorAll<HTMLElement>('.story-name .display-name-fill');
    expect(names[0].style.backgroundImage).toContain('gradient');
    for (const name of [names[1], names[4]]) {
      expect(getComputedStyle(name).textOverflow).toBe('ellipsis');
      expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
      expect(name.closest('li')!.clientWidth).toBe(names[0].closest('li')!.clientWidth);
    }
    const panel = scroll.getBoundingClientRect();
    const [source, order] = Array.from(root.querySelectorAll('.feed-tools button'), button => button.getBoundingClientRect());
    const dots = scroll.querySelector('.post-media-dots')!.getBoundingClientRect();
    expect(source.left + source.width / 2).toBeCloseTo(panel.left + panel.width * .25, 0);
    expect(order.left + order.width / 2).toBeCloseTo(panel.left + panel.width * .75, 0);
    expect(source.right).toBeLessThan(dots.left);
    expect(order.left).toBeGreaterThan(dots.right);
    expect(Math.abs((source.top + source.bottom - dots.top - dots.bottom) / 2)).toBeLessThan(2);
  }
  expect(stories.scrollWidth).toBeGreaterThan(stories.clientWidth);
  const {userEvent} = await import('vitest/browser');
  const own = stories.querySelector<HTMLButtonElement>('.your-story')!;
  await userEvent.click(own);
  const picker = () => document.querySelector<HTMLInputElement>('app-story-picker input[type=file]');
  await vi.waitFor(() => expect(picker()).toBeTruthy());
  expect(picker()!.multiple).toBe(false);
  const dialog = picker()!.closest<HTMLElement>('.story-dialog')!;
  const pickerHeader = dialog.querySelector<HTMLElement>('.picker-header')!;
  expect(pickerHeader.querySelector('[hlmDialogDescription]')?.textContent).toContain('24 hours');
  expect(getComputedStyle(pickerHeader).borderBottomWidth).toBe('1px');
  expect(pickerHeader.getBoundingClientRect().width).toBeCloseTo(dialog.getBoundingClientRect().width, 0);
  const postStory = dialog.querySelector<HTMLButtonElement>('hlm-dialog-footer button')!;
  expect(postStory.textContent?.trim()).toBe('Post story');
  expect(postStory.disabled).toBe(true);
  await vi.waitFor(() => {
    expect(dialog.getBoundingClientRect().height).toBeCloseTo(innerHeight, 0);
    expect(dialog.getBoundingClientRect().width).toBeCloseTo(Math.min(768, innerWidth), 0);
  });
  const png = await new Promise<Blob>(resolve => document.createElement('canvas').toBlob(blob => resolve(blob!)));
  await userEvent.upload(picker()!, new File([png], 'photo.png', {type:'image/png'}));
  await vi.waitFor(() => expect(document.querySelector<HTMLImageElement>('app-story-picker img')?.naturalWidth).toBeGreaterThan(0));
  const changeMedia = async (file: File) => {
    const change = dialog.querySelector<HTMLButtonElement>('.picker-header button[aria-label="Change photo or video"]')!;
    expect(change.getAttribute('aria-label')).toBe('Change photo or video');
    expect(change.textContent?.trim()).toBe('');
    const close = dialog.querySelector<HTMLElement>('button.absolute[hlmDialogClose]')!;
    expect(change.getBoundingClientRect().right).toBeLessThanOrEqual(close.getBoundingClientRect().left);
    const opened = vi.fn((event: Event) => event.preventDefault());
    picker()!.addEventListener('click', opened, {once:true});
    await userEvent.click(change);
    expect(opened).toHaveBeenCalledOnce();
    await userEvent.upload(picker()!, file);
  };
  await changeMedia(await storyVideo(60));
  await vi.waitFor(() => expect(document.querySelector<HTMLVideoElement>('app-story-picker video')?.duration).toBe(60));
  expect(dialog.scrollHeight).toBeLessThanOrEqual(dialog.clientHeight);
  const toggle = dialog.querySelector<HTMLButtonElement>('.preview button')!;
  const icon = () => toggle.querySelector('ng-icon');
  await vi.waitFor(() => expect(icon()?.classList.contains('paused')).toBe(true));
  await userEvent.click(toggle);
  await vi.waitFor(() => expect(toggle.getAttribute('aria-label')).toBe('Pause video'));
  expect(icon()?.classList.contains('paused')).toBe(false);
  await vi.waitFor(() => expect(icon()).toBeNull(), {timeout:2000});
  const player = dialog.querySelector('video')!;
  player.currentTime = player.duration - .15;
  await vi.waitFor(() => expect(player.currentTime).toBeLessThan(2), {timeout:3000});
  expect(player.paused).toBe(false);
  const buffering = () => dialog.querySelector<HTMLElement>('[aria-label="Buffering video"]');
  player.dispatchEvent(new Event('waiting'));
  expect(buffering()).toBeNull();
  await vi.waitFor(() => expect(buffering()).toBeTruthy());
  const box = buffering()!.getBoundingClientRect();
  expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('button')).toBe(toggle);
  player.dispatchEvent(new Event('playing'));
  await vi.waitFor(() => expect(buffering()).toBeNull());
  await userEvent.click(toggle);
  await vi.waitFor(() => expect(toggle.getAttribute('aria-label')).toBe('Play video'));
  expect(icon()?.classList.contains('paused')).toBe(false);
  await vi.waitFor(() => expect(icon()?.classList.contains('paused')).toBe(true), {timeout:2000});
  await changeMedia(new File([png], 'replacement.png', {type:'image/png'}));
  await vi.waitFor(() => expect(dialog.querySelector<HTMLImageElement>('app-story-picker img')?.naturalWidth).toBeGreaterThan(0));
  expect(dialog.querySelector('video')).toBeNull();
  await changeMedia(await storyVideo(65));
  const handle = () => dialog.querySelector<HTMLButtonElement>('.trim-end');
  await vi.waitFor(() => expect(handle()?.getAttribute('aria-valuenow')).toBe('60'));
  expect(handle()!.getAttribute('aria-valuemax')).toBe('65');
  expect(document.querySelector('.video-editor')).toBeNull();
  expect(dialog.querySelector('.video-tools')).toBeNull();
  handle()!.focus();
  await userEvent.keyboard('{End}');
  const start = dialog.querySelector<HTMLButtonElement>('.trim-start')!;
  await vi.waitFor(() => expect(start.getAttribute('aria-valuenow')).toBe('5'));
  expect(handle()!.getAttribute('aria-valuenow')).toBe('65');
  expect(dialog.textContent).not.toContain('Apply');
  const source = dialog.querySelector('video')!.src;
  await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}');
  await vi.waitFor(() => expect(handle()?.getAttribute('aria-valuenow')).toBe('64'));
  expect(dialog.querySelector('hlm-dialog-footer output')).toBeNull();
  expect(dialog.querySelector('video')!.src).toBe(source);
  const trimmed = dialog.querySelector('video')!;
  const playTrim = dialog.querySelector<HTMLButtonElement>('.preview button')!;
  await userEvent.click(playTrim);
  trimmed.currentTime = 63.85;
  await vi.waitFor(() => expect(trimmed.currentTime).toBeLessThan(7), {timeout:3000});
  expect(trimmed.currentTime).toBeGreaterThanOrEqual(5);
  expect(trimmed.paused).toBe(false);
  await userEvent.click(playTrim);
  expect(trimmed.paused).toBe(true);
  expect(dialog.scrollHeight).toBeLessThanOrEqual(dialog.clientHeight);
  await userEvent.click(dialog.querySelector<HTMLButtonElement>('button.absolute[hlmDialogClose]')!);
  await vi.waitFor(() => expect(picker()).toBeNull());
  let released = 0;
  stories.addEventListener('pointerup', () => released = stories.scrollLeft, {once:true});
  // A pause of 100 ms before release intentionally cancels momentum.
  // Send one continuous flick, independent of Playwright scheduling.
  const capture = vi.spyOn(stories, 'hasPointerCapture').mockReturnValue(true);
  try {
    const start = performance.now();
    for (const [type, x, ms] of [['pointerdown', 200, 0], ['pointermove', 64, 36], ['pointerup', 64, 40]] as const) {
      const event = new PointerEvent(type, {bubbles: true, pointerType: 'mouse', pointerId: 1,
        button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x});
      Object.defineProperty(event, 'timeStamp', {value: start + ms});
      avatars[2].dispatchEvent(event);
    }
  } finally {
    capture.mockRestore();
  }
  expect(released).toBeGreaterThan(0);
  await vi.waitFor(() => expect(stories.scrollLeft).toBeGreaterThan(released + 10));
  stories.dispatchEvent(new WheelEvent('wheel', {deltaY:-1, cancelable:true}));
  const stopped = stories.scrollLeft;
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  expect(stories.scrollLeft).toBe(stopped);
  stories.scrollLeft = released;
  await userEvent.dragAndDrop(avatars[2], avatars[4]);
  expect(stories.scrollLeft).toBeLessThanOrEqual(1);
  expect(root.scrollWidth).toBe(root.clientWidth);
  expect(scroll.clientHeight).toBeGreaterThan(350);
  const scopeId = 'scope_'+'a'.repeat(52);
  const storyPost = (postID:string,userID:string,mediaID:string) =>
    ({postID,userID,scopeId,media:[{mediaID}]} as unknown as Awaited<ReturnType<PostService['readStory']>>);
  const read = vi.spyOn(TestBed.inject(PostService),'readStory').mockImplementation(async (id,user) => storyPost(id,user,photo.mediaID));
  let resolvePhoto!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => {
    resolvePhoto = () => resolve(storyPost(entries[0].operationId,entries[0].identityId,storyID));
  }));
  root.style.removeProperty('width');
  root.style.removeProperty('--profile-panel-max-width');
  myUser.set({userID:'pid_'+'z'.repeat(51)+'a', displayName:'Test User'});
  await userEvent.click(stories.querySelector<HTMLButtonElement>('.story')!);
  await vi.waitFor(() => expect(document.querySelector('.story-loading')).toBeTruthy());
  const backdrop = document.querySelector('.story-backdrop')!;
  const bounds = backdrop.getBoundingClientRect();
  expect(getComputedStyle(backdrop).backgroundColor).toBe('rgb(0, 0, 0)');
  expect(bounds.width).toBeCloseTo(root.querySelector('.feed-panel')!.getBoundingClientRect().width, 0);
  expect(bounds.left + bounds.width / 2).toBeCloseTo(innerWidth / 2, 0);
  expect(bounds.top).toBeCloseTo(backdrop.closest('.cdk-global-overlay-wrapper')!.getBoundingClientRect().top, 0);
  expect(bounds.bottom).toBeCloseTo(innerHeight, 0);
  const loading = getComputedStyle(document.querySelector('.story-loading')!);
  expect(loading.backgroundColor).toBe('rgb(0, 0, 0)');
  expect(loading.opacity).toBe('1');
  const skeleton = document.querySelector('.story-loading > app-skeleton.skeleton--animated')!;
  expect(skeleton.getBoundingClientRect()).toEqual(skeleton.parentElement!.getBoundingClientRect());
  const composer = document.querySelector('app-story-reply message-composer')!;
  const reply = composer.querySelector<HTMLElement>('[aria-label="Reply to story"]')!;
  await userEvent.click(reply);
  await userEvent.keyboard('Hi');
  expect(reply.textContent).toBe('Hi');
  resolvePhoto();
  await vi.waitFor(() => expect(document.querySelector('.story-viewer > media-display')).toBeTruthy());
  const viewer = document.querySelector<HTMLElement>('.story-viewer')!;
  expect(getComputedStyle(viewer).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(getComputedStyle(viewer).boxShadow).toBe('none');
  const storyMedia = viewer.querySelector(':scope > media-display')!;
  const ringAt = (index:number) => getComputedStyle(stories.querySelectorAll('.story .avatar .story-ring')[index]).backgroundImage;
  expect(ringAt(0)).toBe(rings[0]);
  expect(storyMedia.querySelector('app-skeleton')).toBeTruthy();
  expect(storyMedia.textContent?.trim()).toBe('');
  storyPhoto.update(item => ({...item,url:photo.url}));
  const frame = getComputedStyle(storyMedia);
  expect(frame.backgroundColor).toBe('rgb(0, 0, 0)');
  expect(parseFloat(frame.borderTopLeftRadius)).toBeGreaterThan(0);
  expect(frame.overflow).toBe('hidden');
  expect(read).toHaveBeenCalledWith(entries[0].operationId,entries[0].identityId);
  const trash = () => document.querySelector<HTMLButtonElement>('.story-header [aria-label="Delete story"]');
  expect(trash()).toBeNull();
  const header = viewer.querySelector<HTMLElement>('.story-header')!;
  expect(header.querySelector('.pfp')).toBeTruthy();
  const author = header.querySelector<HTMLElement>('.display-name-fill')!;
  expect(author.textContent).toContain('Luna');
  expect(author.style.backgroundImage).toContain('gradient');
  expect(header.querySelector('time')?.textContent).toBe('19h');
  await vi.waitFor(() => {
    const bar = header.getBoundingClientRect();
    const media = storyMedia.getBoundingClientRect();
    expect(bar.left).toBeCloseTo(bounds.left, 0);
    expect(bar.right).toBeCloseTo(bounds.right, 0);
    expect(bar.top).toBeCloseTo(media.top, 0);
    expect(media.width).toBeCloseTo(Math.min(736, bounds.width - 32), 0);
    expect(media.left + media.width / 2).toBeCloseTo(innerWidth / 2, 0);
  });
  const clock = () => document.querySelector('.story-progress span')?.getAnimations()[0];
  const track = document.querySelector('.story-progress')!.getBoundingClientRect();
  expect(track.left).toBe(0);
  expect(track.width).toBe(window.innerWidth);
  expect(track.height).toBe(3);
  expect(track.top).toBeCloseTo(viewer.closest('.cdk-global-overlay-wrapper')!.getBoundingClientRect().top, 0);
  expect(document.querySelectorAll('.story-progress > div')).toHaveLength(1);
  await vi.waitFor(() => expect(clock()?.effect?.getTiming().duration).toBe(30000));
  await vi.waitFor(() => expect(ringAt(0)).toBe('none'));
  expect(TestBed.inject(StoryViews).mark).toHaveBeenCalledWith(myUser()!.userID, entries[0].operationId, initialStories[0].expires);
  expect(viewer.querySelector('app-story-reply message-composer')).toBe(composer);
  expect(document.activeElement).toBe(reply);
  expect(clock()?.playState).toBe('paused');
  await userEvent.keyboard('{Backspace}{Backspace}');
  expect(composer.getBoundingClientRect().top - storyMedia.getBoundingClientRect().bottom).toBeCloseTo(8, 0);
  const format = composer.querySelector<HTMLButtonElement>('.markdown-toolbar-toggle')!;
  await userEvent.click(format);
  await vi.waitFor(() => expect(format.getAttribute('aria-expanded')).toBe('true'));
  await userEvent.click(format);
  const emoji = composer.querySelector<HTMLButtonElement>('[aria-label="Insert emoji"]')!;
  await userEvent.click(emoji);
  await vi.waitFor(() => expect(document.querySelector('emoji-panel')).toBeTruthy());
  await userEvent.click(emoji);
  await vi.waitFor(() => expect(document.querySelector('emoji-panel')).toBeNull());
  await userEvent.click(reply);
  expect(clock()!.playState).toBe('paused');
  await userEvent.keyboard('Beautiful!');
  const paused = clock();
  listStories.mockResolvedValue([...initialStories,second]);
  storyChanged();
  await vi.waitFor(() => expect(document.querySelectorAll('.story-progress > div')).toHaveLength(2));
  expect(stories.querySelector('.story-ring-enter')).toBeNull();
  expect(ringAt(0)).toBe(rings[0]);
  expect(clock()).toBe(paused);
  expect(reply.textContent).toBe('Beautiful!');
  await userEvent.keyboard('{Enter}');
  await vi.waitFor(() => expect(sendDM).toHaveBeenCalledWith(direct.channelID, {message:'Replied to your story:\nBeautiful!'}));
  expect(invite).toHaveBeenCalledWith(direct.channelID, {userID:entries[0].identityId, historyAccess:{mode:'all'}});
  await vi.waitFor(() => expect(clock()!.playState).toBe('running'));
  expect(reply.textContent).toBe('');
  channels.set([direct]);
  sendDM.mockRejectedValueOnce(new Error('Offline'));
  await userEvent.click(reply);
  await userEvent.keyboard('Hello');
  await vi.waitFor(() => expect(composer.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.disabled).toBe(false));
  await userEvent.keyboard('{Enter}');
  await vi.waitFor(() => expect(viewer.querySelector('app-story-reply')?.textContent).toContain('Couldn’t send'));
  expect(reply.textContent).toBe('Hello');
  await userEvent.click(composer.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!);
  await vi.waitFor(() => expect(reply.textContent).toBe(''));
  expect(invite).toHaveBeenCalledOnce();
  expect(header.querySelector('[aria-label="Previous story"], [aria-label="Next story"]')).toBeNull();
  const clickHalf = (fraction:number) => userEvent.click(viewer, {
    position: {x: Math.round(viewer.clientWidth * fraction), y: Math.round(viewer.clientHeight / 2)},
  });
  await userEvent.click(reply);
  await userEvent.keyboard('Draft');
  let resolveNext!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => {
    resolveNext = () => resolve(storyPost(second.operationId,second.identityId,photo.mediaID));
  }));
  await clickHalf(.75);
  await vi.waitFor(() => expect(viewer.querySelector('.story-loading')).toBeTruthy());
  expect(viewer.querySelector('app-story-reply message-composer')).toBe(composer);
  expect(reply.textContent).toBe('Draft');
  resolveNext();
  await vi.waitFor(() => expect(viewer.querySelector('media-display')).toBeTruthy());
  await vi.waitFor(() => expect(document.querySelectorAll('.story-progress .complete')).toHaveLength(1));
  await clickHalf(.25);
  await vi.waitFor(() => expect(document.querySelectorAll('.story-progress .complete')).toHaveLength(0));
  await vi.waitFor(() => expect(clock()?.playState).toBe('running'));
  clip.url = URL.createObjectURL(await storyVideo(2));
  read.mockResolvedValueOnce(storyPost(second.operationId,second.identityId,clip.mediaID));
  clock()!.finish();
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith(second.operationId,second.identityId));
  await vi.waitFor(() => expect(viewer.querySelector('video')?.paused).toBe(false));
  await vi.waitFor(() => expect(ringAt(0)).toBe('none'));
  expect(document.querySelectorAll('.story-progress .complete')).toHaveLength(1);
  await vi.waitFor(() => expect(document.querySelector('.story-viewer')).toBeNull(), {timeout:5000});
  expect(read).not.toHaveBeenCalledWith(entries[1].operationId,entries[1].identityId);
  URL.revokeObjectURL(clip.url);
  await userEvent.click(stories.querySelectorAll<HTMLButtonElement>('.story')[1]);
  await vi.waitFor(() => expect(clock()?.playState).toBe('running'));
  expect(read).toHaveBeenCalledWith(entries[1].operationId,entries[1].identityId);
  const close = document.querySelector<HTMLButtonElement>('.story-header [aria-label="Close story"]')!;
  expect(getComputedStyle(close).width).toBe('28px');
  expect(getComputedStyle(close.querySelector('ng-icon')!).fontSize).toBe('16px');
  await userEvent.click(close);
  await vi.waitFor(() => expect(document.querySelector('.story-dialog')).toBeNull());
  expect(ringAt(1)).toBe('none');
  expect(ringAt(2)).toBe(rings[2]);
  const publish = vi.spyOn(TestBed.inject(PostService), 'publishStory').mockResolvedValue();
  await userEvent.click(own);
  await vi.waitFor(() => expect(picker()).toBeTruthy());
  await userEvent.upload(picker()!,new File([png],'test.png',{type:'image/png'}));
  const submit = document.querySelector<HTMLButtonElement>('app-story-picker hlm-dialog-footer button')!;
  await vi.waitFor(() => expect(submit.disabled).toBe(false));
  await userEvent.click(submit);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(publish.mock.calls[0][1].type).toBe('image/webp');
  await vi.waitFor(() => expect(picker()).toBeNull());
  scroll.scrollTop = scroll.scrollHeight;
  await vi.waitFor(()=>expect(ids()).toEqual(entries.map(e=>e.operationId)));
  expect(feed).toHaveBeenCalledWith({scope:'global',after:entries[3].sortKey});
  listStories.mockRejectedValueOnce(new Error('Stories unavailable'));
  myUser.set(null);
  sessionToken.set('stranger');
  await vi.waitFor(() => expect(stories.querySelector('.empty-stories')?.textContent).toBe('No stories available'));
  const empty = stories.querySelector('.empty-stories')!.getBoundingClientRect();
  const strip = stories.getBoundingClientRect();
  expect(empty.left + empty.width / 2).toBeCloseTo(strip.left + strip.width / 2, 0);
  expect(stories.querySelectorAll('button')).toHaveLength(1);
  expect(stories.querySelector('.your-story')).toBeTruthy();
  await vi.waitFor(()=>expect(ids()).toEqual([entries[0].operationId]));
  feed.mockRejectedValueOnce(new Error('Unsupported ranking'))
    .mockResolvedValueOnce({items:[], next:null, readThrough:null});
  myUser.set({userID:'pid_'+'z'.repeat(51)+'a', displayName:'Test User'});
  await vi.waitFor(()=>expect(root.querySelector('.feed-status')?.textContent?.trim()).toBe('No posts to show yet.'));
  for (const layer of [root, root.querySelector('.feed-panel')!]) {
    expect(getComputedStyle(layer).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  }
  expect(feed.mock.calls.slice(-2).map(([request]) => request.scope)).toEqual(['following-most-reactions', 'following']);
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(stories.querySelector('.own .avatar-initials')?.textContent?.trim()).toBe('TU');
  myUser.set({userID:'pid_'+'z'.repeat(51)+'a', displayName:'Test User', profilePicture:{imageMediaID:photo.mediaID}});
  await vi.waitFor(() => expect(stories.querySelector('.own media-display')).not.toBeNull());
  const avatar = stories.querySelector('.own')!.getBoundingClientRect();
  const badge = stories.querySelector('.own .add')!;
  const circle = badge.getBoundingClientRect();
  checkBadge(badge, avatar);
  expect(getComputedStyle(stories.querySelector('.own .pfp')!).clipPath).toBe(presenceCutout);
  expect(badge.querySelector('svg')).not.toBeNull();
  expect(document.elementFromPoint(circle.x + circle.width / 2, circle.y + circle.height / 2)?.closest('.add')).toBe(badge);
  const mine = {identityId:'pid_'+'z'.repeat(51)+'a', operationId:entries[0].operationId, sortKey:'', postedAt:Date.now(), expires:Date.now()+86400000};
  listStories.mockResolvedValueOnce([mine]);
  TestBed.inject(ActiveStories).refresh();
  await vi.waitFor(() => expect(stories.querySelector('.own.has-story')).toBeTruthy());
  const newRing = stories.querySelector('.own.has-story .story-ring')!;
  expect(getComputedStyle(newRing).clipPath).toBe(presenceCutout);
  checkBadge(stories.querySelector('.account-story > .add')!, newRing.getBoundingClientRect());
  expect(getComputedStyle(newRing).animationName).toBe('story-ring-fill');
  expect(getComputedStyle(newRing).maskImage).toContain('conic-gradient');
  expect(stories.querySelectorAll('li')).toHaveLength(1);
  expect(stories.querySelector('.empty-stories')).toBeNull();
  await userEvent.click(own);
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith(mine.operationId, mine.identityId));
  await vi.waitFor(() => expect(document.querySelector('.story-header')?.textContent).toContain('Test User'));
  expect(document.querySelector('.story-header time')?.textContent).toBe('Just now');
  expect(document.querySelector('app-story-reply')).toBeNull();
  await vi.waitFor(() => expect(clock()).toBeTruthy());
  clock()!.finish();
  await vi.waitFor(() => expect(document.querySelector('.story-dialog')).toBeNull());
  await userEvent.click(stories.querySelector<HTMLButtonElement>('button.add')!);
  await vi.waitFor(() => expect(picker()).toBeTruthy());
  await userEvent.keyboard('{Escape}');
  await vi.waitFor(() => expect(picker()).toBeNull());
  const remove = vi.spyOn(host.message,'remove').mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({} as never);
  vi.spyOn(host.post,'read').mockResolvedValue({message:{objectRevision:'3'}} as never);
  const confirm = () => document.querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]');
  await userEvent.click(own);
  await vi.waitFor(() => expect(clock()).toBeTruthy());
  const deleteButton = trash()!;
  await userEvent.hover(document.querySelector<HTMLElement>('.story-viewer > media-display')!);
  deleteButton.blur();
  await vi.waitFor(() => expect(getComputedStyle(deleteButton).opacity).toBe('0.75'));
  expect(getComputedStyle(deleteButton).color).toBe('rgb(255, 255, 255)');
  await userEvent.hover(deleteButton);
  await vi.waitFor(() => expect(getComputedStyle(deleteButton).opacity).toBe('1'));
  expect(getComputedStyle(deleteButton).color).not.toBe('rgb(255, 255, 255)');
  expect(getComputedStyle(deleteButton).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  await userEvent.click(trash()!);
  await vi.waitFor(() => expect(confirm()).toBeTruthy());
  expect(clock()!.playState).toBe('paused');
  await userEvent.click(document.querySelector<HTMLButtonElement>('[data-slot="alert-dialog-cancel"]')!);
  await vi.waitFor(() => expect(clock()?.playState).toBe('running'));
  expect(remove).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(confirm()).toBeNull());
  await userEvent.click(trash()!);
  await vi.waitFor(() => expect(confirm()).toBeTruthy());
  await userEvent.click(confirm()!);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('Please try again'));
  expect(remove).toHaveBeenCalledWith(expect.objectContaining({scopeId,operationId:mine.operationId,objectRevision:3}));
  listStories.mockResolvedValueOnce([]);
  await userEvent.click(confirm()!);
  await vi.waitFor(() => expect(document.querySelector('.story-viewer')).toBeNull());
  expect(remove.mock.calls[1][0]).toEqual(remove.mock.calls[0][0]);
  await vi.waitFor(() => expect(stories.querySelector('.own.has-story')).toBeNull());
  feed.mockRejectedValueOnce(new Error('Unsupported ranking'));
  await expect(TestBed.inject(PostService).listFeed({scope:'following-oldest'})).rejects.toThrow('Unsupported ranking');
}, 30000);

it.runIf(typeof ResizeObserver !== 'undefined')('plays only the clicked author over a board avatar without mounting My Feed', async () => {
  const {userEvent} = await import('vitest/browser');
  const user = {userID:'pid_'+'a'.repeat(52),displayName:'Alice'};
  const items = ['a','b'].map(letter => ({
    identityId:'pid_'+letter.repeat(51)+'a', operationId:'op_'+letter.repeat(51)+'a',
    postedAt:Date.now(),expires:Date.now()+60000,sortKey:'',
  }));
  const photo = {mediaID:'blob_'+'a'.repeat(52),mimeType:'image/png',uploadStatus:'ready',
    url:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"/>')};
  const readStory = vi.fn().mockResolvedValue({postID:items[0].operationId,userID:user.userID,media:[photo]});
  TestBed.configureTestingModule({providers:[
    provideRouter([]),ActiveStories,
    {provide:ApiService,useValue:{sessionToken:signal('test')}},
    {provide:LoginService,useValue:{authenticated:signal(true)}},
    {provide:RealtimeService,useValue:{onEvent:()=>EMPTY}},
    {provide:PostService,useValue:{listStories:async()=>items,readStory}},
    {provide:UserService,useValue:{myUser:signal(null),getUserByID:()=>user}},
    {provide:PresenceService,useValue:{statusForUser:()=> 'online'}},
    {provide:AccountPresenceService,useValue:{retain:()=>()=>{}}},
    {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
    {provide:MediaService,useValue:{getMediaAssetByID:()=>photo,APILoadMediaAssetByID:async()=>photo}},
  ]});
  TestBed.createComponent(OverlayHostComponent).detectChanges();
  const avatar = TestBed.createComponent(UserDisplayComponent);
  avatar.componentRef.setInput('userSnapshot',user);
  avatar.componentRef.setInput('miniProfile',true);
  const root:HTMLElement = avatar.nativeElement;
  await vi.waitFor(()=>expect(root.querySelector('.story-ring')).toBeTruthy());
  const trigger = root.querySelector<HTMLButtonElement>('.mini-profile-trigger')!;
  await userEvent.click(trigger);
  await vi.waitFor(()=>expect(document.querySelector('.story-viewer')).toBeTruthy());
  expect(document.querySelector('.mini-profile, app-story-preview')).toBeNull();
  expect(readStory).toHaveBeenCalledWith(items[0].operationId,user.userID);
  const clock = () => document.querySelector('.story-progress span')?.getAnimations()[0];
  await vi.waitFor(()=>expect(clock()).toBeTruthy());
  clock()!.finish();
  await vi.waitFor(()=>expect(document.querySelector('.story-viewer')).toBeNull());
  expect(readStory).toHaveBeenCalledOnce();
  expect(trigger.isConnected).toBe(true);

  avatar.componentRef.setInput('miniProfile',false);
  await avatar.whenStable();
  const link = root.querySelector<HTMLAnchorElement>('a.profile-picture-container')!;
  expect(link.hasAttribute('href')).toBe(false);
  await userEvent.click(link);
  await vi.waitFor(()=>expect(document.querySelector('.story-viewer')).toBeTruthy());
  expect(readStory).toHaveBeenCalledTimes(2);
  await userEvent.keyboard('{Escape}');
  await vi.waitFor(()=>expect(document.querySelector('.story-viewer')).toBeNull());
  expect(link.isConnected).toBe(true);
});

it.runIf(typeof VideoEncoder !== 'undefined')('exports only the selected minute of a longer story video', async () => {
  const file = await storyVideo(65);
  const signal = new AbortController().signal;
  await expect(prepareStoryMedia({file,start:0,end:65},signal)).rejects.toThrow('1 minute');
  const clip = await prepareStoryMedia({file,start:5,end:65},signal);
  expect(['video/mp4','video/webm']).toContain(clip.type);
  expect(await mediaDuration(clip)).toBe(60000);
}, 30000);

async function storyVideo(seconds: number): Promise<File> {
  const mb = await import('mediabunny');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const frames = new mb.CanvasSource(canvas, {codec:'vp8', bitrate:100000});
  const output = new mb.Output({format:new mb.WebMOutputFormat(), target:new mb.BufferTarget()});
  output.addVideoTrack(frames, {frameRate:1});
  await output.start();
  for (let i = 0; i < seconds; i++) {
    canvas.getContext('2d')!.fillRect(i % 64, 0, 1, 64);
    await frames.add(i, 1);
  }
  await output.finalize();
  return new File([output.target.buffer!], 'story.webm', {type:'video/webm'});
}

function previewTheme(start: string, end: string, angle: number): import('@core/services/user.service').UserProfileTheme {
  return {
    storyRing: {start, end, angle},
    accentColor: start, secondaryAccentColor: end, pageBackgroundColor: 'var(--background)',
    pageBackgroundPosition: 'center center', pageBackgroundSize: 'auto',
    pageBackgroundOverlay: 'none', contentBackground: 'none',
  };
}
