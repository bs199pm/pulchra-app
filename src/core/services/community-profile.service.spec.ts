import {CentralHostError} from '@pulchra/standard-library/browser';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CommunityProfileService} from './community-profile.service';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UserService} from './user.service';
import type {CommunityRealtimeProfile} from '../interfaces/prototype-api';

const record = (identity: string, account: string, revision = '1'): CommunityRealtimeProfile => ({
  identity_id: identity, account_profile_id: account, profile_revision: revision,
  username: 'alice', presence: 'online', typing_channel_ids: [], departed: false,
});

describe('CommunityProfileService', () => {
  const identity = 'a'.repeat(64), account = 'b'.repeat(64);
  let records: ReturnType<typeof signal<CommunityRealtimeProfile[]>>;
  let getUserProfile: ReturnType<typeof vi.fn>;
  let service: CommunityProfileService;
  beforeEach(() => {
    vi.useFakeTimers();
    records = signal([record(identity, account)]);
    getUserProfile = vi.fn().mockResolvedValue({userID: account});
    TestBed.configureTestingModule({providers: [
      {provide: PrototypeCoordinator, useValue: {profile: () => ({network_id: 'community', identity_id: 'local'}), communityRealtime: records}},
      {provide: UserService, useValue: {myUser: () => ({userID: 'self'}), getUserProfile,
        getUserByID: vi.fn(() => ({userID: account})), loadUserSummaries: vi.fn().mockResolvedValue([])}},
    ]});
    service = TestBed.inject(CommunityProfileService);
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });
  async function flush() { TestBed.tick(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }

  it('uses signed community bot classification, retains it for past activity and clears it when the community changes', () => {
    expect(service.isBot(identity)).toBe(false);
    records.set([{...record(identity, account), is_bot: true, departed: true}]);
    expect(service.isBot(identity)).toBe(true);
    expect(service.isBot(account)).toBe(false);
    records.set([{...record(identity, account), username: 'Helpful Bot'}]);
    expect(service.isBot(identity)).toBe(false);
    records.set([]);
    expect(service.isBot(identity)).toBe(false);
  });

  it('deduplicates authors and recovers failed profiles without another event', async () => {
    const release = service.retain(identity);
    service.retain(identity);
    expect(service.accountID(identity)).toBe(account);
    expect(service.accountID(account)).toBeUndefined();
    await flush();
    expect(getUserProfile).toHaveBeenCalledTimes(1);
    records.set([record(identity, account)]); await flush();
    expect(getUserProfile).toHaveBeenCalledTimes(1);
    getUserProfile.mockRejectedValueOnce(new CentralHostError('transport'));
    records.set([record(identity, account, '2')]); await flush();
    expect(getUserProfile).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300_000); await flush();
    expect(getUserProfile).toHaveBeenCalledTimes(3);
    records.set([record(identity, account, '2')]); await flush();
    expect(getUserProfile).toHaveBeenCalledTimes(3);
    release(); records.set([record(identity, account, '3')]); await flush();
    expect(getUserProfile).toHaveBeenCalledTimes(4);
    expect(getUserProfile).toHaveBeenLastCalledWith(account, undefined, {force: true});
  });

  it('loads at most four profiles concurrently and stops requesting removed authors', async () => {
    const pending: (() => void)[] = [];
    getUserProfile.mockImplementation(() => new Promise<void>(resolve => pending.push(resolve)));
    const authors = Array.from({length: 6}, (_, n) => record(n.toString().repeat(64), (n + 6).toString(16).repeat(64)));
    records.set(authors);
    const releases = authors.map(author => service.retain(author.identity_id));
    await flush(); expect(getUserProfile).toHaveBeenCalledTimes(4);
    releases[5](); await flush();
    pending[0](); await flush(); expect(getUserProfile).toHaveBeenCalledTimes(5);
    pending.slice(1).forEach(resolve => resolve()); await flush();
    expect(getUserProfile).toHaveBeenCalledTimes(5);
  });

  it('cancels failed profile recovery when the author is no longer displayed',async()=>{
    getUserProfile.mockRejectedValue(new CentralHostError('transport'));
    const release=service.retain(identity);await flush();
    release();await flush();await vi.advanceTimersByTimeAsync(300000);await flush();
    expect(getUserProfile).toHaveBeenCalledOnce();
  });

  it('does not retry a denied public profile on a timer',async()=>{
    getUserProfile.mockRejectedValue(Object.assign(new CentralHostError('rejected'),{status:403}));
    service.retain(identity);await flush();
    await vi.advanceTimersByTimeAsync(300000);await flush();
    expect(getUserProfile).toHaveBeenCalledOnce();
  });

  it('reads an uncached visible profile once without a redundant summary fetch', async () => {
    const profiles = TestBed.inject(UserService);
    vi.mocked(profiles.getUserByID).mockReturnValue(undefined);
    service.retain(identity); await flush();
    expect(profiles.loadUserSummaries).not.toHaveBeenCalled();
    expect(getUserProfile).toHaveBeenCalledExactlyOnceWith(account, undefined, {force: true});
  });
});
