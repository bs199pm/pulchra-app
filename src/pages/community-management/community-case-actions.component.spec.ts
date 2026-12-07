import {chooseSelect, openSelect} from './management-controls.testing';
import {MessageBoardService} from '@core/services/message-board.service';
import {Subject} from 'rxjs';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityCaseActionsComponent} from './community-case-actions.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {SdkMessageBoardClient} from '@core/testing/sdk-message-board-client';
import {COMMUNITY_PERMISSIONS} from '@core/interfaces/community-admin-api';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {ModerationDefinition, ModerationOperation, ModerationResult} from '@core/interfaces/community-moderation-api';
import {CasePunishment, ReportDetail, ReportOperation, ReportResult} from '@core/interfaces/community-reports-api';
const id = 'a'.repeat(64), head = 'b'.repeat(64);
const report: ReportDetail = {kind: 'detail', case_report_id: id, case_head: head, row: {case_key: id, reporter: id, id, subject: head, offence: {id, version: '1'}, offence_name: 'Harassment', state: 'sustained', appeal_status: 'not_appealed', submitted_ms: '1000', head}, reporter: id, information: '', images: [], sources: [], notes: [], decision_reason: 'Rule breached', can_review: true};
describe('Case punishment controls', () => {
  const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>();
  const defaults = vi.fn<(id: string, op: ModerationOperation) => Promise<ModerationResult>>();
  const resyncs = new Subject<void>();
  const access = vi.fn();
  beforeEach(() => {vi.restoreAllMocks(); request.mockReset(); request.mockImplementation(async (_id, op) => op.kind === 'punishments' ? {kind: 'punishments', report_id: id, rows: [], policy_revision: '9007199254740993', revision: '0'} : {kind: 'error', code: 'commit_ambiguous'});
    defaults.mockReset(); defaults.mockResolvedValue({kind: 'page', definition_kind: 'default', rows: [], catalog_revision: '1', policy_revision: '1', next_cursor: null});
    access.mockReset(); access.mockResolvedValue({kind: 'scopes', rows: [], next_cursor: null});
    TestBed.configureTestingModule({providers: [{provide: SdkMessageBoardClient, useValue: {channelSettings: vi.fn().mockResolvedValue([])}}, {provide: CommunityManagementContext, useValue: {scope: signal({id: 'alpha'}), resyncs}}, {provide: CommunityReportsClient, useValue: {request}}, {provide: CommunityAdminClient, useValue: {access}}, {provide: CommunityModerationClient, useValue: {request: defaults}}]});
  });
  const button = (root: HTMLElement, text: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
  function input(root: HTMLElement, selector: string, value: string, event = 'input') {const el = root.querySelector<HTMLInputElement>(selector)!; el.value = value; el.dispatchEvent(new Event(event, {bubbles: true}));}
  async function mount(prepareOnly = false, mode: 'saved' | 'custom' = 'custom') {
    const f = TestBed.createComponent(CommunityCaseActionsComponent);
    f.componentRef.setInput('report', prepareOnly ? {...report, row: {...report.row, state: 'pending'}} : report);
    f.componentRef.setInput('prepareOnly', prepareOnly);
    f.componentRef.setInput('configurationMode', mode);
    await vi.waitFor(async () => {
      await f.whenStable();
      expect(f.nativeElement.querySelector(prepareOnly ? 'form' : '.action-record') || f.nativeElement.textContent.includes('No punishment has been applied')).toBeTruthy();
    });
    return f;
  }
  it('prepares a timeout for the sustain dialog and rejects invalid durations', async () => {
    const f = await mount(true), root = f.nativeElement as HTMLElement, prepared = vi.fn(); f.componentInstance.prepared.subscribe(prepared);
    await chooseSelect(root, '#punishment-kind', 'restriction'); await f.whenStable(); input(root, '#punishment-reason', 'Stop sending messages'); input(root, '#punishment-duration', '59');
    button(root, 'Apply punishment').click(); await f.whenStable(); expect(prepared).not.toHaveBeenCalled();
    input(root, '#punishment-duration', '60'); button(root, 'Apply punishment').click(); await f.whenStable();
    const op = prepared.mock.calls.at(-1)![0]; expect(op).toMatchObject({kind: 'apply_punishment', expected_policy_revision: '9007199254740993', expected_head: head, action: {kind: 'restriction', denied: '2', channel: null, duration_seconds: '60'}});
    expect(request.mock.calls.every(([, request]) => request.kind === 'punishments')).toBe(true);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('groups every capability once and preserves selections across categories', async () => {
    const f = await mount(true), root = f.nativeElement as HTMLElement, prepared = vi.fn(); f.componentInstance.prepared.subscribe(prepared);
    await chooseSelect(root, '#punishment-kind', 'restriction'); await f.whenStable();
    const groups = [...root.querySelectorAll('.permission-group')];
    expect(groups.map(group => group.querySelector('legend')!.textContent)).toEqual([...new Set(COMMUNITY_PERMISSIONS.map(permission => permission.group))]);
    expect(groups.flatMap(group => [...group.querySelectorAll('label')].map(label => label.textContent!.trim())).sort()).toEqual(COMMUNITY_PERMISSIONS.map(permission => permission.label).sort());
    const administrator = [...root.querySelectorAll('.permission-grid label')].find(label => label.textContent!.trim() === 'Administrator')!;
    administrator.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click();
    input(root, '#punishment-reason', 'Temporary restriction');
    button(root, 'Apply punishment').click(); await f.whenStable();
    expect(prepared.mock.calls[0][0].action.denied).toBe(((1n << 39n) | 2n).toString());
  });
  it('renders the uploaded channel icon in scope options and the selected scope', async () => {
    const loadMedia = vi.fn(async () => null);
    TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {connected: signal(true), loadMedia}}]});
    access.mockResolvedValue({kind:'scopes', rows:[{id, name:'General', category_id:null}], next_cursor:null});
    vi.mocked(TestBed.inject(SdkMessageBoardClient).channelSettings).mockResolvedValue([
      {channel_id:('channel05_' + id) as never, icon:('attachment05_' + id) as never, icon_still:('attachment05_' + head) as never, calling_enabled:true, nsfw_message:''},
    ]);
    const f = await mount(true), root = f.nativeElement as HTMLElement;
    await chooseSelect(root, '#punishment-kind', 'restriction'); await f.whenStable();
    const options = await openSelect(root, '#punishment-channel');
    const channel = options.find(option => option.getAttribute('data-value') === id)!;
    expect(channel.querySelector('[channelPresentation] media-display')).not.toBeNull();
    expect(channel.querySelector('.channel-title')?.textContent).toBe('General');
    channel.click(); await f.whenStable();
    expect(root.querySelector('#punishment-channel media-display')).not.toBeNull();
    expect(TestBed.inject(SdkMessageBoardClient).channelSettings).toHaveBeenCalledWith(['channel05_' + id]);
    expect(loadMedia).toHaveBeenCalledWith('channel05_' + id, 'attachment05_' + head, false, undefined, false, expect.any(Function), undefined);
  });
  it('retries an authorized reversal using the original reason and operation ID', async () => {
    const row: CasePunishment = {id: head, report_id: id, actor: id, subject: head, action: {kind: 'warning'}, reason: 'Follow the community rules', private_note: '', default: null, starts_ms: '1000', expires_ms: null, state: 'active', head: id, reversal_reason: null};
    request.mockResolvedValueOnce({kind: 'punishments', report_id: id, rows: [row], can_revoke:true, policy_revision: '2', revision: '1'});
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Warning');
    expect(root.textContent).toContain(row.reason);
    expect(root.textContent).toContain('active');
    const button=(text:string)=>Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(node=>node.textContent?.trim()===text)!;
    button('Revoke').click();await f.whenStable();
    const reason=root.querySelector<HTMLTextAreaElement>('#reversal-reason')!;
    reason.value='Restored after review';reason.dispatchEvent(new Event('input'));await f.whenStable();
    button('Confirm revocation').click();await f.whenStable();
    const first=request.mock.calls.at(-1)![1];
    expect(first).toMatchObject({kind:'revoke_punishment',action_id:row.id,expected_head:'1',reason:reason.value});
    button('Retry revocation').click();await f.whenStable();expect(request.mock.calls.at(-1)![1]).toEqual(first);
    request.mockResolvedValue({kind:'punishments',report_id:id,rows:[row],policy_revision:'2',revision:'1'});
    f.componentRef.setInput('report',{...report,can_review:false});await f.whenStable();
    await vi.waitFor(async()=>{await f.whenStable();expect(root.textContent).toContain(row.reason);});expect(button('Revoke')).toBeUndefined();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });
  it('shows a read-only outcome when no punishment was selected', async () => {
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(root.textContent).toContain('No punishment has been applied');
    expect(root.querySelector('form, input, textarea, button')).toBeNull();
  });
  it('prepares the exact saved default version for the sustain dialog', async () => {
    defaults.mockResolvedValue({kind: 'page', definition_kind: 'default', catalog_revision: '2', policy_revision: '3', next_cursor: null, rows: [{id: head, version: '9007199254740993', name: 'Short timeout', description: '', enabled: true, details: {kind: 'default', action: {kind: 'restriction', denied: '6', channel: id, duration_seconds: '120'}, public_reason: 'Take a break', private_guidance: 'Review previous warnings'}}]});
    const f = await mount(true, 'saved'), root = f.nativeElement as HTMLElement, prepared = vi.fn(); f.componentInstance.prepared.subscribe(prepared);
    expect(defaults).toHaveBeenCalled();
    expect(root.textContent).not.toMatch(/Reload options|Load saved defaults|Load channels/);
    await chooseSelect(root, '#punishment-default', head); await f.whenStable();
    expect(root.textContent).toContain('version 9007199254740993'); expect(root.querySelector('#punishment-kind')).toBeNull();
    await chooseSelect(root, '#punishment-default', head); await f.whenStable(); button(root, 'Apply punishment').click(); await f.whenStable();
    const op = prepared.mock.calls.at(-1)![0]; expect(op).toMatchObject({kind: 'apply_punishment', default: {id: head, version: '9007199254740993'}, action: {kind: 'restriction', denied: '6', channel: id, duration_seconds: '120'}, reason: 'Take a break', private_note: 'Review previous warnings'});
    expect(request.mock.calls.every(([, request]) => request.kind === 'punishments')).toBe(true);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('automatically reads all option pages and preserves the draft when a selected default changes', async () => {
    let value: ModerationDefinition = {id: head, version: '1', name: 'Warning default', description: '', enabled: true,
      details: {kind: 'default', action: {kind: 'warning'}, public_reason: 'Default reason', private_guidance: ''}};
    defaults.mockImplementation(async (_community, op) => ({kind: 'page', definition_kind: 'default', catalog_revision: '1', policy_revision: '1',
      rows: op.kind === 'list' && op.cursor ? [value] : [], next_cursor: op.kind === 'list' && op.cursor ? null : 'next'}));
    access.mockImplementation(async (_community: string, op: {cursor: string | null}) => ({kind: 'scopes',
      rows: op.cursor ? [{id, name: 'General'}] : [], next_cursor: op.cursor ? null : 'next'}));
    const f = await mount(true, 'saved'), root = f.nativeElement as HTMLElement;
    expect(defaults).toHaveBeenCalledTimes(2); expect(access).toHaveBeenCalledTimes(2);
    await chooseSelect(root, '#punishment-default', head); await f.whenStable();
    input(root, '#punishment-reason', 'Keep my draft'); await f.whenStable();
    const field = root.querySelector<HTMLTextAreaElement>('#punishment-reason')!;
    field.focus();
    value = {...value, version: '2', name: 'Updated warning'};
    resyncs.next(); await vi.waitFor(async () => {await f.whenStable(); expect(root.textContent).toContain('This saved punishment changed');});
    expect(root.querySelector('#punishment-reason')).toBe(field);
    expect(field.value).toBe('Keep my draft'); expect(field.matches(':disabled')).toBe(false);
    expect(root.textContent).toContain('This saved punishment changed');
    expect(button(root, 'Apply punishment').disabled).toBe(true);
    await chooseSelect(root, '#punishment-default', head); await f.whenStable();
    expect(root.textContent).toContain('Using Updated warning, version 2');
    expect(button(root, 'Apply punishment').disabled).toBe(false);
    input(root, '#punishment-reason', 'Keep my draft'); await f.whenStable();
    f.componentRef.setInput('configurationMode', 'custom'); await f.whenStable();
    expect(root.querySelector('#punishment-default')).toBeNull();
    expect(field.value).toBe('');
    await chooseSelect(root, '#punishment-kind', 'channel_ban'); await f.whenStable();
    await chooseSelect(root, '#punishment-channel', id); await f.whenStable();
    expect(root.querySelector('#punishment-channel')?.textContent).toContain('General');
    expect(root.textContent).not.toMatch(/Load channels|More channels|More defaults|Reload options/);
  });
  it('recovers on events after a failed refresh and pauses reads during an unconfirmed write', async () => {
    const f = await mount(true), root = f.nativeElement as HTMLElement;
    input(root, '#punishment-reason', 'Keep this reason'); await f.whenStable();
    defaults.mockRejectedValueOnce(new Error('Offline'));
    resyncs.next(); await vi.waitFor(async () => {await f.whenStable(); expect(root.textContent).toContain('Waiting for an update');});
    expect(root.textContent).toContain('Waiting for an update');
    const idleReads=defaults.mock.calls.length;vi.useFakeTimers();
    try{await vi.advanceTimersByTimeAsync(300_000);expect(defaults).toHaveBeenCalledTimes(idleReads);}
    finally{vi.useRealTimers();}
    resyncs.next(); await vi.waitFor(async () => {await f.whenStable(); expect(root.textContent).not.toContain('Waiting for an update');});
    expect(root.textContent).not.toContain('Waiting for an update');
    expect(root.querySelector<HTMLTextAreaElement>('#punishment-reason')!.value).toBe('Keep this reason');
    f.componentRef.setInput('accessStale', true); await f.whenStable();
    const reads = defaults.mock.calls.length;
    resyncs.next(); await f.whenStable(); expect(defaults).toHaveBeenCalledTimes(reads);
    f.destroy(); resyncs.next(); expect(defaults).toHaveBeenCalledTimes(reads);
  });
});
