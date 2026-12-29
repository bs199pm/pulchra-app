import {Dialog} from '@angular/cdk/dialog';
import {TestBed} from '@angular/core/testing';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {MemberRoleDialog} from './member-role-dialog';

describe('member role picker', () => {
  function setup() {
    const options = ['Admin', 'Helper'].map((name, i) => ({id: name, name, revision: '1', assigned: i === 1, managed: false, iconUrl: null}));
    let revision = 1;
    const members = vi.fn(async (_scope, change) => {
      expect(change.expected_policy_revision).toBe(String(revision));
      options.find(role => role.id === change.role_id)!.assigned = change.kind === 'assign_role';
      return {kind: 'saved', policy_revision: String(++revision)};
    });
    const snapshot = () => ({options: structuredClone(options), revision: String(revision)});
    TestBed.configureTestingModule({providers: [
      {provide: CommunityAdminClient, useValue: {members, memberRoleOptions: async () => snapshot()}},
      {provide: CommunityRoleCatalogService, useValue: {refresh: vi.fn()}},
      {provide: CommunityProfileService, useValue: {member: () => ({})}},
      {provide: MessageBoardService, useValue: {prototype: {activeCommunity: () => ({community_id: 'community'})}, hasCommunityPermission: () => true}},
    ]});
    const dialog = TestBed.inject(Dialog);
    const open = () => {
      const ref = dialog.open(MemberRoleDialog, {data: {scope: 'community', member: 'rubie', name: 'rubie', initial: snapshot()}});
      TestBed.tick();
      return ref.componentRef!.location.nativeElement as HTMLElement;
    };
    return {members, open, options};
  }

  it('only saves changed roles on Done and discards a dismissed selection', async () => {
    const {open, members, options} = setup();
    let root = open();
    const role = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    role('Admin').click(); TestBed.tick();
    expect(role('Admin').getAttribute('aria-pressed')).toBe('true');
    expect(members).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')!.click(); TestBed.tick();
    root = open();
    expect(role('Admin').getAttribute('aria-pressed')).toBe('false');
    role('Admin').click(); role('Helper').click(); TestBed.tick();
    expect(members).not.toHaveBeenCalled();
    [...root.querySelectorAll('button')].find(button => button.textContent.trim() === 'Done')!.click();
    await vi.waitFor(() => expect(root.isConnected).toBe(false));
    expect(members).toHaveBeenCalledTimes(2);
    expect(options.map(role => role.assigned)).toEqual([true, false]);
  });

  it('makes no assignment request when a selection is toggled back', async () => {
    const {open, members} = setup();
    const root = open();
    const admin = root.querySelector<HTMLButtonElement>('button[aria-label="Admin"]')!;
    admin.click(); admin.click(); TestBed.tick();
    expect(admin.getAttribute('aria-pressed')).toBe('false');
    [...root.querySelectorAll('button')].find(button => button.textContent.trim() === 'Done')!.click();
    expect(members).not.toHaveBeenCalled();
    expect(root.isConnected).toBe(false);
  });
});
