import {TestBed} from '@angular/core/testing';
import {ADMIN_HOST,CommunityAdminClient,newCentralRoleId} from './community-admin-client';
import {invalidateAccountWork} from './standard-library-bridge';
const scope='scope_'+'a'.repeat(52),owner='pid_'+'a'.repeat(52),other='pid_'+'b'.repeat(51)+'a';
const all=Number(((1n<<50n)-1n)&~(1n<<23n)&~(1n<<40n));
const appearance={description:'',color:null,iconImage:null,mentionable:false,displaySeparately:false};
function setup(){
 const roles={scopeId:scope,revision:'1',through:'1',roles:{'protected:1':{revision:0,position:0,permissions:3,name:'Everyone',appearance,members:[]},'protected:5':{revision:0,position:4294967295,permissions:all,name:'Owner',appearance,members:[]}}};
 const host={member:{remove:vi.fn().mockResolvedValue({scope:btoa('\0'.repeat(32)),revision:'2'})},message:{sync:vi.fn().mockResolvedValue({hasMore:false})},roles:{list:vi.fn().mockResolvedValue(roles),change:vi.fn().mockResolvedValue({scope:btoa('\0'.repeat(32)),revision:'2',sequence:'2',keyEpoch:'1',operationId:btoa('a'.repeat(32))})},channel:{capabilities:vi.fn().mockResolvedValue({scopeId:scope,communityRevision:'1',highestRolePosition:4294967295,permissions:all})},
  community:{members:vi.fn().mockResolvedValue({scopeId:scope,communityRevision:'1',items:[{identityId:owner,isBot:false,profile:null,state:'active',banned:false},{identityId:other,isBot:false,profile:null,state:'active',banned:false}],hasMore:false,next:other,totalMatches:2}),ownership:vi.fn().mockResolvedValue({owner,ownerActive:true,revision:'1'}),summary:vi.fn().mockResolvedValue({memberCount:2})},server:{session:vi.fn().mockResolvedValue({identityId:owner})}};
 TestBed.configureTestingModule({providers:[{provide:ADMIN_HOST,useValue:()=>host}]});return {host,client:TestBed.inject(CommunityAdminClient)};
}
const create=()=>({kind:'create_role' as const,operation_id:'1'.repeat(64),expected_policy_revision:'1',role:{id:newCentralRoleId(),kind:'custom' as const,name:'Helpers',description:'Retained description',color:'#123ABC',icon_image:null,mentionable:true,display_separately:true,permissions:'1',revision:'1'}});
describe('central role administration adapter',()=>{
 it('resolves the active host again after a desktop disconnect', () => {
  vi.stubGlobal('pulchraDesktop', {hostOrigin:'http://127.0.0.1:48000',hostToken:'a'.repeat(64)});
  try {
   const currentHost = TestBed.inject(ADMIN_HOST);
   const first = currentHost();
   first.disconnect();
   const next = currentHost();
   try {
    expect(next).not.toBe(first);
    expect(next.signal.aborted).toBe(false);
   } finally { next.disconnect(); }
  } finally { vi.unstubAllGlobals(); }
 });
 it('offers only editable member roles below the caller and excludes protected targets', async () => {
  const {host,client} = setup();
  const catalog = await host.roles.list();
  const low = newCentralRoleId(), privileged = newCentralRoleId(), peer = newCentralRoleId();
  const role = {revision:1, position:1, permissions:0, name:'Artist', appearance, members:[]};
  catalog.roles[low] = role;
  catalog.roles[privileged] = {...role, position:2, permissions:1};
  catalog.roles[peer] = {...role, position:3};
  host.channel.capabilities.mockResolvedValue({scopeId:scope, communityRevision:'1', highestRolePosition:3, permissions:1<<20});
  expect((await client.memberRoleOptions(scope,other))?.options.map(item => item.id)).toEqual([low]);
  expect(await client.memberRoleOptions(scope,owner)).toBeNull();
  catalog.roles[peer].members = [other];
  expect(await client.memberRoleOptions(scope,other)).toBeNull();
  expect(host.community.members).not.toHaveBeenCalled();
 });
 it('finishes member pages across unrelated updates but detects reassignment',async()=>{
  const {client,host}=setup(),page=await host.community.members(),roles=await host.roles.list(),caps=await host.channel.capabilities();
  const request={kind:'list_members',filter:{search:'',role_id:null,state:'active'},cursor:null,limit:100} as const;
  for(const changed of [false,true]){
   host.roles.list.mockResolvedValue(roles);host.channel.capabilities.mockResolvedValue(caps);
   host.community.members.mockResolvedValueOnce({...page,items:[page.items[0]],hasMore:true,next:owner})
    .mockResolvedValueOnce({...page,items:[page.items[1]],communityRevision:'2'});
   const first=await client.members(scope,request);
   if(first.kind!=='members'||!first.next_cursor)throw Error('Missing continuation');
   const updated=structuredClone(roles);updated.revision='2';
   if(changed)updated.roles[newCentralRoleId()]={revision:1,position:1,permissions:0,name:'Artist',appearance,members:[other]};
   host.roles.list.mockResolvedValue(updated);host.channel.capabilities.mockResolvedValue({...caps,communityRevision:'2'});
   expect(await client.members(scope,{...request,cursor:first.next_cursor})).toMatchObject(changed?{kind:'error',code:'conflict'}:{kind:'members',rows:[{id:other}],policy_revision:'1'});
  }
 });
 it('offers the owner their own custom roles and locks ownership',async()=>{
  const {client,host}=setup(),roleId=newCentralRoleId();
  const roles=await host.roles.list();
  roles.roles[roleId]={revision:1,position:1,permissions:0,name:'Artist',appearance,members:[]};
  const options=async()=>(await client.memberRoleOptions(scope,owner))?.options;
  expect(await options()).toEqual(expect.arrayContaining([
    expect.objectContaining({id:roleId,assigned:false,managed:false}),
    expect.objectContaining({id:'protected:5',assigned:true,managed:true}),
  ]));
  roles.roles[roleId].members.push(owner);
  expect(await options()).toContainEqual(expect.objectContaining({id:roleId,assigned:true,managed:false}));
  host.server.session.mockResolvedValue({identityId:other});
  expect(await client.memberRoleOptions(scope,owner)).toBeNull();
 });
 it('preserves moderation reason and exact uncertain request without accepting changed replay',async()=>{
  const {client,host}=setup();const operation={kind:'moderate_member' as const,operation_id:'9'.repeat(64),expected_policy_revision:'1',member_id:other,action:'ban' as const,reason:'Retained reason',block_ip:false};
  host.member.remove.mockRejectedValueOnce({uncertain:true});
  expect(await client.members(scope,operation)).toEqual({kind:'error',code:'commit_ambiguous'});
  expect(await client.members(scope,operation)).toMatchObject({kind:'saved',policy_revision:'2'});
  expect(host.member.remove.mock.calls[0]).toEqual(host.member.remove.mock.calls[1]);
  expect(host.member.remove.mock.calls[0][0]).toMatchObject({scopeId:scope,identityId:other,action:'ban',reason:'Retained reason',blockIp:false,revision:1});
  expect(await client.members(scope,{...operation,reason:'Changed'})).toEqual({kind:'error',code:'invalid_input'});
  expect(await client.members(scope,{...operation,operation_id:'8'.repeat(64),block_ip:true})).toEqual({kind:'error',code:'invalid_input'});
  expect(await client.members(scope,{...operation,operation_id:'7'.repeat(64),expected_policy_revision:'2'})).toEqual({kind:'error',code:'conflict'});
  expect(host.member.remove).toHaveBeenCalledTimes(2);
 });
 it('uses current authority and verified appearance without peer revisions',async()=>{
  const {client}=setup();const result=await client.roles(scope,{kind:'list_roles'});
  expect(result).toMatchObject({kind:'roles',policy_revision:'1',governance_revision:'1',can_manage:true,highest_position:4294967295});
  if(result.kind==='roles')expect(result.rows.map(role=>[role.id,role.name])).toEqual([['protected:1','Everyone'],['protected:5','Owner']]);
 });
 it('retains the exact host request on uncertain retry and sends every editor appearance field',async()=>{
  const {client,host}=setup(),operation=create();host.roles.change.mockRejectedValueOnce({uncertain:true});
  expect(await client.roles(scope,operation)).toEqual({kind:'error',code:'commit_ambiguous'});
  expect(await client.roles(scope,operation)).toMatchObject({kind:'saved',operation_id:operation.operation_id,policy_revision:'2'});
  expect(host.roles.change.mock.calls[0]).toEqual(host.roles.change.mock.calls[1]);
  expect(host.roles.change.mock.calls[0][0]).toMatchObject({scopeId:scope,revision:1,change:{kind:'put',position:2147483647,roleRevision:0,appearance:{description:'Retained description',color:'#123ABC',iconImage:null,mentionable:true,displaySeparately:true}}});
  expect(await client.roles(scope,{...operation,role:{...operation.role,name:'Different'}})).toEqual({kind:'error',code:'invalid_input'});
 });
 it('saves against current role state despite unrelated changes before and during submission',async()=>{
  const {client,host}=setup();
  (await host.roles.list()).revision='3';
  (await host.channel.capabilities()).communityRevision='3';
  host.roles.change.mockResolvedValueOnce({scope:btoa('\0'.repeat(32)),revision:'5'});
  expect(await client.roles(scope,create())).toMatchObject({kind:'saved',policy_revision:'5'});
  expect(host.roles.change.mock.calls[0][0].revision).toBe(3);
 });
 it('rejects future policy revisions and mismatched receipt scopes',async()=>{
  const {client,host}=setup();expect(await client.roles(scope,{...create(),expected_policy_revision:'2'})).toEqual({kind:'error',code:'conflict'});expect(host.roles.change).not.toHaveBeenCalled();
  host.roles.change.mockResolvedValueOnce({scope:btoa('b'.repeat(32)),revision:'2'});
  expect(await client.roles(scope,create())).toEqual({kind:'error',code:'unavailable'});
 });
 it('fences an acknowledged mutation after account change',async()=>{
  const {client,host}=setup();host.roles.change.mockImplementationOnce(async()=>{invalidateAccountWork();return {scope:btoa('\0'.repeat(32)),revision:'2'};});
  expect(await client.roles(scope,create())).toEqual({kind:'error',code:'unavailable'});
 });
 it('uses the actual active roster and explicit unknown public names',async()=>{
  const {client}=setup();const result=await client.members(scope,{kind:'list_members',filter:{search:'',role_id:null,state:'active'},cursor:null,limit:100});
  expect(result).toMatchObject({kind:'members',total_matches:2,next_cursor:null,policy_revision:'1'});
  if(result.kind==='members'){expect(result.rows[0]).toMatchObject({id:owner,display_name:owner,can_assign_roles:true});expect(result.rows[1].display_name).toBe(other);}
 });
 it('maps a reorder to one stable central mutation and rejects stale role revisions',async()=>{
  const {client,host}=setup();const first=newCentralRoleId(),second=newCentralRoleId();
  const catalog=await host.roles.list();catalog.roles[first]={revision:1,position:1,permissions:1,name:'First',appearance,members:[]};catalog.roles[second]={revision:1,position:2,permissions:1,name:'Second',appearance,members:[]};
  const operation={kind:'reorder_roles' as const,operation_id:'2'.repeat(64),expected_policy_revision:'1',roles:[{id:second,expected_revision:'1'},{id:first,expected_revision:'1'}]};
  host.roles.change.mockRejectedValueOnce({uncertain:true});expect(await client.roles(scope,operation)).toEqual({kind:'error',code:'commit_ambiguous'});
  expect(await client.roles(scope,operation)).toMatchObject({kind:'saved'});
  expect(host.roles.change.mock.calls[0]).toEqual(host.roles.change.mock.calls[1]);expect(host.roles.change.mock.calls[0][0].change).toEqual({kind:'reorder',roles:[{roleId:second,roleRevision:1},{roleId:first,roleRevision:1}]});
  expect(await client.roles(scope,{...operation,operation_id:'3'.repeat(64),roles:[{id:second,expected_revision:'2'},operation.roles[1]]})).toEqual({kind:'error',code:'conflict'});
 });
 it('lists and reorders more than 256 roles',async()=>{
  const {client,host}=setup(),catalog=await host.roles.list();
  const ids=Array.from({length:257},()=>newCentralRoleId());
  ids.forEach((id,index)=>{catalog.roles[id]={revision:1,position:index+1,permissions:1,name:'Role '+index,appearance,members:[]};});
  const listed=await client.roles(scope,{kind:'list_roles'});
  expect(listed.kind).toBe('roles');if(listed.kind==='roles')expect(listed.rows).toHaveLength(259);
  const roles=ids.reverse().map(id=>({id,expected_revision:'1'}));
  expect(await client.roles(scope,{kind:'reorder_roles',operation_id:'6'.repeat(64),expected_policy_revision:'1',roles})).toMatchObject({kind:'saved'});
  expect(host.roles.change.mock.calls[0][0].change.roles).toHaveLength(257);
 });
 it('maps assignment with assign-only authority and retains exact uncertain retries',async()=>{
  const {client,host}=setup(),roleId=newCentralRoleId();
  const catalog=await host.roles.list();catalog.roles[roleId]={revision:1,position:1,permissions:0,name:'Helpers',appearance,members:[]};
  host.channel.capabilities.mockResolvedValue({scopeId:scope,communityRevision:'1',highestRolePosition:2,permissions:1<<20});
  const operation={kind:'assign_role' as const,operation_id:'4'.repeat(64),expected_policy_revision:'1',role_id:roleId,member_id:other,expected_role_revision:'1'};
  host.roles.change.mockRejectedValueOnce({uncertain:true});expect(await client.members(scope,operation)).toEqual({kind:'error',code:'commit_ambiguous'});
  expect(await client.members(scope,operation)).toMatchObject({kind:'saved'});
  expect(host.roles.change.mock.calls[0]).toEqual(host.roles.change.mock.calls[1]);
  expect(host.roles.change.mock.calls[0][0].change).toEqual({kind:'assign',roleId,roleRevision:1,identityId:other});
  expect(await client.members(scope,{...operation,member_id:owner})).toEqual({kind:'error',code:'invalid_input'});
 });
 it('rejects stale removal and missing assignment authority before mutation',async()=>{
  const {client,host}=setup(),roleId=newCentralRoleId();
  const catalog=await host.roles.list();catalog.roles[roleId]={revision:1,position:1,permissions:0,name:'Helpers',appearance,members:[other]};
  const operation={kind:'unassign_role' as const,operation_id:'5'.repeat(64),expected_policy_revision:'1',role_id:roleId,member_id:other,expected_role_revision:'1',expected_assignment_revision:'2'};
  expect(await client.members(scope,operation)).toEqual({kind:'error',code:'conflict'});expect(host.roles.change).not.toHaveBeenCalled();
  host.channel.capabilities.mockResolvedValue({scopeId:scope,communityRevision:'1',highestRolePosition:2,permissions:1<<19});
  expect(await client.members(scope,{...operation,expected_assignment_revision:'1'})).toEqual({kind:'error',code:'unauthorized'});expect(host.roles.change).not.toHaveBeenCalled();
  host.channel.capabilities.mockResolvedValue({scopeId:scope,communityRevision:'1',highestRolePosition:2,permissions:1<<20});
  expect(await client.members(scope,{...operation,expected_assignment_revision:'1'})).toMatchObject({kind:'saved'});
  catalog.revision='2';
  host.channel.capabilities.mockResolvedValue({scopeId:scope,communityRevision:'2',highestRolePosition:2,permissions:1<<20});
  host.roles.change.mockResolvedValue({...host.roles.change.mock.calls[0][0],scope:btoa('\0'.repeat(32)),revision:'3'});
  expect(await client.members(scope,{...operation,operation_id:'6'.repeat(64),expected_assignment_revision:'1'})).toMatchObject({kind:'saved'});
  expect(host.roles.change.mock.calls[1][0].revision).toBe(1);
  expect(host.roles.change.mock.calls[0][0].change).toEqual({kind:'unassign',roleId,roleRevision:1,identityId:other});
 });
 it('allows moderation after unrelated edits but never carries it across a rejoin',async()=>{
  const {client,host}=setup(),roles=await host.roles.list(),caps=await host.channel.capabilities();
  host.roles.list.mockResolvedValue({...roles,revision:'2'});
  host.channel.capabilities.mockResolvedValue({...caps,communityRevision:'2'});
  const page=await host.community.members();
  host.community.members.mockResolvedValue({...page,communityRevision:'2',items:[{...page.items[1],joinedAtMs:123}]});
  host.member.remove.mockResolvedValue({scope:btoa('\0'.repeat(32)),revision:'3'});
  const operation={kind:'moderate_member' as const,operation_id:'2'.repeat(64),expected_policy_revision:'1',member_id:other,action:'kick' as const,reason:'Rule',block_ip:false};
  expect(await client.members(scope,{...operation,expected_joined_at_ms:100})).toMatchObject({kind:'error',code:'conflict'});
  expect(host.member.remove).not.toHaveBeenCalled();
  expect(await client.members(scope,{...operation,expected_joined_at_ms:123})).toMatchObject({kind:'saved'});
  expect(host.member.remove.mock.calls[0][0].revision).toBe(2);
 });
 it('generates canonical central role identifiers',()=>{for(let i=0;i<32;i++)expect(newCentralRoleId()).toMatch(/^role_[a-z2-7]{51}[aq]$/);});
});
