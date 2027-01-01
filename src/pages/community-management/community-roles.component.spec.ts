import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {AppNotificationService} from '@core/services/app-notification.service';
import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {Subject} from 'rxjs';
import {signal} from '@angular/core';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityRolesComponent} from './community-roles.component';
import {CommunityManagementContext} from './community-management-context';
import {COMMUNITY_MANAGEMENT_ROUTES} from './community-management.routes';
import {ADMIN_HOST, CommunityAdminClient} from '@core/services/community-admin-client';
import {managementUserDisplayProviders} from './management-controls.testing';
import {CommunityMember, CommunityMemberOperation, CommunityMemberPage, CommunityMemberResult, CommunityRole, CommunityRoleCatalog, CommunityRoleOperation, CommunityRoleResult} from '@core/interfaces/community-admin-api';

const role = (id: string, position: number, name: string, kind: CommunityRole['kind'] = 'custom'): CommunityRole =>
  ({id: id.repeat(64), kind, name, position, description: '', color: null, permissions: '1', mentionable: false, display_separately: false, revision: '7'});
const catalog = (): CommunityRoleCatalog => ({kind: 'roles', rows: [role('1', 0, 'everyone', 'everyone'), role('2', 2, 'Helpers'), role('3', 3, 'Hosts'), role('4', 4294967295, 'owner', 'owner')],
  policy_revision: '9007199254740993', governance_revision: '8', can_manage: true, highest_position: 4294967295, delegable_permissions: '1099503239167'});
const member = (id: string, roles: string[]): CommunityMember => ({id, display_name: id, state: 'active', can_assign_roles: false,
  assignments: roles.map(role => ({role_id: role.repeat(64), revision: '1'}))});
const members = (rows: CommunityMember[], next_cursor: string | null = null, total_matches = rows.length): CommunityMemberPage =>
  ({...catalog(), kind: 'members', rows, next_cursor, total_matches});

