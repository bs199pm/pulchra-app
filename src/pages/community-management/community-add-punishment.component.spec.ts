import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {managementUserDisplayProviders} from './management-controls.testing';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import {chooseSelect} from './management-controls.testing';
import {CommunityPunishmentsComponent} from './community-punishments.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {CommunityCapabilitiesClient} from '@core/services/community-capabilities-client';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserService} from '@core/services/user.service';
import {CasePunishment, ReportOperation, ReportResult} from '@core/interfaces/community-reports-api';

describe('Add punishment from the directory', () => {
  const user = 'pid_'+'a'.repeat(52), presetId = 'b'.repeat(64);
  const access = {kind: 'capabilities' as const, effective_permissions: (((1n << 40n) - 1n) & ~(1n << 23n)).toString(), policy_revision: '3', governance_revision: '1'};
  const capabilities = signal<typeof access | null>(access), scope = signal<object | null>({id: 'alpha'}), resyncs = new Subject<void>();
  const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>();
  const capabilityRead = vi.fn().mockResolvedValue(access);
  let rows: CasePunishment[];
  beforeEach(() => {
    vi.restoreAllMocks();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    scope.set({id: 'alpha'}); capabilities.set(access); rows = []; request.mockReset(); capabilityRead.mockResolvedValue(access);
    request.mockImplementation(async (_id, op) => {
      if (op.kind === 'punishment_page') return {kind: 'punishment_page', rows, next_cursor: null, revision: '1'};
      if (op.kind === 'apply_punishment') {
        rows = [{id: op.action_id, report_id: op.report_id, actor: 'c'.repeat(64), subject: op.subject!, action: op.action, reason: op.reason,
          private_note: op.private_note, default: op.default, starts_ms: '1000', expires_ms: null, state: 'active', head: op.operation_id, reversal_reason: null}];
        return {kind: 'action_saved', operation_id: op.operation_id, action_id: op.action_id, head: op.operation_id, revision: '1', exact_replay: false};
      }
      return {kind: 'error', code: 'unavailable'};
    });
    TestBed.configureTestingModule({providers: [...managementUserDisplayProviders, provideRouter([]),
      {provide: CommunityManagementContext, useValue: {scope, capabilities, resyncs}},
      {provide: CommunityReportsClient, useValue: {request}},
      {provide: CommunityCapabilitiesClient, useValue: {read: capabilityRead}},
      {provide: CommunityAdminClient, useValue: {
        members: vi.fn().mockResolvedValue({kind: 'members', rows: [{id: user, display_name: 'Alice', state: 'active', assignments: [], can_assign_roles: true}], next_cursor: null, policy_revision: '3'}),
        access: vi.fn().mockResolvedValue({kind: 'scopes', rows: [{id: 'd'.repeat(64), name: 'General'}], next_cursor: null}),
      }},
      {provide: CommunityModerationClient, useValue: {request: vi.fn().mockResolvedValue({kind: 'page', rows: [{
        id: presetId, version: '4', name: 'First warning', description: 'A reminder', enabled: true,
        details: {kind: 'default', action: {kind: 'warning'}, public_reason: 'Please be respectful', private_guidance: 'Review context'},
      }], next_cursor: null, catalog_revision: '1', policy_revision: '3'})}},
    ]});
  });
  const button = (root: ParentNode, label: string) => [...root.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)!;
  const input = (root: ParentNode, selector: string, value: string) => {const el = root.querySelector<HTMLInputElement>(selector)!; el.value = value; el.dispatchEvent(new Event('input', {bubbles: true}));};
  const dialog = () => document.querySelector<HTMLElement>('hlm-dialog-content')!;
  async function open() {
    const f = TestBed.createComponent(CommunityPunishmentsComponent); await f.whenStable();
    button(f.nativeElement, 'Add punishment').click(); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(dialog().querySelector('app-skeleton-layout[aria-label="Loading users"]')).toBeNull();});
    dialog().querySelector<HTMLButtonElement>('#punishment-user')!.click(); await f.whenStable();
    document.querySelector<HTMLElement>(`[brnComboboxItem][data-value="${user}"]`)!.click(); await f.whenStable();
    return f;
  }
  it.each(['self', 'owner'] as const)('disables the %s target in the user picker', async reason => {
    vi.mocked(TestBed.inject(CommunityAdminClient).members).mockResolvedValue({kind:'members',rows:[{id:user,display_name:'Protected user',state:'active',assignments:[],can_assign_roles:true,punishment_block_reason:reason}],next_cursor:null,policy_revision:'3',governance_revision:'1',total_matches:1,highest_position:1,delegable_permissions:'0'});
    const f=TestBed.createComponent(CommunityPunishmentsComponent); await f.whenStable();
    button(f.nativeElement,'Add punishment').click(); await f.whenStable();
    await vi.waitFor(async()=>{await f.whenStable();expect(dialog().querySelector('app-skeleton-layout[aria-label="Loading users"]')).toBeNull();});
    dialog().querySelector<HTMLButtonElement>('#punishment-user')!.click(); await f.whenStable();
    const option=document.querySelector<HTMLElement>(`[brnComboboxItem][data-value="${user}"]`)!;
    expect(option.getAttribute('aria-disabled')).toBe('true');
    expect(option.textContent).toContain(reason==='self'?'You cannot apply punishments to yourself.':'You cannot apply punishments to the community owner.');
    option.click(); await f.whenStable();
    expect(dialog().querySelector('#punishment-user')?.textContent).toContain('Select a user');
    expect(request.mock.calls.some(([,op])=>op.kind==='apply_punishment')).toBe(false);
  });
  it('searches within the user picker, loads more matches and selects by keyboard', async () => {
    const f = await open();
    const bobId = 'pid_'+'e'.repeat(51)+'a', secondId = 'pid_'+'f'.repeat(51)+'a';
    const member = (id: string, display_name: string) => ({id, display_name, state: 'active' as const, assignments: [], can_assign_roles: true});
    const members = vi.mocked(TestBed.inject(CommunityAdminClient).members);
    const page = {kind: 'members' as const, policy_revision: '3', governance_revision: '1', total_matches: 2, highest_position: 1, delegable_permissions: '0'};
    members.mockResolvedValueOnce({...page, rows: [member(bobId, 'Bob')], next_cursor: 'next'});
    members.mockResolvedValueOnce({...page, rows: [member(secondId, 'Bobby')], next_cursor: null});
    expect(button(dialog(), 'Search')).toBeUndefined();
    dialog().querySelector<HTMLButtonElement>('#punishment-user')!.click(); await f.whenStable();
    input(document, '#punishment-user-search', 'Bob');
    await vi.waitFor(async () => {await f.whenStable(); expect(document.querySelector(`[data-value="${bobId}"]`)).not.toBeNull();});
    expect(members.mock.calls.at(-1)?.[1]).toMatchObject({filter: {search: 'Bob'}, cursor: null});
    const picker = document.querySelector<HTMLElement>('.user-picker')!;
    button(picker, 'More users').click(); await f.whenStable();
    expect(members.mock.calls.at(-1)?.[1]).toMatchObject({filter: {search: 'Bob'}, cursor: 'next'});
    expect(picker.querySelectorAll('[brnComboboxItem]')).toHaveLength(2);
    expect((await axe.run(dialog(), {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    expect((await axe.run(picker, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    const search = picker.querySelector<HTMLInputElement>('input')!;
    search.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', keyCode: 40, bubbles: true})); await f.whenStable();
    expect(search.getAttribute('aria-activedescendant')).toBe(picker.querySelector('[data-highlighted]')?.id);
    search.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', keyCode: 13, bubbles: true})); await f.whenStable();
    expect(document.querySelector('.user-picker')).toBeNull();
    expect(dialog().querySelector('#punishment-user')?.textContent).toContain('Bob');
    await chooseSelect(dialog(), '#punishment-preset', presetId); await f.whenStable();
    button(dialog(), 'Apply punishment').click(); await f.whenStable();
    expect(request.mock.calls.find(([, op]) => op.kind === 'apply_punishment')?.[1]).toMatchObject({subject: bobId});
  });
  it('uses the shared profile display in results and selection while allowing identity searches', async () => {
    TestBed.overrideProvider(MessageBoardService, {useValue: {userByID: () => null, currentUser: () => ({userID: 'profile05_' + user})}});
    TestBed.overrideProvider(UserService, {useValue: {myUser: () => ({userID: user, displayName: 'River', username: 'river'}), getUserByID: () => undefined}});
    const f = await open();
    const trigger = dialog().querySelector<HTMLButtonElement>('#punishment-user')!;
    expect(trigger.querySelector('user-display pm-user-display')).not.toBeNull();
    expect(trigger.textContent).toContain('River');
    expect(trigger.textContent).not.toContain(user.slice(0, 12));
    trigger.click(); await f.whenStable();
    input(document, '#punishment-user-search', user);
    await vi.waitFor(async () => {await f.whenStable(); expect(document.querySelector('.user-option user-display')).not.toBeNull();});
    expect(TestBed.inject(CommunityAdminClient).members).toHaveBeenLastCalledWith('alpha', expect.objectContaining({filter: {search: user, state: 'active', role_id: null}}));
    const option = document.querySelector<HTMLElement>('.user-option')!;
    expect(option.querySelector('.profile-picture-container')).not.toBeNull();
    expect(option.textContent).toContain('River');
    expect(option.textContent).not.toContain(user.slice(0, 12));
    option.click(); await f.whenStable();
    expect(trigger.textContent).toContain('River');
  });
  it('applies a configured punishment to the selected user and refreshes the table without a report link', async () => {
    const f = await open();
    await chooseSelect(dialog(), '#punishment-preset', presetId); await f.whenStable();
    expect(dialog().querySelector<HTMLTextAreaElement>('#new-punishment-reason')?.value).toBe('Please be respectful');
    expect((await axe.run(dialog(), {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    button(dialog(), 'Apply punishment').click(); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(document.querySelector('hlm-dialog-content')).toBeNull();});
    expect(request.mock.calls.find(([, op]) => op.kind === 'apply_punishment')?.[1]).toMatchObject({
      report_id: null, expected_head: null, subject: user, expected_policy_revision: '3', action: {kind: 'warning'},
      reason: 'Please be respectful', private_note: 'Review context', default: {id: presetId, version: '4'},
    });
    expect(f.nativeElement.querySelector('tbody').textContent).toContain('Please be respectful');
    expect(f.nativeElement.querySelector('tbody').textContent).toContain('No linked report');
  });
  it('validates and applies a one-off timeout without saving a configuration', async () => {
    const f = await open();
    await chooseSelect(dialog(), '#punishment-mode', 'custom'); await f.whenStable();
    await chooseSelect(dialog(), '#new-punishment-kind', 'restriction'); await f.whenStable();
    input(dialog(), '#new-punishment-reason', 'Repeated spam'); input(dialog(), '#new-punishment-duration', '59');
    button(dialog(), 'Apply punishment').click(); await f.whenStable();
    expect(request.mock.calls.some(([, op]) => op.kind === 'apply_punishment')).toBe(false);
    input(dialog(), '#new-punishment-duration', '60');
    button(dialog(), 'Apply punishment').click(); await f.whenStable();
    expect(request.mock.calls.find(([, op]) => op.kind === 'apply_punishment')?.[1]).toMatchObject({
      subject: user, default: null, action: {kind: 'restriction', duration_seconds: '60', denied: '2', channel: null}, reason: 'Repeated spam',
    });
    expect(TestBed.inject(CommunityModerationClient).request).toHaveBeenCalledTimes(1);
  });
  it('requires a channel for a one-off channel ban', async () => {
    const f = await open();
    await chooseSelect(dialog(), '#punishment-mode', 'custom'); await f.whenStable();
    await chooseSelect(dialog(), '#new-punishment-kind', 'channel_ban'); await f.whenStable();
    input(dialog(), '#new-punishment-reason', 'Channel disruption'); button(dialog(), 'Apply punishment').click(); await f.whenStable();
    expect(request.mock.calls.some(([, op]) => op.kind === 'apply_punishment')).toBe(false);
    button(dialog(), 'Load channels').click(); await f.whenStable();
    await chooseSelect(dialog(), '#new-punishment-channel', 'd'.repeat(64)); await f.whenStable();
    button(dialog(), 'Apply punishment').click(); await f.whenStable();
    expect(request.mock.calls.find(([, op]) => op.kind === 'apply_punishment')?.[1]).toMatchObject({action: {kind: 'channel_ban', channel: 'd'.repeat(64), duration_seconds: '3600'}});
  });
  it('keeps an ambiguous operation pending and retries its exact IDs and payload', async () => {
    const f = await open();
    await chooseSelect(dialog(), '#punishment-preset', presetId); await f.whenStable();
    request.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    button(dialog(), 'Apply punishment').click(); await f.whenStable();
    const op = request.mock.calls.at(-1)![1];
    expect(button(dialog(), 'Cancel').disabled).toBe(true);
    expect(f.componentInstance.isPending()).toBe(true);
    button(dialog(), 'Retry punishment').click(); await f.whenStable();
    expect(request.mock.calls.filter(([, op]) => op.kind === 'apply_punishment').map(([, op]) => op)).toEqual([op, op]);
  });
  it('preserves dirty drafts on resync, refreshes access and clears on lock', async () => {
    const f = await open();
    await chooseSelect(dialog(), '#punishment-mode', 'custom'); await f.whenStable();
    input(dialog(), '#new-punishment-reason', 'Keep this draft');
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    button(dialog(), 'Cancel').click(); await f.whenStable(); expect(confirm).toHaveBeenCalled();
    resyncs.next(); await f.whenStable();
    expect(button(dialog(), 'Apply punishment').disabled).toBe(true);
    capabilityRead.mockResolvedValueOnce({...access, policy_revision: '4'});
    button(dialog(), 'Reload access').click(); await f.whenStable();
    expect(dialog().querySelector<HTMLTextAreaElement>('#new-punishment-reason')?.value).toBe('Keep this draft');
    expect(button(dialog(), 'Apply punishment').disabled).toBe(false);
    scope.set(null); await f.whenStable(); expect(document.querySelector('hlm-dialog-content')).toBeNull();
  });
  it('does not offer adding punishments without an apply permission', async () => {
    capabilities.set({...access, effective_permissions: (1n << 28n).toString()});
    const f = TestBed.createComponent(CommunityPunishmentsComponent); await f.whenStable();
    expect(button(f.nativeElement, 'Add punishment')).toBeUndefined();
  });
});
