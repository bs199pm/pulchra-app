import {EMPTY} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {RealtimeService} from '@core/services/realtime.service';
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

it('opens the active upload from the community hub and clears the header when publishing finishes', async () => {
  TestBed.overrideComponent(SiteHeader, {add:{providers:[{provide:CommunityListPresence, useValue:{show:vi.fn(), counts:signal(new Map())}}]}});
  TestBed.configureTestingModule({providers: [
    {provide: ApiService, useValue: {sessionChanged: EMPTY, sessionToken: signal(null)}},
    {provide: RealtimeService, useValue: {onEvent: () => EMPTY}},
    {provide: PostService, useValue: {profilePostsChanged: EMPTY, list: async () => ({items:[],pinnedItems:[],cursor:null})}},
    {provide: PostDraftService, useValue: {load:async()=>null, loadMetadata:async()=>null, clear: async () => {}}},
    {provide: ChannelService, useValue: {dmChannels: () => []}},
    {provide: NotificationCountService, useValue: {unreadDirectRequests: signal(0), unread: signal(0)}},
    {provide: LoginService, useValue:{authenticated:signal(true)}},
    {provide: MediaService, useValue:{}},
    {provide: UserSettingsService, useValue:{getOwnUserSettings:async()=>({postsPermission:'anyone'})}},
    {provide: MessageForwardingService, useValue:{}},
    {provide: ReportDialogService, useValue:{}},
    provideRouter([{path:'profile', component:UploadProfile}, {path:'community-hub', children:[]}]),
    {provide: AccountUserService, useValue: {myUser: () => null}},
    {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
    {provide: MessageBoardService, useValue: {currentUser: () => null, userByID: () => null,
      prototype: {profile: () => null, communities: () => [], activeCommunity: () => null}}},
  ]});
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
