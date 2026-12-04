import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {CommunityReportsClient,COMMUNITY_REPORTS_API} from './community-reports-client';
import {CommunityModerationClient} from './community-moderation-client';
import {SDK_REQUEST,invalidateAccountWork} from './standard-library-bridge';
import type {ReportOperation} from '../interfaces/community-reports-api';
const scope='scope_'+'a'.repeat(52),channel='scope_'+'b'.repeat(51)+'a',post='op_'+'c'.repeat(51)+'a',offence='offence_'+'d'.repeat(51)+'q',report='report_'+'e'.repeat(51)+'a';
const operation=():Extract<ReportOperation,{kind:'submit'}>=>({kind:'submit',operation_id:'ab'.repeat(16)+'cd'.repeat(16),report_id:'ef'.repeat(32),offence:{id:offence,version:'1'},target:{kind:'post',id:post,scope_id:channel,expected_revision:'3'},information:'Selected source only',evidence:[]});
describe('central report submission',()=>{
 let capture:ReturnType<typeof vi.fn>,send:ReturnType<typeof vi.fn>,legacy:ReturnType<typeof vi.fn>,client:CommunityReportsClient;
 beforeEach(()=>{
  capture=vi.fn(async()=>({reportId:report,sources:[{objectRevision:'3'}]}));send=vi.fn(async()=>({reportId:report,status:'submitted',revision:'1'}));legacy=vi.fn();
  TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:legacy},{provide:COMMUNITY_REPORTS_API,useValue:{capture,send}},{provide:CommunityModerationClient,useValue:{request:vi.fn(async()=>({kind:'version',value:{id:offence,version:'1',name:'Selected offence',enabled:true,details:{kind:'offence',targets:['post']}}}))}}]});
  client=TestBed.inject(CommunityReportsClient);
 });
 afterEach(()=>TestBed.resetTestingModule());
 it('passes only selected sources to host capture and reports the authoritative receipt',async()=>{
  expect(await client.request(scope,operation())).toMatchObject({kind:'saved',report_id:report,head:'1'});
  expect(capture).toHaveBeenCalledWith({requestId:'ab'.repeat(16),rootScopeId:scope,sources:[{kind:'message',scopeId:channel,targetId:post,includeText:true}],reason:'Selected source only',offence:{id:offence,version:1}});
  expect(send).toHaveBeenCalledWith({requestId:'cd'.repeat(16),captureRequestId:'ab'.repeat(16)});expect(legacy).not.toHaveBeenCalled();
 });
 it('keeps stable capture/send IDs while reviewer preparation is pending',async()=>{
  send.mockResolvedValueOnce({reportId:report,status:'pending_reviewers'});
  expect(await client.request(scope,operation())).toEqual({kind:'error',code:'commit_ambiguous'});
  expect(await client.request(scope,operation())).toMatchObject({kind:'saved',report_id:report});
  expect(capture.mock.calls[0]).toEqual(capture.mock.calls[1]);expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
 });
 it('does not submit a source whose revision differs from the retained preview',async()=>{
  capture.mockResolvedValue({reportId:report,sources:[{objectRevision:'4'}]});expect(await client.request(scope,operation())).toEqual({kind:'error',code:'conflict'});expect(send).not.toHaveBeenCalled();
 });
 it('does not send after account transition or silently omit unsupported images',async()=>{
  capture.mockImplementation(async()=>{invalidateAccountWork();return {reportId:report,sources:[{objectRevision:'3'}]};});
  expect(await client.request(scope,operation())).toEqual({kind:'error',code:'unavailable'});expect(send).not.toHaveBeenCalled();
  capture.mockClear();expect(await client.request(scope,{...operation(),images:[{source_handle:'private source',declared_size:'1',display_name:'image',media_type:'image/png'}]})).toEqual({kind:'error',code:'unavailable'});expect(capture).not.toHaveBeenCalled();
 });
});
