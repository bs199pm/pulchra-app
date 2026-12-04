import { Injectable, inject, signal } from '@angular/core';

import type { EpochSecond } from '../types/datetime.types';
import type { UserID, UUID } from '../types/id.types';
import { toEpochSecond } from '../utils/datetime.utils';
import { toUUID } from '../utils/uuid.utils';
import { ApiService } from './api.service';

export const PUNISHMENT_TYPES = [
  'warning',
  'privilege_removal',
  'suspension',
  'permanent_ban',
] as const;
export type PunishmentType = typeof PUNISHMENT_TYPES[number];

export const PUNISHMENT_DURATION_PRESETS = [
  'five_minutes',
  'thirty_minutes',
  'one_hour',
  'three_hours',
  'eight_hours',
  'twelve_hours',
  'one_day',
  'three_days',
  'one_week',
  'one_month',
  'indefinite',
] as const;
export type PunishmentDurationPreset = typeof PUNISHMENT_DURATION_PRESETS[number];

export const PUNISHMENT_RESTRICTIONS = [
  'send_messages',
  'post_images',
  'add_reactions',
  'create_channels',
  'join_calls',
  'view_channels',
] as const;
export type PunishmentRestriction = typeof PUNISHMENT_RESTRICTIONS[number];

export type PunishmentStatus = 'active' | 'expired' | 'revoked';

export interface PunishmentDefinition {
  readonly type: PunishmentType;
  readonly durationPreset?: PunishmentDurationPreset;
  readonly restrictions: readonly PunishmentRestriction[];
  readonly channelIDs: readonly UUID[];
  readonly publicReason: string;
}

export interface PunishmentTemplate extends PunishmentDefinition {
  readonly templateID: UUID;
  readonly name: string;
  readonly description: string;
  readonly privateGuidance: string;
  readonly isEnabled: boolean;
  readonly version: number;
  readonly createdAt: EpochSecond;
  readonly createdBy: UserID;
  readonly updatedAt: EpochSecond;
  readonly updatedBy: UserID;
}

export interface UserPunishment extends PunishmentDefinition {
  readonly punishmentID: UUID;
  readonly userID: UserID;
  readonly status: PunishmentStatus;
  readonly privateNote?: string;
  readonly reportIDs: readonly UUID[];
  readonly issuedAt: EpochSecond;
  readonly issuedBy: UserID;
  readonly expiresAt?: EpochSecond;
  readonly acknowledgedAt?: EpochSecond;
  readonly expiredAt?: EpochSecond;
  readonly revokedAt?: EpochSecond;
  readonly revokedBy?: UserID;
  readonly revocationReason?: string;
  readonly templateID?: UUID;
  readonly templateVersion?: number;
}

export interface SavePunishmentTemplateRequest extends PunishmentDefinition {
  readonly name: string;
  readonly description: string;
  readonly privateGuidance: string;
  readonly isEnabled: boolean;
}

export interface ApplyCustomPunishmentRequest extends PunishmentDefinition {
  readonly privateNote?: string;
  readonly reportIDs?: readonly UUID[];
  readonly requestID: UUID;
}

export interface ApplyTemplatePunishmentRequest {
  readonly templateID: UUID;
  readonly privateNote?: string;
  readonly reportIDs?: readonly UUID[];
  readonly requestID: UUID;
}

@Injectable({ providedIn: 'root' })
export class PunishmentService {
  private readonly api = inject(ApiService);
  private readonly ownPunishmentsSignal = signal<readonly UserPunishment[]>([]);

  readonly ownPunishments = this.ownPunishmentsSignal.asReadonly();

  async listTemplates(): Promise<readonly PunishmentTemplate[]> {
    const response = await this.api.get<Record<string, unknown>>(
      '/punishment-templates',
    );
    return this.array(response['items'], 'items').map(item => this.template(item));
  }

