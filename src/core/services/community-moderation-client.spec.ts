import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {CommunityModerationClient,COMMUNITY_OFFENCES_API} from './community-moderation-client';
import {invalidateAccountWork} from './standard-library-bridge';
import type {SaveDefinition} from '../interfaces/community-moderation-api';
const scope='scope_'+'a'.repeat(52),id='offence_'+'a'.repeat(51)+'q';
const row={id,version:1,name:'Offence',description:'Reason',enabled:true,targets:['post']};
describe('central offence editor adapter',()=>{
 let read:ReturnType<typeof vi.fn>,change:ReturnType<typeof vi.fn>,client:CommunityModerationClient;
 beforeEach(()=>{read=vi.fn(async()=>({scopeId:scope,revision:'1',canManage:true,items:[row]}));change=vi.fn(async()=>({revision:'2'}));TestBed.configureTestingModule({providers:[{provide:COMMUNITY_OFFENCES_API,useValue:{read,change}}]});client=TestBed.inject(CommunityModerationClient);});
 afterEach(()=>TestBed.resetTestingModule());
 const operation=():SaveDefinition=>({kind:'save',operation_id:'ab'.repeat(32),expected_policy_revision:'1',expected_catalog_revision:'1',expected_version:null,value:{id,version:'1',name:'Offence',description:'Reason',enabled:true,details:{kind:'offence',targets:['post'],default:null}}});
 it('maps real definition IDs and immutable versions into the retained editor model',async()=>{
  expect(await client.request(scope,{kind:'list',definition_kind:'offence',enabled:true,cursor:null,limit:50})).toMatchObject({kind:'page',policy_revision:'1',rows:[{id,version:'1',details:{kind:'offence',targets:['post'],default:null}}]});
 });
 it('preserves the SDK request across an uncertain save and rejects changed retry content',async()=>{
  change.mockRejectedValueOnce({status:503});const input=operation();expect(await client.request(scope,input)).toEqual({kind:'error',code:'unavailable'});
  expect(await client.request(scope,input)).toMatchObject({kind:'saved',version:'1'});expect(change.mock.calls[0][0]).toEqual(change.mock.calls[1][0]);
  expect(await client.request(scope,{...input,value:{...input.value,name:'Different'}})).toEqual({kind:'error',code:'conflict'});expect(change).toHaveBeenCalledTimes(2);
 });
 it('does not send private default guidance through the community offence endpoint',async()=>{
  expect(await client.request(scope,{kind:'list',definition_kind:'default',enabled:null,cursor:null,limit:50})).toEqual({kind:'error',code:'unavailable'});expect(read).not.toHaveBeenCalled();
 });
 it('does not expose a response after an account transition',async()=>{
  read.mockImplementation(async()=>{invalidateAccountWork();return {scopeId:scope,revision:'1',canManage:true,items:[row]};});
  expect(await client.request(scope,{kind:'list',definition_kind:'offence',enabled:null,cursor:null,limit:50})).toEqual({kind:'error',code:'unauthorized'});
 });
 it('continues the same definitions through unrelated changes and rejects changed versions',async()=>{
  const second={...row,id:'offence_'+'b'.repeat(51)+'a'};
  const query={kind:'list',definition_kind:'offence',enabled:null,cursor:null,limit:1} as const;
  const original={scopeId:scope,revision:'1',items:[row,second]};
  read.mockResolvedValue(original);
  const first=await client.request(scope,query);
  if(first.kind!=='page'||!first.next_cursor)throw Error('Missing continuation');
  read.mockResolvedValue({...original,revision:'4'});
  expect(await client.request(scope,{...query,cursor:first.next_cursor})).toMatchObject({kind:'page',catalog_revision:'1',next_cursor:null,rows:[{id:second.id}]});
  read.mockResolvedValue({...original,revision:'5',items:[{...row,version:2},second]});
  expect(await client.request(scope,{...query,cursor:first.next_cursor})).toMatchObject({kind:'error',code:'conflict'});
 });
 it('rejects stale pagination rather than mixing catalog revisions',async()=>{
  expect(await client.request(scope,{kind:'list',definition_kind:'offence',enabled:null,cursor:'offences:2:1',limit:50})).toEqual({kind:'error',code:'conflict'});
 });
});
