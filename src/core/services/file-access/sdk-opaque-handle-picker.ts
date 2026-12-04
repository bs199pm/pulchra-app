import {CommunityImageCropService} from '../community-image-crop';
import {fileBase64} from '../browser-files';
import {reportError} from '@core/services/report-error';
import {InjectionToken, Provider, inject} from '@angular/core';
import {selectBrowserFiles, selectBrowserFile, uploadStandardLibraryMedia} from '@core/services/standard-library-media';
import {ApprovedFileHandle, DecimalU64} from '@core/interfaces/app-api';
import type {MediaSourceHandle} from '@core/interfaces/app-api-0.5';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {
  AttachmentPickResult,
  AttachmentUpload,
  AttachmentPickProgress,
  DestinationPickResult,
  TRUSTED_OPAQUE_HANDLE_PICKER,
  TrustedOpaqueHandlePicker,
} from '@core/services/file-access/opaque-handle-picker';

const HANDLE = /^file_[a-z0-9-]{1,123}$/;
const MEDIA_SOURCE_HANDLE = /^media_source05_[0-9a-f]{64}$/;
const DECIMAL_U64 = /^(?:0|[1-9][0-9]{0,19})$/;
const MAX_PREVIEW_URL_LENGTH = 4 * Math.ceil(8 * 1024 * 1024 / 3) + 64;
export const BROWSER_FILE_PICKER = new InjectionToken<typeof selectBrowserFile>('BROWSER_FILE_PICKER', {factory: () => selectBrowserFile});
export const BROWSER_FILES_PICKER = new InjectionToken<typeof selectBrowserFiles>('BROWSER_FILES_PICKER', {factory: () => selectBrowserFiles});
export const SDK_MEDIA_UPLOAD = new InjectionToken<typeof uploadStandardLibraryMedia>('SDK_MEDIA_UPLOAD', {factory: () => uploadStandardLibraryMedia});
function validPreview(value: unknown, mediaType: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'string' || value.length > MAX_PREVIEW_URL_LENGTH) return false;
  if (typeof mediaType === 'string' && mediaType.startsWith('video/')) {
    const prefix = 'data:image/webp;base64,';
    return value.length <= prefix.length + 4 * Math.ceil(24 * 1024 / 3)
      && value.startsWith(prefix) && /^[A-Za-z0-9+/]+={0,2}$/.test(value.slice(prefix.length));
  }
  if (typeof mediaType !== 'string' || !/^image\/(png|apng|jpeg|webp|gif|avif)$/.test(mediaType)) return false;
  const prefix = value.startsWith('data:image/webp;base64,') ? 'data:image/webp;base64,' : `data:${mediaType};base64,`;
  return value.startsWith(prefix) && /^[A-Za-z0-9+/]+={0,2}$/.test(value.slice(prefix.length));
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && [...keys].sort().every((key, index) => actual[index] === key);
}

