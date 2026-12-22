import {NO_ERRORS_SCHEMA, signal} from '@angular/core';
import {UserService} from '@core/services/user.service';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {filter, Subject} from 'rxjs';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {PostEmbedCardComponent} from './post-embed-card';
import {PostService, type ProfilePost} from '@core/services/posts/post.service';
import {ApiError, ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {RealtimeService, type RealtimeEvent} from '@core/services/realtime.service';

const owner = 'a'.repeat(64);
const postID = '00000000-0000-7000-8000-000000000001';
const post = {postID, userID: owner, media: [{mediaID: 'image', mimeType: 'image/png'}]} as unknown as ProfilePost;

function setup() {
  const events = new Subject<RealtimeEvent>();
  const session = signal('alice');
  const getEmbed = vi.fn(async (_post: string, _owner?: string) => post);
  const release = vi.fn();
  const retain = vi.fn(() => release);
  const reconcile = vi.fn();
  TestBed.configureTestingModule({imports: [PostEmbedCardComponent], providers: [provideRouter([]),
    {provide: PostService, useValue: {getEmbed}},
    {provide: UserService, useValue: {}},
    {provide: ApiService, useValue: {sessionToken: () => session()}},
    {provide: ChannelService, useValue: {loadChannelsFromApi: vi.fn(async () => [{kind: 'profile_chat', profileUserID: owner, channelID: 'owner-channel'}])}},
    {provide: RealtimeService, useValue: {retainProfileChannel: retain, reconcileProfileOnNextRenewal: reconcile,
      onEvent: (type: string) => events.pipe(filter(event => event.type === type))}},
  ]});
  TestBed.overrideComponent(PostEmbedCardComponent, {set: {schemas: [NO_ERRORS_SCHEMA], imports: []}});
  const fixture = TestBed.createComponent(PostEmbedCardComponent);
  fixture.componentRef.setInput('postID', postID); fixture.componentRef.setInput('ownerID', owner);
  return {fixture, events, session, getEmbed, release, retain, reconcile};
}

describe('shared post access revalidation', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('keeps the rendered media mounted while window focus rechecks the same post', async () => {
    const {fixture, getEmbed} = setup();
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const media = root.querySelector('media-display');
    expect(media).toBeTruthy();
    let finish!: (value: ProfilePost) => void;
    getEmbed.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    window.dispatchEvent(new Event('focus'));
    fixture.detectChanges();
    expect(getEmbed).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.post-embed--loading')).toBeNull();
    expect(root.querySelector('media-display')).toBe(media);
    finish({...post, media: [...post.media]});
    await fixture.whenStable();
    expect(root.querySelector('media-display')).toBe(media);
  });

  it('keeps embedded control keys separate from opening the post card', async () => {
    const {fixture} = setup();
    await fixture.whenStable();
    const open = vi.spyOn(fixture.componentInstance, 'openPost').mockImplementation(() => {});
    const container = document.createElement('div');
    const button = document.createElement('button');
    const icon = document.createElement('span');
    button.append(icon); container.append(button);
    container.addEventListener('keydown', event => fixture.componentInstance.onKeydown(event));
    for (const key of ['Enter', ' ']) {
      const controlKey = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true});
      icon.dispatchEvent(controlKey);
      expect(controlKey.defaultPrevented).toBe(false);
      expect(open).not.toHaveBeenCalled();
    }
    const cardKey = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
    container.dispatchEvent(cardKey);
    expect(cardKey.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledOnce();
  });

  it('rechecks the signed owner on relevant changes and releases its lease on destruction', async () => {
    const {fixture, events, getEmbed, retain, release} = setup();
    await fixture.whenStable();
    expect(getEmbed).toHaveBeenCalledWith(postID, owner);
    expect(retain).toHaveBeenCalledExactlyOnceWith('owner-channel');
    events.next({type: 'profile.account.changed', channelID: 'other', occurredAt: 1, payload: {}});
    expect(getEmbed).toHaveBeenCalledTimes(1);
    getEmbed.mockRejectedValueOnce(new ApiError('Unavailable', 404, 'not_found', '', null));
    events.next({type: 'profile.account.changed', channelID: 'owner-channel', occurredAt: 1, payload: {}});
    await fixture.whenStable();
    expect(fixture.componentInstance.post()).toBeNull();
    expect(fixture.componentInstance.unavailable()).toBe(true);
    fixture.destroy(); expect(release).toHaveBeenCalledTimes(1);
  });

  it('coalesces changes during a read and rejects a late response from an earlier account', async () => {
    const {fixture, events, session, getEmbed} = setup();
    let finish!: (post: ProfilePost) => void;
    getEmbed.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await fixture.whenStable();
    for (let index = 0; index < 5; index++) events.next({type: 'profile.account.changed', channelID: 'owner-channel', occurredAt: 1, payload: {}});
    expect(getEmbed).toHaveBeenCalledTimes(1);
    finish(post); await fixture.whenStable();
    expect(getEmbed).toHaveBeenCalledTimes(2);
    let oldFinish!: (post: ProfilePost) => void;
    getEmbed.mockImplementationOnce(() => new Promise(resolve => { oldFinish = resolve; }));
    fixture.componentInstance.revalidate();
    getEmbed.mockRejectedValueOnce(new ApiError('Denied', 404, 'not_found', '', null));
    session.set('bob'); await fixture.whenStable();
    oldFinish(post); await fixture.whenStable();
    expect(fixture.componentInstance.post()).toBeNull();
    expect(fixture.componentInstance.unavailable()).toBe(true);
  });
});
