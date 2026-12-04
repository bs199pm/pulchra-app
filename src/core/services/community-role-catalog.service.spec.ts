import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {CommunityRoleIconsService} from './community-role-icons.service';
import {CommunityRoleCatalogService,ROLE_CATALOG_HOST} from './community-role-catalog.service';
import {CommunityAccessEvents} from './community-access-events';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {MessageBoardService} from './message-board.service';
import {NATIVE_CATALOG_CHANGES} from './message-board-native-changes';
type RoleResult={scopeId:string;roles:Record<string,{name:string;position:number;permissions:number;revision:number;members:string[];appearance:{color:string|null;iconImage:string|null;displaySeparately:boolean;mentionable:boolean}}>};

const settle = async () => {for(let i=0;i<12;i++)await Promise.resolve();};

describe('CommunityRoleCatalogService', () => {
  it('uses the uploaded Owner icon for verified ownership, including transfer and inactive ownership', async () => {
    const changes=new Subject(), commits=new Subject<string[]>();
    const icon='AAAARFJJRkY8AAAAV0VCUFZQOCAwAAAA0AEAnQEqEAAQAAFAIiWgAnS6AfgAA7AA/vRRH/5+Z3bi/qt/+wz/rzL68y/7BYAA';
    let owner='me',active=true,revision='2';
    const appearance={color:null,iconImage:icon,displaySeparately:false,mentionable:false};
    const ownership=vi.fn(async()=>({owner,ownerActive:active,revision}));
    TestBed.configureTestingModule({providers:[
      {provide:ROLE_CATALOG_HOST,useValue:()=>({message:{sync:async()=>({hasMore:false})},community:{ownership},roles:{list:async()=>({scopeId:'community',revision,roles:{
        'protected:5':{name:'Owner',position:4294967295,permissions:3,revision:1,members:[],appearance},
        helper:{name:'Helper',position:1,permissions:1,revision:1,members:['me'],appearance},
      }})}})},
      {provide:CommunityAccessEvents,useValue:{changes}},
      {provide:NATIVE_CATALOG_CHANGES,useValue:commits},
      {provide:PrototypeCoordinator,useValue:{activeCommunity:()=>({community_id:'community'}),profile:()=>({state:'ready',identity_id:'me',device_id:'device'})}},
      {provide:UiCoordinator,useValue:{unlocked:()=>true}},
      {provide:MessageBoardService,useValue:{watchManagementAccess:()=>()=>{}}},
    ]});
    const badges=TestBed.inject(CommunityRoleIconsService);
    const refresh=async()=>{changes.next({reason:'resync'});TestBed.tick();await settle();};
    await refresh();
    expect(badges.forMember('me')?.roleId).toBe('protected:5');
    expect(badges.forMember('outsider')).toBeNull();
    owner='successor';revision='3';await refresh();
    expect(badges.forMember('me')?.roleId).toBe('helper');
    expect(badges.forMember('successor')?.roleId).toBe('protected:5');
    active=false;revision='4';await refresh();
    expect(badges.forMember('successor')).toBeNull();
  });

  it('keeps role names through idle community snapshots and pending resyncs, then applies renames and removals', async () => {
    const community = signal({community_id: 'first'}), changes = new Subject<{reason: string}>();
    const commits = new Subject<string[]>();
    const pending: ((value: RoleResult) => void)[] = [];
    const roles = vi.fn((_community: string, _operation: unknown) => new Promise<RoleResult>(resolve => pending.push(resolve)));
    TestBed.configureTestingModule({providers: [
      {provide:ROLE_CATALOG_HOST,useValue:()=>({message:{sync:async()=>({hasMore:false})},roles:{list:(community:string)=>roles(community,{kind:'list_roles'})}})},
      {provide: CommunityAccessEvents, useValue: {changes}},
      {provide: NATIVE_CATALOG_CHANGES, useValue: commits},
      {provide: PrototypeCoordinator, useValue: {activeCommunity: community, profile: () => ({state: 'ready', identity_id: 'me', device_id: 'device'})}},
      {provide: UiCoordinator, useValue: {unlocked: () => true}},
      {provide: MessageBoardService, useValue: {ensureManagementAccess: async () => true, watchManagementAccess: () => () => {}}},
    ]});
    const service = TestBed.inject(CommunityRoleCatalogService);
    const result:RoleResult={scopeId:'first',roles:{['a'.repeat(64)]:{name:'Team',position:1,permissions:0,revision:1,members:[],appearance:{color:'#123abc',iconImage:null,displaySeparately:true,mentionable:true}}}};
    TestBed.tick(); await settle(); pending[0](result); await Promise.resolve();
    community.set({community_id: 'first'}); TestBed.tick(); await settle();
    expect(service.getRole('a'.repeat(64))?.name).toBe('Team');
    expect(service.getRole('a'.repeat(64))).toMatchObject({color:'#123abc',icon_image:null,display_separately:true,mentionable:true});
    expect(roles).toHaveBeenCalledTimes(1);
    commits.next(['first']); await new Promise(resolve => setTimeout(resolve, 120)); TestBed.tick(); await settle();
    expect(service.getRole('a'.repeat(64))?.name).toBe('Team');
    pending[1]({...result,roles:{['a'.repeat(64)]:{...result.roles['a'.repeat(64)],name:'Renamed'}}}); await settle();
    expect(service.getRole('a'.repeat(64))?.name).toBe('Renamed');
    changes.next({reason: 'resync'}); TestBed.tick(); await settle();
    pending[2]({...result,roles:{['a'.repeat(64)]:{...result.roles['a'.repeat(64)],name:'Renamed'}}}); await settle();
    expect(service.getRole('a'.repeat(64))?.name).toBe('Renamed');
    changes.next({reason: 'resync'}); TestBed.tick(); await settle();
    pending[3]({...result,roles:{}}); await settle();
    expect(service.roles()).toEqual([]);
  });
  it('discards stale communities and clears roles on access loss and lock', async () => {
    const community = signal({community_id: 'first'}), unlocked = signal(true), changes = new Subject();
    const pending: ((value: RoleResult) => void)[] = [];
    const roles = vi.fn((_community: string, _operation: unknown) => new Promise<RoleResult>(resolve => pending.push(resolve)));
    const release = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: NATIVE_CATALOG_CHANGES, useValue: new Subject()},
      {provide:ROLE_CATALOG_HOST,useValue:()=>({message:{sync:async()=>({hasMore:false})},roles:{list:(community:string)=>roles(community,{kind:'list_roles'})}})},
      {provide: CommunityAccessEvents, useValue: {changes}},
      {provide: PrototypeCoordinator, useValue: {activeCommunity: community, profile: () => ({state: 'ready', identity_id: 'me', device_id: 'device'})}},
      {provide: UiCoordinator, useValue: {unlocked}},
      {provide: MessageBoardService, useValue: {ensureManagementAccess: async () => true, watchManagementAccess: () => release}},
    ]});
    const service = TestBed.inject(CommunityRoleCatalogService);
    const result:RoleResult={scopeId:'first',roles:{['a'.repeat(64)]:{name:'Team',position:1,permissions:0,revision:1,members:[],appearance:{color:'#123abc',iconImage:null,displaySeparately:true,mentionable:true}}}};
    TestBed.tick(); await settle();
    expect(roles).toHaveBeenLastCalledWith('first', {kind: 'list_roles'});
    community.set({community_id: 'second'}); TestBed.tick(); await settle();
    pending[0](result); await settle();
    expect(service.roles()).toEqual([]);
    pending[1]({...result,scopeId:'second'}); await settle();
    expect(service.getRole('a'.repeat(64))?.name).toBe('Team');
    changes.next({reason: 'unauthorized'}); TestBed.tick(); await settle();
    expect(service.roles()).toEqual([]);
    pending[2]({scopeId:'second',roles:{}}); await settle();
    expect(service.roles()).toEqual([]);
    changes.next({reason: 'resync'}); TestBed.tick(); await settle();
    unlocked.set(false); TestBed.tick(); await settle();
    pending[3](result); await settle();
    expect(service.roles()).toEqual([]);
    expect(release).toHaveBeenCalled();
  });
});