  async createTemplate(
    request: SavePunishmentTemplateRequest,
  ): Promise<PunishmentTemplate> {
    const response = await this.api.post<Record<string, unknown>>(
      '/punishment-templates',
      request,
    );
    return this.template(response['template']);
  }

  async updateTemplate(
    templateID: string,
    request: Partial<SavePunishmentTemplateRequest>,
  ): Promise<PunishmentTemplate> {
    const response = await this.api.patch<Record<string, unknown>>(
      `/punishment-templates/${encodeURIComponent(templateID)}`,
      request,
    );
    return this.template(response['template']);
  }

  async listUserPunishments(userID: string): Promise<readonly UserPunishment[]> {
    const response = await this.api.get<Record<string, unknown>>(
      `/users/${encodeURIComponent(userID)}/punishments`,
    );
    return this.array(response['items'], 'items').map(item => this.punishment(item));
  }

  async listOwnPunishments(): Promise<readonly UserPunishment[]> {
    const response = await this.api.get<Record<string, unknown>>('/punishments/me');
    const punishments = this.array(response['items'], 'items').map(
      item => this.punishment(item),
    );
    this.ownPunishmentsSignal.set(punishments);
    return punishments;
  }

  async listActivePunishments(): Promise<readonly UserPunishment[]> {
    const response = await this.api.get<Record<string, unknown>>('/punishments');
    return this.array(response['items'], 'items').map(item => this.punishment(item));
  }

  async applyPunishment(
    userID: string,
    request: ApplyCustomPunishmentRequest | ApplyTemplatePunishmentRequest,
  ): Promise<UserPunishment> {
    const response = await this.api.post<Record<string, unknown>>(
      `/users/${encodeURIComponent(userID)}/punishments`,
      request,
    );
    return this.punishment(response['punishment']);
  }

  async revokePunishment(
    userID: string,
    punishmentID: string,
    reason: string,
  ): Promise<UserPunishment> {
    const response = await this.api.patch<Record<string, unknown>>(
      `/users/${encodeURIComponent(userID)}/punishments/${encodeURIComponent(punishmentID)}/revoke`,
      { reason },
    );
    return this.punishment(response['punishment']);
  }

  async acknowledgeWarning(punishmentID: string): Promise<UserPunishment> {
    const response = await this.api.patch<Record<string, unknown>>(
      `/punishments/me/${encodeURIComponent(punishmentID)}/acknowledge`,
      {},
    );
    return this.punishment(response['punishment']);
  }

  private template(value: unknown): PunishmentTemplate {
    const item = this.record(value, 'template');
    const definition = this.definition(item);
    return {
      templateID: toUUID(this.string(item['templateID'], 'templateID')),
      name: this.string(item['name'], 'name'),
      description: this.string(item['description'], 'description'),
      privateGuidance: this.string(item['privateGuidance'], 'privateGuidance'),
      isEnabled: this.boolean(item['isEnabled'], 'isEnabled'),
      version: this.integer(item['version'], 'version'),
      createdAt: toEpochSecond(this.integer(item['createdAt'], 'createdAt')) as EpochSecond,
      createdBy: toUUID(this.string(item['createdBy'], 'createdBy')),
      updatedAt: toEpochSecond(this.integer(item['updatedAt'], 'updatedAt')) as EpochSecond,
      updatedBy: toUUID(this.string(item['updatedBy'], 'updatedBy')),
      ...definition,
    };
  }

