import {managementUserDisplayProviders} from './management-controls.testing';
import {chooseSelect} from './management-controls.testing';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, convertToParamMap, provideRouter} from '@angular/router';
import {BehaviorSubject, Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityPunishmentsComponent} from './community-punishments.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CasePunishment, PunishmentPage, ReportOperation, ReportResult} from '@core/interfaces/community-reports-api';

const punishment: CasePunishment = {id: 'a'.repeat(64), report_id: 'b'.repeat(64), actor: 'c'.repeat(64), subject: 'pid_'+'d'.repeat(51)+'a',
  action: {kind: 'warning'}, reason: 'Be respectful', private_note: 'Private context', default: null, starts_ms: '1003', expires_ms: null, state: 'active', head: 'e'.repeat(64), reversal_reason: null};
const page = (rows: CasePunishment[] = [punishment], cursor: string | null = null, revision = '3'): PunishmentPage => ({kind: 'punishment_page', revision, next_cursor: cursor, rows});
const sampleRows = (count: number): CasePunishment[] => Array.from({length: count}, (_, i) => ({
  ...punishment, id: (i + 1).toString(16).padStart(64, '0'), starts_ms: String(1000 + i), reason: 'Reason ' + String(i).padStart(2, '0'),
  state: (['active', 'revoked', 'expired', 'pending'] as const)[i % 4],
}));

