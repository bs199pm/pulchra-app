import {TestBed} from '@angular/core/testing';
import {ADMIN_HOST,CommunityAdminClient} from './community-admin-client';
import {invalidateAccountWork} from './standard-library-bridge';
const channel='scope_'+'a'.repeat(52),community='scope_'+'b'.repeat(51)+'a',owner='pid_'+'a'.repeat(52);
const mask=Number(((1n<<50n)-1n)&~(1n<<23n)&~(1n<<40n));
const subject='0:'+btoa('\0'.repeat(32));
function setup(){
 const groupId='cg_'+'a'.repeat(32);
 const host={groups:{read:vi.fn().mockResolvedValue({communityRevision:'1',items:[{id:groupId,name:'Staff'}],policies:{},next:null})},message:{sync:vi.fn().mockResolvedValue({hasMore:false})},roles:{list:vi.fn().mockResolvedValue({scopeId:community,revision:'1',through:'1',roles:{'protected:1':{name:'Everyone',position:0,permissions:3,revision:0,members:[],appearance:{description:'',color:null,iconImage:null,mentionable:false,displaySeparately:false}}}})},
  channel:{capabilities:vi.fn(async(scopeId:string)=>({scopeId,communityRevision:'1',highestRolePosition:4294967295,permissions:mask})),
   policy:vi.fn().mockResolvedValue({scopeId:channel,parentScopeId:community,categorySynced:false,groupId:null,position:0,confirmedThrough:'0',overwrites:{}}),
   postingMode:vi.fn().mockResolvedValue({scopeId:channel,scopeRevision:'1'}),
   setPlacement:vi.fn().mockResolvedValue({scope:btoa('\0'.repeat(32)),revision:'2'}),access:vi.fn().mockResolvedValue({scope:btoa('\0'.repeat(32)),revision:'2'})},server:{session:vi.fn().mockResolvedValue({identityId:owner})}};
 TestBed.configureTestingModule({providers:[{provide:ADMIN_HOST,useValue:()=>host}]});return {host,client:TestBed.inject(CommunityAdminClient)};
}
const change=()=>({kind:'set_overwrite' as const,operation_id:'1'.repeat(64),expected_policy_revision:'1',scope_id:channel,expected_scope_revision:'1',expected_category_revision:null,
 target:{kind:'role' as const,id:'protected:1',revision:'0'},expected_overwrite_revision:null,value:{allow:'0',deny:'2'}});
