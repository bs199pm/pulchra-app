import {PendingJoinRequests} from './pending-join-requests';
import {AppNotificationService} from '@core/services/app-notification.service';
import {Component, input, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import {PROTOTYPE_CLIENT, type CommunityInviteSummary} from '@core/interfaces/prototype-api';
import type {BoardUser} from '@core/interfaces/message-board';
import {CommunityInvitePolicyClient, type InvitePolicy} from '@core/services/community-invite-policy-client';
import {CommunityJoinRequestsClient} from '@core/services/community-join-requests-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {CommunityInvitesComponent} from './community-invites.component';
import {CommunityManagementContext} from './community-management-context';

@Component({selector: 'user-display', template: '{{userSnapshot()?.displayName}}'})
class UserStub {
  readonly userSnapshot = input<BoardUser>();
  readonly showUsername = input(false);
  readonly showActivityStatus = input(false);
  readonly clickable = input(false);
}

describe('Invite management', () => {
  const community = {community_id: 'alpha', community_name: 'Garden Club', description: '', created_at_unix_ms: 1,
    has_avatar: false, has_banner: false, active: true, member_count: 2, admission_state: 'active' as const, unread_count: 0};
  const policy: InvitePolicy = {enabled: true, allow_approval_required: true, allow_automatic: false,
    maximum_duration_ms: null, maximum_uses: null, default_duration_ms: 86400000, default_uses: 1,
    allow_no_expiry: true, allow_unlimited_uses: true};
  const scope = signal<object | null>({id: 'alpha'});
  const invites = signal<readonly CommunityInviteSummary[]>([]);
  const created: CommunityInviteSummary = {invite_id: 'new-link', invite_uri: 'pulchra://invite/new-link',
    approval_mode: 'approval_required', policy: 'registration_limit', issued_at_unix_ms: Date.now(),
    expires_at_unix_ms: null, use_count: 0, use_limit: 1, revoked: false, route_scope: 'internet'};
  const create = vi.fn(async () => { invites.set([created]); });
  const access = signal({kind: 'capabilities', effective_permissions: '24576'});
  const resyncs = new Subject<void>();
  const revoke = vi.fn<(...args: string[]) => Promise<readonly CommunityInviteSummary[]>>();
  const remove = vi.fn<(...args: string[]) => Promise<readonly CommunityInviteSummary[]>>();
  const request = vi.fn();
  const list = vi.fn(async () => invites());
  beforeEach(() => {
    scope.set({id: 'alpha'}); invites.set([]);
    create.mockClear(); list.mockReset().mockImplementation(async () => invites());
    access.set({kind: 'capabilities', effective_permissions: '24576'});
    revoke.mockReset().mockImplementation(async (_communityId, id) => {
      invites.update(rows => rows.map(row => row.invite_id === id ? {...row, revoked: true} : row)); return invites();
    });
    remove.mockReset().mockImplementation(async (_communityId, id) => {
      invites.update(rows => rows.filter(row => row.invite_id !== id)); return invites();
    });
    request.mockReset().mockResolvedValue({kind: 'invite_policy', value: policy, policy_revision: '1', can_manage: true, public: false});
    TestBed.configureTestingModule({providers: [
      PendingJoinRequests,
      provideRouter([]),
      {provide: CommunityManagementContext, useValue: {scope, community: () => scope() ? community : null,
        resyncs, capabilities: access}},
      {provide: PROTOTYPE_CLIENT, useValue: {listCommunityInvites: list, revokeCommunityInvite: revoke, removeCommunityInvite: remove}},
      {provide: CommunityJoinRequestsClient, useValue: {list: async () => ({rows: [], can_review: false})}},
      {provide: CommunityInvitePolicyClient, useValue: {request}},
      {provide: PrototypeCoordinator, useValue: {activeCommunity: () => community,
        profile: () => ({state: 'ready', identity_id: 'me', network_id: 'network'}),
        communityInvites: invites, communityActionError: () => null, loadCommunityInvites: async () => {},
        createCommunityInvite: create, startAutomaticConnection: () => {}}},
      {provide: UiCoordinator, useValue: {unlocked: () => true}},
    ]});
    TestBed.overrideComponent(CommunityInvitesComponent, {remove: {imports: [UserDisplay]}, add: {imports: [UserStub]}});
  });

  it('opens the shared dialog from +, creates a link, and refreshes the table on close', async () => {
    const fixture = TestBed.createComponent(CommunityInvitesComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const add = root.querySelector<HTMLButtonElement>('button[aria-label="Create invite link"]')!;
    expect(add.disabled).toBe(false);
    add.click(); await fixture.whenStable();
    await vi.waitFor(async () => { await fixture.whenStable(); expect(document.querySelector('#community-invite-limit')).not.toBeNull(); });
    expect(document.querySelector('community-invite-dialog')).not.toBeNull();
    expect(document.querySelector<HTMLInputElement>('#community-invite-limit')!.value).toBe('1');
    const dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    expect(dialog.textContent).toContain('Create an invite link');
    expect((await axe.run(dialog, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(create).toHaveBeenCalledExactlyOnceWith('alpha', 1, expect.any(Number), 'approval_required');
    expect(root.querySelector('#invite-links-heading')!.textContent).toBe('Invite links');
    expect(root.querySelector('button[aria-label="Delete invite new-link"]')).not.toBeNull();
    expect(document.querySelector('community-invite-dialog')).toBeNull();
  });

  it('disables creation for a member with revoke permission only', async () => {
    access.set({kind: 'capabilities', effective_permissions: '16384'});
    const fixture = TestBed.createComponent(CommunityInvitesComponent);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button[aria-label="Create invite link"]').disabled).toBe(true);
  });

  it('disables creation when community policy disables invites', async () => {
    request.mockResolvedValue({kind: 'invite_policy', value: {...policy, enabled: false}, policy_revision: '1', can_manage: true, public: false});
    const fixture = TestBed.createComponent(CommunityInvitesComponent);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button[aria-label="Create invite link"]').disabled).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });
  it('revokes and deletes an active invite in one click, and skips revocation for revoked links', async () => {
    const notify = vi.spyOn(TestBed.inject(AppNotificationService), 'sendAppNotification').mockReturnValue('invite-toast');
    invites.set([created, {...created, invite_id: 'revoked-link', revoked: true}]);
    const fixture = TestBed.createComponent(CommunityInvitesComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[aria-label="Delete invite new-link"]')!.click(); await fixture.whenStable();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('alpha', 'new-link');
    expect(remove).toHaveBeenCalledExactlyOnceWith('alpha', 'new-link');
    expect(notify).toHaveBeenCalledExactlyOnceWith({level: 'success', message: 'Invite link deleted.'});
    expect(root.textContent).not.toContain('Invite link deleted.');
    expect(revoke.mock.invocationCallOrder[0]).toBeLessThan(remove.mock.invocationCallOrder[0]);
    expect(root.querySelector('[aria-label="Delete invite new-link"]')).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-label="Delete invite revoked-link"]')!.click(); await fixture.whenStable();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenLastCalledWith('alpha', 'revoked-link');
  });

  it('does not delete when revocation fails', async () => {
    invites.set([created]); revoke.mockRejectedValueOnce(new Error('denied'));
    const fixture = TestBed.createComponent(CommunityInvitesComponent); await fixture.whenStable();
    fixture.nativeElement.querySelector('[aria-label="Delete invite new-link"]').click(); await fixture.whenStable();
    expect(remove).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[aria-label="Delete invite new-link"]')).not.toBeNull();
  });

  it('keeps revoke-only access when deletion is not permitted', async () => {
    invites.set([created]); access.set({kind: 'capabilities', effective_permissions: '0'});
    const fixture = TestBed.createComponent(CommunityInvitesComponent); await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[aria-label="Delete invite new-link"]')).toBeNull();
    fixture.nativeElement.querySelector('[aria-label="Revoke invite new-link"]').click(); await fixture.whenStable();
    expect(revoke).toHaveBeenCalledOnce(); expect(remove).not.toHaveBeenCalled();
  });

  it('returns to the previous page after deleting its last invite', async () => {
    invites.set(Array.from({length:26}, (_, index) => ({...created, invite_id:`link-${index}`, revoked:true})));
    const fixture = TestBed.createComponent(CommunityInvitesComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Next page')!.click(); await fixture.whenStable();
    expect(root.textContent).toMatch(/26\u2013\d+ of \d+/);
    root.querySelector<HTMLButtonElement>('[aria-label="Delete invite link-25"]')!.click(); await fixture.whenStable();
    expect(root.textContent).toMatch(/of 25(?!\d)/); expect(root.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);
    expect(root.querySelectorAll('table[aria-labelledby="invite-links-heading"] tbody tr')).toHaveLength(25);
  });

  it('keeps a revoked invite visible when native deletion fails', async () => {
    invites.set([{...created, revoked:true}]); remove.mockRejectedValueOnce(new Error('denied'));
    const fixture = TestBed.createComponent(CommunityInvitesComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[aria-label="Delete invite new-link"]')!.click(); await fixture.whenStable();
    expect(root.textContent).toContain('The invite could not be deleted.');
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Delete invite new-link"]')!.disabled).toBe(false);
  });

  it('does not apply a delayed delete response after community scope changes', async () => {
    invites.set([{...created, revoked:true}]);
    let finish!: (rows: readonly CommunityInviteSummary[]) => void;
    remove.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const fixture = TestBed.createComponent(CommunityInvitesComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[aria-label="Delete invite new-link"]')!.click(); await fixture.whenStable();
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Delete invite new-link"]')!.disabled).toBe(true);
    scope.set({id:'other'}); finish([]); await fixture.whenStable();
    expect(root.textContent).toMatch(/of 1(?!\d)/); expect(root.textContent).not.toContain('Invite link deleted.');
  });

});
