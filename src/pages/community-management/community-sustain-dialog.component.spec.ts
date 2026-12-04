import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunitySustainDialogComponent} from './community-sustain-dialog.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {SdkMessageBoardClient} from '@core/testing/sdk-message-board-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {ReportDetail, ReportOperation, ReportResult} from '@core/interfaces/community-reports-api';

const id = 'a'.repeat(64), head = 'b'.repeat(64);
const report: ReportDetail = {kind: 'detail', case_report_id: id, case_head: head, row: {case_key: id, reporter: id, id, subject: head, offence: {id, version: '1'}, offence_name: 'Harassment', state: 'pending', appeal_status: 'not_appealable', submitted_ms: '1000', head}, reporter: id, information: '', images: [], sources: [], notes: [], decision_reason: null, can_review: true};
describe('Sustain report dialog', () => {
  const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>();
  beforeEach(() => {
    vi.restoreAllMocks(); request.mockReset(); request.mockImplementation(async (_id, op) => {
      if (op.kind === 'punishments') return {kind: 'punishments', report_id: id, rows: [], policy_revision: '7', revision: '0'};
      if (op.kind === 'review') return {kind: 'saved', operation_id: op.operation_id, report_id: id, head: op.operation_id, catalog_revision: '2', exact_replay: false};
      if (op.kind === 'apply_punishment') return {kind: 'action_saved', operation_id: op.operation_id, action_id: op.action_id, head: op.operation_id, revision: '1', exact_replay: false};
      return {kind: 'error', code: 'unavailable'};
    });
    TestBed.configureTestingModule({providers: [
      {provide: SdkMessageBoardClient, useValue: {channelSettings: vi.fn().mockResolvedValue([])}},
      {provide: CommunityManagementContext, useValue: {scope: signal({id: 'alpha'}), resyncs: new Subject<void>()}},
      {provide: CommunityReportsClient, useValue: {request}},
      {provide: CommunityAdminClient, useValue: {access: vi.fn().mockResolvedValue({kind: 'scopes', rows: [], next_cursor: null})}},
      {provide: CommunityModerationClient, useValue: {request: vi.fn().mockResolvedValue({kind: 'page', rows: [], next_cursor: null})}},
    ]});
  });
  const root = () => document.querySelector('hlm-dialog-content')!;
  const button = (label: string) => [...root().querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)!;
  async function mount() {
    const f = TestBed.createComponent(CommunitySustainDialogComponent); f.componentRef.setInput('report', report); await f.whenStable();
    return f;
  }
  async function addPunishment(f: Awaited<ReturnType<typeof mount>>) {
    root().querySelectorAll<HTMLInputElement>('input[type=radio]')[2].click(); await f.whenStable();
    button('Continue').click(); await punishmentReady(f);
    const field = root().querySelector<HTMLTextAreaElement>('#punishment-reason')!;
    field.value = 'Please follow the community rules'; field.dispatchEvent(new Event('input', {bubbles: true})); await f.whenStable();
    button('Review decision').click(); await f.whenStable();
    expect(writes()).toEqual([]);
  }
  async function punishmentReady(f: Awaited<ReturnType<typeof mount>>) {
    await vi.waitFor(async () => {await f.whenStable(); expect(root().querySelector('#punishment-reason')).not.toBeNull();});
  }
  const writes = () => request.mock.calls.map(([, op]) => op).filter(op => op.kind !== 'punishments');

  it.each(['self', 'owner'] as const)('explains the %s restriction before sustaining and never offers a punishment', async reason => {
    const f = await mount();
    f.componentRef.setInput('report', {...report, punishment_block_reason: reason}); await f.whenStable();
    expect(root().querySelectorAll('input[type=radio]')).toHaveLength(1);
    expect(root().textContent).toContain(reason === 'self' ? 'You cannot apply punishments to yourself.' : 'You cannot apply punishments to the community owner.');
    button('Continue').click(); await f.whenStable();
    button('Confirm sustain').click(); await f.whenStable();
    expect(writes().map(op => op.kind)).toEqual(['review']);
  });
  it('makes punishment optional and does not save when cancelled', async () => {
    const f = await mount(), cancelled = vi.fn(); f.componentInstance.cancelled.subscribe(cancelled);
    expect(root().querySelector('#punishment-reason')).toBeNull(); expect(writes()).toEqual([]);
    expect((await axe.run(root(), {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    button('Cancel').click(); expect(cancelled).toHaveBeenCalledOnce(); expect(writes()).toEqual([]);
  });
  it('sustains without creating a punishment when none is selected', async () => {
    const f = await mount(), finished = vi.fn(); f.componentInstance.finished.subscribe(finished);
    button('Continue').click(); await f.whenStable();
    expect(writes()).toEqual([]);
    button('Confirm sustain').click(); await f.whenStable();
    expect(writes()).toHaveLength(1); expect(writes()[0]).toMatchObject({kind: 'review', expected_head: head, action: {kind: 'resolve', sustained: true, reason: ''}});
    expect(finished).toHaveBeenCalledOnce();
  });
  it('validates the shared form before sustaining and binds the punishment to the saved decision', async () => {
    const f = await mount(), finished = vi.fn(); f.componentInstance.finished.subscribe(finished);
    root().querySelectorAll<HTMLInputElement>('input[type=radio]')[2].click(); await f.whenStable();
    button('Continue').click(); await punishmentReady(f);
    const submit = button('Review decision');
    expect(submit.closest('hlm-dialog-footer')).not.toBeNull();
    expect(submit.form).toBe(root().querySelector('form'));
    button('Review decision').click(); await f.whenStable(); expect(writes()).toEqual([]);
    const field = root().querySelector<HTMLTextAreaElement>('#punishment-reason')!;
    field.value = 'Please follow the community rules'; field.dispatchEvent(new Event('input', {bubbles: true}));
    button('Review decision').click(); await f.whenStable();
    expect(writes()).toEqual([]);
    expect(root().textContent).toContain('Please follow the community rules');
    button('Back').click(); await f.whenStable();
    expect(root().querySelector<HTMLTextAreaElement>('#punishment-reason')!.value).toBe('Please follow the community rules');
    button('Review decision').click(); await f.whenStable();
    button('Sustain and apply punishment').click(); await f.whenStable();
    const [decision, punishment] = writes();
    expect(punishment).toMatchObject({kind: 'apply_punishment', report_id: id, expected_head: 'operation_id' in decision ? decision.operation_id : '', expected_policy_revision: '7', action: {kind: 'warning'}});
    expect(finished).toHaveBeenCalledOnce();
  });
  it('retries an uncertain decision before applying the punishment', async () => {
    const f = await mount(); await addPunishment(f);
    request.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    button('Sustain and apply punishment').click(); await f.whenStable();
    const decision = writes()[0]; expect(writes()).toHaveLength(1); expect(button('Cancel').disabled).toBe(true);
    button('Retry action').click(); await f.whenStable();
    expect(writes()[1]).toEqual(decision); expect(writes()[2].kind).toBe('apply_punishment');
  });
  it('retries only the exact punishment after the decision has succeeded', async () => {
    const f = await mount(); await addPunishment(f);
    const normal = request.getMockImplementation()!;
    let first = true;
    request.mockImplementation(async (community, op) => {
      if (op.kind === 'apply_punishment' && first) {first = false; return {kind: 'error', code: 'commit_ambiguous'};}
      return normal(community, op);
    });
    button('Sustain and apply punishment').click(); await f.whenStable();
    expect(root().textContent).toContain('The report is sustained.');
    expect(button('Finish without punishment').disabled).toBe(true);
    button('Retry action').click(); await f.whenStable();
    expect(writes()).toHaveLength(3); expect(writes()[2]).toEqual(writes()[1]);
  });
  it('can finish a sustained report after a definitive punishment failure', async () => {
    const f = await mount(); await addPunishment(f);
    const normal = request.getMockImplementation()!, finished = vi.fn(); f.componentInstance.finished.subscribe(finished);
    request.mockImplementation(async (community, op) => op.kind === 'apply_punishment' ? {kind: 'error', code: 'unauthorized'} : normal(community, op));
    button('Sustain and apply punishment').click(); await f.whenStable();
    expect(finished).not.toHaveBeenCalled(); expect(root().querySelector<HTMLTextAreaElement>('#punishment-reason')!.value).toBe('Please follow the community rules');
    button('Finish without punishment').click(); expect(finished).toHaveBeenCalledOnce();
  });
});
