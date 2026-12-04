import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {ApiService} from './api.service';
import {ContributionService} from './contribution.service';

describe('ContributionService', () => {
  const userID = 'a'.repeat(64);
  function setup(value: unknown) {
    const get = vi.fn().mockResolvedValue(value);
    TestBed.configureTestingModule({providers: [{provide:ApiService, useValue:{get}}]});
    return {service:TestBed.inject(ContributionService), get};
  }

  it('reads separate lifetime categories and their sum', async () => {
    const totals = {messages:10, reactions:5, posts:2, emojisAdded:3, total:20, visibility:'all'};
    const {service, get} = setup(totals);
    expect(await service.getSummary(userID, true)).toEqual(totals);
    expect(get).toHaveBeenCalledWith(`/users/${userID}/contributions`);
  });

  it('accepts public totals for another profile and rejects owner-only totals', async () => {
    const {service, get} = setup({messages:1, reactions:2, posts:3, total:6, visibility:'public'});
    expect(await service.getSummary(userID, false)).toMatchObject({total:6, emojisAdded:0});
    get.mockResolvedValue({messages:1, reactions:2, posts:3, total:6, visibility:'all'});
    await expect(service.getSummary(userID, false)).rejects.toThrow();
  });

  it('rejects invalid sums, unsafe counts, and hidden activity fields', async () => {
    const base = {messages:1, reactions:2, posts:3, total:6, visibility:'public'};
    const {service, get} = setup(base);
    for (const value of [{...base,total:7}, {...base,messages:-1}, {...base,messages:0.5},
      {...base,messages:Number.MAX_SAFE_INTEGER + 1}, {...base,privateTotal:12}, {...base,revision:100}, {...base,emojisAdded:-1}, {...base,emojisAdded:1}, {...base,emojisAdded:0.5}]) {
      get.mockResolvedValue(value);
      await expect(service.getSummary(userID, false)).rejects.toThrow();
    }
  });

  it('reads all community categories in one request and verifies their totals', async () => {
    const counts = {messages:3,reactions:2,posts:1,emojisAdded:4};
    const {service,get} = setup({communities:[{communityId:'scope_' + 'b'.repeat(51) + 'a',name:'Sharps',counts}],
      other:{messages:2,reactions:1,posts:3,emojisAdded:0}, total:{messages:5,reactions:3,posts:4,emojisAdded:4}});
    const result = await service.getBreakdown();
    expect(result.communities[0].counts.total).toBe(10);
    expect(result.other.total).toBe(6);
    expect(result.total.total).toBe(16);
    expect(get).toHaveBeenCalledWith('/users/me/contributions/breakdown');
  });

  it('rejects mismatched breakdown sums, duplicate communities, and private metadata', async () => {
    const counts = {messages:3,reactions:0,posts:0};
    const community = {communityId:'scope_' + 'b'.repeat(51) + 'a',name:'Sharps',counts};
    const base = {communities:[community],other:{messages:0,reactions:0,posts:0},total:counts};
    const {service,get} = setup(base);
    for (const response of [{...base,total:{...counts,messages:4}}, {...base,communities:[community,community]},
      {...base,other:{...counts,privateTotal:5}}, {...base,communities:[{...community,communityId:'invalid'}]}]) {
      get.mockResolvedValue(response);
      await expect(service.getBreakdown()).rejects.toThrow();
    }
  });
});
