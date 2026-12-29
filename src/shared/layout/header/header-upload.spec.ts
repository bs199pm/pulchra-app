import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import {ContentSharingService} from '@core/services/content-sharing.service';
import {EMPTY} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {RealtimeService} from '@core/services/realtime.service';
import {ActiveStories} from '@core/services/posts/active-stories';
import {StoryPickerDialog} from '@shared/components/story-picker/story-picker.component';
import {StoryUpload} from '@core/services/posts/story-upload';
import {PostService} from '@core/services/posts/post.service';
import {PostDraftService} from '@core/services/posts/post-draft.service';
import {PostNotificationService} from '@core/services/posts/post-notification.service';
import {UserService as AccountUserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {PULCHRA_AUTHENTICATION_CLIENT} from '@core/services/authentication-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {SiteHeader} from './header.component';
import {NotificationCountService} from '@core/services/notification-count.service';
import {CommunityListPresence} from '@core/services/community-list-presence.service';

import {PostComposerState} from '@core/services/posts/post-composer-state';
import {ProfilePostsComponent} from '@shared/components/profile-posts/profile-posts';
import {LoginService} from '@core/services/login.service';
import {MediaService} from '@core/services/media.service';
import {UserSettingsService} from '@core/services/user-settings.service';
import {ReportDialogService} from '@shared/components/report-dialog/report-dialog.service';
import {MessageForwardingService} from '@core/services/message-forwarding';

@Component({imports:[ProfilePostsComponent], template:'<profile-posts userID="00000000-0000-7000-8000-000000000001" [ownProfile]="true" />'})
class UploadProfile {}

@Component({imports:[StoryPickerDialog], template:'<app-story-picker-dialog #picker /><button (click)="picker.open()">Add story</button>'})
class UploadStoryPage {}

beforeEach(() => {
  TestBed.overrideComponent(SiteHeader, {add:{providers:[{provide:CommunityListPresence, useValue:{show:vi.fn(), counts:signal(new Map())}}]}});
  TestBed.configureTestingModule({providers: [
    {provide: ApiService, useValue: {sessionChanged: EMPTY, sessionToken: signal(null)}},
    {provide: RealtimeService, useValue: {onEvent: () => EMPTY}},
    {provide: ActiveStories, useValue: {settled:signal(true),refresh:vi.fn()}},
    {provide: PostService, useValue: {publishStory:vi.fn(), profilePostsChanged: EMPTY, list: async () => ({items:[],pinnedItems:[],cursor:null})}},
    {provide: PostDraftService, useValue: {load:async()=>null, loadMetadata:async()=>null, clear: async () => {}}},
    {provide: ChannelService, useValue: {dmChannels: () => []}},
    {provide: NotificationCountService, useValue: {unreadDirectRequests: signal(0), unread: signal(0)}},
    {provide: LoginService, useValue:{authenticated:signal(true)}},
    {provide: MediaService, useValue:{}},
    {provide: UserSettingsService, useValue:{getOwnUserSettings:async()=>({postsPermission:'anyone'})}},
    {provide: PostShareDestinations, useValue:{}},
    {provide: ContentSharingService, useValue:{}},
    {provide: MessageForwardingService, useValue:{}},
    {provide: ReportDialogService, useValue:{}},
    provideRouter([{path:'story', component:UploadStoryPage}, {path:'profile', component:UploadProfile}, {path:'community-hub', children:[]}]),
    {provide: AccountUserService, useValue: {myUser: () => null}},
    {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
    {provide: MessageBoardService, useValue: {currentUser: () => null, userByID: () => null,
      prototype: {profile: () => null, communities: () => [], activeCommunity: () => null}}},
  ]});
});

it('opens the active upload from the community hub and clears the header when publishing finishes', async () => {
  await RouterTestingHarness.create('/community-hub');
  const fixture = TestBed.createComponent(SiteHeader);
  const uploads = TestBed.inject(PostNotificationService);
  const indicator = () => fixture.nativeElement.querySelector('button.post-upload-progress');
  await fixture.whenStable();
  expect(indicator()).toBeNull();
  const composer = TestBed.inject(PostComposerState);
  const file = new File(['photo'], 'photo.webp', {type:'image/webp'});
  const thumbnail = '/logo-colorized.png';
  composer.files.set([{id:'photo',file,previewUrl:thumbnail}]);
  composer.upload.set(new AbortController());
  uploads.beginUpload();
  uploads.updateUploadProgress(55);

  await fixture.whenStable();
  expect(indicator().textContent.trim()).toBe('55%');
  expect(indicator().querySelector('hlm-spinner')).toBeNull();
  expect(indicator().nextElementSibling.querySelector('.current-account')).toBeTruthy();
  expect(indicator().querySelector('img')?.getAttribute('src')).toBe(thumbnail);
  composer.model.update(model => ({...model, spoilered:true}));
  await fixture.whenStable();
  expect(indicator().querySelector('img')).toBeNull();
  indicator().click();
  await vi.waitFor(() => expect(document.querySelector('.post-composer-dialog')).toBeTruthy());
  expect(TestBed.inject(Router).url).toBe('/profile?tab=posts');
  expect(document.querySelector<HTMLButtonElement>('.post-composer__footer button[type=submit]')?.disabled).toBe(true);
  uploads.updateUploadProgress(100);
  await fixture.whenStable();
  expect(indicator().textContent.trim()).toBe('Publishing');
  await uploads.complete(false);
  await fixture.whenStable();
  expect(indicator()).toBeNull();
});

it.runIf(typeof ResizeObserver !== 'undefined')('continues a submitted story in the header after navigating away from the picker', async () => {
  const {userEvent} = await import('vitest/browser');
  const harness = await RouterTestingHarness.create('/story');
  const fixture = TestBed.createComponent(SiteHeader);
  await fixture.whenStable();
  const publish = vi.mocked(TestBed.inject(PostService).publishStory);
  let finish!: () => void;
  publish.mockImplementation(() => new Promise<void>(resolve => finish = resolve));
  harness.routeNativeElement!.querySelector('button')!.click();
  const picker = () => document.querySelector<HTMLInputElement>('app-story-picker input[type=file]');
  await vi.waitFor(() => expect(picker()).toBeTruthy());
  const blob = await new Promise<Blob>(resolve => document.createElement('canvas').toBlob(file => resolve(file!), 'image/webp'));
  await userEvent.upload(picker()!, new File([blob], 'photo.webp', {type:'image/webp'}));
  await vi.waitFor(() => expect(document.querySelector<HTMLImageElement>('app-story-picker img')?.naturalWidth).toBeGreaterThan(0));
  const submit = document.querySelector<HTMLButtonElement>('app-story-picker hlm-dialog-footer button')!;
  await vi.waitFor(() => expect(submit.disabled).toBe(false));
  await userEvent.click(submit);
  await vi.waitFor(() => expect(picker()).toBeNull());
  await harness.navigateByUrl('/community-hub');
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  const [, , signal, progress] = publish.mock.calls[0];
  expect(signal.aborted).toBe(false);
  const indicator = () => fixture.nativeElement.querySelector('.story-upload-progress');
  progress(43);
  await fixture.whenStable();
  expect(indicator().textContent.trim()).toBe('43%');
  expect(indicator().querySelector('img')).toBeTruthy();
  expect(TestBed.inject(PostNotificationService).uploading()).toBe(false);
  await userEvent.click(indicator());
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain('43%'));
  await userEvent.keyboard('{Escape}');
  progress(100);
  await fixture.whenStable();
  expect(indicator().textContent.trim()).toBe('Publishing');
  finish();
  await vi.waitFor(() => expect(indicator()).toBeNull());
  expect(TestBed.inject(ActiveStories).refresh).toHaveBeenCalledOnce();
  expect(TestBed.inject(Router).url).toBe('/community-hub');
});

it('retries the same story and drops its progress on account change', async () => {
  const upload = TestBed.inject(StoryUpload);
  const publish = vi.mocked(TestBed.inject(PostService).publishStory);
  publish.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(() => new Promise<void>(() => {}));
  upload.start({file:new File(['image'],'photo.webp',{type:'image/webp'})});
  await vi.waitFor(() => expect(upload.failed()).toBe(true));
  upload.retry();
  expect(publish).toHaveBeenCalledTimes(2);
  expect(publish.mock.calls[1][0]).toBe(publish.mock.calls[0][0]);
  const [, , controller, progress] = publish.mock.calls[1];
  const token = TestBed.inject(ApiService).sessionToken as ReturnType<typeof signal<string>>;
  token.set('next account');
  await vi.waitFor(() => expect(controller.aborted).toBe(true));
  progress(80);
  expect(upload.label()).toBe('');
  expect(upload.thumbnail()).toBeUndefined();
});
