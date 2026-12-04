import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {chooseSelect, openSelect} from './management-controls.testing';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute} from '@angular/router';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityModerationDefinitionsComponent} from './community-moderation-definitions.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {SdkMessageBoardClient} from '@core/testing/sdk-message-board-client';
import {DefinitionKind, DefinitionPage, ModerationDefinition, ModerationOperation, ModerationResult} from '@core/interfaces/community-moderation-api';
const preset: ModerationDefinition = {id: 'a'.repeat(64), version: '4', name: 'First warning', description: '', enabled: true, details: {kind: 'default', action: {kind: 'warning'}, public_reason: 'Be respectful', private_guidance: 'Review context'}};
const page = (kind: DefinitionKind): DefinitionPage => ({kind: 'page', definition_kind: kind, rows: kind === 'default' ? [preset] : [], next_cursor: null, catalog_revision: '9007199254740993', policy_revision: '2'});
const resyncs = new Subject<void>();
describe('Moderation definition editors', () => {
  const scope = signal<object | null>({id: 'alpha'});
  const client = {request: vi.fn<(id: string, op: ModerationOperation) => Promise<ModerationResult>>()};
  beforeEach(() => {
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    TestBed.configureTestingModule({providers: [{provide: ActivatedRoute, useValue: {snapshot: {data: {}}}}, {provide: SdkMessageBoardClient, useValue: {channelSettings: vi.fn().mockResolvedValue([])}}]});
    vi.restoreAllMocks(); client.request.mockReset(); scope.set({id: 'alpha'});
    client.request.mockImplementation(async (_id, op) => op.kind === 'list' ? page(op.definition_kind)
      : op.kind === 'save' ? {kind: 'saved', operation_id: op.operation_id, catalog_revision: '9007199254740994', version: op.value.version, exact_replay: false} : {kind: 'version', value: preset});
    TestBed.configureTestingModule({providers: [{provide: CommunityManagementContext, useValue: {scope,resyncs}}, {provide: CommunityModerationClient, useValue: client}, {provide: CommunityAdminClient, useValue: {access: vi.fn().mockResolvedValue({kind: 'scopes', rows: [], next_cursor: null})}}]});
  });
  function button(root: HTMLElement, label: string) { const b = [...root.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label); if (!b) throw Error(label); return b; }
  function input(root: HTMLElement, selector: string, value: string, event = 'input') { const el = root.querySelector<HTMLInputElement>(selector)!; el.value = value; el.dispatchEvent(new Event(event, {bubbles: true})); }
  async function mount() { const f = TestBed.createComponent(CommunityModerationDefinitionsComponent); await f.whenStable(); return f; }
  it('automatically loads every channel page when opening a punishment editor', async () => {
    const access = vi.mocked(TestBed.inject(CommunityAdminClient).access);
    access.mockResolvedValueOnce({kind: 'scopes', rows: [{id: 'a'.repeat(64), name: 'First channel'}], next_cursor: 'next'} as never);
    access.mockResolvedValueOnce({kind: 'scopes', rows: [{id: 'b'.repeat(64), name: 'Second channel'}], next_cursor: null} as never);
    const f = await mount();
    button(f.nativeElement, 'Edit First warning').click(); await f.whenStable();
    expect(access).toHaveBeenCalledTimes(2);
    expect(access.mock.calls[1][1]).toMatchObject({kind: 'list_scopes', cursor: 'next'});
    expect((f.componentInstance as any).channels()).toHaveLength(2);
    expect(document.querySelector('hlm-dialog-content')?.textContent).not.toContain('Load channels');
  });

  it('adds and edits a message report type through the table dialogs', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    let saved: ModerationDefinition[] = [];
    client.request.mockImplementation(async (_id, op) => {
      if (op.kind === 'list') return op.definition_kind === 'default' ? page('default') : {...page('offence'), rows: saved};
      if (op.kind === 'save') {
        saved = [op.value];
        return {kind: 'saved', operation_id: op.operation_id, catalog_revision: '9007199254740994', version: op.value.version, exact_replay: false};
      }
      return {kind: 'error', code: 'unavailable'};
    });
    const f = await mount(), root = f.nativeElement as HTMLElement;
    button(root, 'Add report type').click(); await f.whenStable();
    let dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(dialog, '#definition-name', 'Spam'); input(dialog, '#definition-description', 'Unwanted or repeated messages');
    button(dialog, 'Add report type').click(); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('tbody')?.textContent).toContain('Spam');});
    expect(document.querySelector('hlm-dialog-content')).toBeNull();
    expect(saved[0]).toMatchObject({version: '1', enabled: true, name: 'Spam', description: 'Unwanted or repeated messages', details: {kind: 'offence', targets: ['post'], default: null}});
    root.querySelector<HTMLButtonElement>('[aria-label="Edit Spam"]')!.click(); await f.whenStable();
    dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    expect(dialog.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Spam');
    expect(dialog.querySelector<HTMLTextAreaElement>('#definition-description')!.value).toBe('Unwanted or repeated messages');
    input(dialog, '#definition-name', 'Repeated spam'); input(dialog, '#definition-description', 'Repeated unwanted messages');
    dialog.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click(); await f.whenStable();
    button(dialog, 'Save changes').click(); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('tbody')?.textContent).toContain('Repeated spam');});
    const mutations = client.request.mock.calls.filter(([, op]) => op.kind === 'save').map(([, op]) => op);
    expect(mutations[1]).toMatchObject({expected_version: '1', value: {id: saved[0].id, version: '2', enabled: false, details: {kind: 'offence', targets: ['post']}}});
    expect(root.querySelector('tbody')?.textContent).toContain('Disabled');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });

  it('preserves existing offence targets and default references while editing a message type', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    const offence: ModerationDefinition = {id: 'b'.repeat(64), version: '3', name: 'Harassment', description: 'Repeated abuse', enabled: true,
      details: {kind: 'offence', targets: ['member', 'post', 'attachment'], default: {id: preset.id, version: '4'}}};
    client.request.mockImplementation(async (_id, op) => op.kind === 'list' ? {...page('offence'), rows: [offence]} : {kind: 'error', code: 'commit_ambiguous'});
    const f = await mount(), root = f.nativeElement as HTMLElement;
    button(root, 'Edit Harassment').click(); await f.whenStable();
    const dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(dialog, '#definition-description', 'Updated guidance'); button(dialog, 'Save changes').click(); await f.whenStable();
    const operation = client.request.mock.calls.at(-1)![1];
    expect(operation).toMatchObject({kind: 'save', expected_version: '3', value: {version: '4', description: 'Updated guidance', details: offence.details}});
    expect(button(dialog, 'Cancel').disabled).toBe(true);
    button(dialog, 'Retry save').click(); await f.whenStable();
    expect(client.request.mock.calls.at(-1)![1]).toEqual(operation);
  });

  it('validates and protects unsaved report type edits in the popup', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    const f = await mount(), root = f.nativeElement as HTMLElement;
    button(root, 'Add report type').click(); await f.whenStable();
    const dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    button(dialog, 'Add report type').click(); await f.whenStable();
    expect(client.request.mock.calls.some(([, op]) => op.kind === 'save')).toBe(false);
    input(dialog, '#definition-name', 'Keep my draft'); await f.whenStable();
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    button(dialog, 'Cancel').click(); await f.whenStable();
    expect(document.querySelector('hlm-dialog-content')).not.toBeNull();
    const count = client.request.mock.calls.length;
    resyncs.next(); await f.whenStable();
    expect(client.request).toHaveBeenCalledTimes(count + 1);
    expect(dialog.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Keep my draft');
    expect(button(dialog, 'Add report type').disabled).toBe(false);
    expect((await axe.run(dialog, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    confirm.mockResolvedValue(true); button(dialog, 'Cancel').click(); await f.whenStable();
    expect(document.querySelector('hlm-dialog-content')).toBeNull();
  });

  it.each([true, false])('searches, sorts and filters the whole catalogue across native pages (report types: %s)', async reportTypes => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes}}}});
    const types: ModerationDefinition[] = Array.from({length: 30}, (_, i) => ({id: (i + 1).toString(16).padStart(64, '0'), version: '1', name: 'Type ' + String(i + 1).padStart(2, '0'),
      description: '', enabled: i % 2 === 0, details: reportTypes ? {kind: 'offence', targets: ['post'], default: null} : preset.details}));
    client.request.mockImplementation(async (_id, op) => op.kind === 'list' ? {...page(reportTypes ? 'offence' : 'default'), rows: op.cursor ? types.slice(20) : types.slice(0, 20), next_cursor: op.cursor ? null : 'page_v05-1'} : {kind: 'error', code: 'unavailable'});
    const f = await mount(), root = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelectorAll('tbody tr')).toHaveLength(25);});
    button(root, 'Next page').click(); await f.whenStable(); expect(root.querySelectorAll('tbody tr')).toHaveLength(5);
    root.querySelector<HTMLButtonElement>('[aria-label="Sort Name descending"]')!.click(); await f.whenStable();
    expect(root.querySelector('tbody tr')?.textContent).toContain('Type 30');
    input(root, 'input[type="search"]', 'Type 30'); await f.whenStable(); expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    input(root, 'input[type="search"]', ''); await f.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Filter Status"]')!.click(); await f.whenStable();
    await chooseSelect(document.body, '#definition-state', 'enabled'); await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(15);
    expect([...root.querySelectorAll('tbody .list-status')].every(status => status.textContent?.trim() === 'Enabled')).toBe(true);
  });
  it('creates a message report type with an immutable default reference on its own page', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    const f = await mount();
    button(f.nativeElement, 'Add report type').click(); await f.whenStable();
    const root = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(root, '#definition-name', 'Harassment');
    expect(root.textContent).not.toContain('Load enabled defaults');
    await chooseSelect(root, '#offence-default', `${preset.id}:4`);
    button(root, 'Add report type').click(); await f.whenStable();
    const op = client.request.mock.calls.find(([, op]) => op.kind === 'save')![1];
    expect(op).toMatchObject({expected_catalog_revision: '9007199254740993', expected_version: null, value: {name: 'Harassment', version: '1', details: {kind: 'offence', targets: ['post'], default: {id: preset.id, version: '4'}}}});
    expect(f.nativeElement.textContent).toContain('Version 1 saved');
  });
  it('automatically loads every default page and refreshes open options without losing the draft or selection', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    let extra = {...preset, id: 'c'.repeat(64), name: 'Second warning'};
    let revision = '9007199254740993';
    client.request.mockImplementation(async (_id, op) => op.kind === 'list' && op.definition_kind === 'default'
      ? {...page('default'), catalog_revision: revision, rows: op.cursor ? [extra] : [preset], next_cursor: op.cursor ? null : 'next-defaults'}
      : op.kind === 'list' ? page('offence') : {kind: 'error', code: 'unavailable'});
    const f = await mount(); button(f.nativeElement, 'Add report type').click(); await f.whenStable();
    const root = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(root, '#definition-name', 'Keep this name'); input(root, '#definition-description', 'Keep this description');
    await chooseSelect(root, '#offence-default', `${preset.id}:4`);
    await openSelect(root, '#offence-default');
    expect(document.querySelector(`[data-value="${extra.id}:4"]`)?.textContent).toContain('Second warning');
    extra = {...extra, version: '5', name: 'Updated warning'}; revision = '9007199254740994';
    resyncs.next(); await f.whenStable();
    await vi.waitFor(() => expect(document.querySelector(`[data-value="${extra.id}:5"]`)?.textContent).toContain('Updated warning'));
    expect(document.querySelector(`[data-value="${extra.id}:4"]`)).toBeNull();
    expect(root.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Keep this name');
    expect(root.querySelector<HTMLTextAreaElement>('#definition-description')!.value).toBe('Keep this description');
    expect(root.querySelector('#offence-default')?.textContent).toContain('First warning');
    expect(button(root, 'Add report type').disabled).toBe(false);
    expect(root.textContent).not.toMatch(/Load enabled defaults|More defaults|Reload report types/);
  });

  it('requires reselection when a newly chosen default changes or is disabled and saves against the refreshed catalog', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    let rows = [preset], revision = '9007199254740993';
    client.request.mockImplementation(async (_id, op) => op.kind === 'list'
      ? {...page(op.definition_kind), catalog_revision: revision, rows: op.definition_kind === 'default' ? rows : []}
      : {kind: 'saved', operation_id: op.kind === 'save' ? op.operation_id : '', catalog_revision: revision, version: '1', exact_replay: false});
    const f = await mount(); button(f.nativeElement, 'Add report type').click(); await f.whenStable();
    const root = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(root, '#definition-name', 'Spam'); await chooseSelect(root, '#offence-default', `${preset.id}:4`);
    rows = [{...preset, version: '5', name: 'Updated warning'}]; revision = '9007199254740994';
    resyncs.next(); await f.whenStable();
    expect(root.textContent).toContain('The selected default changed');
    expect(button(root, 'Add report type').disabled).toBe(true);
    await chooseSelect(root, '#offence-default', `${preset.id}:5`);
    expect(button(root, 'Add report type').disabled).toBe(false);
    rows = []; revision = '9007199254740995'; resyncs.next(); await f.whenStable();
    expect(button(root, 'Add report type').disabled).toBe(true);
    await chooseSelect(root, '#offence-default', ''); button(root, 'Add report type').click(); await f.whenStable();
    expect(client.request.mock.calls.find(([, op]) => op.kind === 'save')![1]).toMatchObject({expected_catalog_revision: revision, value: {details: {default: null}}});
  });

  it('reconnects on visibility return and discards an old scope picker response', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    const f = await mount(); button(f.nativeElement, 'Add report type').click(); await f.whenStable();
    const root = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(root, '#definition-name', 'Keep this draft');
    client.request.mockRejectedValueOnce(new Error('offline')); resyncs.next(); await f.whenStable();
    expect(root.textContent).toContain('Reconnecting automatically');
    document.dispatchEvent(new Event('visibilitychange')); await f.whenStable();
    expect(root.textContent).not.toContain('Reconnecting automatically');
    expect(root.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Keep this draft');
    let resolve!: (value: ModerationResult) => void;
    client.request.mockImplementationOnce(() => new Promise(done => resolve = done)); resyncs.next();
    scope.set({id: 'beta'}); await f.whenStable();
    resolve({...page('default'), rows: [{...preset, name: 'Private old scope default'}]}); await f.whenStable();
    expect(document.querySelector('hlm-dialog-content')).toBeNull();
    button(f.nativeElement, 'Add report type').click(); await f.whenStable();
    await openSelect(document.querySelector<HTMLElement>('hlm-dialog-content')!, '#offence-default');
    expect(document.body.textContent).not.toContain('Private old scope default');
  });

  it('leaves an uncertain save unchanged while picker refreshes are pending', async () => {
    TestBed.overrideProvider(ActivatedRoute, {useValue: {snapshot: {data: {reportTypes: true}}}});
    const f = await mount(); button(f.nativeElement, 'Add report type').click(); await f.whenStable();
    const root = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(root, '#definition-name', 'Spam'); await chooseSelect(root, '#offence-default', `${preset.id}:4`);
    let resolve!: (value: ModerationResult) => void;
    client.request.mockImplementationOnce(() => new Promise(done => resolve = done)); resyncs.next();
    client.request.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    button(root, 'Add report type').click(); await f.whenStable();
    const saved = client.request.mock.calls.at(-1)![1];
    const count = client.request.mock.calls.length; resyncs.next(); await f.whenStable();
    expect(client.request).toHaveBeenCalledTimes(count);
    resolve({...page('default'), catalog_revision: '9007199254740994', rows: []}); await f.whenStable();
    button(root, 'Retry save').click(); await f.whenStable();
    expect(client.request.mock.calls.filter(([, op]) => op.kind === 'save').map(([, op]) => op)).toEqual([saved, saved]);
  });

  it('creates, edits and disables default punishments through table dialogs', async () => {
    let saved: ModerationDefinition[] = [];
    client.request.mockImplementation(async (_id, op) => {
      if (op.kind === 'list') return {...page('default'), rows: saved};
      if (op.kind === 'save') {
        saved = [op.value];
        return {kind: 'saved', operation_id: op.operation_id, catalog_revision: '9007199254740994', version: op.value.version, exact_replay: false};
      }
      return {kind: 'error', code: 'unavailable'};
    });
    const f = await mount(), root = f.nativeElement as HTMLElement;
    expect(root.querySelector('table[hlmTable]')).not.toBeNull();
    expect(root.querySelector('form')).toBeNull();
    button(root, 'Add default punishment').click(); await f.whenStable();
    let dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    expect(dialog.querySelector('#offence-default')).toBeNull();
    input(dialog, '#definition-name', 'First warning');
    input(dialog, '#definition-description', 'A reminder of community rules');
    input(dialog, '#default-reason', 'Please be respectful');
    input(dialog, '#default-guidance', 'Review the conversation first');
    button(dialog, 'Add default punishment').click(); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('tbody')?.textContent).toContain('First warning');});
    expect(document.querySelector('hlm-dialog-content')).toBeNull();
    expect(saved[0]).toMatchObject({version: '1', enabled: true, details: {kind: 'default', action: {kind: 'warning'}, public_reason: 'Please be respectful', private_guidance: 'Review the conversation first'}});
    expect(root.querySelector('tbody')?.textContent).toContain('Warning');
    button(root, 'Edit First warning').click(); await f.whenStable();
    dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    expect(dialog.querySelector<HTMLInputElement>('#default-reason')!.value).toBe('Please be respectful');
    expect(dialog.querySelector<HTMLInputElement>('#default-guidance')!.value).toBe('Review the conversation first');
    input(dialog, '#definition-name', 'Updated warning');
    dialog.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click(); await f.whenStable();
    button(dialog, 'Save changes').click(); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); expect(root.querySelector('tbody')?.textContent).toContain('Updated warning');});
    expect(root.querySelector('tbody')?.textContent).toContain('Disabled');
    expect(client.request.mock.calls.filter(([, op]) => op.kind === 'save').at(-1)![1]).toMatchObject({expected_version: '1', value: {version: '2', enabled: false}});
    expect(client.request.mock.calls.every(([, op]) => op.kind !== 'list' || op.definition_kind === 'default')).toBe(true);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('validates timeout duration, previews effects and retries the exact uncertain save', async () => {
    const f = await mount();
    button(f.nativeElement, 'Add default punishment').click(); await f.whenStable();
    const root = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(root, '#definition-name', 'Short timeout'); await chooseSelect(root, '#default-action', 'restriction'); await f.whenStable();
    const capabilities = root.querySelector<HTMLDetailsElement>('details')!;
    const summary = capabilities.querySelector('summary')!;
    expect(capabilities.open).toBe(false);
    summary.click();
    expect(capabilities.open).toBe(true);
    const check = [...root.querySelectorAll('label')].find(l => l.textContent?.trim() === 'Send messages')!.querySelector<HTMLButtonElement>('[role=checkbox]')!; check.click();
    await f.whenStable();
    summary.click();
    expect(capabilities.open).toBe(false);
    expect(summary.textContent).toContain('Send messages');
    input(root, '#default-duration', '59'); button(root, 'Add default punishment').click(); await f.whenStable();
    expect(client.request.mock.calls.some(([, op]) => op.kind === 'save')).toBe(false);
    input(root, '#default-duration', '60'); client.request.mockResolvedValueOnce({kind: 'error', code: 'commit_ambiguous'});
    button(root, 'Add default punishment').click(); await f.whenStable();
    const op = client.request.mock.calls.at(-1)![1]; expect(op).toMatchObject({value: {details: {action: {kind: 'restriction', duration_seconds: '60', denied: '2', channel: null}}}});
    expect(root.textContent).toContain('Restrict Send messages 60 seconds');
    button(root, 'Retry save').click(); await f.whenStable();
    expect(client.request.mock.calls.filter(([, op]) => op.kind === 'save').map(([, op]) => op)).toEqual([op, op]);
  });
  it('archives by creating a successor version and preserves conflicting drafts', async () => {
    const f = await mount();
    button(f.nativeElement, 'Edit First warning').click(); await f.whenStable();
    const root = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(true); client.request.mockResolvedValueOnce({kind: 'error', code: 'conflict'});
    input(root, '#definition-name', 'Updated warning'); button(root, 'Disable default punishment').click(); await f.whenStable();
    expect(client.request.mock.calls.at(-1)![1]).toMatchObject({expected_version: '4', value: {version: '5', enabled: false, name: 'Updated warning'}});
    expect(f.componentInstance.hasUnsavedChanges()).toBe(true); expect(button(root, 'Save changes').disabled).toBe(true);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });
  it('drops a delayed private catalogue when the authenticated scope changes', async () => {
    let resolve!: (v: ModerationResult) => void; client.request.mockImplementationOnce(() => new Promise(done => resolve = done));
    const f = TestBed.createComponent(CommunityModerationDefinitionsComponent); f.detectChanges(); scope.set({id: 'beta'});
    resolve({...page('default'), rows: [{...preset, name: 'Old scope warning'}]}); await f.whenStable(); expect(f.nativeElement.textContent).not.toContain('Old scope warning');
  });

  it('refreshes the selected catalogue and preserves stale edits until reload',async()=>{
    const f=await mount(),root=f.nativeElement as HTMLElement;
    resyncs.next();await f.whenStable();expect(client.request.mock.calls.at(-1)![1]).toMatchObject({kind:'list',definition_kind:'default',cursor:null});
    button(root, 'Edit First warning').click();await f.whenStable();
    const dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    input(dialog,'#definition-name','Keep my draft');await f.whenStable();const count=client.request.mock.calls.length;
    resyncs.next();await f.whenStable();expect(client.request).toHaveBeenCalledTimes(count);
    expect(dialog.querySelector<HTMLInputElement>('#definition-name')!.value).toBe('Keep my draft');expect(button(dialog,'Save changes').disabled).toBe(true);
    scope.set(null);await f.whenStable();expect(root.textContent).not.toContain('First warning');expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
  });
  it('coalesces catalogue invalidations during a read',async()=>{
    let resolve!:(r:ModerationResult)=>void;client.request.mockImplementationOnce(()=>new Promise(done=>resolve=done));
    const f=TestBed.createComponent(CommunityModerationDefinitionsComponent);f.detectChanges();
    resyncs.next();resyncs.next();expect(client.request).toHaveBeenCalledTimes(1);
    resolve({...page('default'), rows: [{...preset, name: 'Superseded warning'}]});await f.whenStable();expect(client.request).toHaveBeenCalledTimes(2);
    expect(f.nativeElement.textContent).not.toContain('Superseded warning');
  });
});
