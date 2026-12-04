import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {CommunityReportsClient,COMMUNITY_REPORTS_API} from './community-reports-client';
import {CommunityModerationClient} from './community-moderation-client';
import {SDK_REQUEST,invalidateAccountWork} from './standard-library-bridge';
const scope='scope_'+'a'.repeat(52),report='report_'+'b'.repeat(51)+'a',actor='pid_'+'c'.repeat(51)+'a',offence='offence_'+'d'.repeat(51)+'q';
describe('central report catalog adapter',()=>{
 let catalog:ReturnType<typeof vi.fn>,open:ReturnType<typeof vi.fn>,legacy:ReturnType<typeof vi.fn>,client:CommunityReportsClient;
 const item=()=>({reportId:report,rootScopeId:scope,revision:'1',keyEpoch:'1',state:0,appeal:0,sections:[0],canReview:false});
 const disclosure=()=>({reportId:report,section:0,sources:[{kind:'message',scopeId:scope,targetId:'op_'+'a'.repeat(52),objectRevision:'1'}],reason:'Selected reason',offence:{id:offence,version:1,name:'Offence'},ownSubmission:true,reporterIdentity:actor,subjectIdentity:null,submittedAtMs:'1800000000000'});
 const query={kind:'list' as const,mine:true,state:null,subject:null,cursor:null,limit:25};
 beforeEach(()=>{
  catalog=vi.fn(async()=>({items:[item()],next:null,hasMore:false}));open=vi.fn(async()=>disclosure());legacy=vi.fn();
  TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:legacy},{provide:COMMUNITY_REPORTS_API,useValue:{catalog,open,prepare:vi.fn(async()=>({scopeId:scope,prepared:0}))}},{provide:CommunityModerationClient,useValue:{}}]});client=TestBed.inject(CommunityReportsClient);
 });
 afterEach(()=>TestBed.resetTestingModule());
 it('uses verified metadata and central cursors without inventing a global revision',async()=>{
  const value=await client.request(scope,query);expect(value).toMatchObject({kind:'cases',catalog_revision:null,next_cursor:null,rows:[{id:report,head:'1',subject:null,reporter:actor,submitted_ms:'1800000000000',state:'pending',offence_name:'Offence'}]});
  expect(catalog).toHaveBeenCalledWith({scopeId:scope,after:'',limit:25});expect(legacy).not.toHaveBeenCalled();
 });
 it('does not confuse readable reviewer reports with the callers own submissions',async()=>{
  open.mockResolvedValue({...disclosure(),ownSubmission:false});expect(await client.request(scope,query)).toMatchObject({kind:'cases',rows:[]});
  expect(await client.request(scope,{...query,mine:false})).toMatchObject({kind:'cases',rows:[{id:report}]});
 });
 it('never opens reporter evidence from subject-only catalog entries',async()=>{
  catalog.mockResolvedValue({items:[{...item(),sections:[2,3]}],next:null,hasMore:false});expect(await client.request(scope,query)).toMatchObject({kind:'cases',rows:[]});expect(open).not.toHaveBeenCalled();
 });
 it('discards a result from the previous account',async()=>{
  open.mockImplementation(async()=>{invalidateAccountWork();return disclosure();});expect(await client.request(scope,query)).toEqual({kind:'error',code:'unavailable'});
 });
});
