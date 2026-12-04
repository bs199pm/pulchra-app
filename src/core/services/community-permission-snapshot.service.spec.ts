import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CommunityPermissionSnapshot} from './community-permission-snapshot.service';
import {CommunityAdminClient} from './community-admin-client';
import {CommunityCapabilitiesClient} from './community-capabilities-client';
import {CommunityAccessEvents} from './community-access-events';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';

describe('shared community permission snapshots',()=>{
  const unlocked=signal(true),receipt=signal('one');
  const roles=vi.fn(),capabilities=vi.fn();
  const profile={state:'ready',identity_id:'me',device_id:'device',network_id:'network'};
  beforeEach(()=>{
    unlocked.set(true);receipt.set('one');
    roles.mockReset().mockResolvedValue({kind:'roles',rows:[]});
    capabilities.mockReset().mockResolvedValue({kind:'capabilities',effective_permissions:'1'});
    TestBed.configureTestingModule({providers:[
      {provide:CommunityAdminClient,useValue:{roles}},
      {provide:CommunityCapabilitiesClient,useValue:{read:capabilities}},
      {provide:PrototypeCoordinator,useValue:{profile:()=>profile}},
      {provide:UiCoordinator,useValue:{unlocked,unlockReceipt:receipt}},
    ]});
  });
  afterEach(()=>TestBed.resetTestingModule());
  it('shares concurrent and completed reads across consumers until native invalidation',async()=>{
    const service=TestBed.inject(CommunityPermissionSnapshot);
    const first=service.roles('a');
    expect(service.roles('a')).toBe(first);
    await first;await service.roles('a');
    await service.readCapabilities('a');await service.readCapabilities('a');
    expect(roles).toHaveBeenCalledTimes(1);expect(capabilities).toHaveBeenCalledTimes(1);
    TestBed.inject(CommunityAccessEvents).publish(null,'resync');
    await service.roles('a');await service.readCapabilities('a');
    expect(roles).toHaveBeenCalledTimes(2);expect(capabilities).toHaveBeenCalledTimes(2);
  });
  it('does not share across communities, renewed sessions, or locks',async()=>{
    const service=TestBed.inject(CommunityPermissionSnapshot);
    await service.roles('a');await service.roles('b');
    receipt.set('two');await service.roles('b');
    expect(roles).toHaveBeenCalledTimes(3);
    unlocked.set(false);
    expect(await service.roles('b')).toEqual({kind:'error',code:'unavailable'});
    unlocked.set(true);await service.roles('b');expect(roles).toHaveBeenCalledTimes(4);
  });
  it('retries failures and does not let old completion replace an invalidated read',async()=>{
    let finish!:(value:unknown)=>void;
    roles.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
    const service=TestBed.inject(CommunityPermissionSnapshot),old=service.roles('a');
    TestBed.inject(CommunityAccessEvents).publish(null,'resync');
    const current=service.roles('a');await current;
    finish({kind:'error',code:'unavailable'});await old;
    expect(service.roles('a')).toBe(current);
    TestBed.inject(CommunityAccessEvents).publish(null,'resync');
    roles.mockResolvedValueOnce({kind:'error',code:'unavailable'});
    await service.roles('a');await service.roles('a');
    expect(roles).toHaveBeenCalledTimes(4);
  });
});
