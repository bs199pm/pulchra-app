import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {CommunityInviteDialog} from './community-invite-dialog.component';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityInvitePolicyClient, InvitePolicyResult} from '@core/services/community-invite-policy-client';
import type {CommunityInviteSummary} from '@core/interfaces/prototype-api';
import {openSelect, optionValue} from '@pages/community-management/management-controls.testing';

describe('Community invite creation dialog', () => {
  const community = {community_id: 'alpha', community_name: 'Garden Club', description: '', created_at_unix_ms: 1,
    has_avatar: false, has_banner: false, active: true, member_count: 2, admission_state: 'active' as const, unread_count: 0};
  const active = signal(community);
  const unlocked = signal(true);
  const settings = signal({allow_approval_required: true, allow_automatic: false, can_manage: false});
  const invites = signal<readonly CommunityInviteSummary[]>([]);
  const created: CommunityInviteSummary = {invite_id: 'new-link', invite_uri: 'pulchra://invite/new-link',
    approval_mode: 'approval_required', policy: 'registration_limit', issued_at_unix_ms: 1, expires_at_unix_ms: null,
    use_count: 0, use_limit: null, revoked: false, route_scope: 'internet'};
  const create = vi.fn(async () => { invites.set([created]); });
  const request = vi.fn<() => Promise<InvitePolicyResult>>();
  beforeEach(() => {
    active.set(community); unlocked.set(true); invites.set([]);
    settings.set({allow_approval_required: true, allow_automatic: false, can_manage: false});
    create.mockReset().mockImplementation(async () => {invites.set([created]);});
    request.mockReset().mockImplementation(async () => ({kind:'invite_policy',value:{...{enabled:true,allow_approval_required:true,allow_automatic:false,maximum_duration_ms:null,maximum_uses:null,default_duration_ms:86400000,default_uses:1,allow_no_expiry:true,allow_unlimited_uses:true},allow_approval_required:settings().allow_approval_required,allow_automatic:settings().allow_automatic},policy_revision:'1',can_manage:false,public:false}));
    TestBed.configureTestingModule({providers: [
      {provide: PrototypeCoordinator, useValue: {activeCommunity: active, profile: () => ({state: 'ready', identity_id: 'me', network_id: 'network'}),
        communityInvites: invites, communityActionError: () => null,
        loadCommunityInvites: async () => {}, createCommunityInvite: create, startAutomaticConnection: () => {}}},
      {provide: UiCoordinator, useValue: {unlocked}},
      {provide: CommunityInvitePolicyClient, useValue: {request}},
    ]});
  });
  afterEach(() => vi.restoreAllMocks());
  async function open() {
    const fixture = TestBed.createComponent(CommunityInviteDialog);
    fixture.componentRef.setInput('community', community);
    await fixture.whenStable();
    await vi.waitFor(async () => { await fixture.whenStable(); expect(document.querySelector('#community-invite-mode')).not.toBeNull(); });
    return fixture;
  }
  async function submit() {
    document.querySelector('community-invite-dialog form, hlm-dialog-content form')!
      .dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
  }

  it.each([{manual:true, automatic:false}, {manual:false, automatic:true}, {manual:true, automatic:true}, {manual:false, automatic:false}])(
    'offers only permitted modes: $manual / $automatic', async ({manual, automatic}) => {
      settings.set({allow_approval_required: manual, allow_automatic: automatic, can_manage: false});
      const fixture = await open();
      const trigger = document.querySelector<HTMLElement>('#community-invite-mode')!;
      if (manual && automatic) {
        const options = await openSelect(document.body, '#community-invite-mode');
        expect(options.map(optionValue)).toEqual([...(manual ? ['approval_required'] : []), ...(automatic ? ['automatic'] : [])]);
      } else {
        expect(trigger.tagName).toBe('OUTPUT');
        expect(trigger.textContent?.trim()).toBe(manual ? 'Approval required' : automatic ? 'Auto-join' : 'No modes available');
        expect(document.querySelector('hlm-select')).toBeNull();
      }
      fixture.destroy();
    });

  it('rejects invalid join limits and creates unlimited, non-expiring codes from the popup', async () => {
    const fixture = await open();
    const closed = vi.fn(); fixture.componentInstance.closed.subscribe(closed);
    const limit = document.querySelector<HTMLInputElement>('#community-invite-limit')!;
    for (const value of ['0', '-1', '1.5', '']) {
      limit.value = value; limit.dispatchEvent(new Event('input', {bubbles:true}));
      await submit(); await fixture.whenStable();
    }
    expect(create).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('#community-invite-unlimited')!.click();
    document.querySelector<HTMLElement>('#community-invite-never-expires')!.click();
    await fixture.whenStable(); await submit(); await fixture.whenStable();
    expect(create).toHaveBeenCalledExactlyOnceWith('alpha', null, null, 'approval_required');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#created-community-invite')).toBeNull();
    fixture.destroy();
  });

  it('uses community defaults and rejects codes exceeding the policy', async () => {
    request.mockResolvedValue({kind:'invite_policy', can_manage:false, policy_revision:'1', public:false,
      value:{enabled:true, allow_approval_required:false, allow_automatic:true, maximum_duration_ms:86400000,
        maximum_uses:5, default_duration_ms:3600000, default_uses:3, allow_no_expiry:false, allow_unlimited_uses:false}});
    const fixture = await open();
    const limit = document.querySelector<HTMLInputElement>('#community-invite-limit')!;
    expect(limit.value).toBe('3');
    expect(document.querySelector('#community-invite-never-expires')).toBeNull();
    expect(document.querySelector('#community-invite-unlimited')).toBeNull();
    limit.value = '6'; limit.dispatchEvent(new Event('input', {bubbles:true}));
    await submit(); await fixture.whenStable(); expect(create).not.toHaveBeenCalled();
    limit.value = '4'; limit.dispatchEvent(new Event('input', {bubbles:true}));
    await submit(); await fixture.whenStable();
    expect(create).toHaveBeenCalledWith('alpha', 4, expect.any(Number), 'automatic');
    fixture.destroy();
  });

  it('discards delayed creation results when the community changes', async () => {
    let finish!: () => void;
    create.mockImplementationOnce(() => new Promise<void>(resolve => {finish = () => {invites.set([created]); resolve();};}));
    const fixture = await open();
    const closed = vi.fn(); fixture.componentInstance.closed.subscribe(closed);
    await submit(); await fixture.whenStable();
    active.set({...community, community_id:'beta'}); await fixture.whenStable();
    expect(closed).toHaveBeenCalled();
    finish(); await fixture.whenStable();
    expect(document.querySelector('#created-community-invite')).toBeNull();
    fixture.destroy();
  });
});
