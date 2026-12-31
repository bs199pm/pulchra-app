import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityInvitePolicyComponent} from './community-invite-policy.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityInvitePolicyClient,InvitePolicyOperation,InvitePolicyResult} from '@core/services/community-invite-policy-client';
const value={enabled:true,allow_approval_required:true,allow_automatic:false,maximum_duration_ms:86400000,maximum_uses:5,default_duration_ms:3600000,default_uses:1,allow_no_expiry:false,allow_unlimited_uses:false};
const resyncs = new Subject<void>();
const nativeChanges = new Subject<void>();
describe('Community invite limits',()=>{
 const scope=signal<object|null>({id:'alpha'}),request=vi.fn<(id:string,op:InvitePolicyOperation)=>Promise<InvitePolicyResult>>();
 beforeEach(()=>{vi.restoreAllMocks();scope.set({id:'alpha'});request.mockReset();request.mockResolvedValue({kind:'invite_policy',value,policy_revision:'1',can_manage:true,public:true});vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);TestBed.configureTestingModule({providers:[{provide:MESSAGE_BOARD_NATIVE_CHANGES,useValue:nativeChanges},{provide:CommunityManagementContext,useValue:{scope,resyncs}},{provide:CommunityInvitePolicyClient,useValue:{request}}]});});
 const dialog = () => document.querySelector<HTMLElement>('hlm-dialog-content.policy-dialog')!;
 async function openSettings(f: ReturnType<typeof TestBed.createComponent<CommunityInvitePolicyComponent>>) {
  await f.whenStable();
  expect(request).toHaveBeenCalledExactlyOnceWith('alpha',{kind:'read_invite_policy'});
  request.mockClear();
  f.nativeElement.querySelector('button').click();
  await f.whenStable();
  await vi.waitFor(() => expect(dialog()?.querySelector('form')).not.toBeNull());
 }
 it('waits without polling and refreshes on a native notification',async()=>{
  const f=TestBed.createComponent(CommunityInvitePolicyComponent);await openSettings(f);
  vi.useFakeTimers();
  try {
   await vi.advanceTimersByTimeAsync(30000);expect(request).toHaveBeenCalledTimes(1);
   request.mockResolvedValueOnce({kind:'invite_policy',value:{...value,default_uses:2},policy_revision:'2',can_manage:true,public:true});
   nativeChanges.next();await vi.advanceTimersByTimeAsync(0);f.detectChanges();
   expect(request).toHaveBeenCalledTimes(2);expect(dialog().querySelector<HTMLInputElement>('#invite-default-uses')!.value).toBe('2');
   f.destroy();nativeChanges.next();await vi.advanceTimersByTimeAsync(30000);expect(request).toHaveBeenCalledTimes(2);
  } finally {vi.useRealTimers();}
 });
 it('previews affected known codes and has structural accessibility',async()=>{
  const f=TestBed.createComponent(CommunityInvitePolicyComponent);f.componentRef.setInput('invites',[{invite_id:'a',approval_mode:'approval_required',issued_at_unix_ms:1,expires_at_unix_ms:null,use_limit:null,use_count:0,revoked:false}]);await openSettings(f);expect(dialog().textContent).toContain('1 currently active links');expect(request).toHaveBeenCalledTimes(1);expect((await axe.run(dialog(),{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
 });
 it('saves a private transition and retries its exact operation',async()=>{
  const f=TestBed.createComponent(CommunityInvitePolicyComponent);await openSettings(f);dialog().querySelector<HTMLButtonElement>('hlm-checkbox[formControlName="enabled"] button')!.click();await f.whenStable();request.mockResolvedValueOnce({kind:'error',code:'unavailable'});dialog().querySelector<HTMLButtonElement>('button[type=submit]')!.click();await f.whenStable();const op=request.mock.calls[1][1];expect(op).toMatchObject({kind:'set_invite_policy',make_private:true,value:{enabled:false}});expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
  request.mockImplementationOnce(async(_id,op)=>({kind:'saved',operation_id:(op as Extract<InvitePolicyOperation,{kind:'set_invite_policy'}>).operation_id,policy_revision:'2',exact_replay:true}));Array.from(dialog().querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(b=>b.textContent?.includes('Retry'))!.click();await f.whenStable();expect(request.mock.calls[2][1]).toEqual(op);expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
 });
 it('rejects defaults above ceilings and drops private state on scope loss',async()=>{
  const f=TestBed.createComponent(CommunityInvitePolicyComponent);await openSettings(f);const input=dialog().querySelector('#invite-default-uses') as HTMLInputElement;input.value='6';input.dispatchEvent(new Event('input'));await f.whenStable();dialog().querySelector<HTMLButtonElement>('button[type=submit]')!.click();await f.whenStable();expect(request).toHaveBeenCalledTimes(1);expect(dialog().textContent).toContain('Defaults must fit');scope.set(null);await f.whenStable();expect(dialog().querySelector('form')).toBeNull();expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
 });

 it('keeps an invite draft editable through an unrelated update',async()=>{
  const f=TestBed.createComponent(CommunityInvitePolicyComponent);await openSettings(f);
  const input=dialog().querySelector('#invite-default-uses') as HTMLInputElement;
  input.value='3';input.dispatchEvent(new Event('input'));await f.whenStable();
  request.mockResolvedValueOnce({kind:'invite_policy',value,policy_revision:'2',can_manage:true,public:true});
  resyncs.next();await f.whenStable();
  expect(dialog().querySelector<HTMLFieldSetElement>('fieldset')!.disabled).toBe(false);
  expect(input.value).toBe('3');
 });
 it('refreshes clean settings but preserves and blocks a stale draft',async()=>{
  const f=TestBed.createComponent(CommunityInvitePolicyComponent);await openSettings(f);
  resyncs.next();await f.whenStable();expect(request).toHaveBeenCalledTimes(2);
  const input=dialog().querySelector('#invite-default-uses') as HTMLInputElement;
  input.value='3';input.dispatchEvent(new Event('input'));await f.whenStable();
  request.mockResolvedValueOnce({kind:'invite_policy',value:{...value,maximum_uses:4},policy_revision:'2',can_manage:true,public:true});
  resyncs.next();await f.whenStable();expect(request).toHaveBeenCalledTimes(3);
  await vi.waitFor(async()=>{await f.whenStable();expect(dialog().querySelector<HTMLFieldSetElement>('fieldset')!.disabled).toBe(true);});expect(input.value).toBe('3');
  expect(dialog().textContent).toContain('Your draft is preserved');
 });
 it('coalesces invalidations and never publishes a superseded read',async()=>{
  let resolve!:(r:InvitePolicyResult)=>void;
  request.mockImplementationOnce(()=>new Promise(done=>resolve=done));
  const f=TestBed.createComponent(CommunityInvitePolicyComponent);f.detectChanges();
  const changed=vi.fn();f.componentInstance.changed.subscribe(changed);
  resyncs.next();resyncs.next();expect(request).toHaveBeenCalledTimes(1);
  resolve({kind:'invite_policy',value:{...value,enabled:false},policy_revision:'0',can_manage:true,public:false});
  await vi.waitFor(async()=>{await f.whenStable();expect(changed).toHaveBeenCalledExactlyOnceWith(value);});expect(request).toHaveBeenCalledTimes(2);
 });
});
