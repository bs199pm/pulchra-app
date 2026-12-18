import {TestBed} from '@angular/core/testing';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {provideSdkPrototypeClient} from './sdk-prototype-client';

describe('central community catalog adapter',()=>{
 const scope='scope_'+'a'.repeat(52);
 afterEach(()=>{window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
 function catalogClient(unreadCount:unknown){
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>{
   const route=new URL(String(url)).pathname;
   const data=route==='/v1/community-selection'?{scopeId:scope}:route==='/v1/communities'?{communities:[{scopeId:scope,kind:'community',name:'Existing card',description:'Existing description',createdAtUnixMs:1234,visibility:'private',ownerIdentity:'pid_'+'a'.repeat(52),status:'accepted',revision:'1',keyEpoch:'1'}]}:
    route===`/v1/communities/${scope}/summary`?{scopeId:scope,memberCount:2,brandingState:'available',hasAvatar:false,hasBanner:false,brandingRevision:'0',unreadState:'available',unreadCount}:
    route===`/v1/communities/${scope}/appearance`?{scopeId:scope,revision:'1',brandingRevision:'0',canManage:false,
      details:{name:'Existing card',description:'Existing description',themeColor:'#112233',avatarFileId:null,bannerFileId:null}}:null;
   if(!data)throw Error('Unexpected route '+route);
   return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
  }));
  TestBed.configureTestingModule({providers:provideSdkPrototypeClient()});
  return TestBed.inject(PROTOTYPE_CLIENT);
 }
 it('maps verified SDK metadata and summary into the retained card',async()=>{
  const rows=await catalogClient(3).listCommunities();
  expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({community_id:scope,community_name:'Existing card',description:'Existing description',created_at_unix_ms:1234,member_count:2,unread_count:3,has_avatar:false,has_banner:false,branding_revision:'0',active:true,admission_state:'active'});
 });
 it.each([0,99,100])('accepts verified bounded unread count %s',async count=>{expect((await catalogClient(count).listCommunities())[0].unread_count).toBe(count);});
 it.each([-1,0.5,101,undefined])('rejects invalid unread count %s without inventing zero',async count=>{await expect(catalogClient(count).listCommunities()).rejects.toBeDefined();});
 it('reads saved outgoing requests without inventing approval or previews',async()=>{
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  const requestId='a'.repeat(32),second='b'.repeat(32);
  const requests:unknown[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
   expect(new URL(String(url)).pathname).toBe('/v1/invites/outgoing');
   const body=JSON.parse(String(init?.body));requests.push(body);
   const data=body.after?{items:[{requestId:second,scopeId:scope,observedStatus:'admitted',keyStatus:'pending_client_grant',preview:null}],next:null}:
    {items:[{requestId,scopeId:scope,observedStatus:'pending_approval',keyStatus:'pending_client_grant',preview:null}],next:requestId};
   return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
  }));
  TestBed.configureTestingModule({providers:provideSdkPrototypeClient()});
  expect(await TestBed.inject(PROTOTYPE_CLIENT).listJoinRequests()).toEqual([{request_id:requestId,state:null},{request_id:second,state:null}]);
  expect(requests).toEqual([{limit:8},{limit:8,after:requestId}]);
 });

 it.each([false,true])('reads central automatic setup without assuming approval (pending=%s)',async pending=>{
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
   expect(new URL(String(url)).pathname).toBe('/v1/invites/outgoing');
   expect(JSON.parse(String(init?.body))).toEqual({limit:8});
   return new Response(JSON.stringify({items:pending?[{requestId:'a'.repeat(32),scopeId:scope,observedStatus:'pending_approval'}]:[],next:null}),{headers:{'Content-Type':'application/json'}});
  }));
  TestBed.configureTestingModule({providers:provideSdkPrototypeClient()});
  const result=TestBed.inject(PROTOTYPE_CLIENT).pollAutomaticSetup();
  if(pending)await expect(result).rejects.toBeDefined();
  else await expect(result).resolves.toEqual({phase:'unavailable',invite_uri:null,expires_at_unix_ms:null,preview:null,pending_request:null});
 });

});
