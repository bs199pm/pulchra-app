import { Injectable, inject } from '@angular/core';

import type { EpochSecond } from '../types/datetime.types';
import type { UUID, UUIDv4, UUIDv7, UserID } from '../types/id.types';
import { toEpochSecond } from '../utils/datetime.utils';
import { toUUID, toUUIDv4, toUUIDv7 } from '../utils/uuid.utils';
import { ApiService } from './api.service';

export const REPORT_CONTENT_TYPES = ['message', 'profile', 'image'] as const;
export const REPORT_STATUSES = ['pending', 'sustained', 'dismissed'] as const;
export const MAX_MODERATOR_NOTE_LENGTH = 500;

export type ReportContentType = (typeof REPORT_CONTENT_TYPES)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type ReportSortDirection = 'asc' | 'desc';
export type ReportModerationStatus = Exclude<ReportStatus, 'pending'>;

export interface ReportType {
  reportTypeID: UUID;
  name: string;
  description: string;
  isEnabled: boolean;
  appliesToContentTypes: ReportContentType[];
}

export type ReportContentLocation =
  | {
      kind: 'profile';
      userID: UserID;
    }
  | {
      kind: 'channelMessage';
      channelKind: 'board' | 'dm';
      channelID: UUIDv4;
      messageID: UUIDv7;
    }
  | {
      kind: 'profilePost';
      userID: UserID;
      postID: UUIDv7;
      mediaID: UUIDv4;
    };

export interface ReportForwardedMessageSnapshot {
  userID: UserID;
  isAnonymous: boolean;
  timestamp: EpochSecond;
  message: string;
  attachmentIDs: UUIDv4[];
}

export interface ReportMessageContentSnapshot {
  contentKind: 'message';
  version: 1;
  messageID: UUIDv7;
  channelID: UUIDv4;
  channelKind: 'board' | 'dm' | 'profile_chat';
  userID: UserID;
  timestamp: EpochSecond;
  message: string;
  isAnonymous: boolean;
  isEdited: boolean;
  editedOn?: EpochSecond;
  attachmentIDs: UUIDv4[];
  forwardedMessage?: ReportForwardedMessageSnapshot;
}

export interface ReportPostContentSnapshot {
  contentKind: 'profilePost';
  version: 1;
  userID: UserID;
  postID: UUIDv7;
  description: string;
  mediaIDs: UUIDv4[];
  audience: 'anyone' | 'followers';
  postedAt: EpochSecond;
  reactionCount: number;
  reactionSummaries: Readonly<Record<string, number>>;
}

export type ReportContentSnapshot =
  | ReportMessageContentSnapshot
  | ReportPostContentSnapshot;

export interface Report {
  reportID: UUIDv7;
  submittedBy: UserID;
  accusedUserID?: UserID;
  submittedOn: EpochSecond;
  contentType: ReportContentType;
  contentID: UUID;
  reportTypeID: UUID;
  additionalInfo: string;
  status: ReportStatus;
  reportType?: ReportType;
  contentLocation?: ReportContentLocation;
  contentSnapshot?: ReportContentSnapshot;
  reviewedBy?: UserID;
  reviewedOn?: EpochSecond;
  moderatorNote?: string;
}

export interface ListReportsRequest {
  cursor?: string;
  limit?: number;
  status?: ReportStatus;
  contentType?: ReportContentType;
  reportTypeID?: string;
  accusedUserID?: string;
  submittedBy?: string;
  reviewedBy?: string;
  reviewedOnFrom?: number;
  reviewedOnTo?: number;
  moderatorNote?: string;
  sortDirection?: ReportSortDirection;
}

export interface ListReportsResponse {
  items: Report[];
  cursor: string | null;
}

export interface SaveReportTypeRequest {
  name: string;
  description: string;
  isEnabled: boolean;
  appliesToContentTypes: ReportContentType[];
}

export interface SubmitReportRequest {
  contentType: ReportContentType;
  contentID: string;
  reportTypeID: string;
  additionalInfo?: string;
}

export interface ModerateReportsResponse {
  updatedCount: number;
  status: ReportModerationStatus;
  reviewedBy: UserID;
  reviewedOn: EpochSecond;
  moderatorNote?: string;
}

export interface SaveModeratorNoteResponse {
  updatedCount: number;
  reviewedBy: UserID;
  reviewedOn: EpochSecond;
  moderatorNote: string;
}

@Injectable({
  providedIn: 'root',
})
export class ReportService {
  private readonly apiService = inject(ApiService);