describe('Community roles editor', () => {
  const policyChanges = new Subject<void>();
  const resyncs = new Subject<void>();
  const scope = signal<object | null>({id: 'alpha'});
  const client = {roles: vi.fn<(id: string, operation: CommunityRoleOperation) => Promise<CommunityRoleResult>>(),
    members: vi.fn<(id: string, operation: CommunityMemberOperation) => Promise<CommunityMemberResult>>()};
  beforeEach(() => {
    vi.restoreAllMocks(); client.roles.mockReset(); client.members.mockReset(); scope.set({id: 'alpha'});
    client.members.mockImplementation(async (_id, operation) => members([member('owner', ['1', '4']), member('helper', ['1', '2'])]
      .filter(member => operation.kind === 'list_members' && (!operation.filter.role_id || member.assignments.some(assignment => assignment.role_id === operation.filter.role_id)))));
    client.roles.mockImplementation(async (_id, operation) => operation.kind === 'list_roles' ? catalog()
      : {kind: 'saved', operation_id: operation.operation_id, policy_revision: '9007199254740994', exact_replay: false});
    TestBed.configureTestingModule({providers: [...managementUserDisplayProviders, provideRouter([{path: 'a/c/:communityId/community-management', children: COMMUNITY_MANAGEMENT_ROUTES}]), {provide: CommunityManagementContext, useValue: {scope, policyChanges, resyncs}}, {provide: CommunityAdminClient, useValue: client}]});
  });
  async function mount(path = 'roles') {
    const harness = await RouterTestingHarness.create(`/a/c/alpha/community-management/${path}`);
    await harness.fixture.whenStable();
    return {nativeElement: harness.fixture.nativeElement as HTMLElement,
      get componentInstance(): CommunityRolesComponent { return harness.routeDebugElement!.componentInstance; },
      whenStable: () => harness.fixture.whenStable(), destroy: () => harness.fixture.destroy()};
  }
  function button(root: HTMLElement, label: string): HTMLButtonElement {
    const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(button => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === label);
    if (!found) throw new Error(`Missing button ${label}`); return found;
  }
  function input(root: HTMLElement, selector: string, value: string) {
    const field = root.querySelector<HTMLInputElement>(selector)!; field.value = value; field.dispatchEvent(new Event('input', {bubbles: true}));
  }

  it('shows verified role names before member counts arrive and keeps editing locked', async () => {
    let finish!: (value: CommunityMemberResult) => void;
    client.members.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const f = await mount();
    try {
      expect(f.nativeElement.textContent).toContain('Helpers');
      expect(button(f.nativeElement, 'Create role').disabled).toBe(true);
      finish(members([]));
      await vi.waitFor(() => expect(button(f.nativeElement, 'Create role').disabled).toBe(false));
    } finally { f.destroy(); }
  });

  it('shows the managed bot name and active count on direct Roles navigation after a removal', async () => {
    const bot = 'pid_' + 'a'.repeat(52);
    const active = {identityId: bot, state: 'active', managedBotRole: true, profile: {displayName: 'Morsbot'}};
    const removed = {identityId: 'pid_' + 'b'.repeat(51) + 'a', state: 'removed'};
    const host = {
      message: {sync: async () => ({hasMore: false})},
      roles: {list: async () => ({scopeId: 'alpha', revision: '7', roles: {
        ['bot:' + bot]: {name: bot, members: [bot], position: 2, revision: '1', permissions: '1',
          appearance: {color: null, iconImage: null, description: '', mentionable: false, displaySeparately: false}},
      }})},
      channel: {capabilities: async () => ({scopeId: 'alpha', communityRevision: '7',
        permissions: 2 ** 31 + 2 ** 19, highestRolePosition: 4294967295})},
      community: {
        ownership: async () => ({revision: '7', owner: 'owner'}),
        members: async ({includeRemoved}: {includeRemoved: boolean}) => ({
          scopeId: 'alpha', communityRevision: '7', hasMore: false,
          items: includeRemoved ? [active, removed] : [active], totalMatches: includeRemoved ? 2 : 1,
        }),
      },
      server: {session: async () => ({identityId: 'owner'})},
    };
    TestBed.overrideProvider(ADMIN_HOST, {useValue: () => host});
    TestBed.overrideProvider(CommunityAdminClient, {useFactory: () => new CommunityAdminClient()});
    const f = await mount();
    await vi.waitFor(() => expect(f.componentInstance['busy']()).toBe(false));
    await f.whenStable();
    expect(f.componentInstance['error']()).toBeNull();
    expect(f.nativeElement.querySelector('.role-title')?.textContent?.trim()).toBe('Morsbot');
    expect(f.nativeElement.querySelector('[data-role-users]')?.textContent?.trim()).toBe('1');
    const directory = await TestBed.inject(CommunityAdminClient).members('alpha',
      {kind: 'list_members', filter: {search: '', role_id: null, state: null}, cursor: null, limit: 50});
    expect(directory).toMatchObject({kind: 'members', total_matches: 2});
  });

  it('keeps internal bot identities out of Roles when the directory is unavailable', async () => {
    const id = 'pid_' + 'a'.repeat(52);
    client.roles.mockResolvedValue({...catalog(), rows: [{...role('b', 2, id, 'bot'), id: 'bot:' + id}]});
    client.members.mockResolvedValue({kind: 'error', code: 'unavailable'});
    const f = await mount();
    expect(f.nativeElement.querySelector('.role-title')?.textContent?.trim()).toBe('Managed bot');
    expect(f.nativeElement.textContent).not.toContain(id);
  });

  it('opens the named installation role with exactly its granted permissions and its own member',async()=>{
    const bot={...member('bot-identity',[]),display_name:'Morsbot',managedBotRole:true};
    const managed={...role('b',4294967294,'Morsbot','bot'),id:'bot:'+bot.id,permissions:'3'};
    client.members.mockResolvedValue(members([{...bot,assignments:[{role_id:managed.id,revision:managed.revision}]}]));
    client.roles.mockResolvedValue({...catalog(),rows:[...catalog().rows.slice(0,-1),managed,catalog().rows.at(-1)!]});
    const f=await mount('roles/'+managed.id);
    expect(f.componentInstance['selected']()).toEqual(managed);
    expect(f.componentInstance['roleMembers']()?.map(m=>m.id)).toEqual([bot.id]);
    expect(f.componentInstance['mask']()).toBe(3n);
    expect(f.componentInstance['editable']()).toBe(false);
  });

  it('ranks the managed bot role between Owner and custom roles and permits owner moves',async()=>{
    const managed={...role('b',4294967294,'Morsbot','bot'),id:'bot:bot-identity'};
    client.roles.mockResolvedValue({...catalog(),rows:[...catalog().rows.slice(0,-1),managed,catalog().rows.at(-1)!]});
    const f=await mount();
    const cells=Array.from(f.nativeElement.querySelectorAll('span[title="1 is the highest priority"]'));
    expect(cells.map(cell=>cell.textContent?.trim())).toEqual(['1','2','3','4','5']);
    expect(cells[1].closest('tr')?.textContent).toContain('Morsbot');
    expect(f.nativeElement.querySelector<HTMLButtonElement>('[aria-label="Move Morsbot lower"]')?.disabled).toBe(false);
    expect(f.nativeElement.querySelector<HTMLButtonElement>('[aria-label="Move everyone higher"]')?.disabled).toBe(false);
  });

  it('offers an accessible image upload in the role editor', async () => {
    const f = await mount('roles/' + '2'.repeat(64));
    expect(f.nativeElement.querySelector('input#role-icon[type=file]')).not.toBeNull();
    expect(f.nativeElement.querySelector('label[for=role-icon]')?.textContent).toContain('Role icon');
  });

  it('tracks the role icon picker until selection or cancellation', async () => {
    const f = await mount('roles/' + '2'.repeat(64));
    const input = f.nativeElement.querySelector<HTMLInputElement>('#role-icon')!;
    input.addEventListener('click', event => event.preventDefault());
    const tracker = TestBed.inject(NativeDialogTracker);
    for (const outcome of ['change', 'cancel']) {
      button(f.nativeElement, 'Upload icon').click();
      expect(tracker.blurExempt()).toBe(true);
      input.dispatchEvent(new Event(outcome));
      await f.whenStable();
      expect(tracker.blurExempt()).toBe(false);
    }
  });

  it.each([['Interact with bot embeds', 42n], ['Render links', 43n]] as const)('lets a role manager grant %s independently', async (label, bit) => {
    client.roles.mockImplementation(async (_id, operation) => operation.kind === 'list_roles'
      ? {...catalog(), highest_position: 3, delegable_permissions: String(1n << bit)}
      : {kind: 'saved', operation_id: operation.operation_id, policy_revision: '9007199254740994', exact_replay: false});
    const f = await mount('roles/' + '2'.repeat(64)), root = f.nativeElement;
    const toggle = Array.from(root.querySelectorAll<HTMLLabelElement>('label'))
      .find(item => item.textContent?.trim() === label)!.querySelector<HTMLButtonElement>('[role=checkbox]')!;
    expect(toggle.disabled).toBe(false);
    toggle.click(); await f.whenStable();
    button(root, 'Save role').click(); await f.whenStable();
    expect(client.roles.mock.calls.find(([, op]) => op.kind === 'update_role')?.[1])
      .toMatchObject({role: {permissions: String((1n << bit) | 1n)}});
  });

  it('counts all active member pages, includes the owner in everyone, and sorts counts numerically', async () => {
    client.members.mockResolvedValueOnce(members([member('owner', ['4'])], 'page_v05-1', 12))
      .mockResolvedValueOnce(members(Array.from({length: 11}, (_, index) => member(`member-${index}`, index < 2 ? ['2', '3'] : ['2'])), null, 12));
    const f = await mount(), root: HTMLElement = f.nativeElement;
    const count = (name: string) => Array.from(root.querySelectorAll('tbody tr')).find(row => row.querySelector('td')?.textContent?.trim() === name)?.querySelector('[data-role-users]')?.textContent?.trim();
    expect(count('everyone')).toBe('12'); expect(count('owner')).toBe('1');
    expect(count('Helpers')).toBe('11'); expect(count('Hosts')).toBe('2');
    expect(client.members.mock.calls[1][1]).toMatchObject({kind: 'list_members', cursor: 'page_v05-1', filter: {state: 'active'}});
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Users ascending"]')!.click(); await f.whenStable();
    expect(Array.from(root.querySelectorAll('[data-role-users]')).map(cell => cell.textContent?.trim())).toEqual(['1', '2', '11', '12']);
    client.members.mockResolvedValue(members([member('owner', ['4'])]));
    policyChanges.next(); await f.whenStable();
    expect(count('everyone')).toBe('1'); expect(count('Helpers')).toBe('0');
    expect(Array.from(root.querySelectorAll('[data-role-users]')).map(cell => cell.textContent?.trim())).toEqual(['0', '0', '1', '1']);
  });

  it('does not present unavailable or inconsistent member counts as zero', async () => {
    client.members.mockResolvedValueOnce({...members([]), governance_revision: '9'});
    const f = await mount(), root: HTMLElement = f.nativeElement;
    expect(root.querySelector('tbody')?.textContent).toContain('Helpers');
    expect(Array.from(root.querySelectorAll('[data-role-users]')).map(cell => cell.textContent?.trim())).toEqual(['—', '—', '—', '—']);
    client.members.mockResolvedValueOnce({kind: 'error', code: 'unauthorized'});
    policyChanges.next(); await f.whenStable();
    expect(root.querySelector('[data-role-users]')?.getAttribute('title')).toBe('User count unavailable');
  });

  it('creates a role with lossless permission and policy values, and keeps owner permissions protected', async () => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    expect(root.querySelector('form')).toBeNull();
    button(root, 'Create role').click(); await f.whenStable();
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/roles/new');
    expect(root.querySelector('table')).toBeNull();
    input(root, '#role-name', 'Coordinators');
    const picker = root.querySelector<HTMLInputElement>('input[type="color"]')!;
    expect(picker.disabled).toBe(false);
    input(root, 'input[type="color"]', '#7c3aed'); await f.whenStable();
    expect(root.querySelector<HTMLInputElement>('#role-color')?.value).toBe('#7c3aed');
    const admin = Array.from(root.querySelectorAll<HTMLLabelElement>('label')).find(label => label.textContent?.trim() === 'Administrator')!.querySelector<HTMLButtonElement>('[role=checkbox]')!;
    admin.click(); await f.whenStable();
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    button(root, 'Create role').click(); await f.whenStable();
    const op = client.roles.mock.calls.find(([, op]) => op.kind === 'create_role')![1];
    expect(op).toMatchObject({expected_policy_revision: '9007199254740993', role: {name: 'Coordinators', color: '#7c3aed', permissions: '549755813888'}});
    if (op.kind !== 'create_role') throw new Error('Expected role creation');
    expect(op.role).not.toHaveProperty('position');
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/roles');
    const owner = root.querySelectorAll<HTMLButtonElement>('.role-select')[0]; owner.click(); await f.whenStable();
    expect(TestBed.inject(Router).url).toBe(`/a/c/alpha/community-management/roles/${'4'.repeat(64)}`);
    expect(root.querySelector('table')).toBeNull();
    expect(root.textContent).not.toContain('Built-in permissions and role settings are protected');
    expect(root.querySelector('fieldset')?.disabled).toBe(false);
    expect(root.querySelector<HTMLInputElement>('input[type="color"]')?.disabled).toBe(false);
    expect(root.querySelector<HTMLInputElement>('#role-name')?.disabled).toBe(true);
    expect([...root.querySelectorAll<HTMLButtonElement>('.permission-group [role=checkbox]')].every(control => control.disabled)).toBe(true);
    input(root, '#role-description', 'Owner description');
    input(root, 'input[type="color"]', '#123456'); await f.whenStable();
    button(root, 'Save role').click(); await f.whenStable();
    expect(client.roles).toHaveBeenCalledWith('alpha', expect.objectContaining({kind:'update_role',role:expect.objectContaining({kind:'owner',name:'owner',permissions:'1',description:'Owner description',color:'#123456'})}));
  });

  it('creates below a managed bot boundary even when there is no numeric gap', async () => {
    client.roles.mockImplementation(async (_id, operation) => operation.kind === 'list_roles'
      ? {...catalog(), rows: [role('1', 0, 'everyone', 'everyone'), role('2', 1, 'Bot', 'bot'), role('4', 4294967295, 'owner', 'owner')], highest_position: 1}
      : {kind: 'saved', operation_id: operation.operation_id, policy_revision: '9007199254740994', exact_replay: false});
    const f = await mount('roles/new'), root = f.nativeElement;
    input(root, '#role-name', 'New role'); await f.whenStable();
    button(root, 'Create role').click(); await f.whenStable();
    const operation = client.roles.mock.calls.find(([, operation]) => operation.kind === 'create_role')?.[1];
    expect(operation).toMatchObject({kind: 'create_role', role: {name: 'New role'}});
    if (operation?.kind !== 'create_role') throw new Error('Expected role creation');
    expect(operation.role).not.toHaveProperty('position');
  });

  it('lists every page of role members and updates the list without losing a role draft', async () => {
    client.members.mockResolvedValueOnce(members([member('Alex', ['2'])], 'page_v05-1', 2))
      .mockResolvedValueOnce(members([member('Blair', ['2'])], null, 2));
    const f = await mount(`roles/${'2'.repeat(64)}`), root = f.nativeElement;
    const sidebar = () => root.querySelector<HTMLElement>('.role-members')!;
    expect(sidebar().querySelectorAll('user-display')).toHaveLength(2);
    expect(sidebar().textContent).toContain('Alex'); expect(sidebar().textContent).toContain('Blair');
    expect(client.members.mock.calls[1][1]).toMatchObject({cursor: 'page_v05-1', filter: {role_id: '2'.repeat(64), state: 'active'}});
    expect(root.textContent).not.toContain('View members with this role');
    input(root, '#role-name', 'My draft'); await f.whenStable();
    client.members.mockResolvedValueOnce(members([member('Casey', ['2'])]));
    policyChanges.next(); await f.whenStable();
    expect(sidebar().textContent).toContain('Casey'); expect(sidebar().textContent).not.toContain('Alex');
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('My draft');
  });

  it('includes implicit everyone members and distinguishes an empty list from an unavailable list', async () => {
    client.members.mockResolvedValueOnce(members([member('owner', ['4']), member('newcomer', [])]));
    const f = await mount(`roles/${'1'.repeat(64)}`), root = f.nativeElement;
    expect(root.querySelectorAll('.role-members user-display')).toHaveLength(2);
    expect(client.members.mock.calls[0][1]).toMatchObject({filter: {role_id: null, state: 'active'}});
    client.members.mockResolvedValueOnce(members([]));
    resyncs.next(); await f.whenStable();
    expect(root.querySelector('.role-members')?.textContent).toContain('No members have this role yet.');
    client.members.mockResolvedValueOnce({...members([]), governance_revision: '9'});
    resyncs.next(); await f.whenStable();
    expect(root.querySelector('.role-members')?.textContent).toContain('Members are unavailable right now.');
    expect(root.querySelector('.role-members')?.textContent).not.toContain('No members');
  });

  it('re-enables the color picker after a live catalog refresh', async () => {
    const f = await mount('roles/new'), root = f.nativeElement;
    let finish!: (result: CommunityRoleResult) => void;
    const refreshed = new Promise<CommunityRoleResult>(resolve => { finish = resolve; });
    client.roles.mockReturnValueOnce(refreshed);
    policyChanges.next(); await f.whenStable();
    expect(root.querySelector<HTMLInputElement>('input[type="color"]')?.disabled).toBe(true);
    finish(catalog()); await refreshed; await f.whenStable();
    expect(root.querySelector<HTMLInputElement>('input[type="color"]')?.disabled).toBe(false);
  });

  it('preserves the draft on conflict and retries ambiguous saves with the exact operation', async () => {
    const notify = vi.spyOn(TestBed.inject(AppNotificationService), 'sendAppNotification').mockReturnValue('saved-toast');
    const f = await mount(`roles/${'2'.repeat(64)}`), root: HTMLElement = f.nativeElement;
    input(root, '#role-name', 'New helpers');
    client.roles.mockResolvedValueOnce({kind: 'error', code: 'conflict'});
    root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})); await f.whenStable();
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('New helpers'); expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
    client.roles.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})); await f.whenStable();
    const original = client.roles.mock.calls.at(-1)![1];
    await TestBed.inject(Router).navigateByUrl('/a/c/alpha/community-management/roles');
    expect(TestBed.inject(Router).url).toBe(`/a/c/alpha/community-management/roles/${'2'.repeat(64)}`);
    button(root, 'Retry same operation').click(); await f.whenStable();
    expect(client.roles.mock.calls.at(-2)![1]).toEqual(original);
    expect(notify).toHaveBeenCalledExactlyOnceWith({level: 'success', message: 'Role changes saved.'});
    expect(root.textContent).not.toContain('Role changes saved');
  });

  // Includes a full axe scan after restoring the entire permission list.
  it('orders only editable custom roles and filters permissions without dropping selections', {timeout: 20_000}, async () => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    root.querySelector<HTMLButtonElement>('[aria-label="Move Helpers higher"]')!.click(); await f.whenStable();
    expect(client.roles.mock.calls.find(([, op]) => op.kind === 'reorder_roles')![1]).toMatchObject({roles: [{id: '3'.repeat(64), expected_revision: '7'}, {id: '2'.repeat(64), expected_revision: '7'}]});
    root.querySelectorAll<HTMLButtonElement>('.role-select')[2].click(); await f.whenStable();
    input(root, '#permission-search', 'Storage'); await f.whenStable(); expect(root.textContent).not.toContain('Send messages');
    input(root, '#permission-search', ''); await f.whenStable();
    expect(Array.from(root.querySelectorAll('label')).find(label => label.textContent?.trim() === 'View channels')!.querySelector('[role=checkbox]')!.getAttribute('aria-checked')).toBe('true');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });

  it('discards delayed data after the authenticated community scope changes', async () => {
    let finish!: (result: CommunityRoleResult) => void;
    client.roles.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const f = TestBed.createComponent(CommunityRolesComponent); f.detectChanges(); scope.set({id: 'beta'}); finish(catalog()); await f.whenStable();
    expect(f.nativeElement.textContent).not.toContain('Helpers');
  });
  it('refreshes clean roles and the selected editor after a verified policy change', async () => {
    const f = await mount(`roles/${'2'.repeat(64)}`), root: HTMLElement = f.nativeElement;
    const updated = catalog(); updated.rows[1] = {...updated.rows[1], name: 'New helpers', revision: '8'};
    client.roles.mockResolvedValueOnce(updated);
    policyChanges.next(); await f.whenStable();
    expect(client.roles).toHaveBeenCalledTimes(2);
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('New helpers');
    expect(root.textContent).not.toContain('Roles or membership changed');
  });

  it('preserves a dirty editor draft across live changes, then discards to the latest role', async () => {
    const f = await mount(`roles/${'2'.repeat(64)}`), root: HTMLElement = f.nativeElement;
    input(root, '#role-name', 'My draft'); await f.whenStable();
    const updated = catalog(); updated.rows[1] = {...updated.rows[1], name: 'New helpers', revision: '8'};
    client.roles.mockResolvedValueOnce(updated);
    policyChanges.next(); await f.whenStable();
    expect(client.roles).toHaveBeenCalledTimes(2);
    expect(root.querySelector('table')).toBeNull();
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('My draft');
    expect(root.textContent).toContain('Roles or membership changed');
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')).toBeNull();
    expect(root.textContent).not.toContain('Refresh roles');
    button(root, 'Discard changes').click(); await f.whenStable();
    expect(client.roles).toHaveBeenCalledTimes(2);
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('New helpers');
    expect(root.querySelector('fieldset')?.disabled).toBe(false);
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
  });

  it('uses management table sorting, filtering, pagination, and row actions', async () => {
    const many = catalog();
    many.rows.splice(3, 0, ...Array.from({length: 26}, (_, index) => role((index + 10).toString(16), index + 4, `Role ${index.toString().padStart(2, '0')}`)));
    client.roles.mockResolvedValueOnce(many);
    const f = await mount(), root: HTMLElement = f.nativeElement;
    expect(root.querySelectorAll('table[hlmTable] tbody tr')).toHaveLength(25);
    expect(root.querySelector('nav[hlmPagination]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Filter Type"]')).not.toBeNull();
    expect(root.querySelector('tbody tr')?.textContent).toContain('owner');
    button(root, 'Next page').click(); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(root.querySelector('nav')?.textContent).toMatch(/26\u2013\d+ of \d+/);
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Role ascending"]')!.click(); await f.whenStable();
    expect(root.querySelector('nav')?.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);
    expect(root.querySelector('tbody tr')?.textContent).toContain('everyone');
    input(root, '#role-search', 'Hosts'); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(root.querySelector('[aria-label="Edit Hosts"]')).not.toBeNull();
    expect(root.textContent).not.toContain('Refresh roles');
    input(root, '#role-search', 'Missing role'); await f.whenStable();
    expect(root.querySelector('tbody')?.textContent).toContain('No roles match these filters.');
  });

  it('refreshes roles on resync and closes a deleted role after discarding its draft', async () => {
    const f = await mount(`roles/${'2'.repeat(64)}`), root: HTMLElement = f.nativeElement;
    input(root, '#role-name', 'My draft'); await f.whenStable();
    const updated = catalog(); updated.rows.splice(1, 1);
    client.roles.mockResolvedValueOnce(updated);
    resyncs.next(); await f.whenStable();
    expect(client.roles).toHaveBeenCalledTimes(2);
    expect(root.querySelector('table')).toBeNull();
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('My draft');
    button(root, 'Discard changes').click(); await f.whenStable();
    expect(root.querySelector('#role-name')).toBeNull();
    expect(root.textContent).toContain('This role no longer exists');
    f.destroy(); resyncs.next();
    expect(client.roles).toHaveBeenCalledTimes(2);
  });

  it('guards the back link against losing a draft and returns to the table after confirmation', async () => {
    const f = await mount('roles/new'), root = f.nativeElement;
    input(root, '#role-name', 'Unsaved role'); await f.whenStable();
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    const back = () => root.querySelector<HTMLAnchorElement>('[aria-label="Back to roles"]')!;
    back().click(); await f.whenStable();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/roles/new');
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('Unsaved role');
    confirm.mockResolvedValue(true); back().click(); await f.whenStable();
    expect(TestBed.inject(Router).url).toBe('/a/c/alpha/community-management/roles');
    expect(root.querySelector('table')).not.toBeNull(); expect(root.querySelector('form')).toBeNull();
  });

  it('loads direct role links, changes role parameters, and handles a missing role without a blank create form', async () => {
    const f = await mount(`roles/${'4'.repeat(64)}`), root = f.nativeElement;
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('owner');
    expect(client.members).toHaveBeenCalledWith('alpha', expect.objectContaining({filter: {search: '', role_id: '4'.repeat(64), state: 'active'}}));
    await TestBed.inject(Router).navigateByUrl(`/a/c/alpha/community-management/roles/${'2'.repeat(64)}`); await f.whenStable();
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('Helpers');
    expect(root.querySelector('fieldset')?.disabled).toBe(false);
    await TestBed.inject(Router).navigateByUrl('/a/c/alpha/community-management/roles/missing'); await f.whenStable();
    expect(root.textContent).toContain('This role no longer exists'); expect(root.querySelector('form')).toBeNull();
  });

  it('coalesces updates during a read and discards the superseded response', async () => {
    const f = await mount(), root: HTMLElement = f.nativeElement;
    let finish!: (value: CommunityRoleResult) => void;
    client.roles.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    policyChanges.next(); policyChanges.next(); policyChanges.next();
    expect(client.roles).toHaveBeenCalledTimes(2);
    const old = catalog(); old.rows[1] = {...old.rows[1], name: 'Superseded role'};
    finish(old); await f.whenStable();
    expect(client.roles).toHaveBeenCalledTimes(3);
    expect(root.textContent).not.toContain('Superseded role');
    expect(root.textContent).toContain('Helpers');
    f.destroy(); policyChanges.next();
    expect(client.roles).toHaveBeenCalledTimes(3);
  });

});
