import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {Subject} from 'rxjs';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityDiscoveryComponent} from './community-discovery.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityDiscoveryClient,DiscoveryOperation,DiscoveryResult} from '@core/services/community-discovery-client';
const value={public:false,policy_revision:'1',can_manage:true,consent:false,consent_revision:'0',published:null,refreshed_at:'0',manual_admission:true,name:'Garden club',description:'For gardeners'};
describe('Community discovery policy',()=>{
 const resyncs=new Subject<void>();
 const scope=signal<object|null>({id:'alpha'}),request=vi.fn<(id:string,op:DiscoveryOperation)=>Promise<DiscoveryResult>>();
 beforeEach(()=>{vi.restoreAllMocks();scope.set({id:'alpha'});request.mockReset();request.mockResolvedValue({kind:'discovery_settings',value});vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);TestBed.configureTestingModule({providers:[{provide:CommunityManagementContext,useValue:{scope,resyncs}},{provide:CommunityDiscoveryClient,useValue:{request}}]});});
 it('loads visibility without publishing and has structural accessibility',async()=>{
  const f=TestBed.createComponent(CommunityDiscoveryComponent);await f.whenStable();expect(request).toHaveBeenCalledTimes(1);expect(f.nativeElement.querySelector('#community-discovery-visibility [aria-pressed=true]').getAttribute('data-visibility')).toBe('private');
  expect((await axe.run(f.nativeElement,{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
 });
 it('keeps the same policy operation after an uncertain response',async()=>{
  const f=TestBed.createComponent(CommunityDiscoveryComponent);await f.whenStable();f.nativeElement.querySelector('[data-visibility="public"]').click();await f.whenStable();
  request.mockResolvedValueOnce({kind:'error',code:'unavailable'});await f.componentInstance.save();await f.whenStable();const original=request.mock.calls[1][1];expect(original).toMatchObject({kind:'set_discovery_policy',public:true,expected_policy_revision:'1'});
  request.mockImplementationOnce(async(_id,op)=>({kind:'saved',operation_id:(op as Extract<DiscoveryOperation,{kind:'set_discovery_policy'}>).operation_id,policy_revision:'2'}));
  await f.componentInstance.save();await f.whenStable();expect(request.mock.calls[2][1]).toEqual(original);expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
 });
 it('keeps policy read-only without management permission and clears on lock',async()=>{
  request.mockResolvedValue({kind:'discovery_settings',value:{...value,public:true,can_manage:false}});const f=TestBed.createComponent(CommunityDiscoveryComponent);await f.whenStable();
  expect(f.componentInstance.canManage()).toBe(false);
  expect(f.nativeElement.querySelector('#community-discovery-visibility').disabled).toBe(true);
  scope.set(null);await f.whenStable();expect(f.nativeElement.querySelector('#community-discovery-visibility')).toBeNull();
 });
 it('refreshes policy on native resync without replacing an unsaved visibility choice',async()=>{
  const f=TestBed.createComponent(CommunityDiscoveryComponent);await f.whenStable();
  let finish!:(value:DiscoveryResult)=>void;request.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
  resyncs.next();resyncs.next();expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce({kind:'discovery_settings',value:{...value,public:true,policy_revision:'2'}});
  finish({kind:'discovery_settings',value});await f.whenStable();expect(request).toHaveBeenCalledTimes(3);
  expect(f.nativeElement.querySelector('#community-discovery-visibility [aria-pressed=true]').getAttribute('data-visibility')).toBe('public');
  f.nativeElement.querySelector('[data-visibility="private"]').click();await f.whenStable();
  request.mockResolvedValueOnce({kind:'discovery_settings',value:{...value,public:true,policy_revision:'3'}});
  resyncs.next();await f.whenStable();expect(request).toHaveBeenCalledTimes(4);expect(f.nativeElement.querySelector('#community-discovery-visibility [aria-pressed=true]').getAttribute('data-visibility')).toBe('private');
  expect(ConfirmationService.prototype.confirm).not.toHaveBeenCalled();
  expect(f.componentInstance.canSave()).toBe(true);
  request.mockResolvedValueOnce({kind:'saved',operation_id:'unused',policy_revision:'4'});
  await f.componentInstance.save();await f.whenStable();
  expect(request.mock.calls[4][1]).toMatchObject({kind:'set_discovery_policy',public:false,expected_policy_revision:'3'});
 });
 it('recovers a failed read without another event and preserves the draft',async()=>{
  const f=TestBed.createComponent(CommunityDiscoveryComponent);await f.whenStable();
  f.nativeElement.querySelector('[data-visibility="public"]').click();await f.whenStable();
  vi.useFakeTimers();
  try{
   request.mockResolvedValueOnce({kind:'error',code:'unavailable'});
   resyncs.next();TestBed.tick();await vi.advanceTimersByTimeAsync(0);TestBed.tick();
   expect(f.componentInstance.canSave()).toBe(false);
   await vi.advanceTimersByTimeAsync(2000);TestBed.tick();expect(request).toHaveBeenCalledTimes(3);
   await vi.advanceTimersByTimeAsync(300000);expect(request).toHaveBeenCalledTimes(3);
  }finally{vi.useRealTimers();}
  expect(f.nativeElement.querySelector('#community-discovery-visibility [aria-pressed=true]').getAttribute('data-visibility')).toBe('public');
  expect(f.componentInstance.canSave()).toBe(true);
  expect(f.nativeElement.textContent).not.toContain('Waiting for an update');
  expect(ConfirmationService.prototype.confirm).not.toHaveBeenCalled();
 });
 it('reloads after a save conflict without silently resubmitting the draft',async()=>{
  const f=TestBed.createComponent(CommunityDiscoveryComponent);await f.whenStable();
  f.nativeElement.querySelector('[data-visibility="public"]').click();await f.whenStable();
  request.mockResolvedValueOnce({kind:'error',code:'conflict'});
  request.mockResolvedValueOnce({kind:'discovery_settings',value:{...value,policy_revision:'2'}});
  await f.componentInstance.save();await f.whenStable();
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2][1]).toEqual({kind:'read_discovery_settings'});
  expect(f.nativeElement.querySelector('#community-discovery-visibility [aria-pressed=true]').getAttribute('data-visibility')).toBe('public');
  expect(f.componentInstance.canSave()).toBe(true);
  expect(f.nativeElement.textContent).toContain('Review your selection before saving again');
 });

});
