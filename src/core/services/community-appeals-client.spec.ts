import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {SDK_REQUEST} from './standard-library-bridge';

import {COMMUNITY_REPORTS_API} from './community-reports-client';
import {CommunityAppealsClient} from './community-appeals-client';
const id = 'a'.repeat(64), op = 'b'.repeat(64);
describe('Central appeal validation', () => {
  it('keeps the original appeal revision on pending retry and binds the receipt',async()=>{
    const scope='scope_'+'a'.repeat(52),report='report_'+'b'.repeat(51)+'a';
    const status=vi.fn(async()=>({reportId:report,rootScopeId:scope,ownSubject:true,revision:'3'}));
    const action=vi.fn(async()=>({reportId:report,status:'pending_reviewers',revision:undefined as string|undefined}));
    const invoke=vi.fn();TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke},{provide:COMMUNITY_REPORTS_API,useValue:{status,action}}]});
    const client=TestBed.inject(CommunityAppealsClient),request={kind:'submit_report' as const,operation_id:op,appeal_id:id,report_id:report,expected_head:'3',information:'Please review'};
    expect(await client.request(scope,request)).toEqual({kind:'error',code:'commit_ambiguous'});
    status.mockResolvedValue({reportId:report,rootScopeId:scope,ownSubject:true,revision:'4'});action.mockResolvedValue({reportId:report,status:'submitted',revision:'4'});
    expect(await client.request(scope,request)).toMatchObject({kind:'saved',report_id:report,head:'4'});expect(action.mock.calls[0]).toEqual(action.mock.calls[1]);expect(invoke).not.toHaveBeenCalled();
    action.mockResolvedValue({reportId:'report_'+'c'.repeat(51)+'a',status:'submitted',revision:'4'});expect(await client.request(scope,request)).toEqual({kind:'error',code:'unavailable'});
  });
  it('rejects a malformed notice locator before contacting the host', async () => {
    const status=vi.fn();
    TestBed.configureTestingModule({providers:[{provide:COMMUNITY_REPORTS_API,useValue:{status}}]});
    const result=await TestBed.inject(CommunityAppealsClient).request('scope_'+'a'.repeat(52),{kind:'acknowledge',operation_id:op,action_id:id,expected_revision:'1'});
    expect(result).toEqual({kind:'error',code:'invalid_input'});expect(status).not.toHaveBeenCalled();
  });
  it('selects only subject-visible fields from a warning',async()=>{
    const scope='scope_'+'a'.repeat(52),report='report_'+'b'.repeat(51)+'a';
    const catalog=vi.fn(async()=>({items:[{reportId:report,sections:[4]}]}));
    const status=vi.fn(async()=>({rootScopeId:scope,ownSubject:true,packets:[{section:4,sequence:'2',acknowledged:false}]}));
    const open=vi.fn(async()=>({kind:'warning',createdAtMs:'1000',text:JSON.stringify({format:'pulchra-notice-v1',reason:'Warning',note:1})}));
    TestBed.configureTestingModule({providers:[{provide:COMMUNITY_REPORTS_API,useValue:{catalog,status,open}}]});
    const value=await TestBed.inject(CommunityAppealsClient).request(scope,{kind:'notices',cursor:null,limit:10});
    expect(value).toEqual({kind:'notices',next_cursor:null,rows:[{action_id:report+':2',action:{kind:'warning'},reason:'Warning',starts_ms:'1000',expires_ms:null,state:'active',reversal_reason:null,revision:'2',received:false,appeal:null,can_appeal:false}]});
    expect(open.mock.calls).toEqual([[{reportId:report,sequence:2}]]);
  });
});
