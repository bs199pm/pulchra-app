import {TestBed} from '@angular/core/testing';
import {COMMUNITY_CATALOG_HOST, SdkPrototypeClient} from './sdk-prototype-client';
import {CommunityImageCropService} from './community-image-crop';
import {invalidateAccountWork} from './standard-library-bridge';
import type {CommunitySummary} from '@core/interfaces/prototype-api';

const scope = 'scope_' + 'a'.repeat(52);
describe('central community departure', () => {
  function setup() {
    const host = {
      server:{session:vi.fn().mockResolvedValue({identityId:'owner'})},
      message: {sync: vi.fn().mockResolvedValue({hasMore: false})},
      community: {
        ownership: vi.fn().mockResolvedValue({revision: '8'}),
        selection:vi.fn().mockResolvedValue({scopeId:scope}),
        select:vi.fn().mockResolvedValue({scopeId:null}),
        delete:vi.fn().mockResolvedValue({revision:'9'}),
        leave: vi.fn().mockResolvedValue({revision: '9'}),
      },
    };
    TestBed.configureTestingModule({providers: [SdkPrototypeClient,
      {provide: COMMUNITY_CATALOG_HOST, useValue: () => host},
      {provide: CommunityImageCropService, useValue: {}},
    ]});
    const client = TestBed.inject(SdkPrototypeClient);
    const catalog = vi.spyOn(client, 'listCommunities').mockResolvedValue([]);
    return {client, host, catalog};
  }
  it('deletes only as the current owner and clears selection after the confirmed receipt',async()=>{
    const {client,host}=setup();
    host.community.ownership.mockResolvedValue({owner:'owner',ownerActive:true,revision:'8'});
    host.community.delete.mockRejectedValueOnce(Object.assign(Error('transport'),{uncertain:true}));
    expect(await client.deleteCommunity(scope)).toEqual([]);
    expect(host.community.delete).toHaveBeenCalledTimes(2);
    expect(host.community.delete.mock.calls[0]).toEqual(host.community.delete.mock.calls[1]);
    expect(host.community.delete).toHaveBeenCalledWith({scopeId:scope,revision:8,requestId:expect.any(String)});
    expect(host.community.select).toHaveBeenCalledWith({scopeId:null});
    expect(host.community.leave).not.toHaveBeenCalled();
  });
  it('refuses deletion if ownership or selection changed',async()=>{
    const {client,host}=setup();
    host.community.ownership.mockResolvedValue({owner:'new owner',ownerActive:true,revision:'9'});
    await expect(client.deleteCommunity(scope)).rejects.toThrow();
    host.community.ownership.mockResolvedValue({owner:'owner',ownerActive:true,revision:'10'});
    host.community.selection.mockResolvedValue({scopeId:'other'});
    await expect(client.deleteCommunity(scope)).rejects.toThrow();
    expect(host.community.delete).not.toHaveBeenCalled();
    expect(host.community.select).not.toHaveBeenCalled();
  });
  it('retains the exact request through an uncertain acknowledgment and unfinished local cleanup', async () => {
    const {client, host, catalog} = setup();
    host.community.leave.mockRejectedValueOnce(Error('lost acknowledgment'));
    await expect(client.leaveCommunity(scope)).rejects.toThrow();
    catalog.mockResolvedValueOnce([{community_id: scope} as CommunitySummary]);
    await expect(client.leaveCommunity(scope)).rejects.toThrow();
    expect(await client.leaveCommunity(scope)).toEqual([]);
    expect(host.community.leave.mock.calls[0]).toEqual(host.community.leave.mock.calls[1]);
    expect(host.community.leave.mock.calls[1]).toEqual(host.community.leave.mock.calls[2]);
    expect(host.community.ownership).toHaveBeenCalledOnce();
  });
  it('recovers a lost leave response once using the identical signed request', async () => {
    const {client, host} = setup();
    const interrupted = Object.assign(Error('transport'), {uncertain:true});
    host.community.leave.mockRejectedValueOnce(interrupted);
    expect(await client.leaveCommunity(scope)).toEqual([]);
    expect(host.community.leave).toHaveBeenCalledTimes(2);
    expect(host.community.leave.mock.calls[1]).toEqual(host.community.leave.mock.calls[0]);
    expect(host.community.ownership).toHaveBeenCalledOnce();
  });

  it('never retries an uncertain leave under a different account', async () => {
    const {client, host} = setup();
    host.community.leave.mockImplementationOnce(async () => {
      invalidateAccountWork();
      throw Object.assign(Error('transport'), {uncertain:true});
    });
    await expect(client.leaveCommunity(scope)).rejects.toThrow();
    expect(host.community.leave).toHaveBeenCalledOnce();
  });

  it('bounds pending sync and never submits against an incomplete authority view', async () => {
    const {client, host} = setup();
    host.message.sync.mockResolvedValue({hasMore: true});
    await expect(client.leaveCommunity(scope)).rejects.toThrow();
    expect(host.message.sync).toHaveBeenCalledTimes(16);
    expect(host.community.leave).not.toHaveBeenCalled();
  });
  it('rejects stale account results before submission and after catalog refresh', async () => {
    const {client, host, catalog} = setup();
    host.community.ownership.mockImplementationOnce(async () => {
      invalidateAccountWork(); return {revision: '8'};
    });
    await expect(client.leaveCommunity(scope)).rejects.toThrow();
    expect(host.community.leave).not.toHaveBeenCalled();
    catalog.mockImplementationOnce(async () => {invalidateAccountWork(); return [];});
    await expect(client.leaveCommunity(scope)).rejects.toThrow();
  });
  it('rejects invalid scope and mismatched receipt without claiming cleanup', async () => {
    const {client, host, catalog} = setup();
    await expect(client.leaveCommunity('legacy_community')).rejects.toThrow();
    expect(host.message.sync).not.toHaveBeenCalled();
    host.community.leave.mockResolvedValue({revision: '10'});
    await expect(client.leaveCommunity(scope)).rejects.toThrow();
    expect(catalog).not.toHaveBeenCalled();
  });
});
