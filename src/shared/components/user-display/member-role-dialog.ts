import {DIALOG_DATA, DialogRef} from '@angular/cdk/dialog';
import {ChangeDetectionStrategy, Component, computed, effect, inject, signal} from '@angular/core';
import {COMMUNITY_ADMIN_ERRORS, type CommunityAssignmentOperation} from '@core/interfaces/community-admin-api';
import {CommunityAdminClient, type MemberRoleOptions} from '@core/services/community-admin-client';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {accountTransition} from '@core/services/standard-library-bridge';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';

export interface MemberRoleDialogData {
  scope: string;
  member: string;
  name: string;
  initial: MemberRoleOptions;
}

@Component({
  imports: [HlmButtonImports, HlmInputImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="text-lg font-semibold">Edit roles for {{ data.name }}</h2>
    <input hlmInput #search type="search" class="mt-3 w-full" aria-label="Search roles" placeholder="Search roles"
      [value]="query()" (input)="query.set(search.value)" />
    <div class="my-4 grid max-h-[55dvh] gap-1 overflow-y-auto">
      @for (role of visibleRoles(); track role.id) {
        <button hlmBtn variant="ghost" type="button" class="w-full justify-start"
          [attr.aria-label]="role.name" [attr.aria-pressed]="role.assigned"
          [disabled]="role.managed || busy() || !!retry()" (click)="toggle(role)">
          <span aria-hidden="true" class="inline-grid size-5 shrink-0 place-items-center rounded border">{{ role.assigned ? '✓' : '' }}</span>
          @if (role.iconUrl) { <img class="size-4 shrink-0 object-contain" [src]="role.iconUrl" alt="" /> }
          <span class="truncate">{{ role.name }}</span>
          @if (role.managed) { <span class="ml-auto text-xs">Managed</span> }
        </button>
      } @empty { @if (!error() && !busy()) { <p>{{ query().trim() ? 'No matching roles.' : 'No editable roles.' }}</p> } }
    </div>
    @if (error()) { <p role="alert">{{ error() }}</p> }
    <div class="mt-3 flex justify-end gap-2">
      @if (retry(); as operation) {
        <button hlmBtn type="button" variant="secondary" [disabled]="busy()" (click)="save(operation)">Retry</button>
      }
      <button hlmBtn type="button" (click)="dialog.close()">Done</button>
    </div>
  `,
  host: {class: 'block rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg'},
})
export class MemberRoleDialog {
  readonly data = inject<MemberRoleDialogData>(DIALOG_DATA);
  readonly dialog = inject(DialogRef);
  private readonly client = inject(CommunityAdminClient);
  private readonly catalog = inject(CommunityRoleCatalogService);
  private readonly boards = inject(MessageBoardService);
  private readonly profiles = inject(CommunityProfileService);
  private readonly session = accountTransition;
  readonly choices = signal<MemberRoleOptions | null>(this.data.initial);
  readonly query = signal('');
  readonly visibleRoles = computed(() => {
    const search = this.query().trim().toLocaleLowerCase();
    return (this.choices()?.options ?? []).filter(role => role.name.toLocaleLowerCase().includes(search))
      .sort((a, b) => Number(b.assigned) - Number(a.assigned));
  });
  readonly retry = signal<CommunityAssignmentOperation | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  private readonly authorized = computed(() => this.boards.prototype.activeCommunity()?.community_id === this.data.scope
    && this.boards.hasCommunityPermission(20) && !!this.profiles.member(this.data.member));

  constructor() {
    effect(() => { if (!this.authorized() || this.session !== accountTransition) this.dialog.close(); });
  }

  toggle(role: MemberRoleOptions['options'][number]) {
    const choices = this.choices();
    if (!choices || role.managed || this.retry()) return;
    const common = {role_id: role.id, member_id: this.data.member, expected_policy_revision: choices.revision,
      expected_role_revision: role.revision, operation_id: Array.from(crypto.getRandomValues(new Uint8Array(32)),
        byte => byte.toString(16).padStart(2, '0')).join('')};
    return this.save(role.assigned ? {...common, kind: 'unassign_role', expected_assignment_revision: choices.revision}
      : {...common, kind: 'assign_role'});
  }

  async save(operation: CommunityAssignmentOperation) {
    if (this.busy() || !this.authorized() || this.session !== accountTransition) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.client.members(this.data.scope, operation);
      if (result.kind === 'saved') this.catalog.refresh();
      else {
        const code = result.kind === 'error' ? result.code : 'unavailable';
        this.error.set(COMMUNITY_ADMIN_ERRORS[code]);
        if (code === 'unavailable' || code === 'commit_ambiguous') {
          this.retry.set(operation);
          return;
        }
      }
      this.retry.set(null);
      this.choices.set(null);
      this.choices.set(await this.client.memberRoleOptions(this.data.scope, this.data.member));
    } catch {
      this.error.set('Role changes could not be verified. Close and reopen the editor to refresh.');
    } finally {
      this.busy.set(false);
    }
  }
}