  async listReports(
    request: ListReportsRequest = {},
  ): Promise<ListReportsResponse> {
    const payload = await this.apiService.get<{
      items: unknown;
      cursor: unknown;
    }>('/reports', {
      query: {
        cursor: request.cursor,
        limit: request.limit,
        status: request.status,
        contentType: request.contentType,
        reportTypeID: request.reportTypeID,
        accusedUserID: request.accusedUserID,
        submittedBy: request.submittedBy,
        reviewedBy: request.reviewedBy,
        reviewedOnFrom: request.reviewedOnFrom,
        reviewedOnTo: request.reviewedOnTo,
        moderatorNote: request.moderatorNote,
        sortDirection: request.sortDirection,
      },
    });

    if (!Array.isArray(payload.items)) {
      throw new Error('Report API returned an invalid report list.');
    }

    return {
      items: payload.items.map((item) => this.toReport(item)),
      cursor: this.toCursor(payload.cursor),
    };
  }

  async getReport(reportID: string): Promise<Report> {
    const payload = await this.apiService.get<{ report: unknown }>(
      `/reports/${toUUIDv7(reportID)}`,
    );
    return this.toReport(payload.report);
  }

  async moderateReports(
    reportIDs: readonly string[],
    status: ReportModerationStatus,
    moderatorNote?: string,
  ): Promise<ModerateReportsResponse> {
    const payload = await this.apiService.patch<{
      updatedCount: unknown;
      status: unknown;
      reviewedBy: unknown;
      reviewedOn: unknown;
      moderatorNote?: unknown;
    }>(
      '/reports',
      {
        reportIDs: reportIDs.map((reportID) => toUUIDv7(reportID)),
        status,
        ...(moderatorNote !== undefined ? { moderatorNote } : {}),
      },
    );
    const responseStatus = this.toStatus(payload.status);
    if (responseStatus === 'pending') {
      throw new Error('Report API returned an invalid moderation status.');
    }
    return {
      updatedCount: this.toNumber(payload.updatedCount, 'updatedCount'),
      status: responseStatus,
      reviewedBy: toUUID(this.toString(payload.reviewedBy, 'reviewedBy')),
      reviewedOn: toEpochSecond(
        this.toNumber(payload.reviewedOn, 'reviewedOn'),
      ) as EpochSecond,
      ...(payload.moderatorNote !== undefined
        ? {
            moderatorNote: this.toString(
              payload.moderatorNote,
              'moderatorNote',
            ),
          }
        : {}),
    };
  }

  async saveModeratorNote(
    reportID: string,
    moderatorNote: string,
  ): Promise<SaveModeratorNoteResponse> {
    const payload = await this.apiService.patch<{
      updatedCount: unknown;
      reviewedBy: unknown;
      reviewedOn: unknown;
      moderatorNote: unknown;
    }>('/reports', {
      reportIDs: [toUUIDv7(reportID)],
      moderatorNote,
    });
    return {
      updatedCount: this.toNumber(payload.updatedCount, 'updatedCount'),
      reviewedBy: toUUID(this.toString(payload.reviewedBy, 'reviewedBy')),
      reviewedOn: toEpochSecond(
        this.toNumber(payload.reviewedOn, 'reviewedOn'),
      ) as EpochSecond,
      moderatorNote: this.toString(payload.moderatorNote, 'moderatorNote'),
    };
  }

  async submitReport(request: SubmitReportRequest): Promise<Report> {
    const payload = await this.apiService.post<{ report: unknown }>(
      '/reports',
      request,
    );
    return this.toReport(payload.report);
  }

  async listReportTypes(
    contentType?: ReportContentType,
  ): Promise<ReportType[]> {
    const payload = await this.apiService.get<{ items: unknown }>(
      '/report-types',
      { query: { contentType } },
    );
    if (!Array.isArray(payload.items)) {
      throw new Error('Report API returned an invalid report type list.');
    }
    return payload.items.map((item) => this.toReportType(item));
  }

  async createReportType(request: SaveReportTypeRequest): Promise<ReportType> {
    const payload = await this.apiService.post<{ reportType: unknown }>(
      '/report-types',
      request,
    );
    return this.toReportType(payload.reportType);
  }

  async updateReportType(
    reportTypeID: string,
    request: Partial<SaveReportTypeRequest>,
  ): Promise<ReportType> {
    const payload = await this.apiService.patch<{ reportType: unknown }>(
      `/report-types/${toUUID(reportTypeID)}`,
      request,
    );
    return this.toReportType(payload.reportType);
  }

