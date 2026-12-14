import {DIALOG_DATA, DialogRef} from '@angular/cdk/dialog';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal} from '@angular/core';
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
          [attr.aria-label]="role.name" [attr.aria-pressed]="isAssigned(role)"
          [disabled]="role.managed || busy() || !!retry()" (click)="toggle(role)">
          <span aria-hidden="true" class="inline-grid size-5 shrink-0 place-items-center rounded border">{{ isAssigned(role) ? '✓' : '' }}</span>
          @if (role.iconUrl) { <img class="size-4 shrink-0 object-contain" [src]="role.iconUrl" alt="" /> }
          <span class="truncate">{{ role.name }}</span>
          @if (role.managed) { <span class="ml-auto text-xs">Managed</span> }
        </button>
      } @empty { @if (!error() && !busy()) { <p>{{ query().trim() ? 'No matching roles.' : 'No editable roles.' }}</p> } }
    </div>
    @if (error()) { <p role="alert">{{ error() }}</p> }
    <div class="mt-3 flex justify-end gap-2">
      <button hlmBtn type="button" [disabled]="busy()" (click)="done()">Done</button>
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

  private readonly draft = signal(new Map<string, boolean>());
  private readonly destroyRef = inject(DestroyRef);

  isAssigned(role: MemberRoleOptions['options'][number]): boolean {
    return this.draft().get(role.id) ?? role.assigned;
  }

  toggle(role: MemberRoleOptions['options'][number]): void {
    if (role.managed || this.busy() || this.retry()) return;
    const assigned = !this.isAssigned(role);
    this.draft.update(current => {
      const next = new Map(current);
      if (assigned === role.assigned) next.delete(role.id);
      else next.set(role.id, assigned);
      return next;
    });
  }

  private clearChange(id: string): void {
    this.draft.update(current => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }

  private operation(role: MemberRoleOptions['options'][number], revision: string, assigned: boolean): CommunityAssignmentOperation {
    const common = {role_id: role.id, member_id: this.data.member, expected_policy_revision: revision,
      expected_role_revision: role.revision, operation_id: Array.from(crypto.getRandomValues(new Uint8Array(32)),
        byte => byte.toString(16).padStart(2, '0')).join('')};
    return assigned ? {...common, kind: 'assign_role'} : {...common, kind: 'unassign_role', expected_assignment_revision: revision};
  }

  private canSave(): boolean {
    return !this.destroyRef.destroyed && this.authorized() && this.session === accountTransition;
  }

  async done(): Promise<void> {
    if (this.busy() || !this.canSave()) return;
    this.busy.set(true);
    this.dialog.disableClose = true;
    this.error.set('');
    try {
      // Remove first so a swap can free a role slot before an addition.
      for (const [id, assigned] of [...this.draft()].sort((a, b) => Number(a[1]) - Number(b[1]))) {
        let operation = this.retry();
        if (!operation) {
          const choices = await this.client.memberRoleOptions(this.data.scope, this.data.member);
          if (!this.canSave()) return;
          this.choices.set(choices);
          const role = choices?.options.find(option => option.id === id);
          if (!choices || !role || role.managed) {
            this.clearChange(id);
            this.error.set('This role is no longer editable.');
            return;
          }
          if (role.assigned !== assigned) operation = this.operation(role, choices.revision, assigned);
        }
        if (operation) {
          this.retry.set(operation);
          const result = await this.client.members(this.data.scope, operation);
          if (!this.canSave()) return;
          if (result.kind !== 'saved') {
            const code = result.kind === 'error' ? result.code : 'unavailable';
            if (code !== 'unavailable' && code !== 'commit_ambiguous') this.retry.set(null);
            this.error.set(COMMUNITY_ADMIN_ERRORS[code]);
            return;
          }
          this.retry.set(null);
          this.choices.update(choices => choices && {...choices, options: choices.options.map(role => role.id === id ? {...role, assigned} : role)});
          this.catalog.refresh();
        }
        this.clearChange(id);
      }
      this.dialog.close();
    } catch {
      this.error.set('Role changes could not be verified. Select Done to try again.');
    } finally {
      this.dialog.disableClose = false;
      this.busy.set(false);
    }
  }
}
