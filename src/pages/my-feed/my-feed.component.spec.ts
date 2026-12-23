import {ActiveStories} from '@core/services/posts/active-stories';
import {mediaDuration} from '@core/utils/gallery-duration';
import {prepareStoryMedia} from './story-media';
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
import {FeedPreferences} from './feed-preferences';

it.runIf(typeof ResizeObserver !== 'undefined')('renders authorized global posts, pages on scroll and clears them on account change', async ({onTestFinished}) => {
  vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
  const host = centralHost();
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
  const photo = {mediaID:'blob_'+'a'.repeat(52),mimeType:'image/png',uploadStatus:'ready',
    url:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="teal"/></svg>')};
  const get = vi.fn(async (route:string, options:{query:{operationId:string}}) => {
    const entry = entries.find(item => item.operationId===options.query.operationId)!;
    expect(route).toBe('/users/'+entry.identityId+'/posts');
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
    {provide: UserService, useValue: {myUser, getUserByID: () => undefined, loadUserSummaries}},
    {provide: FeedPreferences, useValue: {read: async () => 'following-most-reactions'}},
    {provide: ChannelService, useValue: {channels: signal([]), channelMembers: signal([])}},

    {provide:ApiService,useValue:{get,sessionToken,sessionChanged:EMPTY}},
    {provide:RealtimeService,useValue:{onEvent:()=>EMPTY}},
    {provide:ReportDialogService,useValue:{open:vi.fn()}},
    {provide:MediaService,useValue:{createMediaAsset:({mediaID}:{mediaID:string})=>({...photo,mediaID}),upsertMediaAsset:vi.fn(),getMediaAssetByID:()=>photo,APILoadMediaAssetByID:async()=>photo}},
  ]});
  vi.spyOn(TestBed.inject(PostService),'recordView').mockResolvedValue(null);
  const listStories = vi.spyOn(TestBed.inject(PostService),'listStories').mockResolvedValue(samples.map(user => ({
    identityId:user.userID,operationId:'op_'+user.userID.slice(4),sortKey:'',expires:Date.now()+86400000
  })));
  const fixture = TestBed.createComponent(MyFeedComponent);
  const root:HTMLElement = fixture.nativeElement;
  root.style.height='500px';
  const ids = () => Array.from(root.querySelectorAll('[data-post-id]'), el => el.getAttribute('data-post-id'));
  await fixture.whenStable();
  await vi.waitFor(()=>expect(ids()).toEqual(entries.slice(0,4).map(e=>e.operationId)));
  expect(feed).toHaveBeenCalledWith({scope:'global',after:''});
  expect(loadUserSummaries).toHaveBeenCalledWith(entries.slice(0,4).map(e=>e.identityId));
  expect(root.querySelector('[aria-label="Close posts"]')).toBeNull();
  const scroll = root.querySelector<HTMLElement>('.post-feed')!;
  const stories = root.querySelector<HTMLElement>('app-story-preview ul')!;
  await vi.waitFor(() => expect(stories.querySelector('.story media-display')).toBeTruthy());
  const avatars = Array.from(stories.querySelectorAll<HTMLElement>('.avatar:not(.own) media-display'));
  expect(getComputedStyle(avatars[0]).borderWidth).toBe('0px');
  expect(stories.querySelector('.own .status-indicator')).toBeNull();
  const rings = avatars.slice(0, 3).map(image => getComputedStyle(image.closest('.avatar')!, '::before').backgroundImage);
  expect(rings[0]).toContain('125deg');
  expect(rings[1]).toContain('40deg');
  expect(rings[2]).toContain('15deg');
  const statuses = new Set<string>();
  for (const image of avatars) {
    const frame = image.closest('.avatar')!;
    const dot = frame.querySelector<HTMLElement>('user-display .status-indicator')!;
    statuses.add(dot.dataset['status']!);
    expect(dot.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(getComputedStyle(image.closest('.pfp')!).clipPath).not.toBe('none');
    const ring = getComputedStyle(frame, '::before');
    expect(ring.maskComposite).toMatch(/^intersect, exclude/);
    expect(ring.maskImage).toContain('radial-gradient');
    expect(getComputedStyle(frame).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    const bounds = frame.getBoundingClientRect();
    const gap = image.getBoundingClientRect().left - bounds.left - parseFloat(ring.paddingLeft);
    expect(gap).toBeCloseTo(bounds.width * .06 - 1, 1);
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
  await userEvent.dragAndDrop(avatars[2], avatars[0]);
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
  const read = vi.spyOn(TestBed.inject(PostService),'readStory').mockResolvedValue(photo.mediaID as Awaited<ReturnType<PostService['readStory']>>);
  await userEvent.click(stories.querySelector<HTMLButtonElement>('.story')!);
  await vi.waitFor(() => expect(document.querySelector('.story-dialog media-display')).toBeTruthy());
  expect(read).toHaveBeenCalledWith(entries[0].operationId,entries[0].identityId);
  await userEvent.keyboard('{Escape}');
  await vi.waitFor(() => expect(document.querySelector('.story-dialog')).toBeNull());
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
  root.style.removeProperty('width');
  root.style.removeProperty('--profile-panel-max-width');
  scroll.scrollTop = scroll.scrollHeight;
  await vi.waitFor(()=>expect(ids()).toEqual(entries.map(e=>e.operationId)));
  expect(feed).toHaveBeenCalledWith({scope:'global',after:entries[3].sortKey});
  listStories.mockRejectedValueOnce(new Error('Stories unavailable'));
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
  myUser.set({userID:'empty-following', displayName:'Test User'});
  await vi.waitFor(()=>expect(root.querySelector('.feed-status')?.textContent?.trim()).toBe('No posts to show yet.'));
  for (const layer of [root, root.querySelector('.feed-panel')!]) {
    expect(getComputedStyle(layer).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  }
  expect(feed.mock.calls.slice(-2).map(([request]) => request.scope)).toEqual(['following-most-reactions', 'following']);
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(stories.querySelector('.own .avatar-initials')?.textContent?.trim()).toBe('TU');
  myUser.set({userID:'empty-following', displayName:'Test User', profilePicture:{imageMediaID:photo.mediaID}});
  await vi.waitFor(() => expect(stories.querySelector('.own media-display')).not.toBeNull());
  const avatar = stories.querySelector('.own')!.getBoundingClientRect();
  const badge = stories.querySelector('.own .add')!;
  const circle = badge.getBoundingClientRect();
  expect(circle.width).toBeCloseTo(avatar.width * .28, 0);
  expect(circle.right).toBeCloseTo(avatar.right - avatar.width * .06, 0);
  expect(circle.bottom).toBeCloseTo(avatar.bottom - avatar.height * .06, 0);
  expect(getComputedStyle(stories.querySelector('.own user-display')!).maskImage).toContain('radial-gradient');
  expect(badge.querySelector('svg')).not.toBeNull();
  expect(document.elementFromPoint(circle.x + circle.width / 2, circle.y + circle.height / 2)?.closest('.add')).toBe(badge);
  feed.mockRejectedValueOnce(new Error('Unsupported ranking'));
  await expect(TestBed.inject(PostService).listFeed({scope:'following-oldest'})).rejects.toThrow('Unsupported ranking');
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