  private toReport(value: unknown): Report {
    const response = this.toRecord(value, 'report');
    const contentType = this.toContentType(response['contentType']);
    const status = this.toStatus(response['status']);
    const reportType = response['reportType'] === undefined
      ? undefined
      : this.toReportType(response['reportType']);
    const contentLocation = response['contentLocation'] === undefined
      ? undefined
      : this.toContentLocation(response['contentLocation']);
    const contentSnapshot = response['contentSnapshot'] === undefined
      ? undefined
      : this.toContentSnapshot(response['contentSnapshot']);

    return {
      reportID: toUUIDv7(this.toString(response['reportID'], 'reportID')),
      submittedBy: toUUID(
        this.toString(response['submittedBy'], 'submittedBy'),
      ),
      ...(response['accusedUserID'] !== undefined
        ? {
            accusedUserID: toUUID(
              this.toString(response['accusedUserID'], 'accusedUserID'),
            ),
          }
        : {}),
      submittedOn: toEpochSecond(
        this.toNumber(response['submittedOn'], 'submittedOn'),
      ) as EpochSecond,
      contentType,
      contentID: toUUID(this.toString(response['contentID'], 'contentID')),
      reportTypeID: toUUID(
        this.toString(response['reportTypeID'], 'reportTypeID'),
      ),
      additionalInfo: this.toString(
        response['additionalInfo'] ?? '',
        'additionalInfo',
      ),
      status,
      ...(reportType ? { reportType } : {}),
      ...(contentLocation ? { contentLocation } : {}),
      ...(contentSnapshot ? { contentSnapshot } : {}),
      ...(response['reviewedBy'] !== undefined
        ? {
            reviewedBy: toUUID(
              this.toString(response['reviewedBy'], 'reviewedBy'),
            ),
          }
        : {}),
      ...(response['reviewedOn'] !== undefined
        ? {
            reviewedOn: toEpochSecond(
              this.toNumber(response['reviewedOn'], 'reviewedOn'),
            ) as EpochSecond,
          }
        : {}),
      ...(response['moderatorNote'] !== undefined
        ? {
            moderatorNote: this.toString(
              response['moderatorNote'],
              'moderatorNote',
            ),
          }
        : {}),
    };
  }

  private toContentLocation(value: unknown): ReportContentLocation {
    const response = this.toRecord(value, 'content location');
    const kind = this.toString(response['kind'], 'content location kind');
    if (kind === 'profile') {
      return {
        kind,
        userID: toUUID(this.toString(response['userID'], 'content location userID')),
      };
    }
    if (kind === 'profilePost') {
      return {
        kind,
        userID: toUUID(this.toString(response['userID'], 'content location userID')),
        postID: toUUIDv7(
          this.toString(response['postID'], 'content location postID'),
        ),
        mediaID: toUUIDv4(
          this.toString(response['mediaID'], 'content location mediaID'),
        ),
      };
    }
    if (kind === 'channelMessage') {
      const channelKind = this.toString(
        response['channelKind'],
        'content location channel kind',
      );
      if (channelKind !== 'board' && channelKind !== 'dm') {
        throw new Error('Report API returned an invalid content location channel kind.');
      }
      return {
        kind,
        channelKind,
        channelID: toUUIDv4(
          this.toString(response['channelID'], 'content location channelID'),
        ),
        messageID: toUUIDv7(
          this.toString(response['messageID'], 'content location messageID'),
        ),
      };
    }
    throw new Error('Report API returned an invalid content location.');
  }

  private toMessageContentSnapshot(value: unknown): ReportMessageContentSnapshot {
    const response = this.toRecord(value, 'message content snapshot');
    const version = this.toNumber(response['version'], 'snapshot version');
    if (version !== 1) {
      throw new Error('Report API returned an unsupported message snapshot version.');
    }
    const channelKind = this.toString(response['channelKind'], 'snapshot channel kind');
    if (!['board', 'dm', 'profile_chat'].includes(channelKind)) {
      throw new Error('Report API returned an invalid snapshot channel kind.');
    }
    const forwardedMessage = response['forwardedMessage'] === undefined
      ? undefined
      : this.toForwardedMessageSnapshot(response['forwardedMessage']);

    return {
      contentKind: 'message',
      version: 1,
      messageID: toUUIDv7(this.toString(response['messageID'], 'snapshot messageID')),
      channelID: toUUIDv4(this.toString(response['channelID'], 'snapshot channelID')),
      channelKind: channelKind as ReportMessageContentSnapshot['channelKind'],
      userID: toUUID(this.toString(response['userID'], 'snapshot userID')),
      timestamp: toEpochSecond(
        this.toNumber(response['timestamp'], 'snapshot timestamp'),
      ) as EpochSecond,
      message: this.toString(response['message'], 'snapshot message'),
      isAnonymous: this.toBoolean(response['isAnonymous'], 'snapshot isAnonymous'),
      isEdited: this.toBoolean(response['isEdited'], 'snapshot isEdited'),
      ...(response['editedOn'] !== undefined
        ? {
            editedOn: toEpochSecond(
              this.toNumber(response['editedOn'], 'snapshot editedOn'),
            ) as EpochSecond,
          }
        : {}),
      attachmentIDs: this.toUUIDv4Array(
        response['attachmentIDs'],
        'snapshot attachmentIDs',
      ),
      ...(forwardedMessage ? { forwardedMessage } : {}),
    };
  }

