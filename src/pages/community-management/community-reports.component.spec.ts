import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {managementUserDisplayProviders} from './management-controls.testing';
import {chooseSelect} from './management-controls.testing';
import {signal} from '@angular/core';
import {formatDate} from '@angular/common';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, convertToParamMap, provideRouter} from '@angular/router';
import {BehaviorSubject, Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityReportsComponent} from './community-reports.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {ReportDetail, ReportOperation, ReportResult, ReportRow} from '@core/interfaces/community-reports-api';

const id = 'a'.repeat(64), head = 'pid_' + 'b'.repeat(51) + 'a';
const detail: ReportDetail = {kind: 'detail', case_report_id: id, case_head: head, row: {case_key: id, reporter: id, id, subject: head, offence: {id, version: '1'}, offence_name: 'Harassment', submitted_ms: '1000', state: 'pending', appeal_status: 'not_appealable', head}, reporter: id, information: 'Please review', images: [], sources: [{target: {kind: 'post', id, expected_revision: '1'}, channel: id, subject: head, revision: '1', text: '<script>private source</script>'}], notes: [], decision_reason: null, can_review: true};
const cases = (rows: ReportRow[] = [detail.row], cursor: string | null = null, revision = '1'): ReportResult => ({kind: 'cases', rows, next_cursor: cursor, catalog_revision: revision});
const sampleRows = (count: number): ReportRow[] => Array.from({length: count}, (_, i) => ({
  ...detail.row, case_key: (i + 1).toString(16).padStart(64, '0'), id: (i + 1).toString(16).padStart(10, '0').padEnd(64, '0'), submitted_ms: String(1000 + i),
  state: (['pending', 'sustained', 'dismissed'] as const)[i % 3],
}));

