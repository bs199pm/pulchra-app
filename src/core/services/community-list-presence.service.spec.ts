import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {describe,it,expect,vi} from 'vitest';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {CommunityListPresence} from './community-list-presence.service';
import {AccountPresenceService} from './account-presence.service';
import {LoginService} from './login.service';
import {ApiService} from './api.service';
import {NATIVE_CATALOG_CHANGES} from './message-board-native-changes';

describe('Community list presence',()=>{
  it('observes unopened communities, shares account readers, updates membership and releases on close',async()=>{
    const statuses=signal(new Map([['owner','online'],['peer','offline']]));
    const changed=new Subject<readonly string[]|null>();
    const releases=new Map<string,ReturnType<typeof vi.fn>>();
    const retain=vi.fn((id:string)=>{const release=vi.fn();releases.set(id,release);return release;});
    const snapshot=vi.fn(async(scope:string)=>(scope==='first'?['owner']:['owner','peer']).map(identity_id=>({identity_id,departed:false})));
    TestBed.configureTestingModule({providers:[CommunityListPresence,
      {provide:PROTOTYPE_CLIENT,useValue:{communityRealtimeSnapshot:snapshot}},
      {provide:AccountPresenceService,useValue:{status:(id:string)=>statuses().get(id)??'unknown',retain}},
      {provide:LoginService,useValue:{sessionActive:signal(true)}},
      {provide:ApiService,useValue:{sessionToken:signal('account')}},
      {provide:NATIVE_CATALOG_CHANGES,useValue:changed},
    ]});
    const service=TestBed.inject(CommunityListPresence);
    service.show(['first','unopened']);TestBed.tick();
    await vi.waitFor(()=>expect(service.counts().get('unopened')).toEqual([{status:'online',count:1},{status:'offline',count:1}]));
    expect(retain).toHaveBeenCalledTimes(2);
    statuses.set(new Map([['owner','busy'],['peer','online']]));
    expect(service.counts().get('unopened')).toEqual([{status:'online',count:1},{status:'busy',count:1}]);
    snapshot.mockResolvedValueOnce([{identity_id:'owner',departed:false}]);changed.next(['unopened']);
    await vi.waitFor(()=>expect(releases.get('peer')).toHaveBeenCalledOnce());
    expect(service.counts().get('unopened')).toEqual([{status:'busy',count:1}]);
    service.show([]);TestBed.tick();
    expect(releases.get('owner')).toHaveBeenCalledOnce();
    expect(service.counts().size).toBe(0);
  });
});