describe('central channel access adapter',()=>{
 it('keeps the same authenticated mutation on lost acknowledgement and rejects changed replay',async()=>{
  const {host,client}=setup(),input=change();host.channel.access.mockRejectedValueOnce({uncertain:true});
  expect(await client.access(community,input)).toEqual({kind:'error',code:'commit_ambiguous'});
  expect(await client.access(community,input)).toMatchObject({kind:'saved',policy_revision:'1'});
  expect(host.channel.access.mock.calls[0]).toEqual(host.channel.access.mock.calls[1]);
  expect(host.channel.access.mock.calls[0][0]).toMatchObject({scopeId:channel,revision:1,subject:{kind:'everyone'},allow:0,deny:2});
  expect(await client.access(community,{...input,value:{allow:'0',deny:'4'}})).toEqual({kind:'error',code:'invalid_input'});
 });
 it('reads and resets a confirmed override without changing the community revision',async()=>{
  const {host,client}=setup();host.channel.policy.mockResolvedValue({scopeId:channel,parentScopeId:community,categorySynced:false,groupId:null,position:0,confirmedThrough:'7',overwrites:{[subject]:{allow:0,deny:2}}});
  host.channel.postingMode.mockResolvedValue({scopeId:channel,scopeRevision:'3'});host.channel.access.mockResolvedValue({scope:btoa('\0'.repeat(32)),revision:'4'});
  const read=await client.access(community,{kind:'read_overwrites',scope:{kind:'channel',id:channel},target:null,cursor:null,limit:100});
  expect(read).toMatchObject({kind:'overwrites',scope_revision:'3',policy_revision:'1',rows:[{target:{kind:'role',id:'protected:1',revision:'0'},value:{allow:'0',deny:'2'},revision:'7'}]});
  expect(await client.access(community,{...change(),expected_scope_revision:'3',expected_overwrite_revision:'7',value:null})).toMatchObject({kind:'saved',policy_revision:'1'});
  expect(host.channel.access.mock.calls[0][0]).toMatchObject({revision:3,allow:0,deny:0});
 });
 it('saves across unrelated edits but rejects changes to the same subject',async()=>{
  const {host,client}=setup();
  host.channel.postingMode.mockResolvedValue({scopeId:channel,scopeRevision:'3'});
  host.channel.access.mockResolvedValue({scope:btoa('\0'.repeat(32)),revision:'4'});
  const op={...change(),expected_value:null};
  expect(await client.access(community,op)).toMatchObject({kind:'saved'});
  expect(host.channel.access.mock.calls[0][0].revision).toBe(3);
  host.channel.policy.mockResolvedValue({scopeId:channel,parentScopeId:community,categorySynced:false,groupId:null,position:0,confirmedThrough:'7',overwrites:{[subject]:{allow:0,deny:4}}});
  expect(await client.access(community,{...op,operation_id:'c'.repeat(64)})).toMatchObject({code:'conflict'});
  expect(host.channel.access).toHaveBeenCalledTimes(1);
 });
 it('rejects stale revisions and denied authority before sending a mutation',async()=>{
  const {host,client}=setup();
  expect(await client.access(community,{...change(),expected_scope_revision:'2'})).toEqual({kind:'error',code:'conflict'});
  host.channel.capabilities.mockImplementation(async(scopeId:string)=>({scopeId,communityRevision:'1',highestRolePosition:1,permissions:3}));
  expect(await client.access(community,change())).toEqual({kind:'error',code:'unauthorized'});expect(host.channel.access).not.toHaveBeenCalled();
 });
 it('lists central categories and reads their permission subjects',async()=>{
  const {host,client}=setup(),id='cg_'+'a'.repeat(32);
  expect(await client.access(community,{kind:'list_scopes',scope_kind:'category',limit:100,cursor:null})).toMatchObject({rows:[{id,name:'Staff'}]});
  host.groups.read.mockResolvedValue({communityRevision:'1',items:[{id,name:'Staff'}],policies:{[id]:{[subject]:{allow:0,deny:1}}},next:null});
  expect(await client.access(community,{kind:'read_overwrites',scope:{id,kind:'category'},target:null,limit:100,cursor:null})).toMatchObject({scope:{id,kind:'category'},rows:[{target:{id:'protected:1'},value:{deny:'1'}}]});
  expect(host.channel.policy).not.toHaveBeenCalled();
 });
 it('retries a confirmed category sync with the original channel position and parent revision',async()=>{
  const {host,client}=setup(),groupId='cg_'+'a'.repeat(32);
  host.channel.policy.mockResolvedValue({scopeId:channel,parentScopeId:community,categorySynced:false,groupId,position:3,confirmedThrough:'1',overwrites:{}});
  host.channel.setPlacement.mockRejectedValueOnce({uncertain:true});
  const op={kind:'sync_channel' as const,channel_id:channel,expected_scope_revision:'1',expected_category_revision:'1',expected_policy_revision:'1',synced:true,operation_id:'a'.repeat(64)};
  expect(await client.access(community,op)).toEqual({kind:'error',code:'commit_ambiguous'});
  expect(await client.access(community,op)).toMatchObject({kind:'saved'});
  expect(host.channel.setPlacement.mock.calls[0]).toEqual(host.channel.setPlacement.mock.calls[1]);
  expect(host.channel.setPlacement.mock.calls[0][0]).toMatchObject({scopeId:channel,position:3,groupId,communityRevision:1,syncPermissions:true});
 });
 it('does not expose a read finishing after an account transition',async()=>{
  const {host,client}=setup();let finish!:(value:unknown)=>void;
  host.channel.policy.mockImplementation(()=>new Promise(resolve=>finish=resolve));
  const read=client.access(community,{kind:'read_overwrites',scope:{kind:'channel',id:channel},target:null,cursor:null,limit:100});
  await vi.waitFor(()=>expect(host.channel.policy).toHaveBeenCalled());invalidateAccountWork();
  finish({scopeId:channel,parentScopeId:community,categorySynced:false,groupId:null,position:0,confirmedThrough:'0',overwrites:{}});
  expect(await read).toEqual({kind:'error',code:'unavailable'});
 });
});