describe('Community punishment directory', () => {
  const scope = signal<object | null>({id: 'alpha'}), resyncs = new Subject<void>();
  const parameters = new BehaviorSubject(convertToParamMap({}));
  const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>();
  beforeEach(() => {
    vi.restoreAllMocks();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    scope.set({id: 'alpha'}); parameters.next(convertToParamMap({})); request.mockReset(); request.mockResolvedValue(page());
    TestBed.configureTestingModule({providers: [...managementUserDisplayProviders, provideRouter([]),
      {provide: ActivatedRoute, useValue: {queryParamMap: parameters, snapshot: {queryParamMap: parameters.value}}},
      {provide: CommunityManagementContext, useValue: {scope, resyncs, capabilities: signal(null)}}, {provide: CommunityReportsClient, useValue: {request}}]});
  });
  const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
  const input = (root: ParentNode, selector: string, value: string) => {
    const field = root.querySelector<HTMLInputElement>(selector)!; field.value = value; field.dispatchEvent(new Event('input', {bubbles: true}));
  };
  async function mount() {const f = TestBed.createComponent(CommunityPunishmentsComponent); await f.whenStable(); return f;}
  function history(rows: () => CasePunishment[]) {
    request.mockImplementation(async (_id, op) => {
      if (op.kind !== 'punishment_page') return {kind: 'error', code: 'invalid_input'};
      const offset = op.cursor ? Number(op.cursor.slice('page_v05-'.length)) : 0, values = rows();
      return page(values.slice(offset, offset + 25), offset + 25 < values.length ? 'page_v05-' + (offset + 25) : null);
    });
  }
  it('renders only the heading and shared table with member/case links and no private notes', async () => {
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(root.querySelector('table[hlmTable]')).not.toBeNull();
    expect(root.querySelector('#punishments-heading')?.textContent).toBe('Punishments');
    expect(root.querySelector('header a')).toBeNull(); expect(root.querySelector('form')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('alpha', {kind: 'punishment_page', state: null, subject: null, cursor: null, limit: 25});
    expect(root.textContent).toContain('Be respectful'); expect(root.textContent).not.toContain('Private context');
    const reportLink = root.querySelector<HTMLAnchorElement>('a[aria-label^="Open report"]')!;
    expect(reportLink.getAttribute('href')).toBe('/a/c/alpha/community-management/reports/' + punishment.report_id);
    expect(reportLink.textContent?.trim()).toBe(punishment.report_id!.slice(0, 12) + '...');
    expect(reportLink.title).toBe(punishment.report_id);
    expect(root.querySelector('a[aria-label^="View member"]')?.getAttribute('href')).toContain('member=' + punishment.subject);
    expect(root.querySelector('a[aria-label="View member"] user-display pm-user-display')).not.toBeNull();
    expect(root.textContent).not.toContain(punishment.subject.slice(0, 12));
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('loads all native pages including empty ones, then sorts, searches and paginates the whole history', async () => {
    const rows = sampleRows(30);
    request.mockImplementation(async (_id, op) => op.kind !== 'punishment_page' ? {kind: 'error', code: 'invalid_input'} :
      op.cursor === null ? page(rows.slice(0, 25), 'page_v05-1') :
      op.cursor === 'page_v05-1' ? page([], 'page_v05-2') : page(rows.slice(25)));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('#punishments-heading')?.textContent).toBe('Punishments');});
    expect(root.querySelectorAll('tbody tr')).toHaveLength(25);
    expect(root.querySelector('tbody tr')?.textContent).toContain('Reason 29');
    button(root, 'Next page').click(); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(5); expect(root.querySelector('nav')?.textContent).toMatch(/26\u2013\d+ of \d+/);
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Started ascending"]')!.click(); await f.whenStable();
    expect(root.querySelector('tbody tr')?.textContent).toContain('Reason 00'); expect(root.querySelector('nav')?.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);
    input(root, '#punishment-search', 'Reason 29'); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1); expect(root.querySelector('tbody tr')?.textContent).toContain('Reason 29');
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('filters status, action and member from column popovers', async () => {
    request.mockResolvedValue(page([punishment, {...punishment, id: 'pid_'+'f'.repeat(51)+'a', subject: '1'.repeat(64), state: 'expired', action: {kind: 'channel_ban', channel: '2'.repeat(64), duration_seconds: '60'}}]));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Status"]')!.click(); await f.whenStable();
    await chooseSelect(document.body, '#punishment-state', 'expired'); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1); expect(root.querySelector('tbody .list-status')?.textContent).toBe('Expired');
    await chooseSelect(document.body, '#punishment-state', ''); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Status"]')!.click(); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Action"]')!.click(); await f.whenStable();
    await chooseSelect(document.body, '#punishment-action', 'channel_ban'); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1); expect(root.querySelector('tbody')?.textContent).toContain('Channel ban');
    await chooseSelect(document.body, '#punishment-action', ''); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Action"]')!.click(); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Member"]')!.click(); await f.whenStable();
    input(document.body, '#punishment-subject', punishment.subject); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1); expect(root.querySelector('tbody')?.textContent).toContain('Warning');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('receives new and revoked punishments without resetting search, sort or page', async () => {
    let rows = sampleRows(30); history(() => rows);
    const f = await mount(), root = f.nativeElement as HTMLElement;
    input(root, '#punishment-search', 'Reason'); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Started ascending"]')!.click(); await f.whenStable();
    button(root, 'Next page').click(); await f.whenStable();
    rows = [...rows.map((row, i) => i === 25 ? {...row, state: 'revoked' as const, reason: 'Reason revoked live'} : row),
      {...punishment, id: 'pid_'+'f'.repeat(51)+'a', starts_ms: '2000', reason: 'Reason new live'}];
    resyncs.next(); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('#punishments-heading')?.textContent).toBe('Punishments');});
    expect(root.querySelector('nav')?.textContent).toMatch(/26\u2013\d+ of \d+/);
    expect(root.querySelector<HTMLInputElement>('#punishment-search')?.value).toBe('Reason');
    expect(root.querySelector('th[aria-sort="ascending"]')?.textContent).toContain('Started');
    expect(root.querySelector('tbody')?.textContent).toContain('Reason revoked live');
    expect(root.querySelector('tbody')?.textContent).toContain('Reason new live');
  });
  it('expires rows locally without requests and resumes reads on visibility', async () => {
    const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
    const now=Date.now();
    request.mockResolvedValue(page([{...punishment,expires_ms:String(now+10_000)}]));
    const f=await mount(),root=f.nativeElement as HTMLElement;
    expect(root.querySelector('tbody .list-status')?.textContent).toBe('Active');
    // Remount the snapshot clock under controlled time so its actual expiry timer is tested.
    f.destroy();vi.useFakeTimers();vi.setSystemTime(now);
    let timed:Awaited<ReturnType<typeof mount>>|undefined;
    try{
      timed=TestBed.createComponent(CommunityPunishmentsComponent);timed.detectChanges();
      await vi.advanceTimersByTimeAsync(0);timed.detectChanges();
      const reads=request.mock.calls.length;
      await vi.advanceTimersByTimeAsync(300_000);timed.detectChanges();
      expect(timed.nativeElement.querySelector('tbody .list-status')?.textContent).toBe('Expired');
      expect(request).toHaveBeenCalledTimes(reads);
      request.mockResolvedValue(page([{...punishment,state:'revoked'}]));resyncs.next();
      await vi.advanceTimersByTimeAsync(0);timed.detectChanges();
      expect(timed.nativeElement.querySelector('tbody .list-status')?.textContent).toBe('Revoked');
      visibility.mockReturnValue('hidden');const before=request.mock.calls.length;resyncs.next();
      await vi.advanceTimersByTimeAsync(0);expect(request).toHaveBeenCalledTimes(before);
      visibility.mockReturnValue('visible');document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);expect(request).toHaveBeenCalledTimes(before+1);
      timed.destroy();document.dispatchEvent(new Event('visibilitychange'));expect(request).toHaveBeenCalledTimes(before+1);
    }finally{timed?.destroy();vi.useRealTimers();}
  });
  it('coalesces resyncs, rejects superseded reads and clears rows when access is lost', async () => {
    const f = await mount(), root = f.nativeElement as HTMLElement;
    let resolve!: (value: ReportResult) => void;
    request.mockImplementationOnce(() => new Promise(done => resolve = done));
    resyncs.next(); resyncs.next(); resyncs.next();
    expect(request).toHaveBeenCalledTimes(2);
    request.mockResolvedValueOnce({kind: 'error', code: 'unauthorized'});
    resolve(page([{...punishment, reason: 'Superseded reason'}])); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(root.textContent).toContain('current access');});
    expect(request).toHaveBeenCalledTimes(3);
    expect(root.textContent).not.toContain('Superseded reason'); expect(root.querySelector('tbody')?.textContent?.trim()).toBe('');
    request.mockImplementationOnce(() => new Promise(done => resolve = done));
    resyncs.next(); scope.set(null); await f.whenStable(); resolve(page()); await f.whenStable();
    expect(root.querySelector('tbody')?.textContent?.trim()).toBe('');
  });
  it.each(['conflict', 'revision'])('restarts inconsistent native pagination (%s) without showing partial results', async failure => {
    request.mockResolvedValueOnce(page([punishment], 'page_v05-1'))
      .mockResolvedValueOnce(failure === 'conflict' ? {kind: 'error', code: 'conflict'} : page([], null, '4'))
      .mockResolvedValueOnce(page([{...punishment, reason: 'Latest reason'}], null, '4'));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('tbody')?.textContent).toContain('Latest reason');});
    expect(request.mock.calls.map(([, op]) => op.kind === 'punishment_page' ? op.cursor : null)).toEqual([null, 'page_v05-1', null]);
    expect(root.textContent).not.toContain('Be respectful');
  });
  it('shows failures, bounds repeated cursors and recovers on the next update', async () => {
    request.mockResolvedValue(page([punishment], 'page_v05-1'));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('[role="alert"]')).not.toBeNull();});
    expect(request).toHaveBeenCalledTimes(2); expect(root.textContent).not.toContain('No punishments applied yet.');
    request.mockResolvedValueOnce({kind: 'error', code: 'unavailable'});
    resyncs.next(); await f.whenStable(); expect(root.querySelector('[role="alert"]')).not.toBeNull();
    request.mockResolvedValue(page()); resyncs.next(); await f.whenStable();
    expect(root.querySelector('[role="alert"]')).toBeNull(); expect(root.textContent).toContain('Be respectful');
  });
  it('validates member links, prefilters history and discards delayed results after navigation', async () => {
    parameters.next(convertToParamMap({subject: 'invalid'}));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(request).not.toHaveBeenCalled(); expect(root.textContent).toContain('link is invalid');
    parameters.next(convertToParamMap({subject: punishment.subject})); await f.whenStable();
    expect(root.querySelector('tbody')?.textContent).toContain('Be respectful');
    let resolve!: (value: ReportResult) => void;
    request.mockImplementationOnce(() => new Promise(done => resolve = done));
    resyncs.next();
    parameters.next(convertToParamMap({subject: 'pid_'+'f'.repeat(51)+'a'})); await f.whenStable();
    resolve(page([{...punishment, subject: 'pid_'+'f'.repeat(51)+'a', reason: 'Old link result'}])); await f.whenStable();
    expect(root.textContent).not.toContain('Old link result');
    expect(root.textContent).toContain('No punishments match these filters.');
    scope.set({id: 'beta'}); await f.whenStable();
    expect(request).toHaveBeenLastCalledWith('beta', expect.objectContaining({kind: 'punishment_page'}));
  });
});
