import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {CommunityOrderService, COMMUNITY_ORDER_HOST} from './community-order.service';
import {ApiService} from './api.service';
import type {CommunitySummary} from '@core/interfaces/prototype-api';

const a = 'scope_' + 'a'.repeat(52);
const b = 'scope_' + 'b'.repeat(51)+'a';
const c = 'scope_' + 'c'.repeat(51)+'a';
const rows = (ids: string[]) => ids.map(community_id => ({community_id} as CommunitySummary));

describe('private community order', () => {
  function setup() {
    let session = 'a';
    const sessionChanged = new Subject<void>();
    const api = {sessionChanged, sessionToken: () => session,
      get: vi.fn().mockResolvedValue({communityIDs: [b, a]}), put: vi.fn().mockResolvedValue({})};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api}, {provide:COMMUNITY_ORDER_HOST,useValue:()=>({communityOrder:api.get,setCommunityOrder:api.put})}]});
    const service = TestBed.inject(CommunityOrderService);
    return {service, api, switchAccount: () => {session = 'b'; sessionChanged.next();}};
  }

  it('restores order, appends new communities and ignores departed communities', async () => {
    const {service, api} = setup();
    await service.load();
    expect(service.ordered(rows([a, b, c])).map(row => row.community_id)).toEqual([b, a, c]);
    expect(service.ordered(rows([a, c])).map(row => row.community_id)).toEqual([a, c]);
    await service.load();
    expect(api.get).toHaveBeenCalledOnce();
  });

  it('rolls back failed saves and prevents overlapping writes', async () => {
    const {service, api} = setup();
    await service.load();
    let reject!: (reason: Error) => void;
    api.put.mockImplementationOnce(() => new Promise((_, fail) => {reject = fail;}));
    const save = service.save([a, b]);
    expect(await service.save([b, a])).toBe(false);
    reject(new Error('disk full'));
    expect(await save).toBe(false);
    expect(service.ordered(rows([a, b])).map(row => row.community_id)).toEqual([b, a]);
    expect(service.error()).toContain('Could not save');
    expect(service.saving()).toBe(false);
  });

  it('does not apply a read from the previous account', async () => {
    const {service, api, switchAccount} = setup();
    let resolve!: (value: {communityIDs: string[]}) => void;
    api.get.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
    const pending = service.load();
    switchAccount();
    resolve({communityIDs: [b, a]});
    await pending;
    expect(service.ready()).toBe(false);
    expect(service.ordered(rows([a, b])).map(row => row.community_id)).toEqual([a, b]);
    expect(await service.save([b, a])).toBe(false);
  });
});