  private toContentSnapshot(value: unknown): ReportContentSnapshot {
    const response = this.toRecord(value, 'content snapshot');
    if (response['contentKind'] !== 'profilePost') {
      return this.toMessageContentSnapshot(value);
    }
    const version = this.toNumber(response['version'], 'snapshot version');
    if (version !== 1) {
      throw new Error('Report API returned an unsupported post snapshot version.');
    }
    const audience = this.toString(response['audience'], 'snapshot audience');
    if (audience !== 'anyone' && audience !== 'followers') {
      throw new Error('Report API returned an invalid post snapshot audience.');
    }
    const summaries = this.toRecord(response['reactionSummaries'], 'reaction summaries');
    return {
      contentKind: 'profilePost',
      version: 1,
      userID: toUUID(this.toString(response['userID'], 'snapshot userID')),
      postID: toUUIDv7(this.toString(response['postID'], 'snapshot postID')),
      description: this.toString(response['description'] ?? '', 'snapshot description'),
      mediaIDs: this.toUUIDv4Array(response['mediaIDs'], 'snapshot mediaIDs'),
      audience,
      postedAt: toEpochSecond(this.toNumber(response['postedAt'], 'snapshot postedAt')) as EpochSecond,
      reactionCount: Math.max(0, this.toNumber(response['reactionCount'], 'snapshot reactionCount')),
      reactionSummaries: Object.fromEntries(
        Object.entries(summaries).map(([emoji, count]) => [emoji, Math.max(0, this.toNumber(count, 'reaction count'))]),
      ),
    };
  }

  private toForwardedMessageSnapshot(value: unknown): ReportForwardedMessageSnapshot {
    const response = this.toRecord(value, 'forwarded message snapshot');
    return {
      userID: toUUID(this.toString(response['userID'], 'forwarded snapshot userID')),
      isAnonymous: this.toBoolean(
        response['isAnonymous'],
        'forwarded snapshot isAnonymous',
      ),
      timestamp: toEpochSecond(
        this.toNumber(response['timestamp'], 'forwarded snapshot timestamp'),
      ) as EpochSecond,
      message: this.toString(response['message'], 'forwarded snapshot message'),
      attachmentIDs: this.toUUIDv4Array(
        response['attachmentIDs'],
        'forwarded snapshot attachmentIDs',
      ),
    };
  }

  private toReportType(value: unknown): ReportType {
    const response = this.toRecord(value, 'report type');
    const appliesTo = response['appliesToContentTypes'];
    if (!Array.isArray(appliesTo)) {
      throw new Error('Report API returned invalid report type applicability.');
    }

    return {
      reportTypeID: toUUID(
        this.toString(response['reportTypeID'], 'reportTypeID'),
      ),
      name: this.toString(response['name'], 'name'),
      description: this.toString(response['description'] ?? '', 'description'),
      isEnabled: this.toBoolean(response['isEnabled'], 'isEnabled'),
      appliesToContentTypes: appliesTo.map((item) => this.toContentType(item)),
    };
  }

  private toContentType(value: unknown): ReportContentType {
    if (
      typeof value !== 'string'
      || !REPORT_CONTENT_TYPES.includes(value as ReportContentType)
    ) {
      throw new Error('Report API returned an invalid content type.');
    }
    return value as ReportContentType;
  }

  private toStatus(value: unknown): ReportStatus {
    if (
      typeof value !== 'string'
      || !REPORT_STATUSES.includes(value as ReportStatus)
    ) {
      throw new Error('Report API returned an invalid report status.');
    }
    return value as ReportStatus;
  }

  private toRecord(value: unknown, label: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Report API returned an invalid ${label}.`);
    }
    return value as Record<string, unknown>;
  }

  private toString(value: unknown, field: string): string {
    if (typeof value !== 'string') {
      throw new Error(`Report API returned an invalid ${field}.`);
    }
    return value;
  }

  private toNumber(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`Report API returned an invalid ${field}.`);
    }
    return value;
  }

  private toBoolean(value: unknown, field: string): boolean {
    if (typeof value !== 'boolean') {
      throw new Error(`Report API returned an invalid ${field}.`);
    }
    return value;
  }

  private toUUIDv4Array(value: unknown, field: string): UUIDv4[] {
    if (!Array.isArray(value)) {
      throw new Error(`Report API returned an invalid ${field}.`);
    }
    return value.map((item) => toUUIDv4(this.toString(item, field)));
  }

  private toCursor(value: unknown): string | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('Report API returned an invalid cursor.');
    }
    return value;
  }
}
