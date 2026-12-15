import {InjectionToken} from '@angular/core';
import {ApprovedFileHandle, DecimalU64} from '@core/interfaces/app-api';
import type {MediaSourceHandle} from '@core/interfaces/app-api-0.5';

export type AttachmentPickResult =
  | {
      kind: 'selected';
      handle?: ApprovedFileHandle | MediaSourceHandle;
      declaredSize: DecimalU64;
      displayName?: string;
      mediaType?: string;
      previewDataUrl?: string;
      /** Browser selection retained only for byte-oriented SDK image operations. */
      sourceFile?: File;
      crop?: {x: number; y: number; zoom: number};
      still?: {handle: MediaSourceHandle; declaredSize: DecimalU64; displayName: string; mediaType: 'image/webp'};
    }
  | {kind: 'cancelled'}
  | {kind: 'unavailable'};

export type DestinationPickResult =
  | {kind: 'selected'; handle: ApprovedFileHandle}
  | {kind: 'cancelled'}
  | {kind: 'unavailable'};

export interface AttachmentPickProgress {
  displayName: string;
  previewDataUrl?: string;
}

export interface AttachmentUpload {
  displayName: string;
  upload(signal: AbortSignal, onProgress?: (percent: number) => void): Promise<AttachmentPickResult>;
}

export function attachmentUpload(file: File): AttachmentUpload {
  return {
    displayName: file.name,
    upload: async signal => {
      signal.throwIfAborted();
      return {kind: 'selected', sourceFile: file, declaredSize: String(file.size) as DecimalU64,
        displayName: file.name, mediaType: file.type || 'application/octet-stream'};
    },
  };
}

/** Opaque handles may only originate from a trusted platform adapter. */
export interface TrustedOpaqueHandlePicker {
  pickAttachment(onProgress?: (progress: AttachmentPickProgress) => void, purpose?: 'channel-icon' | 'community-emoji' | 'report-image'): Promise<AttachmentPickResult>;
  pickAttachments(): Promise<AttachmentUpload[]>;
  pickBackupDestination(): Promise<DestinationPickResult>;
}

const unavailablePicker: TrustedOpaqueHandlePicker = {
  pickAttachment: async () => ({kind: 'unavailable'}),
  pickAttachments: async () => [],
  pickBackupDestination: async () => ({kind: 'unavailable'}),
};

export const TRUSTED_OPAQUE_HANDLE_PICKER = new InjectionToken<TrustedOpaqueHandlePicker>(
  'TRUSTED_OPAQUE_HANDLE_PICKER',
  {factory: () => unavailablePicker},
);

export function provideUnavailableOpaqueHandlePicker() {
  return {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: unavailablePicker};
}