describe('Community report workspace', () => {
  const scope = signal<object | null>({id: 'alpha'});
  const client = {request: vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>()};
  const resyncs = new Subject<void>();
  const nativeChanges = new Subject<void>();
  const parameters = new BehaviorSubject(convertToParamMap({}));
  beforeEach(() => {
    vi.restoreAllMocks();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    client.request.mockReset(); scope.set({id: 'alpha'}); parameters.next(convertToParamMap({}));
    client.request.mockImplementation(async (_id, op) => op.kind === 'list' ? cases() : op.kind === 'detail' ? structuredClone(detail) : {kind: 'error', code: 'unavailable'});
    TestBed.configureTestingModule({providers: [{provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: nativeChanges}, ...managementUserDisplayProviders, provideRouter([]), {provide: ActivatedRoute, useValue: {queryParamMap: parameters, snapshot: {queryParamMap: parameters.value}}}, {provide: CommunityManagementContext, useValue: {scope, resyncs}}, {provide: CommunityModerationClient, useValue: {request: async () => ({kind: 'page', rows: [{id: 'e'.repeat(64), name: 'Configured unused type'}], next_cursor: null, catalog_revision: '1'})}}, {provide: CommunityReportsClient, useValue: client}]});
  });
  const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
  const input = (root: ParentNode, selector: string, value: string) => {
    const field = root.querySelector<HTMLInputElement>(selector)!; field.value = value; field.dispatchEvent(new Event('input', {bubbles: true}));
  };
  const listCalls = () => client.request.mock.calls.filter(([, op]) => op.kind === 'list');
  const detailCalls = () => client.request.mock.calls.filter(([, op]) => op.kind === 'detail');
  const dialog = () => document.querySelector<HTMLElement>('hlm-dialog-content')!;
  async function mount() {
    const f = TestBed.createComponent(CommunityReportsComponent); await f.whenStable();
    return f;
  }

  it('shows only the title and standard searchable, sortable reports table on the main page', async () => {
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(client.request).toHaveBeenCalledWith('alpha', {kind: 'list', state: null, mine: false, subject: null, cursor: null, limit: 50});
    expect(root.querySelector('table[hlmTable]')).not.toBeNull();
    expect(root.querySelector('input[type="search"]')).not.toBeNull();
    expect(root.querySelector('button[aria-label="Sort Status ascending"]')).not.toBeNull();
    expect([...root.querySelectorAll('thead th')].map(cell => cell.textContent?.trim())).toEqual(['Status', 'Appeal status', 'Submitted', 'Offence', 'Subject']);
    expect(root.querySelector('tbody')?.textContent).not.toContain(id.slice(0, 10));
    expect(root.querySelector('tbody')?.textContent).not.toContain('Unassigned');
    expect(root.querySelector('.case-row')?.getAttribute('aria-label')).toBe('View report: Harassment');
    for (const trigger of root.querySelectorAll('thead button[aria-haspopup="dialog"]')) {
      expect(trigger.hasAttribute('aria-controls')).toBe(false);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    }
    expect(root.querySelector('.toolbar')).toBeNull();
    expect(root.querySelector('#reports-heading')!.textContent!.trim()).toBe('Reports');
    expect(root.querySelector('header a')).toBeNull();
    expect(root.querySelector('details')).toBeNull();
    expect(root.querySelector('tbody user-display pm-user-display')).not.toBeNull();
    expect(root.querySelector('tbody')?.textContent).not.toContain(head.slice(0, 12));
    expect(dialog()).toBeNull();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });

  it('loads every native page including empty pages, then sorts, filters and paginates the complete set', async () => {
    const rows = sampleRows(60);
    client.request.mockImplementation(async (_id, op) => op.kind !== 'list' ? structuredClone(detail) :
      op.cursor === null ? cases(rows.slice(0, 50), 'page_v05-1') :
      op.cursor === 'page_v05-1' ? cases([], 'page_v05-2') : cases(rows.slice(50)));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelectorAll('.case-row')).toHaveLength(25);});
    expect(listCalls()).toHaveLength(3); expect(detailCalls()).toHaveLength(0);
    expect(root.querySelectorAll('.case-row')).toHaveLength(25);
    expect(root.querySelector('.case-row')!.getAttribute('data-report-id')).toBe(rows[59].id);
    expect(root.querySelector('#reports-heading')!.textContent).toBe('Reports');
    button(root, 'Next page').click(); await f.whenStable();
    expect(root.querySelector('nav')!.textContent).toMatch(/26\u2013\d+ of \d+/);
    expect(root.querySelector('.case-row')!.getAttribute('data-report-id')).toBe(rows[34].id);
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Submitted ascending"]')!.click(); await f.whenStable();
    expect(root.querySelector('nav')!.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);
    expect(root.querySelector('.case-row')!.getAttribute('data-report-id')).toBe(rows[0].id);
    input(root, '#report-search', rows[59].id); await f.whenStable();
    expect(root.querySelectorAll('.case-row')).toHaveLength(1);
    expect(root.querySelector('.case-row')!.getAttribute('data-report-id')).toBe(rows[59].id);
    input(root, '#report-search', ''); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Status"]')!.click(); await f.whenStable();
    await chooseSelect(document.body, '#report-state', 'sustained'); await f.whenStable();
    expect(root.querySelectorAll('.case-row')).toHaveLength(20);
    expect([...root.querySelectorAll('tbody td:nth-child(1) .list-status')].every(cell => cell.textContent?.trim() === 'Sustained')).toBe(true);
    expect(listCalls()).toHaveLength(3);
  });

  it('groups content across pages and offences and retains the final outcome', async () => {
    const duplicate = {...detail.row, id: 'c'.repeat(64), offence_name: 'Spam', state: 'sustained' as const, appeal_status: 'not_appealed' as const};
    const third = {...duplicate, id: 'd'.repeat(64), reporter: head};
    const other = {...detail.row, case_key: 'e'.repeat(64), id: 'e'.repeat(64)};
    client.request.mockImplementation(async (_id, op) => op.kind === 'list'
      ? op.cursor ? cases([duplicate, third, other]) : cases([detail.row], 'page_v05-1')
      : structuredClone(detail));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelectorAll('.case-row')).toHaveLength(2);});
    expect(root.querySelector('.pagination-range')?.textContent).toMatch(/of 2$/);
    expect(root.textContent).toContain('Harassment, Spam');
    input(root, '#report-search', third.id); await f.whenStable();
    expect(root.querySelectorAll('.case-row')).toHaveLength(1);
    expect(root.querySelector('tbody .list-status')?.textContent).toBe('Sustained');
  });

  it('filters subject and offence using the column popovers', async () => {
    const other = {...detail.row, case_key: 'c'.repeat(64), id: 'c'.repeat(64), subject: 'd'.repeat(64), offence: {id: 'f'.repeat(64), version: '2'}, offence_name: 'Spam'};
    client.request.mockResolvedValue(cases([detail.row, other]));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    for (const [label, selector, value] of [['Subject', '#report-subject', other.subject], ['Offence', '#report-type-search', 'spam']]) {
      root.querySelector<HTMLButtonElement>('[aria-label="Filter ' + label + '"]')!.click(); await f.whenStable();
      input(document.body, selector, value); await f.whenStable();
      if (label === 'Offence') {
        [...document.querySelectorAll<HTMLLabelElement>('.report-type-options label')].find(label => label.textContent?.trim() === 'Spam')!.querySelector<HTMLInputElement>('input')!.click(); await f.whenStable();
      }
      expect(root.querySelectorAll('.case-row')).toHaveLength(1);
      expect(root.querySelector('.case-row')!.getAttribute('data-report-id')).toBe(other.id);
      input(document.body, selector, ''); await f.whenStable();
      if (label === 'Offence') {
        expect(document.body.textContent).toContain('Configured unused type');
        [...document.querySelectorAll<HTMLLabelElement>('.report-type-options label')].find(label => label.textContent?.trim() === 'All report types')!.querySelector<HTMLInputElement>('input')!.click(); await f.whenStable();
        expect(root.querySelectorAll('.case-row')).toHaveLength(2);
      }
      root.querySelector<HTMLButtonElement>('[aria-label="Filter ' + label + '"]')!.click(); await f.whenStable();
    }
  });

  it('shows compact dates and offence names and searches and sorts by those names', async () => {
    const row = {...detail.row, submitted_ms: String(new Date(2026, 8, 17, 15, 33, 48).getTime())};
    const other = {...row, case_key: 'c'.repeat(64), id: 'c'.repeat(64), offence_name: 'Abuse', offence: {id: 'f'.repeat(64), version: '2'}};
    client.request.mockResolvedValue(cases([row, other]));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    const cells = root.querySelectorAll('tbody tr:first-child td');
    expect(cells[2].textContent?.trim().replace(/\s/g, ' ')).toBe('9/17/26, 3:33 PM');
    expect(cells[2].querySelector('span')?.title).toBe(formatDate(row.submitted_ms, 'medium', 'en-US'));
    expect(cells[3].querySelector('a')?.textContent?.trim()).toBe('Harassment');
    expect(root.querySelector('tbody')?.textContent).not.toContain(row.offence.id);
    expect(root.querySelector('tbody')?.textContent).not.toContain('Version');
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Offence ascending"]')!.click(); await f.whenStable();
    expect(root.querySelector('.case-row')?.getAttribute('data-report-id')).toBe(other.id);
    input(root, '#report-search', 'harass'); await f.whenStable();
    expect(root.querySelectorAll('.case-row')).toHaveLength(1);
    expect(root.querySelector('tbody')?.textContent).toContain('Harassment');
  });

  it('refreshes new and changed reports without resetting search, sorting or the current page', async () => {
    let rows = sampleRows(60);
    client.request.mockImplementation(async (_id, op) => op.kind === 'list' ? cases(op.cursor ? rows.slice(50) : rows.slice(0, 50), op.cursor || rows.length <= 50 ? null : 'page_v05-1') : structuredClone(detail));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    input(root, '#report-search', head); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Submitted ascending"]')!.click(); await f.whenStable();
    button(root, 'Next page').click(); await f.whenStable();
    rows = [...rows.map((row, i) => i === 25 ? {...row, state: 'dismissed' as const, head: 'c'.repeat(64)} : row), {...detail.row, case_key: 'f'.repeat(64), id: 'f'.repeat(64), submitted_ms: '2000'}];
    resyncs.next(); await f.whenStable();
    expect(root.querySelector('#reports-heading')!.textContent).toBe('Reports');
    expect(root.querySelector('nav')!.textContent).toMatch(/26\u2013\d+ of \d+/);
    expect(root.querySelector<HTMLInputElement>('#report-search')!.value).toBe(head);
    expect(root.querySelector('th[aria-sort="ascending"]')!.textContent).toContain('Submitted');
    expect(root.querySelector('tbody .list-status')!.textContent).toBe('Dismissed');
  });

  it('shows appeal status, filters and sorts it, and updates it live after a decision', async () => {
    let rows: ReportRow[] = [
      {...detail.row, appeal_status: 'not_appealable'},
      {...detail.row, case_key: 'c'.repeat(64), id: 'c'.repeat(64), state: 'pending', appeal_status: 'not_appealable'},
      {...detail.row, case_key: 'd'.repeat(64), id: 'd'.repeat(64), state: 'dismissed', appeal_status: 'not_appealable'},
      {...detail.row, case_key: 'e'.repeat(64), id: 'e'.repeat(64), state: 'sustained', appeal_status: 'not_appealed'},
      {...detail.row, case_key: 'f'.repeat(64), id: 'f'.repeat(64), state: 'sustained', appeal_status: 'pending'},
    ];
    client.request.mockImplementation(async () => cases(rows));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    const statuses = () => [...root.querySelectorAll('tbody td:nth-child(2)')].map(cell => cell.textContent?.trim());
    expect(statuses()).toEqual(['Not appealable', 'Not appealable', 'Not appealable', 'Not appealed', 'Appeal pending']);
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Appeal status ascending"]')!.click(); await f.whenStable();
    expect(statuses()[0]).toBe('Appeal pending');
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Appeal status"]')!.click(); await f.whenStable();
    const appealTrigger = root.querySelector<HTMLButtonElement>('[aria-label="Filter Appeal status"]')!;
    expect(document.getElementById(appealTrigger.getAttribute('aria-controls')!)).not.toBeNull();
    await chooseSelect(document.body, '#report-appeal', 'pending'); await f.whenStable();
    expect(root.querySelectorAll('.case-row')).toHaveLength(1);
    await chooseSelect(document.body, '#report-appeal', ''); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Appeal status"]')!.click(); await f.whenStable();
    input(root, '#report-search', 'overturned'); await f.whenStable();
    expect(root.querySelectorAll('.case-row')).toHaveLength(0);
    rows = rows.map(row => row.appeal_status === 'pending' ? {...row, appeal_status: 'overturned'} : row);
    resyncs.next(); await f.whenStable();
    expect(statuses()).toEqual(['Overturned']);
    expect(root.querySelector<HTMLInputElement>('#report-search')?.value).toBe('overturned');
    expect(root.querySelector('th[aria-sort="ascending"]')?.textContent).toContain('Appeal status');
  });

  it('checks for updates while visible, resumes on visibility and stops on destruction', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const f = await mount();
    client.request.mockResolvedValue(cases([{...detail.row, state: 'dismissed'}]));
    nativeChanges.next(); await f.whenStable();
    expect(f.nativeElement.querySelector('tbody .list-status').textContent).toBe('Dismissed');
    const calls = listCalls().length;
    visibility.mockReturnValue('hidden'); nativeChanges.next(); await f.whenStable();
    expect(listCalls()).toHaveLength(calls);
    visibility.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); await f.whenStable();
    expect(listCalls()).toHaveLength(calls + 1);
    f.destroy();
    nativeChanges.next();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listCalls()).toHaveLength(calls + 1);
  });

  it('coalesces live updates during a read and never displays a superseded page', async () => {
    let finish!: (value: ReportResult) => void;
    client.request.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const f = await mount();
    resyncs.next(); resyncs.next();
    expect(listCalls()).toHaveLength(1);
    client.request.mockResolvedValueOnce(cases([{...detail.row, case_key: 'd'.repeat(64), id: 'd'.repeat(64)}]));
    finish(cases([{...detail.row, case_key: 'c'.repeat(64), id: 'c'.repeat(64)}])); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(f.nativeElement.querySelector('.case-row')?.getAttribute('data-report-id')).toBe('d'.repeat(64));});
    expect(listCalls()).toHaveLength(2);
    expect(f.nativeElement.querySelector('.case-row')?.getAttribute('data-report-id')).toBe('d'.repeat(64));
    expect([...f.nativeElement.querySelectorAll('.case-row')].map(row => row.getAttribute('data-report-id'))).not.toContain('c'.repeat(64));
  });

  it('restarts a conflicted cursor without publishing a partial result set', async () => {
    client.request.mockResolvedValueOnce(cases([detail.row], 'page_v05-1'))
      .mockResolvedValueOnce({kind: 'error', code: 'conflict'})
      .mockResolvedValueOnce(cases([{...detail.row, case_key: 'c'.repeat(64), id: 'c'.repeat(64)}], null, '2'));
    const f = await mount();
    await vi.waitFor(async () => {await f.whenStable(); expect(f.nativeElement.querySelectorAll('.case-row')).toHaveLength(1);});
    expect(listCalls().map(([, op]) => op.kind === 'list' ? op.cursor : null)).toEqual([null, 'page_v05-1', null]);
    expect(f.nativeElement.querySelectorAll('.case-row')).toHaveLength(1);
    expect(f.nativeElement.querySelector('.case-row')?.getAttribute('data-report-id')).toBe('c'.repeat(64));
    expect([...f.nativeElement.querySelectorAll('.case-row')].map(row => row.getAttribute('data-report-id'))).not.toContain('a'.repeat(64));
  });

  it('shows load errors instead of an empty success and retries on the next update', async () => {
    client.request.mockResolvedValueOnce({kind: 'error', code: 'unavailable'});
    const f = await mount();
    expect(f.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    expect(f.nativeElement.textContent).not.toContain('No reports submitted yet.');
    resyncs.next(); await f.whenStable();
    expect(f.nativeElement.querySelector('[role="alert"]')).toBeNull();
    expect(f.nativeElement.querySelectorAll('.case-row')).toHaveLength(1);
  });

  it('rejects invalid history links, prefilters member history and clears data on lock', async () => {
    parameters.next(convertToParamMap({subject: 'bad'}));
    const f = await mount();
    expect(client.request).not.toHaveBeenCalled(); expect(f.nativeElement.textContent).toContain('link is invalid');
    parameters.next(convertToParamMap({subject: head})); await f.whenStable();
    expect(f.nativeElement.querySelectorAll('.case-row')).toHaveLength(1);
    parameters.next(convertToParamMap({subject: 'pid_' + 'c'.repeat(51) + 'a'})); await f.whenStable();
    expect(f.nativeElement.querySelectorAll('.case-row')).toHaveLength(0);
    expect(f.nativeElement.textContent).toContain('No reports match these filters.');
    scope.set(null); await f.whenStable();
    expect(f.nativeElement.querySelectorAll('.case-row')).toHaveLength(0);
    expect(dialog()).toBeNull();
  });

  it('discards delayed responses after a community switch', async () => {
    let finish!: (value: ReportResult) => void;
    client.request.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const f = await mount();
    scope.set({id: 'beta'}); await f.whenStable();
    finish(cases([{...detail.row, case_key: 'c'.repeat(64), id: 'c'.repeat(64)}])); await f.whenStable();
    expect([...f.nativeElement.querySelectorAll('.case-row')].map(row => row.getAttribute('data-report-id'))).not.toContain('c'.repeat(64));
    expect(client.request).toHaveBeenLastCalledWith('beta', expect.objectContaining({kind: 'list'}));
  });

});
