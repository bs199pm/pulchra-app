import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityReplicationPolicyComponent} from './community-replication-policy.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReplicationClient, ReplicationOperation, ReplicationResult} from '@core/services/community-replication-client';

const value = {desired_copies:2, retention_days:180, include_attachments:false, include_community_resources:true};
const state = {value, revision:'0', reconciled_revision:'0', policy_revision:'9007199254740993', updated_ms:'0', can_manage:true};
const resyncs = new Subject<void>();
const nativeChanges = new Subject<void>();

describe('Community replication policy', () => {
  const scope = signal<object | null>({id:'alpha'});
  const request = vi.fn<(id:string, op:ReplicationOperation) => Promise<ReplicationResult>>();
  beforeEach(() => {
    vi.restoreAllMocks();
    scope.set({id:'alpha'});
    request.mockReset();
    request.mockImplementation(async (_id, op) => op.kind === 'read_replication_policy'
      ? {kind:'replication_policy', value:state} : {kind:'error', code:'commit_ambiguous'});
    TestBed.configureTestingModule({providers:[
      {provide:MESSAGE_BOARD_NATIVE_CHANGES, useValue:nativeChanges},
      {provide:CommunityManagementContext, useValue:{scope, resyncs}},
      {provide:CommunityReplicationClient, useValue:{request}},
    ]});
  });
  const input = (root:HTMLElement) => root.querySelector<HTMLInputElement>('#replication-copies')!;
  const save = (root:HTMLElement) => root.querySelector<HTMLButtonElement>('button')!;
  function copies(root:HTMLElement, value:string) {
    input(root).value = value;
    input(root).dispatchEvent(new Event('input', {bubbles:true}));
  }

  it('shows only the input and save button, validates copies, and retries the exact uncertain save', async () => {
    const f = TestBed.createComponent(CommunityReplicationPolicyComponent);
    await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    expect([...root.querySelectorAll('button')].map(button => button.textContent?.trim())).toEqual(['Save changes']);
    for (const text of ['History retention', 'Resource types', 'Reload', 'Not saved yet.', 'Copy placement pending.']) {
      expect(root.textContent).not.toContain(text);
    }
    expect(root.querySelector('small')).toBeNull();
    copies(root, '4');
    await f.whenStable();
    save(root).click();
    await f.whenStable();
    expect(request.mock.calls.some(([, op]) => op.kind === 'save_replication_policy')).toBe(false);
    copies(root, '3');
    await f.whenStable();
    save(root).click();
    await f.whenStable();
    const op = request.mock.calls.at(-1)![1];
    expect(op).toMatchObject({kind:'save_replication_policy', expected_policy_revision:'9007199254740993',
      expected_revision:'0', value:{...value, desired_copies:3}});
    expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
    expect(save(root).disabled).toBe(false);
    resyncs.next();
    expect(request.mock.calls.at(-1)![1]).toEqual(op);
    save(root).click();
    await f.whenStable();
    expect(request.mock.calls.at(-1)![1]).toEqual(op);
    expect((await axe.run(root, {rules:{'color-contrast':{enabled:false}}})).violations.map(v => v.id)).toEqual([]);
  });

  it('automatically recovers from conflicts while keeping the draft and saving against the new revision', async () => {
    const f = TestBed.createComponent(CommunityReplicationPolicyComponent);
    await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    copies(root, '3');
    await f.whenStable();
    request.mockResolvedValueOnce({kind:'error', code:'conflict'});
    request.mockResolvedValueOnce({kind:'replication_policy', value:{...state, revision:'1'}});
    save(root).click();
    await vi.waitFor(() => expect(root.textContent).toContain('Review your value and save again.'));
    expect(input(root).value).toBe('3');
    expect(input(root).disabled).toBe(false);
    save(root).click();
    await f.whenStable();
    expect(request.mock.calls.at(-1)![1]).toMatchObject({kind:'save_replication_policy', expected_revision:'1', value:{desired_copies:3}});
  });

  it('updates automatically without overwriting drafts, revokes editing access, and releases its subscription', async () => {
    const f = TestBed.createComponent(CommunityReplicationPolicyComponent);
    await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    request.mockResolvedValue({kind:'replication_policy', value:{...state, value:{...value, desired_copies:1}, revision:'1'}});
    nativeChanges.next();
    await vi.waitFor(() => expect(input(root).value).toBe('1'));
    expect(request).toHaveBeenCalledTimes(2);
    copies(root, '3');
    await f.whenStable();
    resyncs.next();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(input(root).value).toBe('3');
    expect(input(root).disabled).toBe(false);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    nativeChanges.next();
    expect(request).toHaveBeenCalledTimes(3);
    request.mockResolvedValue({kind:'replication_policy', value:{...state, can_manage:false}});
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(root.querySelector('button')).toBeNull());
    expect(input(root).disabled).toBe(true);
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    scope.set(null);
    await f.whenStable();
    expect(root.querySelector('form')).toBeNull();
    f.destroy();
    const count = request.mock.calls.length;
    nativeChanges.next();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(count);
  });

  it('ignores an older background read when a save starts and clears the draft after success', async () => {
    const f = TestBed.createComponent(CommunityReplicationPolicyComponent);
    await f.whenStable();
    const root = f.nativeElement as HTMLElement;
    let completeRead!: (value:ReplicationResult) => void;
    request.mockReturnValueOnce(new Promise(resolve => { completeRead = resolve; }));
    resyncs.next();
    copies(root, '3');
    await f.whenStable();
    request.mockImplementation(async (_id, op) => op.kind === 'read_replication_policy'
      ? {kind:'replication_policy', value:{...state, value:{...value, desired_copies:3}, revision:'1'}}
      : {kind:'replication_policy_saved', operation_id:op.operation_id, revision:'1', release_requested:false, exact_replay:false});
    save(root).click();
    await vi.waitFor(() => expect(save(root).disabled).toBe(true));
    completeRead({kind:'replication_policy', value:{...state, value:{...value, desired_copies:1}}});
    await f.whenStable();
    expect(input(root).value).toBe('3');
    expect(f.componentInstance.hasUnsavedChanges()).toBe(false);
    expect(root.querySelector('[role="status"]')).toBeNull();
  });
});
