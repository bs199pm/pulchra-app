import { Injectable, computed, inject, signal } from '@angular/core';

import { ApiService } from './api.service';
import {
  DEFAULT_ROLE_COLOR,
  ROLE_COLOR_PATTERN
} from '../constants/role.constants';

export interface RoleCatalogEntry {
  readonly role: string;
  readonly displayName: string;
  readonly color: string;
}

interface RoleCatalogResponse {
  readonly items: unknown;
}

const ROLE_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{2,49}$/;

@Injectable({ providedIn: 'root' })
export class RoleCatalogService {
  private readonly rolesSignal = signal<readonly RoleCatalogEntry[]>([]);
  private loadPromise?: Promise<readonly RoleCatalogEntry[]>;

  readonly roles = this.rolesSignal.asReadonly();
  readonly roleCount = computed(() => this.rolesSignal().length);

  constructor(
    private readonly apiService: ApiService = inject(ApiService)
  ) {}

  async load(force = false): Promise<readonly RoleCatalogEntry[]> {
    if (!force && this.rolesSignal().length > 0) {
      return this.rolesSignal();
    }
    if (!force && this.loadPromise) {
      return this.loadPromise;
    }

    const request = this.fetchRoles().finally(() => {
      if (this.loadPromise === request) {
        this.loadPromise = undefined;
      }
    });
    this.loadPromise = request;
    return request;
  }

  clear(): void {
    this.rolesSignal.set([]);
    this.loadPromise = undefined;
  }

  getRole(roleID: string): RoleCatalogEntry | undefined {
    const normalizedRoleID = roleID.trim().toLowerCase();
    return this.rolesSignal().find(role => role.role === normalizedRoleID);
  }

  search(query: string): readonly RoleCatalogEntry[] {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) {
      return [];
    }
    return this.rolesSignal().filter(role =>
      role.role.includes(normalizedQuery)
      || role.displayName.toLowerCase().includes(normalizedQuery)
    );
  }

  upsert(role: RoleCatalogEntry): void {
    const normalizedRole = this.toRole(role);
    this.rolesSignal.update(roles => [
      ...roles.filter(candidate => candidate.role !== normalizedRole.role),
      normalizedRole
    ].sort((left, right) => left.displayName.localeCompare(right.displayName)));
  }

  remove(roleID: string): void {
    const normalizedRoleID = roleID.trim().toLowerCase();
    this.rolesSignal.update(roles =>
      roles.filter(role => role.role !== normalizedRoleID)
    );
  }

  private async fetchRoles(): Promise<readonly RoleCatalogEntry[]> {
    const response = await this.apiService.get<RoleCatalogResponse>(
      '/authorization/role-catalog'
    );
    if (!Array.isArray(response.items)) {
      throw new Error('Role catalog API returned invalid roles.');
    }

    const seen = new Set<string>();
    const roles = response.items.map(value => this.toRole(value));
    for (const role of roles) {
      if (seen.has(role.role)) {
        throw new Error('Role catalog API returned duplicate role identifiers.');
      }
      seen.add(role.role);
    }

    const sortedRoles = roles.sort((left, right) =>
      left.displayName.localeCompare(right.displayName)
    );
    this.rolesSignal.set(sortedRoles);
    return sortedRoles;
  }

  private toRole(value: unknown): RoleCatalogEntry {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Role catalog API returned an invalid role.');
    }
    const record = value as Record<string, unknown>;
    const role = record['role'];
    const displayName = record['displayName'];
    const color = record['color'] ?? DEFAULT_ROLE_COLOR;
    if (typeof role !== 'string' || !ROLE_IDENTIFIER_PATTERN.test(role)) {
      throw new Error('Role catalog API returned an invalid role identifier.');
    }
    if (typeof displayName !== 'string' || !displayName.trim()) {
      throw new Error('Role catalog API returned an invalid role display name.');
    }
    if (typeof color !== 'string' || !ROLE_COLOR_PATTERN.test(color)) {
      throw new Error('Role catalog API returned an invalid role color.');
    }
    return {
      role,
      displayName: displayName.trim(),
      color: color.toUpperCase()
    };
  }
}
