import {toast} from '@spartan-ng/brain/sonner';
import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {managementUserDisplayProviders} from './management-controls.testing';
import {ApplicationRef, signal} from '@angular/core';
import {ActivatedRoute, convertToParamMap, provideRouter} from '@angular/router';
import {BehaviorSubject, Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityAccessComponent} from './community-access.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {MessageBoardService} from '@core/services/message-board.service';
import type {BoardChannel} from '@core/interfaces/message-board';
import {CommunityAccessOperation, CommunityAccessPage, CommunityAccessResult, OverwriteRow} from '@core/interfaces/community-admin-api';
const channel = 'scope_'+'a'.repeat(52), category = 'cg_'+'b'.repeat(32), role = 'role_'+'c'.repeat(51)+'a';
const page = (): CommunityAccessPage => ({kind: 'overwrites', scope: {kind: 'channel', id: channel}, scope_revision: '4', category: {id: category, revision: '3'}, synced: false,
  rows: [], next_cursor: null, policy_revision: '9007199254740993', governance_revision: '2', can_manage: true, highest_position: 10, delegable_permissions: '511', viewer_id: 'd'.repeat(64)});
describe('Channel and category access editor', () => {
  const scope = signal<object | null>({id: 'alpha'});
  const resyncs=new Subject<void>(),policyChanges=new Subject<void>(),parameters=new BehaviorSubject(convertToParamMap({}));
  const routeParameters = new BehaviorSubject(convertToParamMap({}));
  const client = {access: vi.fn<(id: string, op: CommunityAccessOperation) => Promise<CommunityAccessResult>>(), roles: vi.fn(), members: vi.fn()};
  const channels = signal<BoardChannel[]>([]);
  const boards = {boardChannels: channels, ensureChannelCatalog: vi.fn(async () => {}), connected: signal(true),
    loadMedia: vi.fn(async () => ({bytes: new Uint8Array([1]), presentation: {media_type: 'image/png', display_name: 'icon'}})),
    userByID: () => null, currentUser: () => null};
  beforeEach(() => {
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    routeParameters.next(convertToParamMap({}));
    channels.set([]); boards.ensureChannelCatalog.mockClear(); boards.loadMedia.mockClear();
    parameters.next(convertToParamMap({}));client.roles.mockReset();client.members.mockReset();vi.restoreAllMocks(); client.access.mockReset(); scope.set({id: 'alpha'});
    client.roles.mockResolvedValue({kind: 'roles', rows: [{id: role, name: 'Helpers', permissions: '3', position: 2, revision: '7'}]});
    client.members.mockResolvedValue({kind: 'members', rows: [], next_cursor: null});
    client.access.mockImplementation(async (_id, op) => {
      if (op.kind === 'list_scopes') return {kind: 'scopes', scope_kind: op.scope_kind, rows: [{id: op.scope_kind === 'channel' ? channel : category, name: 'General', category_id: op.scope_kind === 'channel' ? category : null}], next_cursor: null};
      if (op.kind === 'read_overwrites') return {...page(), scope: op.scope, scope_revision: op.scope.kind === 'category' ? '3' : '4'};
      if (op.kind === 'inspect_access') return {kind: 'inspection', before: {effective: '1', required: '1', denial: null, policy_revision: page().policy_revision, governance_revision: '2', steps: []}, after_conversion: null};
      return {kind: 'saved', operation_id: op.operation_id, policy_revision: '9007199254740994', exact_replay: false};
    });
    TestBed.configureTestingModule({providers: [...managementUserDisplayProviders, provideRouter([]), {provide:ActivatedRoute,useValue:{paramMap:routeParameters,queryParamMap:parameters,snapshot:{paramMap:routeParameters.value,queryParamMap:parameters.value,data:{accessKind:'channel'}}}}, {provide: CommunityManagementContext, useValue: {scope,resyncs,policyChanges}}, {provide: CommunityAdminClient, useValue: client}]});
    TestBed.overrideProvider(MessageBoardService, {useValue: boards});
  });
  function button(root: HTMLElement, label: string) { const b = [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label || b.textContent?.trim() === label); if (!b) throw Error(label); return b; }
  async function chooseSelect(root: HTMLElement, selector: string, value: string) {
    button(root, 'Add role or person').click(); await TestBed.inject(ApplicationRef).whenStable();
    button(document.querySelector<HTMLElement>('.access-rule-picker')!, 'Role').click(); await TestBed.inject(ApplicationRef).whenStable();
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    document.querySelector<HTMLElement>(selector)!.click(); await TestBed.inject(ApplicationRef).whenStable();
    document.querySelector<HTMLElement>(`#access-role-picker [data-value="${value}"]`)!.click(); await TestBed.inject(ApplicationRef).whenStable();
  }
  function createEditor(kind: 'channel' | 'category') {
    routeParameters.next(convertToParamMap(kind === 'channel' ? {channelId: channel} : {categoryId: category}));
    TestBed.overrideProvider(ActivatedRoute, {useValue: {paramMap: routeParameters, queryParamMap: parameters,
      snapshot: {paramMap: routeParameters.value, queryParamMap: parameters.value, data: {accessKind: kind, accessEditor: true}}}});
    return TestBed.createComponent(CommunityAccessComponent);
  }
  async function mount(kind: 'channel' | 'category' = 'channel') {
    const f = createEditor(kind); await f.whenStable();
    await vi.waitFor(() => { f.detectChanges(); expect(f.nativeElement.querySelector('.saved-access')).not.toBeNull(); });
    await f.whenStable();
    return f;
  }
  async function edit(f: Awaited<ReturnType<typeof mount>>) {
    await chooseSelect(f.nativeElement, '#access-role', role);
    button(f.nativeElement.querySelector('#override-1')!, 'Block').click(); await f.whenStable();
  }
  async function openUsers(f: Awaited<ReturnType<typeof mount>>) {
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    button(f.nativeElement, 'Add role or person').click(); await f.whenStable();
    button(document.querySelector<HTMLElement>('.access-rule-picker')!, 'Person').click(); await f.whenStable();
    document.querySelector<HTMLElement>('#access-member')!.click(); await f.whenStable();
    return document.querySelector<HTMLElement>('#access-user-picker')!;
  }
  it('waits for the replacement scope list without flashing a validation error', async () => {
    const read = client.access.getMockImplementation()!;
    let resume!: () => void;
    const wait = new Promise<void>(resolve => { resume = resolve; });
    client.access.mockImplementationOnce(async (id, op) => {
      resyncs.next();
      return read(id, op);
    }).mockImplementationOnce(async (id, op) => {
      await wait;
      return read(id, op);
    });
    const f = createEditor('channel');
    f.detectChanges();
    await vi.waitFor(() => expect(client.access).toHaveBeenCalledTimes(2));
    f.detectChanges();
    expect(f.nativeElement.querySelector('.error')).toBeNull();
    resume();
    await vi.waitFor(() => { f.detectChanges(); expect(f.nativeElement.querySelector('.saved-access')).not.toBeNull(); });
  });
  it('keeps the actual scope loading error when the list is unavailable', async () => {
    client.access.mockResolvedValueOnce({kind: 'error', code: 'unavailable'});
    const f = createEditor('channel');
    await vi.waitFor(() => {
      f.detectChanges();
      expect(f.nativeElement.querySelector('.error')?.textContent).toContain('Access management could not be reached');
    });
  });
  // Includes a full axe scan of the expanded permissions editor in jsdom.
  it('keeps one toggle position selected and saves the matching permission override', {timeout: 20_000}, async () => {
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.rule-expand')).toHaveLength(0);
    await chooseSelect(root, '#access-role', role);
    expect(root.querySelectorAll('.rule-expand')).toHaveLength(1);
    let toggle = root.querySelector<HTMLElement>('#override-1')!;
    expect([...toggle.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).toEqual(['Allow', 'Inherit', 'Block']);
    expect(toggle.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Inherit');
    button(toggle, 'Allow').click(); await f.whenStable();
    expect(toggle.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
    expect(toggle.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Allow');
    button(toggle, 'Allow').click(); await f.whenStable();
    expect(toggle.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Allow');
    button(toggle, 'Block').click(); await f.whenStable();
    expect(toggle.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Block');
    button(toggle, 'Inherit').click(); await f.whenStable();
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    button(toggle, 'Allow').click(); await f.whenStable();
    let footer = root.querySelector<HTMLElement>('.access-header-actions[aria-label="Channel access actions"]')!;
    expect(footer.closest('.access-page-content')).toBeNull();
    button(footer, 'Cancel').click(); await f.whenStable();
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    expect(root.querySelector('#override-1')).toBeNull();
    expect(root.querySelectorAll('.rule-expand')).toHaveLength(0);
    await chooseSelect(root, '#access-role', role);
    toggle = root.querySelector<HTMLElement>('#override-1')!;
    footer = root.querySelector<HTMLElement>('.access-header-actions')!;
    button(toggle, 'Allow').click(); await f.whenStable();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    button(footer, 'Save changes').click(); await f.whenStable();
    expect(client.access).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'set_overwrite', value: {allow: '2', deny: '0'}}));
  });
  it.each([['channel', 42n], ['category', 42n], ['channel', 43n], ['category', 43n]] as const)('saves independent permissions in a %s (bit %s)', async (kind, bit) => {
    const original=client.access.getMockImplementation()!;
    client.access.mockImplementation(async (id,op)=> {
      const value=await original(id,op);
      return value.kind==='overwrites' ? {...value,delegable_permissions:String(511n|(1n<<41n)|(1n<<bit))} : value;
    });
    const f=await mount(kind), root=f.nativeElement as HTMLElement;
    await chooseSelect(root,'#access-role',role);
    const toggle=root.querySelector<HTMLElement>(`#override-${bit}`)!;
    expect(toggle).not.toBeNull();button(toggle,'Block').click();await f.whenStable();
    const footer=root.querySelector<HTMLElement>('.access-header-actions')!;
    button(footer,'Save changes').click();await f.whenStable();
    expect(client.access).toHaveBeenCalledWith('alpha',expect.objectContaining({kind:'set_overwrite',value:{allow:'0',deny:String(1n<<bit)}}));
  });
  it.each(['channel', 'category'] as const)('counts all saved %s role and user overrides across pages, saves, resets, and live changes', async kind => {
    const original = client.access.getMockImplementation()!;
    let rows: OverwriteRow[] = [
      {target: {kind: 'member', id: 'e'.repeat(64)}, revision: '1', value: {allow: '1', deny: '0'}},
      {target: {kind: 'member', id: 'f'.repeat(64)}, revision: '1', value: {allow: '0', deny: '2'}},
    ];
    client.access.mockImplementation(async (id, op) => {
      if (op.kind === 'read_overwrites' && op.scope.kind === kind) {
        const selected = op.target ? rows.filter(row => row.target.kind === op.target!.kind && row.target.id === op.target!.id) : rows;
        return {...page(), scope: op.scope, rows: op.target ? selected : selected.slice(op.cursor ? 1 : 0, op.cursor ? undefined : 1),
          next_cursor: !op.target && !op.cursor && selected.length > 1 ? 'next-overrides' : null};
      }
      if (op.kind === 'set_overwrite') {
        rows = rows.filter(row => row.target.kind !== op.target.kind || row.target.id !== op.target.id);
        if (op.value) rows.push({target: op.target, revision: '2', value: op.value});
      }
      return original(id, op);
    });
    const f = await mount(kind), root = f.nativeElement as HTMLElement;
    const roleCount = () => [...root.querySelectorAll('.saved-rules [data-custom="true"] .rule-type')].filter(badge => badge.textContent === 'Role').length;
    const userCount = () => [...root.querySelectorAll('.saved-rules [data-custom="true"] .rule-type')].filter(badge => badge.textContent === 'Person').length;
    expect(roleCount()).toBe(0);
    expect(userCount()).toBe(2);
    expect(client.access).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'read_overwrites', cursor: 'next-overrides'}));
    await edit(f);
    expect(roleCount()).toBe(0); // Unsaved permission changes do not count.
    button(root, 'Save changes').click(); await f.whenStable();
    expect(roleCount()).toBe(1);
    expect(userCount()).toBe(2);
    await chooseSelect(root, '#access-role', role);
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    button(root, 'Reset to default').click(); await f.whenStable();
    expect(roleCount()).toBe(0);
    rows = [];
    policyChanges.next(); await f.whenStable();
    expect(userCount()).toBe(0);
  });
  it('does not display partial override counts when access changes between pages', async () => {
    const original = client.access.getMockImplementation()!;
    client.access.mockImplementation(async (id, op) => {
      if (op.kind === 'read_overwrites' && op.scope.kind === 'channel' && !op.target)
        return {...page(), policy_revision: op.cursor ? '9007199254740994' : page().policy_revision,
          rows: [{target: {kind: 'role', id: role, revision: '7'}, revision: '1', value: {allow: '1', deny: '0'}}],
          next_cursor: op.cursor ? null : 'next-overrides'};
      return original(id, op);
    });
    routeParameters.next(convertToParamMap({channelId: channel}));
    TestBed.overrideProvider(ActivatedRoute, {useValue: {paramMap: routeParameters, queryParamMap: parameters,
      snapshot: {paramMap: routeParameters.value, queryParamMap: parameters.value, data: {accessKind: 'channel', accessEditor: true}}}});
    const f = TestBed.createComponent(CommunityAccessComponent); await f.whenStable();
    await vi.waitFor(() => { f.detectChanges(); expect(f.nativeElement.querySelector('[role="alert"]')?.textContent).toContain('Access settings changed'); });
    expect(f.nativeElement.querySelector('.override-count')).toBeNull();
  });
  it('disables Allow when the permission cannot be granted', async () => {
    const original = client.access.getMockImplementation()!;
    client.access.mockImplementation(async (id, op) => {
      const result = await original(id, op);
      return result.kind === 'overwrites' ? {...result, delegable_permissions: '1'} : result;
    });
    const f = await mount(); await chooseSelect(f.nativeElement, '#access-role', role);
    const toggle = f.nativeElement.querySelector('#override-1') as HTMLElement;
    expect(button(toggle, 'Allow').disabled).toBe(true);
    button(toggle, 'Allow').click(); await f.whenStable();
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    expect(button(toggle, 'Block').disabled).toBe(false);
    button(toggle, 'Block').click(); await f.whenStable();
    expect(toggle.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Block');
  });
  it('loads members automatically, searches as you type, and refreshes a selected role live', async () => {
    client.members.mockImplementation(async (_id, op) => ({kind: 'members', rows: [{id: role,
      display_name: op.filter.search || 'Alice', state: 'active', assignments: [], can_assign_roles: true}], next_cursor: null}));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(root.querySelector('.member-list')).toBeNull();
    expect(document.querySelector('#access-user-picker')).toBeNull();
    const picker = await openUsers(f);
    await vi.waitFor(() => { f.detectChanges(); expect(picker.textContent).toContain('Alice'); });
    expect(root.textContent).not.toContain('Effective-access inspector');
    expect(root.textContent).not.toContain('Effective channel permissions');
    expect(root.textContent).not.toContain('conversion');
    expect(root.querySelector('#inspect-member')).toBeNull();
    expect(client.access.mock.calls.some(([, op]) => op.kind === 'inspect_access' || op.kind === 'convert_channel')).toBe(false);
    const labels = [...root.querySelectorAll('button')].map(button => button.textContent?.trim());
    expect(labels).not.toContain('Reload access'); expect(labels).not.toContain('Find members');
    expect(labels).not.toContain('Inspect access'); expect(labels).not.toContain('Preview category settings');
    const search = picker.querySelector<HTMLInputElement>('#access-member-search')!;
    search.value = 'Bob'; search.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.waitFor(() => { f.detectChanges(); expect(picker.textContent).toContain('Bob'); });
    expect((await axe.run(picker, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    search.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', keyCode: 40, bubbles: true})); await f.whenStable();
    search.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', keyCode: 13, bubbles: true})); await f.whenStable();
    await vi.waitFor(() => { f.detectChanges(); expect(root.querySelector('.permission-editor')?.getAttribute('aria-label')).toContain('Bob'); });
    expect(document.querySelector('#access-user-picker')).toBeNull();
    expect(client.access).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'read_overwrites', target: {kind: 'member', id: role}}));
    await chooseSelect(root, '#access-role', role);
    const originalAccess = client.access.getMockImplementation()!;
    client.roles.mockResolvedValue({kind: 'roles', rows: [{id: role, name: 'Updated helpers', permissions: '3', position: 2, revision: '8'}]});
    client.access.mockImplementation(async (id, op) => op.kind === 'read_overwrites' && op.target ? {...page(), rows: [{target: {...op.target, revision: '8'}, revision: '2', value: {allow: '0', deny: '2'}}]} : originalAccess(id, op));
    policyChanges.next();
    await vi.waitFor(() => { f.detectChanges(); expect(root.querySelector('#override-1 [aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Block'); });
    expect(root.querySelector('.permission-editor')?.getAttribute('aria-label')).toContain('Updated helpers');
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    expect(client.access.mock.calls.some(([, op]) => op.kind === 'inspect_access' || op.kind === 'convert_channel')).toBe(false);
  });
  it.each(['channel', 'category'] as const)('loads all %s scopes into the searchable, sortable, paginated table with links to their editors', async kind => {
    const plural = kind === 'channel' ? 'channels' : 'categories', label = kind === 'channel' ? 'Channel' : 'Category';
    TestBed.overrideProvider(ActivatedRoute, {useValue: {paramMap: routeParameters, queryParamMap: parameters,
      snapshot: {paramMap: routeParameters.value, queryParamMap: parameters.value, data: {accessKind: kind}}}});
    client.access.mockResolvedValueOnce({kind: 'scopes', scope_kind: kind,
      rows: Array.from({length: 26}, (_, index) => ({id: String(index), name: `Channel ${String(index).padStart(2, '0')}`, category_id: null})), next_cursor: 'page_v05-1'})
      .mockResolvedValueOnce({kind: 'scopes', scope_kind: kind, rows: [{id: channel, name: 'Zebra', category_id: null}], next_cursor: null});
    const f = TestBed.createComponent(CommunityAccessComponent); await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    await vi.waitFor(() => { f.detectChanges(); expect(root.querySelector('.pagination-range')?.textContent).toMatch(/of 27$/); });
    expect(client.access.mock.calls[1][1]).toMatchObject({kind: 'list_scopes', cursor: 'page_v05-1'});
    expect(root.querySelectorAll('table[hlmTable] tbody tr')).toHaveLength(25);
    expect(root.querySelector('.scope-list')).toBeNull();
    button(root, 'Next page').click(); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
    root.querySelector<HTMLButtonElement>(`[aria-label="Sort ${label} descending"]`)!.click(); await f.whenStable();
    expect(root.querySelector('tbody tr')?.textContent).toContain('Zebra');
    expect(root.querySelector('nav[hlmPagination]')?.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);
    const search = root.querySelector<HTMLInputElement>(`[aria-label="Search ${plural}"]`)!;
    search.value = 'missing'; search.dispatchEvent(new Event('input', {bubbles: true})); await f.whenStable();
    expect(root.querySelector('tbody')?.textContent).toContain(`No ${plural} match your search.`);
    search.value = 'zebra'; search.dispatchEvent(new Event('input', {bubbles: true})); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(root.querySelector('[aria-label="Edit access for Zebra"]')?.getAttribute('href')).toBe(`/a/c/alpha/community-management/roles/${plural}/` + channel);
    expect(root.querySelector('.details')).toBeNull();
  });

  it('pages users inside the dropdown and preserves the selection when discarding a draft is declined', async () => {
    const alice = {id: role, display_name: 'Alice', state: 'active', assignments: [], can_assign_roles: true};
    const bob = {...alice, id: 'e'.repeat(64), display_name: 'Bob'};
    client.members.mockImplementation(async (_id, op) => ({kind: 'members', rows: op.cursor ? [bob] : [alice], next_cursor: op.cursor ? null : 'next'}));
    const f = await mount(), root = f.nativeElement as HTMLElement;
    const picker = await openUsers(f);
    button(picker, 'More users').click(); await f.whenStable();
    expect(client.members).toHaveBeenLastCalledWith('alpha', expect.objectContaining({cursor: 'next'}));
    expect(picker.querySelectorAll('[brnComboboxItem]')).toHaveLength(2);
    picker.querySelector<HTMLElement>(`[data-value="${bob.id}"]`)!.click(); await f.whenStable();
    await vi.waitFor(() => { f.detectChanges(); expect(root.querySelector('#override-1')).not.toBeNull(); });
    expect(root.querySelector('.permission-editor')?.getAttribute('aria-label')).toContain('Bob');
    button(root.querySelector<HTMLElement>('#override-1')!, 'Block').click(); await f.whenStable();
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    const reopened = await openUsers(f);
    reopened.querySelector<HTMLElement>(`[data-value="${alice.id}"]`)!.click(); await f.whenStable();
    expect(confirm).toHaveBeenCalled();
    expect(root.querySelector('.permission-editor')?.getAttribute('aria-label')).toContain('Bob');
    expect(root.querySelector('#override-1 [aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Block');
    expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
  });

  it('ignores old member search results', async () => {
    const f = await mount(), root = f.nativeElement as HTMLElement;
    let finishOld!: (value: unknown) => void;
    client.members.mockImplementation(async (_id, op) => op.filter.search === 'old' ? await new Promise(resolve => finishOld = resolve)
      : {kind: 'members', rows: [{id: role, display_name: 'New result', state: 'active', assignments: []}], next_cursor: null});
    const picker = await openUsers(f), search = picker.querySelector<HTMLInputElement>('#access-member-search')!;
    search.value = 'old'; search.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.waitFor(() => expect(finishOld).toBeDefined());
    search.value = 'new'; search.dispatchEvent(new Event('input', {bubbles: true}));
    await vi.waitFor(() => { f.detectChanges(); expect(picker.textContent).toContain('New result'); });
    finishOld({kind: 'members', rows: [{id: role, display_name: 'Old result', state: 'active', assignments: []}], next_cursor: null});
    await f.whenStable(); expect(picker.textContent).not.toContain('Old result');
  });

  it.each(['table', 'header'] as const)('shows configured channel icons in the %s and reacts to icon changes', async location => {
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:channel-icon');
      static override revokeObjectURL = vi.fn();
    });
    try {
      const f = location === 'header' ? await mount() : TestBed.createComponent(CommunityAccessComponent); await f.whenStable();
      const container = location === 'header' ? '.access-heading' : 'tbody';
      await vi.waitFor(() => { f.detectChanges(); expect(f.nativeElement.querySelector(`${container} ng-icon[name="lucideHash"]`)).not.toBeNull(); });
      const root = f.nativeElement.querySelector(container) as HTMLElement;
      expect(boards.ensureChannelCatalog).toHaveBeenCalledOnce();
      expect(root.querySelector('ng-icon[name="lucideHash"]')).not.toBeNull();
      channels.set([{channelID: channel, kind: 'board', name: 'General', description: '', nsfw: false,
        mediaID: `attachment05_${'1'.repeat(64)}` as BoardChannel['mediaID'], stillMediaID: `attachment05_${'2'.repeat(64)}` as BoardChannel['stillMediaID']}]);
      await vi.waitFor(() => {
        f.detectChanges();
        expect(root.querySelector('img')?.getAttribute('src')).toBe('blob:channel-icon');
      });
      expect(boards.loadMedia).toHaveBeenCalledExactlyOnceWith(channel, `attachment05_${'2'.repeat(64)}`, false, undefined, true, expect.any(Function), undefined);
      expect(root.querySelector(location === 'header' ? 'h2' : '.channel-title')?.textContent).toContain('General');
      expect(root.querySelector('ng-icon[name="lucideHash"]')).toBeNull();
      channels.set([]); await f.whenStable();
      expect(root.querySelector('img')).toBeNull();
      expect(root.querySelector('ng-icon[name="lucideHash"]')).not.toBeNull();
      f.destroy();
    } finally { TestBed.resetTestingModule(); vi.unstubAllGlobals(); }
  });

  it('opens category deep links and saves category overrides without channel-only controls', async () => {
    const f = await mount('category');
    expect(f.nativeElement.querySelector('h2')?.textContent).toBe('General access');
    expect(f.nativeElement.querySelector('.access-heading-icon ng-icon')?.getAttribute('name')).toBe('lucideFolder');
    expect(f.nativeElement.querySelector('table[aria-labelledby="access-list-heading"]')).toBeNull();
    expect(client.access).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'list_scopes', scope_kind: 'category'}));
    expect(client.access).toHaveBeenCalledWith('alpha', expect.objectContaining({kind: 'read_overwrites', scope: {kind: 'category', id: category}}));
    expect(f.nativeElement.textContent).not.toContain('Inspect access');
    expect(f.nativeElement.textContent).not.toContain('Preview category settings');
    await edit(f);
    const footer = f.nativeElement.querySelector('.access-header-actions[aria-label="Category access actions"]');
    expect(footer.closest('.access-page-content')).toBeNull();
    expect((await axe.run(f.nativeElement, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    button(f.nativeElement, 'Save changes').click(); await f.whenStable();
    expect(client.access.mock.calls.find(([, op]) => op.kind === 'set_overwrite')?.[1]).toMatchObject({
      kind: 'set_overwrite', scope_id: category, expected_scope_revision: '3', value: {allow: '0', deny: '2'},
    });
  });

  it('writes three-state masks with exact target and lossless revision, and retries an uncertain save', async () => {
    const f = await mount(); await edit(f);
    expect(client.access.mock.calls.some(([, op]) => op.kind === 'read_overwrites' && op.target?.id === role && op.limit === 1)).toBe(true);
    const success = vi.spyOn(toast, 'success').mockReturnValue('saved');
    client.access.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    button(f.nativeElement, 'Save changes').click(); await f.whenStable();
    const mutation = client.access.mock.calls.at(-1)![1];
    expect(mutation).toMatchObject({kind: 'set_overwrite', expected_policy_revision: '9007199254740993', expected_scope_revision: '4', expected_overwrite_revision: null, target: {kind: 'role', id: role, revision: '7'}, value: {allow: '0', deny: '2'}});
    expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
    expect(f.componentInstance.isPending()).toBe(true);
    button(f.nativeElement, 'Retry save').click(); await f.whenStable();
    expect(client.access.mock.calls.filter(([, op]) => op.kind === 'set_overwrite').map(([, op]) => op)).toEqual([mutation, mutation]);
    expect(success).toHaveBeenCalledExactlyOnceWith('Access settings saved.', {});
    expect(f.nativeElement.textContent).not.toContain('Access settings saved');
    expect(f.nativeElement.querySelector('.rule-expand')?.getAttribute('aria-expanded')).toBe('true');
    expect(f.componentInstance.isPending()).toBe(false);
  });
  it('keeps Everyone expanded through a save and its policy refresh', async () => {
    const target = {kind: 'role' as const, id: 'protected:1', revision: '7'};
    const rule = {target, revision: '1', value: {allow: '2', deny: '0'}};
    const success = vi.spyOn(toast, 'success').mockReturnValue('saved');
    client.roles.mockResolvedValue({kind: 'roles', rows: [{...target, kind: 'everyone', name: 'Everyone', position: 0}]});
    const access = client.access.getMockImplementation()!;
    let finish!: () => void;
    client.access.mockImplementation(async (id, op) => {
      if (op.kind === 'read_overwrites') return {...page(), rows: [structuredClone(rule)]};
      if (op.kind === 'set_overwrite') {
        policyChanges.next();
        await new Promise<void>(resolve => { finish = resolve; });
        rule.value = op.value!;
        rule.revision = '2';
      }
      return access(id, op);
    });
    const f = await mount(), root = f.nativeElement as HTMLElement;
    const expand = button(root, 'View permissions for Everyone');
    expand.click(); await f.whenStable();
    button(root.querySelector('#override-1')!, 'Block').click(); await f.whenStable();
    button(root, 'Save changes').click(); f.detectChanges();
    expect(root.querySelector('.rule-expand')).toBe(expand);
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    finish();
    await vi.waitFor(() => {
      f.detectChanges();
      expect(root.querySelector('.access-layout')?.getAttribute('aria-busy')).toBe('false');
      expect(success).toHaveBeenCalledOnce();
    });
    expect(root.querySelector('.rule-expand')).toBe(expand);
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('#override-1 [aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Block');
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    expect(success).toHaveBeenCalledExactlyOnceWith('Access settings saved.', {});
    expect(root.textContent).not.toContain('Access settings saved');
  });
  it('places category syncing beside the add action and requires confirmation', async () => {
    const f = await mount(); vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true);
    await vi.waitFor(() => { f.detectChanges(); expect(button(f.nativeElement, 'Sync with category').disabled).toBe(false); });
    expect(f.nativeElement.querySelector('.access-section-heading').textContent).toContain('Sync with category');
    expect(f.nativeElement.querySelector('.category-settings')).toBeNull();
    button(f.nativeElement, 'Sync with category').click(); await f.whenStable();
    expect(client.access.mock.calls.some(([, op]) => op.kind === 'sync_channel' && op.expected_category_revision === '3' && op.synced)).toBe(true);
    expect((await axe.run(f.nativeElement, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('preserves a conflicting draft and lets the user discard it for the latest settings', async () => {
    const f = await mount(); await edit(f); client.access.mockResolvedValueOnce({kind: 'error', code: 'conflict'});
    button(f.nativeElement, 'Save changes').click(); await f.whenStable();
    expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
    expect(button(f.nativeElement, 'Save changes').disabled).toBe(true);
    expect(f.nativeElement.textContent).toContain('Access settings changed');
    button(f.nativeElement, 'Discard changes and use latest settings').click(); await f.whenStable();
    await vi.waitFor(() => { f.detectChanges(); expect(f.nativeElement.querySelector('#override-1 [aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Inherit'); });
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
  });
  it('ignores delayed data from a previous authenticated community', async () => {
    let finish!: (v: CommunityAccessResult) => void;
    client.access.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const f = TestBed.createComponent(CommunityAccessComponent); f.detectChanges(); scope.set({id: 'beta'});
    finish({kind: 'scopes', scope_kind: 'channel', rows: [{id: channel, name: 'Private old channel', category_id: null}], next_cursor: null});
    await f.whenStable(); expect(f.nativeElement.textContent).not.toContain('Private old channel');
  });

  it('revalidates a dirty override, retains it read-only, and clears it if scope access is denied',async()=>{
    const f=await mount();await edit(f);const root=f.nativeElement as HTMLElement;
    resyncs.next();await vi.waitFor(()=>{f.detectChanges();expect(root.querySelector('#override-1')).not.toBeNull();});
    expect(root.querySelector('#override-1 [aria-pressed="true"]')!.getAttribute('aria-label')).toBe('Block');
    expect(button(root,'Save changes').disabled).toBe(true);expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
    expect(client.access).toHaveBeenCalledWith('alpha',expect.objectContaining({kind:'read_overwrites',scope:{kind:'channel',id:channel},cursor:null}));
    client.access.mockImplementation(async(_id,op)=>op.kind==='list_scopes'?{kind:'scopes',scope_kind:'channel',rows:[],next_cursor:null}:{kind:'error',code:'unauthorized'});
    resyncs.next();await vi.waitFor(()=>{f.detectChanges();expect(root.querySelector('#override-1')).toBeNull();});
    expect(root.querySelector('#override-1')).toBeNull();expect(root.textContent).not.toContain('Helpers');expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
  });
  it('preserves an uncertain operation across resync and retries its exact contents',async()=>{
    const f=await mount();await edit(f);client.access.mockResolvedValueOnce({kind:'error',code:'commit_ambiguous'});
    button(f.nativeElement,'Save changes').click();await f.whenStable();const mutation=client.access.mock.calls.at(-1)![1];
    resyncs.next();await vi.waitFor(()=>{f.detectChanges();expect(button(f.nativeElement,'Retry save').disabled).toBe(false);});
    button(f.nativeElement,'Retry save').click();await f.whenStable();
    expect(client.access.mock.calls.filter(([,op])=>op.kind==='set_overwrite').map(([,op])=>op)).toEqual([mutation,mutation]);
  });
  it('clears loaded drafts on lock and ignores an old same-community route read',async()=>{
    const f=await mount();await edit(f);scope.set(null);await f.whenStable();
    expect(f.nativeElement.querySelector('#override-1')).toBeNull();expect(f.nativeElement.textContent).not.toContain('Helpers');
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    scope.set({id:'alpha'});await f.whenStable();
    await vi.waitFor(() => { f.detectChanges(); expect(f.nativeElement.querySelector('.saved-access')).not.toBeNull(); });
    const existing=client.access.getMockImplementation()!;
    const secondChannel='scope_'+'b'.repeat(51)+'a';
    client.access.mockImplementation(async(id,op)=>op.kind==='list_scopes'?{kind:'scopes',scope_kind:op.scope_kind,rows:[{id:channel,name:'General',category_id:null},{id:secondChannel,name:'Second',category_id:null}],next_cursor:null}:existing(id,op));
    let resolve!:(r:CommunityAccessResult)=>void;client.access.mockImplementationOnce(()=>new Promise(done=>resolve=done));
    resyncs.next();routeParameters.next(convertToParamMap({channelId:secondChannel}));
    await vi.waitFor(()=>{f.detectChanges();expect(client.access.mock.calls.some(([,op])=>op.kind==='read_overwrites'&&op.scope.id===secondChannel)).toBe(true);});
    resolve({...page(),rows:[{target:{kind:'member',id:role},revision:'1',value:{allow:'0',deny:'1'}}]});await f.whenStable();
    await vi.waitFor(() => { f.detectChanges(); expect(f.nativeElement.querySelector('.saved-rules')).not.toBeNull(); });
    expect(f.nativeElement.querySelector('.saved-rules')!.textContent).not.toContain(role.slice(0,12));
  });
});
