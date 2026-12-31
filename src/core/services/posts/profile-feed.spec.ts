import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {EMPTY} from 'rxjs';
import {expect, it, vi} from 'vitest';
import {centralHost} from '@core/runtime/central-host.mjs';
import {ApiService} from '../api.service';
import {LoginService} from '../login.service';
import {MediaService} from '../media.service';
import {RealtimeService} from '../realtime.service';
import {UserService} from '../user.service';
import {PostService} from './post.service';

it('opens the feed in host order without reopening posts from either page of my profile', async ({onTestFinished}) => {
  vi.stubGlobal('pulchraDesktop',{hostOrigin:'http://127.0.0.1:43210',hostToken:'a'.repeat(64)});
  const host = centralHost();
  onTestFinished(() => {vi.restoreAllMocks();host.disconnect();vi.unstubAllGlobals();});
  const identityId = 'pid_'+'a'.repeat(52);
  const posts = ['a','b','c'].map(letter => ({
    identityId, operationId:'op_'+letter.repeat(51)+'a', scopeId:'scope_'+letter.repeat(51)+'a',
    revision:'1', sortKey:letter, followersOnly:false, pinned:false,
  }));
  const list = vi.spyOn(host.post,'list').mockImplementation(async input => ({
    items:[input.operationId ? posts.find(p=>p.operationId===input.operationId) : posts[input.after ? 1 : 0]],
    next:input.after || input.operationId ? null : 'second',
  } as never));
  const read = vi.spyOn(host.post,'read').mockImplementation(async ({scopeId}) => ({
    message:{operationId:posts.find(p=>p.scopeId===scopeId)!.operationId, text:'My post',acceptedAtMs:1700000000000,
      attachments:['blob_'+scopeId.slice(6)]},
    updatedAtMs:1700000000000,reactionCount:'0',shareCount:'0',viewCount:null,
  } as never));
  const description = vi.spyOn(host.file,'description').mockImplementation(async id => ({
    scopeId:'scope_'+id.slice(5),mimeType:'image/png',plaintextBytes:150,
  } as never));
  const feed = vi.spyOn(host.post,'feed').mockResolvedValue({items:[posts[1],posts[0]],next:null,readThrough:null});
  TestBed.configureTestingModule({providers:[
    {provide:UserService,useValue:{myUser:signal({userID:identityId})}},
    {provide:LoginService,useValue:{account:()=> 'me',sessionActive:()=>true,authenticated:()=>true}},
    {provide:RealtimeService,useValue:{onEvent:()=>EMPTY,setTransport:vi.fn(),setTypingTransport:vi.fn(),setSession:vi.fn()}},
    {provide:MediaService,useValue:{createMediaAsset:(asset:unknown)=>asset,upsertMediaAsset:vi.fn()}},
  ]});
  const service=TestBed.inject(PostService);
  const first=await service.list(identityId,{sort:'curated',direction:'asc'});
  const second=await service.list(identityId,{cursor:first.cursor});
  expect(read).toHaveBeenCalledTimes(2);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 24 * 60 * 60 * 1000);
  const page=await service.listFeed({scope:'global'});
  expect(read).toHaveBeenCalledTimes(2);
  expect(await service.list(identityId,{sort:'curated',direction:'asc'})).toEqual(first);
  clock.mockRestore();
  expect(page.items).toEqual([second.items[0],first.items[0]]);
  expect(feed).toHaveBeenCalledOnce();
  expect(list).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(2);
  expect(description).toHaveBeenCalledTimes(2);
  feed.mockResolvedValue({items:[posts[2],posts[1]],next:null,readThrough:null});
  expect((await service.listFeed()).items.map(p=>p.postID)).toEqual([posts[2].operationId,posts[1].operationId]);
  expect(read).toHaveBeenCalledTimes(3);
  service.invalidateProfilePosts(identityId);
  await service.listFeed();
  expect(read).toHaveBeenCalledTimes(5);
  await service.list(identityId);
  TestBed.inject(ApiService).sessionChanged.next();
  feed.mockResolvedValue({items:[posts[0]],next:null,readThrough:null});
  await service.listFeed();
  expect(read).toHaveBeenCalledTimes(7);
});
