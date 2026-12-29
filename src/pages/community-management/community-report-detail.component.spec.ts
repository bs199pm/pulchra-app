import {LoginService} from '@core/services/login.service';
import {NotificationCountService} from '@core/services/notification-count.service';
import {CommunityAppealsClient} from '@core/services/community-appeals-client';
import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {signal} from '@angular/core';
import {By} from '@angular/platform-browser';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityPresenceService} from '@core/services/community-presence.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {MessageComposer} from '@shared/components/message-composer/message-composer.component';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityManagementContext} from './community-management-context';
import {COMMUNITY_MANAGEMENT_ROUTES} from './community-management.routes';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {SdkMessageBoardClient} from '@core/testing/sdk-message-board-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {ReportDetail, ReportOperation, ReportResult} from '@core/interfaces/community-reports-api';
import {managementUserDisplayProviders} from './management-controls.testing';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';

const id = 'report_' + 'a'.repeat(52), head = 'b'.repeat(64);
const detail: ReportDetail = {kind: 'detail', case_report_id: id, case_head: head, row: {case_key: id, reporter: id, id, subject: head, offence: {id, version: '1'}, offence_name: 'Harassment', submitted_ms: '1000', state: 'pending', appeal_status: 'not_appealable', head}, reporter: id, information: 'Please review', images: [], sources: [{target: {kind: 'post', id, expected_revision: '1'}, channel: id, subject: head, revision: '1', text: '<script>private source</script>'}], notes: [], decision_reason: null, can_review: true};
const queue = '/a/c/alpha/community-management/reports';
describe('Report detail page', () => {
  const scope = signal<object | null>({id: 'alpha'}), resyncs = new Subject<void>();
  const client = {request: vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>()};
  const appeals = {request: vi.fn()};
  beforeEach(() => {
    appeals.request.mockReset().mockResolvedValue({kind:'queue', rows:[], next_cursor:null});
    vi.restoreAllMocks(); scope.set({id: 'alpha'}); client.request.mockReset();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    client.request.mockImplementation(async (_id, op) => op.kind === 'list'
      ? {kind: 'cases', rows: [detail.row], next_cursor: null, catalog_revision: '1'}
      : op.kind === 'detail' ? structuredClone(detail) : {kind: 'error', code: 'unavailable'});
    TestBed.configureTestingModule({providers: [...managementUserDisplayProviders,
      {provide: LoginService, useValue: {authenticated: () => false, shielded: signal(false)}},
      {provide: NotificationCountService, useValue: {observe: () => () => {}}},
      {provide: PrototypeCoordinator, useValue: {activeCommunity: () => null}},
      {provide: CommunityRoleCatalogService, useValue: {roles: signal([]), getRole: () => undefined}},
      {provide: SdkMessageBoardClient, useValue: {channelSettings: vi.fn().mockResolvedValue([])}},
      {provide: ChannelService, useValue: {getChannelByID: () => undefined, cacheInvalidated: new Subject()}},
      {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
      {provide: CommunityPresenceService, useValue: {viewChannel: () => () => {}}},
      provideRouter([{path: 'a/c/:communityId/community-management', children: COMMUNITY_MANAGEMENT_ROUTES}]),
      {provide: CommunityAppealsClient, useValue: appeals},
      {provide: CommunityAdminClient, useValue: {access: vi.fn()}},
      {provide: CommunityModerationClient, useValue: {request: vi.fn()}},
      {provide: CommunityManagementContext, useValue: {scope, resyncs}}, {provide: CommunityReportsClient, useValue: client}]});
  });
  it('opens a report from the queue as a dedicated route and returns to the queue', async () => {
    const h = await RouterTestingHarness.create(queue);
    await settle(h);
    h.routeNativeElement!.querySelector<HTMLElement>('.case-row')!.click(); await settle(h);
    expect(TestBed.inject(Router).url).toBe(`${queue}/${id}`);
    expect(button(h.routeNativeElement!, 'Sustain report')).toBeDefined();
    expect(h.routeNativeElement!.querySelector('.review-panel')).toBeNull();
    expect(document.querySelector('hlm-dialog-content')).toBeNull();
    expect(h.routeNativeElement!.querySelector('.case-row')).toBeNull();
    h.routeNativeElement!.querySelector<HTMLAnchorElement>('[aria-label="Back to reports"]')!.click(); await settle(h);
    expect(TestBed.inject(Router).url).toBe(queue);
    expect(h.routeNativeElement!.querySelector('.case-row')).not.toBeNull();
  });
  const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
  async function settle(h: RouterTestingHarness) {
    await h.fixture.whenStable(); h.detectChanges(); await h.fixture.whenStable();
  }
  async function open(path = `${queue}/${id}`) {
    const h = await RouterTestingHarness.create(path); await settle(h); return h;
  }
  it('keeps individual evidence while resolving the canonical case from another submission', async () => {
    const second = {...detail, row: {...detail.row, id: 'report_' + 'c'.repeat(51) + 'a', offence_name: 'Spam'}, information: 'Second report evidence'};
    client.request.mockImplementation(async (_community, op) => {
      if (op.kind === 'list') return {kind: 'cases', rows: [detail.row, second.row], next_cursor: null, catalog_revision: '1'};
      if (op.kind === 'detail') return structuredClone(op.report_id === id ? detail : second);
      return {kind: 'error', code: 'commit_ambiguous'};
    });
    const h = await open(), root = h.routeNativeElement!;
    await vi.waitFor(async () => {await settle(h); expect(root.querySelectorAll('[data-submission-id]')).toHaveLength(2);});
    expect([...root.querySelectorAll('.case-submissions th')].map(cell => cell.textContent?.trim())).toEqual(['Offence', 'Submitted', 'Reporter']);
    expect(root.querySelector('.case-submissions tr[data-state="selected"] a')?.getAttribute('data-submission-id')).toBe(id);
    root.querySelector<HTMLAnchorElement>(`[data-submission-id="${second.row.id}"]`)!.click(); await settle(h);
    expect(root.textContent).toContain('Second report evidence');
    expect(root.querySelectorAll('.case-submissions tr[data-state="selected"]')).toHaveLength(1);
    expect(root.querySelector('.case-submissions tr[data-state="selected"] a')?.getAttribute('data-submission-id')).toBe(second.row.id);
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    button(root, 'Dismiss report').click(); await settle(h);
    expect(client.request.mock.calls.find(([,op]) => op.kind === 'review')?.[1]).toMatchObject({report_id: id, expected_head: head});
  });
  it('loads a direct report link with only its related submissions and escapes captured text', async () => {
    const h = await open(), root = h.routeNativeElement!;
    expect(client.request).toHaveBeenCalledWith('alpha', {kind: 'detail', report_id: id});
    expect(client.request.mock.calls.filter(([, op]) => op.kind === 'list').every(([, op]) => op.kind === 'list' && op.related_to === id)).toBe(true);
    expect(root.querySelector('script')).toBeNull(); expect(root.textContent).toContain('<script>private source</script>');
    const message = root.querySelector('[aria-labelledby="report-evidence-heading"]')!;
    expect(message.textContent).toContain('Reported content');
    expect(message.textContent).toContain('<script>private source</script>');
    expect(message.textContent).not.toContain(id);
    expect(message.textContent).not.toContain('revision');
    expect(root.querySelector('h2')?.textContent).toBe('Report case');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('places available report tabs in the header without a private notes panel', async () => {
    const h = await open(), root = h.routeNativeElement!;
    expect([...root.querySelectorAll('[role="tab"]')].map(tab => tab.textContent?.trim())).toEqual(['Details', 'Discussion']);
    expect(root.querySelector('header [role="tablist"]')).not.toBeNull();
    expect(root.querySelector('[aria-labelledby="report-notes-heading"]')).toBeNull();
    expect(button(root, 'Add private note')).toBeUndefined();
  });
  it('shows an appeal section only once an appeal exists', async () => {
    let current = structuredClone(detail);
    client.request.mockImplementation(async () => structuredClone(current));
    const h = await open(), root = h.routeNativeElement!;
    expect(root.querySelector('[hlmTabsTrigger="appeals"]')).toBeNull();
    for (const status of ['not_appealed', 'pending', 'upheld', 'overturned'] as const) {
      current = {...current, row: {...current.row, state: 'sustained', appeal_status: status}};
      resyncs.next(); await settle(h);
      expect(root.querySelector('[hlmTabsTrigger="appeals"]')).toBeNull();
      expect(!!root.querySelector('#report-appeal-heading')).toBe(status !== 'not_appealed');
    }
  });
  it('uses the shared board composer, preserves its draft between tabs, and guards navigation', async () => {
    const channel = {channelID: 'channel05_' + head, name: 'Report discussion', permissions: 3};
    const channels = signal<typeof channel[]>([]);
    const catalogState = signal<'loading' | 'ready'>('loading');
    const sendMessage = vi.fn(async () => true), selectChannel = vi.fn(() => true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {
      ensureChannelCatalog: async () => {}, refreshChannels: async () => {}, refreshMessages: async () => {},
      boardChannels: channels, channelLoadState: catalogState, selectedChannel: () => null, selectChannel,
      messages: signal([]), messageLoadState: () => 'ready', unreadCountForChannel: () => 0,
      supportsRichMessages: () => true, hasOlderMessages: () => false, olderMessagesLoading: () => false, olderMessagesError: () => null,
      users: signal([]), userByID: () => null, currentUser: () => null, connected: () => true,
      canSendMessages: () => true, canRenderLinks: () => true, canShareMedia: () => true, updateTyping: vi.fn(), typingUsers: () => [], sendMessage,
      prototype: {profile: () => null, communityRealtime: () => []}, ui: {unlocked: () => true, unlockReceipt: () => null},
    }});
    TestBed.configureTestingModule({providers: [{provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment: async () => ({kind: 'cancelled'})}}]});
    client.request.mockImplementation(async (_id, op) => op.kind === 'discussion'
      ? {kind: 'discussion', report_id: id, channel_id: channel.channelID} : structuredClone(detail));
    const h = await open(), root = h.routeNativeElement!;
    expect(client.request.mock.calls.some(([,op]) => op.kind === 'discussion')).toBe(false);
    button(root, 'Discussion').click(); await settle(h);
    // A live refresh can supersede the explicit refresh before its rows publish.
    expect(selectChannel).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain('unavailable with your current access');
    channels.set([channel]); catalogState.set('ready'); await settle(h);
    expect(selectChannel).toHaveBeenCalledWith(channel);
    expect(root.querySelector('channel-messages-tab send-message message-composer')).not.toBeNull();
    const composer = h.routeDebugElement!.query(By.directive(MessageComposer)).componentInstance as MessageComposer;
    composer.replaceRange(0, 0, 'A moderator draft'); await settle(h);
    button(root, 'Details').click(); await settle(h);
    button(root, 'Discussion').click(); await settle(h);
    expect(h.routeDebugElement!.query(By.directive(MessageComposer)).componentInstance).toBe(composer);
    expect(root.querySelector('[role="textbox"]')?.textContent).toContain('A moderator draft');
    client.request.mockResolvedValueOnce({...detail, row: {...detail.row, head: 'f'.repeat(64), state: 'dismissed'}});
    resyncs.next(); await settle(h);
    expect(root.querySelector('.report-meta')?.textContent).toContain('Dismissed');
    expect(root.querySelector('[role="textbox"]')?.textContent).toContain('A moderator draft');
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    root.querySelector<HTMLAnchorElement>('[aria-label="Back to reports"]')!.click(); await settle(h);
    expect(TestBed.inject(Router).url).toBe(`${queue}/${id}`); expect(confirm).toHaveBeenCalledOnce();
    expect(client.request.mock.calls.filter(([,op]) => op.kind === 'discussion')).toHaveLength(1);
    const submit = root.querySelector<HTMLButtonElement>('message-composer button[aria-label="Send message"]');
    expect(submit).not.toBeNull(); submit!.click(); await settle(h);
    expect(sendMessage).toHaveBeenCalledWith('A moderator draft', null, [], [], false, undefined, undefined);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('renders the formatted appeal below punishments without opening an appeal conversation', async () => {
    const current = {...detail, row: {...detail.row, state: 'sustained' as const, appeal_status: 'pending' as const}};
    client.request.mockImplementation(async (_community, op) => op.kind === 'punishments'
      ? {kind:'punishments', report_id:id, policy_revision:'1', revision:'1', rows:[]} : structuredClone(current));
    appeals.request.mockResolvedValue({kind:'queue',rows:[{report_id:id, information:'**Please reconsider**'}],next_cursor:null});
    const h = await open(), root = h.routeNativeElement!;
    const section = root.querySelector<HTMLDetailsElement>('details[aria-labelledby="report-appeal-heading"]')!;
    expect(section.querySelector('strong')?.textContent).toBe('Please reconsider');
    expect(section.previousElementSibling?.querySelector('h3')?.textContent).toBe('Punishments');
    expect(section.open).toBe(true);
    section.querySelector('summary')!.click(); await settle(h);
    expect(section.open).toBe(false);
    expect(root.querySelector('[hlmTabsTrigger="appeals"]')).toBeNull();
    expect(section.querySelector('message-composer')).toBeNull();
  });
  it.each([true, false])('saves an appeal decision from details (grant=%s)', async grant => {
    const current = {...detail, row:{...detail.row, state:'sustained' as const, appeal_status:'pending' as const}};
    client.request.mockImplementation(async (_community, op) => op.kind === 'punishments'
      ? {kind:'punishments',report_id:id,policy_revision:'1',revision:'1',rows:[]} : structuredClone(current));
    const appeal = {id,head,report_id:id,information:'Please reconsider',state:'pending',can_decide:true};
    appeals.request.mockImplementation(async (_community, op) => op.kind === 'queue'
      ? {kind:'queue',rows:[appeal],next_cursor:null} : {kind:'saved'});
    const h = await open(), root = h.routeNativeElement!;
    const reason = root.querySelector<HTMLTextAreaElement>('#appeal-decision-reason')!;
    reason.value = 'Reviewed the evidence'; reason.dispatchEvent(new Event('input')); await settle(h);
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    button(root, grant ? 'Grant appeal' : 'Deny appeal').click(); await settle(h);
    expect(appeals.request.mock.calls.find(([,op]) => op.kind === 'decide')?.[1]).toMatchObject({
      kind:'decide',appeal_id:id,expected_head:head,overturn:grant,reason:'Reviewed the evidence'});
    expect(root.textContent).toContain('Appeal decision saved.');
  });
  it.each(['Dismiss'])('confirms %s directly without a reason field', async label => {
    const h = await open(), root = h.routeNativeElement!;
    expect(root.querySelector('.review-panel')).toBeNull();
    expect(root.querySelector('#case-note')).toBeNull();
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    button(root, label + ' report').click(); await settle(h);
    expect(confirm.mock.calls[0][0]).toBe('Dismiss all reports for this content? This decision will also apply to future reports.');
    expect(client.request.mock.calls.some(([, op]) => op.kind === 'review')).toBe(false);
    confirm.mockResolvedValue(true);
    button(root, label + ' report').click(); await settle(h);
    expect(client.request.mock.calls.find(([, op]) => op.kind === 'review')?.[1]).toMatchObject({
      kind: 'review', expected_head: head, action: {kind: 'resolve', sustained: label === 'Sustain', reason: ''},
    });
  });
  it('renders captured message formatting and keeps embedded HTML inert', async () => {
    const captured = {...detail, sources: [{...detail.sources[0], text: 'another [fg:#00B3FF][wave]fancy[/wave][/fg] message **bold** <img src=x onerror="alert(1)">'}]};
    client.request.mockResolvedValue(captured);
    const h = await open(), root = h.routeNativeElement!;
    const source = root.querySelector('[aria-labelledby="report-evidence-heading"] .source')!;
    expect(source.querySelector('.markdown-effect-wave')?.textContent).toBe('fancy');
    expect(source.querySelector('[style*="color"]')?.textContent).toBe('fancy');
    expect(source.querySelector('strong')?.textContent).toBe('bold');
    expect(source.textContent).not.toContain('[fg:');
    expect(source.textContent).not.toContain('[wave]');
    expect(source.querySelector('img, script, [onerror]')).toBeNull();
    expect(source.textContent).toContain('<img src=x onerror="alert(1)">');
  });
  it('blocks navigation during an unconfirmed decision and retries the exact decision', async () => {
    const h = await open(), root = h.routeNativeElement!, router = TestBed.inject(Router);
    client.request.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    button(root, 'Dismiss report').click(); await settle(h);
    expect(button(root, 'Sustain report').disabled).toBe(true);
    expect(button(root, 'Dismiss report').disabled).toBe(true);
    const request = client.request.mock.calls.at(-1)![1];
    expect(request).toMatchObject({kind: 'review', expected_head: head, action: {kind: 'resolve', sustained: false, reason: ''}});
    const confirm = vi.mocked(ConfirmationService.prototype.confirm); confirm.mockClear();
    await router.navigateByUrl(queue); await settle(h);
    expect(router.url).toBe(`${queue}/${id}`); expect(confirm).not.toHaveBeenCalled();
    button(root, 'Retry action').click(); await settle(h);
    expect(client.request.mock.calls.at(-1)![1]).toEqual(request);
  });
  it('coalesces resyncs and discards superseded reads', async () => {
    const h = await open(), root = h.routeNativeElement!;
    let finish!: (value: ReportResult) => void;
    client.request.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
      .mockResolvedValueOnce({...detail, information: 'Latest report'});
    const reads = () => client.request.mock.calls.filter(([, op]) => op.kind === 'detail').length;
    const before = reads();
    resyncs.next(); resyncs.next(); resyncs.next();
    expect(reads()).toBe(before + 1);
    finish({...detail, information: 'Superseded report'}); await settle(h);
    expect(reads()).toBe(before + 2);
    await vi.waitFor(async () => {await settle(h); expect(root.textContent).toContain('Latest report');});
    expect(root.textContent).not.toContain('Superseded report');
  });
  it('clears private details on lock and ignores delayed reads from the old scope', async () => {
    const h = await open(), root = h.routeNativeElement!;
    let finish!: (value: ReportResult) => void;
    client.request.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    resyncs.next(); scope.set(null); await settle(h);
    finish({...detail, information: 'Late private information'}); await settle(h);
    expect(button(root, 'Sustain report')).toBeUndefined(); expect(root.textContent).not.toContain('Late private information');
    expect(root.textContent).not.toContain('private source');
  });
  it('rejects invalid links and allows retry after a failed direct load', async () => {
    const h = await open(`${queue}/bad`);
    expect(client.request).not.toHaveBeenCalled(); expect(h.routeNativeElement!.textContent).toContain('link is invalid');
    client.request.mockResolvedValueOnce({kind: 'error', code: 'unavailable'});
    await h.navigateByUrl(`${queue}/${id}`); await settle(h);
    expect(h.routeNativeElement!.querySelector('[role="alert"]')).not.toBeNull();
    button(h.routeNativeElement!, 'Reload report').click(); await settle(h);
    expect(button(h.routeNativeElement!, 'Sustain report')).toBeDefined();
  });
  it('shows only permitted information to the reporter and retains the return-to-queue filter', async () => {
    client.request.mockResolvedValue({...detail, reporter: null, information: null, sources: [], notes: [], can_review: false});
    const h = await open(`${queue}/${id}?mine=true`), root = h.routeNativeElement!;
    expect(root.textContent).not.toContain('Claim case'); expect(root.textContent).not.toContain('private source');
    expect(button(root, 'Sustain report')).toBeUndefined();
    expect(button(root, 'Dismiss report')).toBeUndefined();
    expect(root.querySelector('[aria-label="Back to reports"]')?.getAttribute('href')).toBe(`${queue}?mine=true`);
  });

  it('sustains without punishment and shows a read-only outcome', async () => {
    let current: ReportDetail = structuredClone(detail);
    client.request.mockImplementation(async (_id, op) => {
      if (op.kind === 'detail') return structuredClone(current);
      if (op.kind === 'punishments') return {kind: 'punishments', report_id: id, rows: [], policy_revision: '1', revision: '0'};
      if (op.kind === 'review') {
        current = {...current, row: {...current.row, head: op.operation_id,
          state: 'sustained',
          appeal_status: 'not_appealed'}};
        return {kind: 'saved', operation_id: op.operation_id, report_id: id, head: current.row.head, catalog_revision: '2', exact_replay: false};
      }
      return {kind: 'error', code: 'unavailable'};
    });
    const h = await open(), root = h.routeNativeElement!;
    expect(root.textContent).not.toContain('Assigned reviewer');
    expect(root.textContent).not.toContain('Claim case');
    expect(button(root, 'Sustain report').disabled).toBe(false);
    expect(button(root, 'Dismiss report').disabled).toBe(false);
    const heading = root.querySelector('.report-heading')!;
    expect(heading.querySelector('#case-title')).not.toBeNull();
    expect(button(heading, 'Sustain report')).toBe(button(root, 'Sustain report'));
    expect(button(heading, 'Dismiss report')).toBe(button(root, 'Dismiss report'));
    expect(root.querySelector('.review-panel')).toBeNull();
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    button(root, 'Sustain report').click(); await settle(h);
    expect(client.request.mock.calls.some(([, op]) => op.kind === 'review')).toBe(false);
    button(document, 'Continue').click(); await settle(h);
    button(document, 'Confirm sustain').click();
    await vi.waitFor(async () => {await settle(h); expect(root.querySelector('app-community-case-actions')?.textContent).toContain('No punishment');});
    expect(root.querySelector('.report-meta')?.textContent).toContain('Not appealed');
    expect(button(root, 'Sustain report')).toBeUndefined();
    expect(button(root, 'Dismiss report')).toBeUndefined();
    expect(root.querySelector('app-community-case-actions')).not.toBeNull();
    expect(root.querySelector('app-community-case-actions form')).toBeNull();
    expect(root.querySelector('#punishment-reason')).toBeNull();
    expect(button(root, 'Apply punishment')).toBeUndefined();
    resyncs.next(); await settle(h);
    expect(root.querySelector('app-community-case-actions form')).toBeNull();
    root.querySelector<HTMLAnchorElement>('[aria-label="Back to reports"]')!.click(); await settle(h);
    expect(TestBed.inject(Router).url).toBe(queue);
  });

});
