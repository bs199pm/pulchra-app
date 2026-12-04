import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {managementUserDisplayProviders} from './management-controls.testing';
import {TestBed} from '@angular/core/testing';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityAccessEvents} from '@core/services/community-access-events';
import type {PrototypeProfileState} from '@core/interfaces/prototype-api';
import {signal} from '@angular/core';
import {provideRouter} from '@angular/router';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityAppealWorkspaceComponent} from './community-appeal-workspace.component';
import {CommunityNoticesComponent} from './community-notices.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAppealsClient} from '@core/services/community-appeals-client';
import {AppealOperation, AppealResult, CommunityAppeal, CommunityNotice} from '@core/interfaces/community-appeals-api';
const id = 'a'.repeat(64), head = 'b'.repeat(64);
const notice: CommunityNotice = {action_id: id, action: {kind: 'warning'}, reason: 'Please follow the rules', starts_ms: '1000', expires_ms: null, state: 'active', reversal_reason: null, revision: '1', received: false, appeal: null, can_appeal: true};
const appeal: CommunityAppeal = {id, action_id: id, subject: head, information: 'Please reconsider', submitted_ms: '1000', state: 'pending', head, reason: null, can_decide: true, report_id: head, action_reason: 'Rule breached'};
describe('Community notices and appeals', () => {
  const release = vi.fn();
  const boards = {watchManagementAccess: vi.fn(() => release)};
  const request = vi.fn<(id: string, op: AppealOperation) => Promise<AppealResult>>();
  beforeEach(() => {vi.restoreAllMocks(); release.mockClear(); boards.watchManagementAccess.mockClear(); request.mockReset(); request.mockImplementation(async (_id, op) => op.kind === 'notices' ? {kind: 'notices', rows: [notice], next_cursor: null} : op.kind === 'queue' ? {kind: 'queue', rows: [appeal], next_cursor: null} : {kind: 'error', code: 'commit_ambiguous'});
    TestBed.configureTestingModule({providers: [...managementUserDisplayProviders, provideRouter([]), {provide:MessageBoardService,useValue:{...boards, userByID: () => null, currentUser: () => null}}, {provide: CommunityAppealsClient, useValue: {request}}]});});
  const button = (root: HTMLElement, text: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
  function text(root: HTMLElement, value: string) {const input = root.querySelector('textarea')!; input.value = value; input.dispatchEvent(new Event('input', {bubbles: true}));}
  async function mount(review = false) {const f = TestBed.createComponent(CommunityAppealWorkspaceComponent); f.componentRef.setInput('scope', {id: 'alpha', profile: 'person:device', session: 1}); f.componentRef.setInput('reviewMode', review); await f.whenStable(); return f;}
  it('replaces shared skeletons with the loaded appeal queue', async () => {
    let finish!: (value: AppealResult) => void;
    request.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const f = await mount(true), root = f.nativeElement as HTMLElement;
    expect(root.querySelector('app-skeleton-layout app-skeleton')).not.toBeNull();
    expect(root.textContent).not.toContain('Loading');
    finish({kind:'queue',rows:[appeal],next_cursor:null}); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); f.detectChanges(); expect(root.querySelector('app-skeleton-layout')).toBeNull();});
    expect(root.textContent).toContain('Please reconsider');
  });
  it('submits an appeal from a member notice and retains the exact unconfirmed request', async () => {
    const f = await mount(), root = f.nativeElement as HTMLElement; button(root, 'Appeal action').click(); await f.whenStable(); text(root, 'Please review the context'); button(root, 'Submit appeal').click(); await f.whenStable();
    const op = request.mock.calls.at(-1)![1]; expect(op).toMatchObject({kind: 'submit', action_id: id, information: 'Please review the context'}); button(root, 'Retry').click(); await f.whenStable(); expect(request.mock.calls.at(-1)![1]).toEqual(op);
    expect(root.textContent).not.toContain('Rule breached'); expect(root.querySelector('a')).toBeNull();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('binds an overturn decision to its head and requires an independent reviewer', async () => {
    const f = await mount(true), root = f.nativeElement as HTMLElement; vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    expect(root.querySelector('a[hlmBtn]')!.getAttribute('href')).toBe('/a/c/alpha/community-management/reports/' + appeal.report_id); button(root, 'Review appeal').click(); await f.whenStable(); text(root, 'The action was not justified'); button(root, 'Overturn action').click(); await f.whenStable();
    expect(request.mock.calls.at(-1)![1]).toMatchObject({kind: 'decide', appeal_id: id, expected_head: head, overturn: true, reason: 'The action was not justified'});
    request.mockResolvedValueOnce({kind: 'queue', rows: [{...appeal, can_decide: false}], next_cursor: null});
    f.componentRef.setInput('scope', {id: 'beta', profile: 'person:device', session: 2}); await f.whenStable(); expect(button(root, 'Review appeal')).toBeUndefined(); expect(root.textContent).toContain('Awaiting an eligible independent reviewer');
  });
  it('clears the member inbox when the unlocked community scope is lost', async () => {
    const scopes = signal([{id: 'alpha', profile: 'person:device', session: 1}]);
    TestBed.overrideComponent(CommunityNoticesComponent, {set: {providers: [{provide: CommunityManagementContext, useValue: {scopes, noticeScope:()=>scopes()[0]??null, scope:() => scopes()[0] ?? null, prototype:{profile:()=>null}}}]}});
    const f = TestBed.createComponent(CommunityNoticesComponent); await f.whenStable();
    expect(f.nativeElement.textContent).toContain('Please follow the rules');
    scopes.set([]); await f.whenStable(); expect(f.nativeElement.textContent).not.toContain('Please follow the rules'); expect(f.nativeElement.textContent).toContain('Unlock your profile');
  });
  it('coalesces resync and reloads the appeal queue without accepting an older response', async () => {
    const f = await mount(true), root = f.nativeElement as HTMLElement;
    let finish!: (value: AppealResult) => void;
    request.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    f.componentInstance.invalidate(); f.componentInstance.invalidate(); f.componentInstance.invalidate();
    expect(request).toHaveBeenCalledTimes(2);
    finish({kind:'queue',rows:[{...appeal,information:'Superseded appeal'}],next_cursor:null}); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(3);
    expect(root.textContent).not.toContain('Superseded appeal');
  });

  it('preserves an unconfirmed appeal decision across resync for exact retry', async () => {
    const f = await mount(true), root = f.nativeElement as HTMLElement;
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    button(root, 'Review appeal').click(); await f.whenStable(); text(root, 'My decision');
    button(root, 'Uphold action').click(); await f.whenStable();
    const op = request.mock.calls.at(-1)![1], before = request.mock.calls.length;
    f.componentInstance.invalidate(); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(before);
    expect(root.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('My decision');
    button(root, 'Retry').click(); await f.whenStable();
    expect(request).toHaveBeenLastCalledWith('alpha', op);
  });

  it('rechecks personal notices after community access changes', async () => {
    const scopes = signal([{id:'alpha',profile:'person:device',session:1}]);
    const profile = {state:'ready',identity_id:'person',device_id:'device',network_id:'network'} as PrototypeProfileState;
    TestBed.overrideComponent(CommunityNoticesComponent, {set:{providers:[{provide:CommunityManagementContext,useValue:{scopes,noticeScope:()=>scopes()[0]??null,scope:()=>scopes()[0]??null,prototype:{profile:()=>profile}}}]}});
    const f = TestBed.createComponent(CommunityNoticesComponent); await f.whenStable();
    const events = TestBed.inject(CommunityAccessEvents), before = request.mock.calls.length;
    expect(boards.watchManagementAccess).toHaveBeenCalledTimes(1);
    events.publish({...profile,device_id:'another-device'}, 'resync'); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(before);
    events.publish(profile, 'resync'); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(before + 1);
    events.publish(profile, 'unauthorized'); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(before + 2);
    expect(f.nativeElement.textContent).toContain('Please follow the rules');
    scopes.set([{id:'alpha',profile:'person:device',session:2}]); await f.whenStable();
    expect(boards.watchManagementAccess).toHaveBeenCalledTimes(2);
    expect(f.nativeElement.textContent).toContain('Please follow the rules');
    f.destroy(); expect(release).toHaveBeenCalledTimes(2);
  });

});
