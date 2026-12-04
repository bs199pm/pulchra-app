import {
  Component,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  computed,
  inject,
  input,
  signal
} from '@angular/core';
import { HlmButtonImports } from '@spartan-ng/helm/button';

import {
  RoleCatalogService,
  type RoleCatalogEntry
} from '@core/services/role-catalog.service';

const ROLE_AUTO_RESOLVE_DELAY_MS = 250;

@Component({
  selector: 'mention-role-search',
  templateUrl: './mention-role-search.html',
  styleUrl: './mention-role-search.css',
  imports: [HlmButtonImports]
})
export class MentionRoleSearchComponent implements OnDestroy {
  private readonly roleCatalog = inject(RoleCatalogService);
  private readonly querySignal = signal('');
  private autoResolveTimer?: ReturnType<typeof setTimeout>;

  @Input() autoResolveExactMatch = false;
  readonly disabledRoleReasons = input<Readonly<Record<string, string>>>({});

  @Input({ required: true })
  set query(value: string) {
    this.querySignal.set(value);
    this.scheduleAutoResolve();
  }

  get query(): string {
    return this.querySignal();
  }

  @Output() readonly roleSelected = new EventEmitter<RoleCatalogEntry>();

  readonly displayedRoles = computed(() => this.roleCatalog.search(this.querySignal()));

  ngOnDestroy(): void {
    this.clearAutoResolveTimer();
  }

  selectRole(role: RoleCatalogEntry): void {
    if (this.isRoleDisabled(role.role)) {
      return;
    }
    this.roleSelected.emit(role);
  }

  isRoleDisabled(roleID: string): boolean {
    return roleID in this.disabledRoleReasons();
  }

  disabledRoleReason(roleID: string): string | undefined {
    return this.disabledRoleReasons()[roleID];
  }

  private scheduleAutoResolve(): void {
    this.clearAutoResolveTimer();
    if (!this.query.trim()) {
      return;
    }

    this.autoResolveTimer = setTimeout(() => {
      this.autoResolveTimer = undefined;
      if (!this.autoResolveExactMatch) {
        return;
      }

      const normalizedQuery = this.query.trim().toLowerCase();
      const exactMatches = this.displayedRoles().filter(role =>
        !this.isRoleDisabled(role.role)
        && (
          role.role === normalizedQuery
          || role.displayName.trim().toLowerCase() === normalizedQuery
        )
      );
      if (exactMatches.length === 1) {
        this.roleSelected.emit(exactMatches[0]);
      }
    }, ROLE_AUTO_RESOLVE_DELAY_MS);
  }

  private clearAutoResolveTimer(): void {
    if (this.autoResolveTimer === undefined) {
      return;
    }
    clearTimeout(this.autoResolveTimer);
    this.autoResolveTimer = undefined;
  }
}
