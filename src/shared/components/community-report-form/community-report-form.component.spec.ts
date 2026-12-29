import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {Subject} from 'rxjs';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {vi} from 'vitest';
import {CommunityReportFormComponent} from './community-report-form.component';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {ReportOperation, ReportResult} from '@core/interfaces/community-reports-api';
import {chooseSelect, openSelect, optionValue} from '../../../pages/community-management/management-controls.testing';
import axe from 'axe-core';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
describe('Community report submission', () => {
  afterEach(() => vi.restoreAllMocks());
  it('submits only a native target reference and keeps the exact request after an uncertain result', async () => {
    const id = 'a'.repeat(64), target = {kind: 'post' as const, id, expected_revision: '9007199254740993'};
    const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>(async (_id, op) => op.kind === 'offences' ? {kind: 'offences', rows: [{id, version: '2', name: 'Harassment', description: 'Unwanted conduct', targets: ['post']}]} : {kind: 'error', code: 'commit_ambiguous'});
    const unlocked = signal(true);
    const selection = {kind: 'selected', sourceFile: new File([new Uint8Array(128)], 'Evidence.webp', {type: 'image/webp'}), declaredSize: '128', mediaType: 'image/webp', displayName: 'Evidence.webp'};
    const pickAttachment = vi.fn(async () => selection);
    TestBed.configureTestingModule({providers: [provideRouter([]), {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment}}, {provide: CommunityReportsClient, useValue: {request}},
      {provide: PrototypeCoordinator, useValue: {profile: signal({state: 'ready', identity_id: 'person', device_id: 'device'}), activeCommunity: signal({community_id: 'alpha'})}},
      {provide: UiCoordinator, useValue: {unlocked, unlockReceipt: signal(1)}}]});
    const f = TestBed.createComponent(CommunityReportFormComponent); f.componentRef.setInput('communityId', 'alpha'); f.componentRef.setInput('target', target); await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    await chooseSelect(root, '#report-offence', id);
    root.querySelector<HTMLButtonElement>('[aria-label="Add images"]')!.click(); await f.whenStable();
    expect(root.textContent).toContain('Evidence.webp');
    root.querySelector<HTMLButtonElement>('[aria-label="Remove Evidence.webp"]')!.click(); await f.whenStable();
    expect(root.textContent).not.toContain('Evidence.webp');
    root.querySelector<HTMLButtonElement>('[aria-label="Add images"]')!.click(); await f.whenStable();
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); await f.whenStable();
    const op = request.mock.calls.at(-1)![1]; expect(op).toMatchObject({kind: 'submit', target, offence: {id, version: '2'}, evidence: [], images: [{source_file: selection.sourceFile, declared_size: '128', media_type: 'image/webp', display_name: 'Evidence.webp'}]}); expect(op).not.toHaveProperty('snapshot');
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Remove Evidence.webp"]')!.disabled).toBe(true);
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); await f.whenStable(); expect(request.mock.calls.at(-1)![1]).toEqual(op);
    unlocked.set(false); await f.whenStable(); expect(root.textContent).not.toContain('Harassment'); expect(root.textContent).not.toContain('Evidence.webp');
  });

  it('updates Spartan options automatically while preserving the draft, and stops when destroyed', async () => {
    const nativeChanges = new Subject<void>();
    TestBed.configureTestingModule({providers: [{provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: nativeChanges}]});
    let rows = [{id: 'first', version: '1', name: 'Harassment', description: 'Unwanted conduct', targets: ['post' as const]}];
    const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>(async () => ({kind: 'offences', rows}));
    TestBed.configureTestingModule({providers: [provideRouter([]), {provide: CommunityReportsClient, useValue: {request}},
      {provide: PrototypeCoordinator, useValue: {profile: signal({state: 'ready', identity_id: 'person', device_id: 'device'}), activeCommunity: signal({community_id: 'alpha'})}},
      {provide: UiCoordinator, useValue: {unlocked: signal(true), unlockReceipt: signal(1)}}]});
    const f = TestBed.createComponent(CommunityReportFormComponent);
    f.componentRef.setInput('communityId', 'alpha');
    f.componentRef.setInput('target', {kind: 'post', id: 'a'.repeat(64), expected_revision: '1'});
    await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    expect(root.querySelector('select')).toBeNull();
    expect(root.textContent).not.toMatch(/bytes|Reload offences|source is captured/);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await chooseSelect(root, '#report-offence', 'first');
    const information = root.querySelector<HTMLElement>('[role=textbox]')!;
    information.textContent = 'Keep this draft'; information.dispatchEvent(new Event('input', {bubbles: true}));
    rows = [{...rows[0], version: '2', name: 'Updated offence'}, {id: 'second', version: '1', name: 'Spam', description: '', targets: ['post']}];
    nativeChanges.next(); await f.whenStable();
    expect(information.textContent).toBe('Keep this draft');
    expect(root.querySelector('#report-offence')?.textContent).toContain('Updated offence');
    const options = await openSelect(root, '#report-offence');
    expect(options.map(optionValue)).toEqual(['first', 'second']);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    options[0].click(); await f.whenStable();
    rows = rows.slice(1);
    nativeChanges.next();
    await vi.waitFor(async () => {
      await f.whenStable();
      expect(root.querySelector('#report-offence')?.textContent).toContain('Choose an offence');
    });
    expect(request.mock.calls.map(call => call[1].kind)).toEqual(['offences', 'offences', 'offences']);
    expect(information.textContent).toBe('Keep this draft');
    f.destroy();
    const calls = request.mock.calls.length;
    nativeChanges.next();
    expect(request).toHaveBeenCalledTimes(calls);
  });

  it('counts Unicode characters, rejects overlong text, and preserves retries during live updates', async () => {
    const nativeChanges = new Subject<void>();
    TestBed.configureTestingModule({providers: [{provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: nativeChanges}]});
    const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>(async (_id, op) => op.kind === 'offences'
      ? {kind: 'offences', rows: [{id: 'offence', version: '1', name: 'Spam', description: '', targets: ['post']}]}
      : {kind: 'error', code: 'commit_ambiguous'});
    TestBed.configureTestingModule({providers: [provideRouter([]), {provide: CommunityReportsClient, useValue: {request}},
      {provide: PrototypeCoordinator, useValue: {profile: signal({state: 'ready', identity_id: 'person', device_id: 'device'}), activeCommunity: signal({community_id: 'alpha'})}},
      {provide: UiCoordinator, useValue: {unlocked: signal(true), unlockReceipt: signal(1)}}]});
    const f = TestBed.createComponent(CommunityReportFormComponent);
    f.componentRef.setInput('communityId', 'alpha');
    f.componentRef.setInput('target', {kind: 'post', id: 'a'.repeat(64), expected_revision: '1'});
    await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    await chooseSelect(root, '#report-offence', 'offence');
    const information = root.querySelector<HTMLElement>('[role=textbox]')!;
    information.textContent = '\u{1F600}'.repeat(1001); information.dispatchEvent(new Event('input', {bubbles: true}));
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain('1001 / 1,000 characters');
    expect(root.textContent).toContain('Use 1,000 characters or fewer.');
    information.textContent = '\u{1F600}'.repeat(1000); information.dispatchEvent(new Event('input', {bubbles: true}));
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(2);
    const submitted = request.mock.calls.at(-1)![1];
    expect(submitted).toMatchObject({kind: 'submit', information: '\u{1F600}'.repeat(1000)});
    expect(information.getAttribute('aria-disabled')).toBe('true');
    expect(root.querySelector<HTMLButtonElement>('#report-offence')!.disabled).toBe(true);
    nativeChanges.next(); await f.whenStable();
    expect(request).toHaveBeenCalledTimes(2);
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click(); await f.whenStable();
    expect(request.mock.calls.at(-1)![1]).toEqual(submitted);
    f.destroy();
  });
});
