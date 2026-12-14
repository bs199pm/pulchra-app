import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityCleanupComponent} from './community-cleanup.component';
import {CommunityManagementContext} from './community-management-context';
import {CleanupRequest, CommunityCleanupClient} from '@core/services/community-cleanup-client';
import {ADMIN_HOST} from '@core/services/community-admin-client';

import {chooseSelect} from './management-controls.testing';

describe('Community-wide cleanup', () => {
  const scope = signal<object | null>({id:'community'});
  const state = {kind:'cleanup', policy_revision:'12', observed_ms:'1800000000000', channels:[{id:'a'.repeat(64),name:'General'}]};
  const request = vi.fn();
  beforeEach(() => {
    vi.restoreAllMocks(); scope.set({id:'community'}); request.mockReset();
    request.mockImplementation(async (_id, op) => op.kind === 'read_cleanup' ? state : {kind:'error',code:'commit_ambiguous'});
    TestBed.configureTestingModule({providers:[
      {provide:CommunityManagementContext,useValue:{scope,notifyPolicyChange:vi.fn(),notifyResync:vi.fn()}},
      {provide:CommunityCleanupClient,useValue:{request}},
    ]});
  });
  it('renders current SDK settings and submits host-owned cleanup through the production client', async () => {
    TestBed.overrideProvider(CommunityCleanupClient,{useFactory:()=>new CommunityCleanupClient()});
    const prepare=vi.fn().mockResolvedValue({phase:'needs_sync'}),submit=vi.fn().mockResolvedValue({phase:'needs_sync'});
    TestBed.overrideProvider(ADMIN_HOST,{useValue:()=>({channel:{capabilities:vi.fn().mockResolvedValue({communityRevision:'12',permissions:String((1n<<39n)|(1n<<37n))}),list:vi.fn().mockResolvedValue({channels:state.channels.map(row=>({scopeId:row.id,name:row.name,keyStatus:'available'})),hasMore:false,next:1})},cleanup:{prepare,submit}})});
    expect(await TestBed.inject(CommunityCleanupClient).request('community',{kind:'read_cleanup'})).toMatchObject({kind:'cleanup'});
    const fixture=TestBed.createComponent(CommunityCleanupComponent);
    await fixture.whenStable();
    await vi.waitFor(()=>expect(fixture.nativeElement.querySelector('#cleanup-days')?.value).toBe('90'));
    const requestId='ab'.repeat(16);
    expect(await TestBed.inject(CommunityCleanupClient).request('community',{kind:'request_cleanup',operation_id:requestId,expected_policy_revision:'12',kinds:15,channel_id:null,requested_ms:'0',older_than_days:30})).toEqual({kind:'saved',operation_id:requestId});
    expect(prepare).toHaveBeenCalledWith({requestId,communityId:'community',scopeId:'community',expectedRevision:12,kinds:15,olderThanDays:30,allChannels:true});
    expect(submit).toHaveBeenCalledWith({requestId});
  });
  it('requires confirmation, keeps filters in an exact retry, and hides controls after losing access', async () => {
    const fixture = TestBed.createComponent(CommunityCleanupComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLElement>('hlm-checkbox[formControlName="images"]')!.click();
    const days = root.querySelector<HTMLInputElement>('#cleanup-days')!;
    days.value='30'; days.dispatchEvent(new Event('input',{bubbles:true}));
    expect(root.querySelector('#cleanup-channel')?.textContent).toContain('All channels');
    await chooseSelect(root, '#cleanup-channel', 'a'.repeat(64));
    expect(root.querySelector('#cleanup-channel')?.textContent).toContain('General');
    await chooseSelect(root, '#cleanup-channel', '');
    expect(root.querySelector('#cleanup-channel')?.textContent).toContain('All channels');
    await chooseSelect(root, '#cleanup-channel', 'a'.repeat(64));
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await fixture.whenStable();
    expect(request.mock.calls.filter(([,op])=>op.kind==='request_cleanup')).toHaveLength(0);
    expect(document.body.textContent).toContain('Images · older than 30 days · General');
    expect(document.body.textContent).toContain('including authors’ copies');
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.trim()==='Request deletion')!;
    expect(confirm).toBeTruthy();
    confirm.click();
    await fixture.whenStable();
    const writes = () => request.mock.calls.filter(([,op])=>op.kind==='request_cleanup').map(([,op])=>op as CleanupRequest);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({kinds:2,channel_id:'a'.repeat(64),older_than_days:30,requested_ms:state.observed_ms,expected_policy_revision:'12'});
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await fixture.whenStable();
    expect(writes()).toHaveLength(2); expect(writes()[1]).toEqual(writes()[0]);
    expect((await axe.run(root,{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
    request.mockResolvedValue({kind:'error',code:'unauthorized'});
    scope.set({id:'other'});
    await fixture.whenStable();
    expect(root.querySelector('form')).toBeNull(); expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });
});
