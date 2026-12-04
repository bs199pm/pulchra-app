import {reportError} from './report-error';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { ApiService } from './api.service';
import { LoginService } from './login.service';

export type CapabilityLoadState = 'idle' | 'loading' | 'ready' | 'error';

interface CapabilityResponse {
  readonly permissions: unknown;
  readonly roles: unknown;
  readonly policyRevision: unknown;
  readonly enforcement?: unknown;
}

export interface EnforcementState {
  readonly activePunishmentIDs: readonly string[];
  readonly deniedActions: readonly string[];
  readonly deniedChannelIDs: readonly string[];
  readonly suspended: boolean;
  readonly banned: boolean;
}

const EMPTY_ENFORCEMENT: EnforcementState = {
  activePunishmentIDs: [],
  deniedActions: [],
  deniedChannelIDs: [],
  suspended: false,
  banned: false,
};

@Injectable({
  providedIn: 'root'
})
export class PermissionService {
  private readonly permissionSetSignal = signal<ReadonlySet<string>>(new Set());
  private readonly rolesSignal = signal<readonly string[]>([]);
  private readonly policyRevisionSignal = signal<string | null>(null);
  private readonly enforcementSignal = signal<EnforcementState>(EMPTY_ENFORCEMENT);
  private readonly loadStateSignal = signal<CapabilityLoadState>('idle');
  private loadPromise: Promise<void> | null = null;
  private requested = false;
  private readonly login = inject(LoginService);

  readonly permissions = computed(() => [...this.permissionSetSignal()].sort());
  readonly roles = this.rolesSignal.asReadonly();
  readonly policyRevision = this.policyRevisionSignal.asReadonly();
  readonly enforcement = this.enforcementSignal.asReadonly();
  readonly accountRestricted = computed(() => (
    this.enforcementSignal().suspended || this.enforcementSignal().banned
  ));
  readonly loadState = this.loadStateSignal.asReadonly();
  readonly loaded = computed(() => this.loadStateSignal() === 'ready');

  constructor(
    private readonly apiService: ApiService = inject(ApiService)
  ) {
    this.login.authStateChanges.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(authenticated => {
      if (!authenticated) { this.clear(); return; }
      if (this.requested) void this.load().catch(error => reportError(error, 'permission authentication restore'));
    });
    this.apiService.sessionChanged.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(() => {
      this.clear();
      // A mounted profile survives the native focus shield. Reload its action
      // permissions for the restored session without relying on reconstruction.
      if (!this.requested || !this.login.authenticated()) return;
      void this.load().catch((caughtError) => {reportError(caughtError,'permission.service.ts:59');return undefined;});
    });
  }

  can(action: string): boolean {
    return this.permissionSetSignal().has(action);
  }

  canAny(actions: readonly string[]): boolean {
    return actions.some(action => this.can(action));
  }

  async load(force = false): Promise<void> {
    this.requested = true;
    if (!this.login.authenticated()) return;
    if (this.loadPromise) {
      return this.loadPromise;
    }
    if (!force && this.loadStateSignal() === 'ready') {
      return;
    }

    this.loadStateSignal.set('loading');
    const pending = this.fetchCapabilities();
    this.loadPromise = pending;
    try {
      await this.loadPromise;
    } finally {
      if (this.loadPromise === pending) this.loadPromise = null;
    }
  }

  clear(): void {
    this.permissionSetSignal.set(new Set());
    this.rolesSignal.set([]);
    this.policyRevisionSignal.set(null);
    this.enforcementSignal.set(EMPTY_ENFORCEMENT);
    this.loadStateSignal.set('idle');
    this.loadPromise = null;
  }

  private async fetchCapabilities(): Promise<void> {
    const session = this.apiService.sessionToken();
    try {
      const response = await this.apiService.get<CapabilityResponse>(
        '/authorization/capabilities'
      );
      if (session !== this.apiService.sessionToken() || !this.login.authenticated()) return;
      const permissions = this.stringArray(response.permissions, 'permissions');
      const roles = this.stringArray(response.roles, 'roles');
      const enforcement = response.enforcement === undefined
        ? EMPTY_ENFORCEMENT
        : this.enforcementResponse(response.enforcement);
      if (typeof response.policyRevision !== 'string' || !response.policyRevision) {
        throw new Error('Capability API returned an invalid policy revision.');
      }

      this.permissionSetSignal.set(new Set(permissions));
      this.rolesSignal.set([...roles].sort());
      this.policyRevisionSignal.set(response.policyRevision);
      this.enforcementSignal.set(enforcement);
      this.loadStateSignal.set('ready');
    } catch (error) {
      if (session !== this.apiService.sessionToken() || !this.login.authenticated()) return;
      reportError(error,'permission.service.ts:119');
      this.permissionSetSignal.set(new Set());
      this.rolesSignal.set([]);
      this.policyRevisionSignal.set(null);
      this.enforcementSignal.set(EMPTY_ENFORCEMENT);
      this.loadStateSignal.set('error');
      throw error;
    }
  }

  private stringArray(value: unknown, field: string): readonly string[] {
    if (
      !Array.isArray(value) ||
      value.some(item => typeof item !== 'string' || item.length === 0)
    ) {
      throw new Error(`Capability API returned invalid ${field}.`);
    }
    return [...new Set(value)];
  }

  private enforcementResponse(value: unknown): EnforcementState {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Capability API returned invalid enforcement.');
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record['suspended'] !== 'boolean'
      || typeof record['banned'] !== 'boolean'
    ) {
      throw new Error('Capability API returned invalid enforcement state.');
    }
    return {
      activePunishmentIDs: this.stringArray(
        record['activePunishmentIDs'],
        'active punishment IDs',
      ),
      deniedActions: this.stringArray(
        record['deniedActions'],
        'denied actions',
      ),
      deniedChannelIDs: this.stringArray(
        record['deniedChannelIDs'],
        'denied channel IDs',
      ),
      suspended: record['suspended'],
      banned: record['banned'],
    };
  }
}
