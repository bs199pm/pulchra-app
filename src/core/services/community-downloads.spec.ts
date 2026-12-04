import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CommunityDownloads,DOWNLOAD_HOST,downloadProgress} from './community-downloads';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
const scope='scope_'+'a'.repeat(52),file='blob_'+'b'.repeat(52);
const transfer={fileId:file,scopeId:scope,parentScopeId:null,state:'downloading' as const,receivedCiphertextBytes:65536,totalCiphertextBytes:100000};
describe('central download observation',()=>{
 afterEach(()=>{TestBed.resetTestingModule();vi.useRealTimers();});
 function setup(){
  let emit!:(items:any[])=>void;
  let aborted=false;
  const unlocked=signal(true),receipt=signal({id:1});
  const watchTransfers=vi.fn(async function*({signal:abort}:{signal:AbortSignal}){
   while(!abort.aborted){
    const items=await new Promise<any[]>(resolve=>{emit=resolve;abort.addEventListener('abort',()=>{aborted=true;resolve([]);},{once:true});});
    if(abort.aborted)return;
    yield items;
   }
  });
  TestBed.configureTestingModule({providers:[
   {provide:DOWNLOAD_HOST,useValue:()=>({file:{watchTransfers}})},
   {provide:UiCoordinator,useValue:{unlocked,unlockReceipt:receipt}},
   {provide:PrototypeCoordinator,useValue:{communities:()=>[{community_id:scope,community_name:'Central'}],node:()=>({phase:'authenticated'})}}
  ]});
  const service=TestBed.inject(CommunityDownloads);TestBed.tick();
  return {service,unlocked,watchTransfers,aborted:()=>aborted,emit:async(items:any[])=>{emit(items);await Promise.resolve();await Promise.resolve();}};
 }
 it('groups actual channel downloads without inventing record replication or unrequested files',()=>{
  const rows=downloadProgress([{...transfer,parentScopeId:scope,scopeId:'scope_'+'c'.repeat(52)}],true);
  expect(rows).toEqual([{community_id:scope,connected:true,records:{phase:'idle',completed:0,total:null},media:{phase:'downloading',completed:0,total:1}}]);
  expect(downloadProgress([],true)).toEqual([]);
 });
 it('displays interrupted work and completion then expires only the completion notice',async()=>{
  vi.useFakeTimers();const {service,emit}=setup();
  await emit([transfer]);expect(service.rows()[0].ready).toBe(false);
  await emit([{...transfer,state:'interrupted'}]);expect(service.rows()[0].waiting).toBe(true);
  await emit([{...transfer,state:'complete',receivedCiphertextBytes:100000}]);expect(service.rows()[0].ready).toBe(true);
  await vi.advanceTimersByTimeAsync(3001);expect(service.rows()).toEqual([]);
 });
 it('does not announce historical completion on startup',async()=>{
  const {service,emit}=setup();await emit([{...transfer,state:'complete',receivedCiphertextBytes:100000}]);
  expect(service.rows()).toEqual([]);expect(service.progress()[0].media.completed).toBe(1);
 });
 it('aborts the shared observation on lock and clears protected progress',async()=>{
  const {service,emit,unlocked,aborted,watchTransfers}=setup();await emit([transfer]);
  unlocked.set(false);TestBed.tick();expect(aborted()).toBe(true);expect(service.progress()).toEqual([]);expect(watchTransfers).toHaveBeenCalledTimes(1);
 });
 it('rejects impossible byte counts',()=>{expect(()=>downloadProgress([{...transfer,receivedCiphertextBytes:100001}],true)).toThrow();});
});
