import {TestBed} from '@angular/core/testing';
import {COMMUNITY_REPORTS_API, CommunityReportsClient} from './community-reports-client';
import {CommunityCapabilitiesClient} from './community-capabilities-client';
import {invalidateAccountWork} from './standard-library-bridge';

const scope = 'scope_' + 'a'.repeat(52);
const report = 'report_' + 'b'.repeat(51) + 'a';
const operation = 'c'.repeat(64);
const channel = 'scope_' + 'd'.repeat(51) + 'a';
const file = 'blob_' + 'e'.repeat(51) + 'a';
const discussion = {kind:'discussion',report_id:report,operation_id:operation} as const;
const image = {kind:'image',report_id:report,index:0,offset:1} as const;

function setup(){
  const item={rootScopeId:scope,reportId:report,canReview:true,sections:[0,1],revision:'2',
    packets:[{section:0,sequence:'1'},{section:1,sequence:'2'}]};
  const api={
    status:vi.fn().mockResolvedValue(item),
    discussion:vi.fn().mockResolvedValue({status:'available',scopeId:channel,reportId:report}),
    open:vi.fn(async ({sequence}:{sequence?:number})=>sequence===2?{files:[file]}:{
      sources:[{kind:'message'}],offence:{name:'Spam'},submittedAtMs:'1800000000000'}),
    download:vi.fn(),content:vi.fn().mockResolvedValue({fileId:file,mimeType:'image/png',contentBase64:'AQID'}),
    action:vi.fn().mockResolvedValue({status:'submitted',revision:'3'}),
    catalog:vi.fn(),
  };
  const read=vi.fn().mockResolvedValue({kind:'capabilities',effective_permissions:'0'});
  TestBed.configureTestingModule({providers:[
    {provide:COMMUNITY_REPORTS_API,useValue:api},{provide:CommunityCapabilitiesClient,useValue:{read}},
  ]});
  return {client:TestBed.inject(CommunityReportsClient),api,item,read};
}

describe('Community report host operations',()=>{
  it('checks current warning permission and submits the observed case head',async()=>{
    const {client,api,read}=setup();
    const op={kind:'apply_punishment',operation_id:operation,action_id:'d'.repeat(64),report_id:report,expected_head:'2',subject:undefined,
      expected_policy_revision:'1',action:{kind:'warning'},reason:'Example',private_note:'',default:null} as const;
    read.mockResolvedValue({kind:'capabilities',policy_revision:'5',effective_permissions:'0'});
    expect(await client.request(scope,op)).toMatchObject({kind:'error',code:'unauthorized'});
    expect(api.action).not.toHaveBeenCalled();
    read.mockResolvedValue({kind:'capabilities',policy_revision:'5',effective_permissions:String(1<<29)});
    expect(await client.request(scope,op)).toMatchObject({kind:'action_saved'});
    expect(api.action).toHaveBeenCalledWith(expect.objectContaining({revision:2,kind:'warning',reportId:report}));
  });
  it('opens a discussion only for the requested report',async()=>{
    const {client,api}=setup();
    expect(await client.request(scope,discussion)).toEqual({kind:'discussion',report_id:report,channel_id:channel});
    expect(api.discussion).toHaveBeenCalledExactlyOnceWith({reportId:report,requestId:operation.slice(0,32)});
    api.discussion.mockResolvedValue({status:'available',scopeId:channel,reportId:'report_'+'a'.repeat(52)});
    expect(await client.request(scope,discussion)).toEqual({kind:'error',code:'unavailable'});
  });
  it('keeps a pending discussion distinct from an available channel',async()=>{
    const {client,api}=setup();
    api.discussion.mockResolvedValue({status:'pending_client_grant',reportId:report});
    expect(await client.request(scope,discussion)).toEqual({kind:'error',code:'commit_ambiguous'});
  });
  it('rejects a result from another community or account',async()=>{
    const {client,api,item}=setup();
    api.status.mockResolvedValueOnce({...item,rootScopeId:channel});
    expect(await client.request(scope,discussion)).toEqual({kind:'error',code:'unauthorized'});
    api.status.mockImplementationOnce(async()=>{invalidateAccountWork();return item;});
    expect(await client.request(scope,discussion)).toEqual({kind:'error',code:'unauthorized'});
    expect(api.discussion).not.toHaveBeenCalled();
  });
  it('reads only the requested range of the disclosed image',async()=>{
    const {client,api}=setup();
    expect(await client.request(scope,image)).toEqual({...image,total:3,bytes:[2,3]});
    expect(api.download).toHaveBeenCalledExactlyOnceWith(file);
    expect(await client.request(scope,{...image,offset:3})).toEqual({kind:'error',code:'invalid_input'});
  });
  it.each([{fileId:'different'}, {mimeType:'text/html'}, {contentBase64:''}])('rejects invalid evidence %j',async patch=>{
    const {client,api}=setup();
    api.content.mockResolvedValue({fileId:file,mimeType:'image/png',contentBase64:'AQID',...patch});
    expect(await client.request(scope,image)).toEqual({kind:'error',code:'unavailable'});
  });
  it('does not download reporter evidence for the subject',async()=>{
    const {client,api,item}=setup();
    api.status.mockResolvedValue({...item,ownSubject:true});
    expect(await client.request(scope,image)).toEqual({kind:'error',code:'unauthorized'});
    expect(api.open).not.toHaveBeenCalled();
    expect(api.download).not.toHaveBeenCalled();
  });
  it('validates punishment pagination and checks permissions before listing cases',async()=>{
    const {client,api}=setup();
    const query={kind:'punishment_page',state:null,subject:null,cursor:null,limit:25} as const;
    expect(await client.request(scope,{...query,limit:26})).toEqual({kind:'error',code:'invalid_input'});
    expect(await client.request(scope,{...query,cursor:'invalid'})).toEqual({kind:'error',code:'invalid_input'});
    expect(await client.request(scope,query)).toEqual({kind:'error',code:'unauthorized'});
    expect(api.catalog).not.toHaveBeenCalled();
  });
});
