import {TestBed} from '@angular/core/testing';
import {COMMUNITY_CATALOG_HOST,SdkPrototypeClient} from './sdk-prototype-client';
import {CommunityImageCropService} from './community-image-crop';
import {centralInviteUri} from './central-invite-uri';
import {invalidateAccountWork} from './standard-library-bridge';
const scope='scope_'+'a'.repeat(52),inviteId='invite_'+'b'.repeat(51)+'a';
const token={scopeId:scope,inviteId,serverUrl:'https://central.example',networkId:'01'.repeat(32),token:btoa('a'.repeat(32)),previewCapability:btoa('b'.repeat(32))};
const details={scopeId:scope,inviteId,issuerIdentity:'pid_'+'a'.repeat(52),issuerDevice:'pdev_'+'a'.repeat(52),approvalRequired:true,expiresAtUnixMs:null,preview:{name:'Private invitation',description:'Verified snapshot',createdAtUnixMs:1000}};
describe('central invitation receiving adapter',()=>{
 function setup(){const host={invite:{refresh:vi.fn().mockResolvedValue({scopeId:scope,status:'pending_approval',keyStatus:'pending_client_grant'}),withdraw:vi.fn().mockImplementation(async(requestId:string)=>({requestId,scopeId:scope,status:'withdrawn'})),outgoing:vi.fn().mockResolvedValue({items:[],next:null}),inspect:vi.fn().mockResolvedValue(details),change:vi.fn().mockResolvedValue({scopeId:scope,status:'pending_approval',keyStatus:'pending_client_grant'})},server:{session:vi.fn().mockResolvedValue({identityId:'pid_'+'c'.repeat(51)+'a',deviceId:'pdev_'+'d'.repeat(51)+'a'})}};TestBed.configureTestingModule({providers:[SdkPrototypeClient,{provide:COMMUNITY_CATALOG_HOST,useValue:()=>host},{provide:CommunityImageCropService,useValue:{}}]});return {host,client:TestBed.inject(SdkPrototypeClient)};}
 it('previews without redeeming and keeps unknown counts explicit',async()=>{const {host,client}=setup();const state=await client.joinAutomaticInvite(centralInviteUri(token));expect(state.phase).toBe('invite_preview');expect(state.preview).toMatchObject({community_name:'Private invitation',description:'Verified snapshot',approximate_member_count:null});expect(state.expires_at_unix_ms).toBeNull();expect(host.invite.change).not.toHaveBeenCalled();});
 it('keeps one redemption identity after an uncertain reply and passes the preview capability only to the local host for verified persistence',async()=>{const {host,client}=setup();await client.joinAutomaticInvite(centralInviteUri(token));host.invite.change.mockRejectedValueOnce(Error('uncertain'));await expect(client.confirmAutomaticJoin()).rejects.toThrow();const state=await client.confirmAutomaticJoin();expect(state.phase).toBe('waiting_for_approval');expect(host.invite.change.mock.calls[0]).toEqual(host.invite.change.mock.calls[1]);expect(host.invite.change.mock.calls[0][0].change).toEqual({kind:'redeem',serverUrl:token.serverUrl,networkId:token.networkId,token:token.token,previewCapability:token.previewCapability});const requestId=host.invite.change.mock.calls[0][0].requestId;expect(await client.cancelJoinRequest(requestId)).toEqual({cancelled:requestId});expect(host.invite.withdraw).toHaveBeenCalledWith(requestId);});
 it('restores pending cards from host-verified snapshots without inventing missing details',async()=>{const {host,client}=setup();host.invite.outgoing.mockResolvedValue({items:[{requestId:'a'.repeat(32),scopeId:scope,observedStatus:'pending_approval',preview:details}],next:null});expect((await client.listJoinRequests())[0].state?.preview?.community_name).toBe('Private invitation');expect((await client.pollAutomaticSetup()).phase).toBe('waiting_for_approval');host.invite.outgoing.mockResolvedValue({items:[{requestId:'a'.repeat(32),scopeId:scope,observedStatus:'unacknowledged',preview:details}],next:null});expect((await client.listJoinRequests())[0].state).toBeNull();});
 it('observes reviewer rejection and removes only terminal pending cards',async()=>{
  const {host,client}=setup(),requestId='a'.repeat(32);
  const item={requestId,scopeId:scope,observedStatus:'pending_approval',preview:details};
  host.invite.outgoing.mockResolvedValue({items:[item],next:null});
  host.invite.refresh.mockImplementation(async()=>{host.invite.outgoing.mockResolvedValue({items:[{...item,observedStatus:'rejected'}],next:null});return {requestId,scopeId:scope,status:'rejected'};});
  expect((await client.pollAutomaticSetup()).phase).toBe('unavailable');
  expect(await client.listJoinRequests()).toEqual([]);
  expect(host.invite.refresh).toHaveBeenCalledExactlyOnceWith(requestId);
 });
 it('refreshes every pending decision from one event without relying on later polling',async()=>{
  const {host,client}=setup();
  const items=Array.from({length:6},(_,i)=>({requestId:(i+1).toString(16).padStart(32,'0'),scopeId:scope,observedStatus:'pending_approval',preview:details}));
  host.invite.outgoing.mockResolvedValue({items,next:null});
  await client.pollAutomaticSetup();expect(host.invite.refresh).toHaveBeenCalledTimes(6);
  expect(host.invite.refresh.mock.calls.map(row=>row[0])).toEqual(items.map(item=>item.requestId));
 });
 it('continues admitted key delivery and retains the card until the catalog is usable',async()=>{
  const {host,client}=setup(),requestId='a'.repeat(32);
  const item={requestId,scopeId:scope,observedStatus:'admitted',keyStatus:'pending_client_grant',preview:details};
  host.invite.outgoing.mockResolvedValue({items:[item],next:null});
  host.invite.refresh.mockImplementation(async()=>{host.invite.outgoing.mockResolvedValue({items:[{...item,keyStatus:'ready'}],next:null});return {scopeId:scope,status:'admitted',keyStatus:'ready'};});
  const catalog=vi.spyOn(client,'listCommunities').mockResolvedValue([{community_id:scope,network_id:scope,community_name:'Encrypted community',description:'Waiting for keys',created_at_unix_ms:null,has_avatar:false,has_banner:false,member_count:null,unread_count:null,admission_state:'syncing',active:false}]);
  expect((await client.pollAutomaticSetup()).phase).toBe('waiting_for_approval');
  expect(host.invite.refresh).toHaveBeenCalledExactlyOnceWith(requestId);
  catalog.mockRejectedValueOnce(Error('metadata unavailable'));
  await expect(client.listJoinRequests()).rejects.toThrow('metadata unavailable');
  catalog.mockResolvedValue([{community_id:scope,network_id:scope,community_name:'Private invitation',description:'Verified snapshot',created_at_unix_ms:1000,visibility:'private',has_avatar:false,has_banner:false,branding_revision:'1',member_count:2,unread_count:null,admission_state:'active',active:false}]);
  expect(await client.listJoinRequests()).toEqual([]);
  expect((await client.pollAutomaticSetup()).phase).toBe('unavailable');
  expect(host.invite.refresh).toHaveBeenCalledTimes(1);
 });
 it('opens a verified rotated community from a ready invitation even when the creation metadata stays encrypted',async()=>{
  const {host,client}=setup();
  const row={scopeId:scope,kind:'community',name:null,status:'pending',metadataState:'pending',keyEpoch:'2'};
  const get=vi.fn().mockResolvedValue(row);
  Object.assign(host,{community:{selection:async()=>({scopeId:null}),list:async()=>({communities:[row]}),get}});
  const item={requestId:'a'.repeat(32),scopeId:scope,observedStatus:'admitted',keyStatus:'ready',preview:details};
  host.invite.outgoing.mockResolvedValue({items:[item],next:null});
  expect(await client.listJoinRequests()).toEqual([]);
  expect(await client.listCommunities()).toMatchObject([{community_id:scope,community_name:'Private invitation',admission_state:'active'}]);
  get.mockRejectedValue({status:403});
  expect(await client.listCommunities()).toEqual([]);
  get.mockResolvedValue(row);
  for(const change of [{keyStatus:'pending_client_grant'},{observedStatus:'pending_approval'},{preview:{...details,scopeId:'other'}}]){
   host.invite.outgoing.mockResolvedValue({items:[{...item,...change}],next:null});
   await expect(client.listCommunities()).rejects.toBeDefined();
  }
 });
 it('does not revive a completed invitation after a kick or hide a new request for the same community',async()=>{
  const {host,client}=setup();
  const completed={requestId:'a'.repeat(32),scopeId:scope,observedStatus:'admitted',keyStatus:'ready',preview:details};
  const catalog=async()=>[];
  host.invite.outgoing.mockResolvedValue({items:[completed],next:null});
  expect(await client.listJoinRequests(catalog)).toEqual([]);
  const fresh={...completed,requestId:'b'.repeat(32),observedStatus:'pending_approval',keyStatus:'pending_client_grant'};
  host.invite.outgoing.mockResolvedValue({items:[completed,fresh],next:null});
  expect((await client.listJoinRequests(catalog)).map(row=>row.request_id)).toEqual([fresh.requestId]);
 });
 it('does not turn a failed decision read into rejection or admission',async()=>{
  const {host,client}=setup(),item={requestId:'a'.repeat(32),scopeId:scope,observedStatus:'pending_approval',preview:details};
  host.invite.outgoing.mockResolvedValue({items:[item],next:null});host.invite.refresh.mockRejectedValueOnce(Error('denied'));
  await expect(client.pollAutomaticSetup()).rejects.toThrow();expect(await client.listJoinRequests()).toHaveLength(1);
  host.invite.refresh.mockResolvedValueOnce({scopeId:'scope_'+'c'.repeat(52),status:'admitted'});
  await expect(client.pollAutomaticSetup()).rejects.toThrow();expect(await client.listJoinRequests()).toHaveLength(1);
 });
 it('keeps cancellation unresolved on lost or mismatched acknowledgements',async()=>{const {host,client}=setup(),requestId='a'.repeat(32);host.invite.withdraw.mockRejectedValueOnce(Error('uncertain'));await expect(client.cancelJoinRequest(requestId)).rejects.toThrow();host.invite.withdraw.mockResolvedValueOnce({requestId:'b'.repeat(32),scopeId:scope,status:'withdrawn'});await expect(client.cancelJoinRequest(requestId)).rejects.toThrow();expect(await client.cancelJoinRequest(requestId)).toEqual({cancelled:requestId});expect(host.invite.withdraw.mock.calls).toEqual([[requestId],[requestId],[requestId]]);await expect(client.cancelJoinRequest('legacy_request')).rejects.toThrow();});
 it('does not claim ready content merely from central admission',async()=>{const {host,client}=setup();await client.joinAutomaticInvite(centralInviteUri(token));host.invite.change.mockResolvedValue({scopeId:scope,status:'admitted',keyStatus:'pending_client_grant'});expect((await client.confirmAutomaticJoin()).phase).toBe('waiting_for_approval');});
 it('rejects missing preview, wrong scope, and account changes',async()=>{const {host,client}=setup();host.invite.inspect.mockResolvedValueOnce({...details,preview:null});await expect(client.joinAutomaticInvite(centralInviteUri(token))).rejects.toThrow();host.invite.inspect.mockResolvedValueOnce({...details,scopeId:'scope_'+'c'.repeat(51)+'a'});await expect(client.joinAutomaticInvite(centralInviteUri(token))).rejects.toThrow();await client.joinAutomaticInvite(centralInviteUri(token));invalidateAccountWork();await expect(client.confirmAutomaticJoin()).rejects.toThrow();expect(host.invite.change).not.toHaveBeenCalled();});
});