function attachmentResult(value: unknown): AttachmentPickResult {
  if (!record(value) || typeof value['kind'] !== 'string') return {kind: 'unavailable'};
  let still: Extract<AttachmentPickResult, {kind: 'selected'}>['still'];
  if (value['still'] !== undefined) {
    const raw = value['still'];
    if (!record(raw) || raw['still'] !== undefined) return {kind: 'unavailable'};
    const parsed = attachmentResult(raw);
    if (parsed.kind !== 'selected' || !MEDIA_SOURCE_HANDLE.test(parsed.handle ?? '') || parsed.mediaType !== 'image/webp'
      || !parsed.displayName || BigInt(parsed.declaredSize) < 1n || BigInt(parsed.declaredSize) > 8_388_608n) return {kind: 'unavailable'};
    still = {handle: parsed.handle as MediaSourceHandle, declaredSize: parsed.declaredSize, displayName: parsed.displayName, mediaType: 'image/webp'};
  }
  if ((value['kind'] === 'cancelled' || value['kind'] === 'unavailable') && exactKeys(value, ['kind'])) {
    return {kind: value['kind']};
  }
  if (
    value['kind'] === 'selected' &&
    exactKeys(
      value,
      value['source_handle'] === undefined
        ? ['kind', 'handle', 'declared_size']
        : ['kind', 'source_handle', 'declared_size', 'display_name', 'media_type',
            ...(value['preview_data_url'] === undefined ? [] : ['preview_data_url']), ...(still ? ['still'] : [])],
    ) &&
    typeof (value['source_handle'] ?? value['handle']) === 'string' &&
    (HANDLE.test((value['source_handle'] ?? value['handle']) as string) ||
      MEDIA_SOURCE_HANDLE.test((value['source_handle'] ?? value['handle']) as string)) &&
    typeof value['declared_size'] === 'string' &&
    DECIMAL_U64.test(value['declared_size']) &&
    (value['source_handle'] === undefined || (
      typeof value['display_name'] === 'string' &&
      value['display_name'].length > 0 &&
      value['display_name'].length <= 255 &&
      typeof value['media_type'] === 'string' &&
      value['media_type'].length > 0 &&
      value['media_type'].length <= 255 &&
      validPreview(value['preview_data_url'], value['media_type'])
    ))
  ) {
    return {
      kind: 'selected',
      handle: (value['source_handle'] ?? value['handle']) as ApprovedFileHandle | MediaSourceHandle,
      declaredSize: value['declared_size'] as DecimalU64,
      ...(still ? {still} : {}),
      ...(value['source_handle'] === undefined ? {} : {
        displayName: value['display_name'] as string,
        mediaType: value['media_type'] as string,
        ...(value['preview_data_url'] === undefined ? {} : {previewDataUrl: value['preview_data_url'] as string}),
      }),
    };
  }
  return {kind: 'unavailable'};
}

export class SdkOpaqueHandlePicker implements TrustedOpaqueHandlePicker {
  private readonly nativeDialogs = inject(NativeDialogTracker);
  private readonly selectFile = inject(BROWSER_FILE_PICKER);
  private readonly selectFiles = inject(BROWSER_FILES_PICKER);
  private readonly imageCrop = inject(CommunityImageCropService);
  private readonly upload = inject(SDK_MEDIA_UPLOAD);

  async pickAttachment(onProgress?: (progress: AttachmentPickProgress) => void, purpose?: 'channel-icon' | 'community-emoji' | 'report-image'): Promise<AttachmentPickResult> {
    return this.nativeDialogs.run(async () => {
      const file = await this.selectFile(purpose ? 'image/*' : '');
      if (!file) return {kind: 'cancelled'};
      onProgress?.({displayName:file.name});
      try {
        if (purpose === 'report-image') return {kind:'selected',declaredSize:String(file.size) as DecimalU64,displayName:file.name,mediaType:file.type,sourceFile:file};
        if (purpose === 'channel-icon' || purpose === 'community-emoji') {
          if (file.size > 2 * 1024 * 1024) return {kind: 'unavailable'};
          const selected = await (purpose === 'community-emoji' ? this.imageCrop.emoji(file) : this.imageCrop.channel(file));
          if (!selected) return {kind: 'cancelled'};
          return {kind:'selected', declaredSize:String(file.size) as DecimalU64, displayName:file.name, mediaType:file.type, sourceFile: file, crop: selected.crop,
            previewDataUrl: `data:image/png;base64,${await fileBase64(selected.image, 2 * 1024 * 1024)}`};
        }
        const result = attachmentResult(await this.upload(file));
        return result;
      }
      catch (caughtError) {reportError(caughtError,'sdk-opaque-handle-picker.ts:117');return {kind:'unavailable'};}
    });
  }

  async pickAttachments(): Promise<AttachmentUpload[]> {
    const files = await this.nativeDialogs.run(() => this.selectFiles());
    return files.map(file => ({displayName:file.name,
      upload: async signal => {signal.throwIfAborted();return {kind:'selected',sourceFile:file,declaredSize:String(file.size) as DecimalU64,displayName:file.name,mediaType:file.type||'application/octet-stream'};},
    }));
  }

  async pickBackupDestination(): Promise<DestinationPickResult> {
    return {kind:'unavailable'}; // Backup is explicitly outside this migration.
  }
}

export function provideSdkOpaqueHandlePicker(): Provider[] {
  return [
    SdkOpaqueHandlePicker,
    {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useExisting: SdkOpaqueHandlePicker},
  ];
}