  private punishment(value: unknown): UserPunishment {
    const item = this.record(value, 'punishment');
    const optionalEpoch = (field: string): EpochSecond | undefined => (
      item[field] === undefined
        ? undefined
        : toEpochSecond(this.integer(item[field], field)) as EpochSecond
    );
    const optionalUUID = (field: string): UUID | undefined => (
      item[field] === undefined
        ? undefined
        : toUUID(this.string(item[field], field))
    );
    const status = this.string(item['status'], 'status');
    if (!['active', 'expired', 'revoked'].includes(status)) {
      throw new Error('Punishment API returned an invalid status.');
    }
    return {
      punishmentID: toUUID(this.string(item['punishmentID'], 'punishmentID')),
      userID: toUUID(this.string(item['userID'], 'userID')),
      status: status as PunishmentStatus,
      reportIDs: this.stringArray(item['reportIDs'], 'reportIDs').map(toUUID),
      issuedAt: toEpochSecond(this.integer(item['issuedAt'], 'issuedAt')) as EpochSecond,
      issuedBy: toUUID(this.string(item['issuedBy'], 'issuedBy')),
      ...(item['privateNote'] === undefined
        ? {}
        : { privateNote: this.string(item['privateNote'], 'privateNote') }),
      ...(optionalEpoch('expiresAt') === undefined
        ? {}
        : { expiresAt: optionalEpoch('expiresAt') }),
      ...(optionalEpoch('acknowledgedAt') === undefined
        ? {}
        : { acknowledgedAt: optionalEpoch('acknowledgedAt') }),
      ...(optionalEpoch('expiredAt') === undefined
        ? {}
        : { expiredAt: optionalEpoch('expiredAt') }),
      ...(optionalEpoch('revokedAt') === undefined
        ? {}
        : { revokedAt: optionalEpoch('revokedAt') }),
      ...(optionalUUID('revokedBy') === undefined
        ? {}
        : { revokedBy: optionalUUID('revokedBy') }),
      ...(item['revocationReason'] === undefined
        ? {}
        : { revocationReason: this.string(item['revocationReason'], 'revocationReason') }),
      ...(optionalUUID('templateID') === undefined
        ? {}
        : { templateID: optionalUUID('templateID') }),
      ...(item['templateVersion'] === undefined
        ? {}
        : { templateVersion: this.integer(item['templateVersion'], 'templateVersion') }),
      ...this.definition(item),
    };
  }

  private definition(item: Record<string, unknown>): PunishmentDefinition {
    const type = this.string(item['type'], 'type');
    if (!PUNISHMENT_TYPES.includes(type as PunishmentType)) {
      throw new Error('Punishment API returned an invalid type.');
    }
    const duration = item['durationPreset'];
    if (
      duration !== undefined
      && duration !== null
      && !PUNISHMENT_DURATION_PRESETS.includes(duration as PunishmentDurationPreset)
    ) {
      throw new Error('Punishment API returned an invalid duration.');
    }
    const restrictions = this.stringArray(item['restrictions'], 'restrictions');
    if (restrictions.some(value => !PUNISHMENT_RESTRICTIONS.includes(
      value as PunishmentRestriction,
    ))) {
      throw new Error('Punishment API returned an invalid restriction.');
    }
    return {
      type: type as PunishmentType,
      ...(typeof duration === 'string'
        ? { durationPreset: duration as PunishmentDurationPreset }
        : {}),
      restrictions: restrictions as PunishmentRestriction[],
      channelIDs: this.stringArray(item['channelIDs'], 'channelIDs').map(toUUID),
      publicReason: this.string(item['publicReason'], 'publicReason'),
    };
  }

  private record(value: unknown, field: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Punishment API returned invalid ${field}.`);
    }
    return value as Record<string, unknown>;
  }

  private array(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) {
      throw new Error(`Punishment API returned invalid ${field}.`);
    }
    return value;
  }

  private string(value: unknown, field: string): string {
    if (typeof value !== 'string') {
      throw new Error(`Punishment API returned invalid ${field}.`);
    }
    return value;
  }

  private stringArray(value: unknown, field: string): string[] {
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
      throw new Error(`Punishment API returned invalid ${field}.`);
    }
    return [...new Set(value)];
  }

  private integer(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new Error(`Punishment API returned invalid ${field}.`);
    }
    return value;
  }

  private boolean(value: unknown, field: string): boolean {
    if (typeof value !== 'boolean') {
      throw new Error(`Punishment API returned invalid ${field}.`);
    }
    return value;
  }
}
