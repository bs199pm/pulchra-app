import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {COMMUNITY_CATALOG_HOST,provideSdkPrototypeClient} from './sdk-prototype-client';
import {PROTOTYPE_CLIENT} from '../interfaces/prototype-api';
import {invalidateAccountWork} from './standard-library-bridge';
const scope='scope_'+'a'.repeat(52);
const metadata={scopeId:scope,kind:'community',status:'accepted',name:'Community',description:'',visibility:'private',createdAtUnixMs:1700000000000};
const pending={scopeId:scope,brandingState:'available',hasAvatar:false,hasBanner:false,brandingRevision:'0',memberCount:2,unreadState:'pending',unreadCount:null};
describe('central community catalog pending counts',()=>{
 const branding={details:{name:'Community',description:'',avatarFileId:null,bannerFileId:null},brandingRevision:'0',canManage:false};
 let appearance:ReturnType<typeof vi.fn>,selection:ReturnType<typeof vi.fn>;
 let summary:ReturnType<typeof vi.fn>,sync:ReturnType<typeof vi.fn>,get:ReturnType<typeof vi.fn>;
 beforeEach(()=>{
   appearance=vi.fn().mockResolvedValue(branding);
   selection=vi.fn().mockResolvedValue({scopeId:scope});
   get=vi.fn().mockResolvedValue(metadata);
   summary=vi.fn().mockResolvedValue(pending);sync=vi.fn().mockResolvedValue({hasMore:false});
   const host={account:{status:async()=>({kind:'ready'}),session:async()=>({phase:'authenticated'})},
     community:{list:async()=>({communities:[metadata]}),selection,appearance,summary,get},
     channel:{list:async()=>{throw new Error('Channel catalog unavailable');}},
     server:{session:async()=>({identityId:'owner',deviceId:'device'})},message:{sync}};
   TestBed.configureTestingModule({providers:[...provideSdkPrototypeClient(),{provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
 });
 afterEach(()=>TestBed.resetTestingModule());
 it('shares concurrent avatar reads and recovers a busy download without a catalog refresh',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   appearance.mockResolvedValue({details:{avatarFileId:'avatar'}});
   const download=vi.fn().mockRejectedValueOnce({status:503}).mockResolvedValue({availableLocally:true});
   const content=vi.fn().mockResolvedValue({mimeType:'image/webp',contentBase64:'YWJj'});
   Object.assign(TestBed.inject(COMMUNITY_CATALOG_HOST)(),{file:{download,content}});
   const images=await Promise.all([client.communityImage(scope,'avatar'),client.communityImage(scope,'avatar')]);
   expect(images[0]).toEqual({kind:'available',data_url:'data:image/webp;base64,YWJj'});
   expect(images[1]).toEqual(images[0]);
   expect(download).toHaveBeenCalledTimes(2);
   expect(content).toHaveBeenCalledTimes(1);
   download.mockRejectedValue({status:403});
   await expect(client.communityImage(scope,'avatar')).rejects.toMatchObject({status:403});
   expect(download).toHaveBeenCalledTimes(3);
 });
 it('opens the hub after a kick even when the saved selection and cached card remain',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   selection.mockRejectedValue({status:403});
   summary.mockRejectedValue({status:403});
   appearance.mockRejectedValue({status:403});
   get.mockRejectedValue({status:403});
   expect(await client.profileState()).toMatchObject({state:'ready',network_id:null});
   expect(await client.listCommunities()).toEqual([]);
   expect(get).toHaveBeenCalledWith(scope);
 });
 it('keeps accessible communities after selection denial and surfaces unrelated failures',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   selection.mockRejectedValue({status:403});
   expect(await client.listCommunities()).toMatchObject([{community_id:scope,active:false}]);
   summary.mockRejectedValue({status:403});
   appearance.mockRejectedValue({status:403});
   await expect(client.listCommunities()).rejects.toMatchObject({status:403});
   selection.mockRejectedValue({status:503});
   await expect(client.listCommunities()).rejects.toMatchObject({status:503});
   await expect(client.profileState()).rejects.toMatchObject({status:503});
 });
 it('opens an authenticated account with zero communities without needing a server identity',async()=>{
   const remote=vi.fn().mockRejectedValue(new Error('No server identity'));
   const host={account:{status:async()=>({kind:'ready'}),session:async()=>({phase:'authenticated'})},
     community:{list:async()=>({communities:[]}),selection:async()=>({scopeId:null}),appearance},
     server:{session:remote}};
   TestBed.overrideProvider(COMMUNITY_CATALOG_HOST,{useValue:()=>host});
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   expect(await client.profileState()).toMatchObject({state:'ready',network_id:null});
   expect(await client.listCommunities()).toEqual([]);
   expect(remote).not.toHaveBeenCalled();
   expect(appearance).not.toHaveBeenCalled();
 });
 it('keeps a verified community and profile usable while child unread totals are pending',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   const rows=await client.listCommunities();expect(rows).toHaveLength(1);expect(rows[0].unread_count).toBeNull();
   expect(rows[0].admission_state).toBe('active');
   expect(await client.profileState()).toMatchObject({state:'ready',default_channel_id:null,network_id:scope});
   expect(sync).not.toHaveBeenCalled();
   expect(summary).toHaveBeenCalledTimes(1);
 });
 it('shares an overlapping profile and catalog appearance read and refreshes on a later read',async()=>{
   let release!: (value:typeof branding)=>void;
   appearance.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   const both=Promise.all([client.profileState(),client.listCommunities()]);
   await vi.waitFor(()=>expect(appearance).toHaveBeenCalled());
   release(branding);
   const [profile,catalog]=await both;
   expect(profile.community_name).toEqual(catalog[0].community_name);
   expect(appearance).toHaveBeenCalledTimes(1);
   await client.profileState();
   expect(appearance).toHaveBeenCalledTimes(2);
 });
 it('uses the confirmed scope for navigation and rereads selection on an independent refresh',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   const [profile,rows]=await Promise.all([client.profileState(scope),client.listCommunities(scope)]);
   expect(profile.network_id).toBe(scope);
   expect(rows.find(row=>row.active)?.community_id).toBe(scope);
   expect(selection).not.toHaveBeenCalled();
   selection.mockResolvedValue({scopeId:null});
   expect((await client.listCommunities()).some(row=>row.active)).toBe(false);
   expect(selection).toHaveBeenCalledOnce();
 });
 it('keeps the owner in their selected community when its summary request is rejected',async()=>{
   summary.mockRejectedValueOnce(Object.assign(new Error('Local host operation failed (rejected).'),{status:403}));
   const [card]=await TestBed.inject(PROTOTYPE_CLIENT).listCommunities();
   expect(card).toMatchObject({network_id:scope,community_name:'Community',admission_state:'active',active:true,member_count:null,unread_count:null});
 });
 it('keeps the selected community usable after a kick when only appearance is rejected',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   appearance.mockRejectedValue({status:403});
   const [profile,rows]=await Promise.all([client.profileState(),client.listCommunities()]);
   expect(profile).toMatchObject({network_id:scope,community_name:'Community'});
   expect(rows[0]).toMatchObject({active:true,admission_state:'active',member_count:2});
   expect(rows[0].can_edit_branding).toBeFalsy();
   summary.mockRejectedValue({status:403});
   await expect(client.listCommunities()).rejects.toMatchObject({status:403});
   await expect(client.profileState()).rejects.toMatchObject({status:403});
 });
 it('uses the real count when history catches up',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);expect((await client.listCommunities())[0].unread_count).toBeNull();
   summary.mockResolvedValue({...pending,unreadState:'available',unreadCount:4});
   expect((await client.listCommunities())[0].unread_count).toBe(4);
 });
 it('rejects inconsistent pending and available counts',async()=>{
   const client=TestBed.inject(PROTOTYPE_CLIENT);
   for(const data of [{unreadState:'pending',unreadCount:0},{unreadState:'available',unreadCount:null},{unreadState:'available',unreadCount:101}]){
     summary.mockResolvedValue({...pending,...data});await expect(client.listCommunities()).rejects.toBeDefined();
   }
 });
 it('discards a catalog crossing an account transition',async()=>{
   summary.mockImplementation(async()=>{invalidateAccountWork();return pending;});
   await expect(TestBed.inject(PROTOTYPE_CLIENT).listCommunities()).rejects.toBeDefined();
 });
});
