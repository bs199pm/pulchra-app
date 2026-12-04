import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {computed, inject, signal, type Signal} from '@angular/core';
import {ChannelService, type Channel, type UpdateChannelRequest} from '@core/services/channel.service';
import {MediaService, ACCEPTED_IMAGE_MIME_TYPES, type AcceptedImageMimeType} from '@core/services/media.service';
import {UserService} from '@core/services/user.service';
import {CHANNEL_DESCRIPTION_MAX_LENGTH} from '@core/constants/channel.constants';
import {reportError} from '@core/services/report-error';
import type {UUIDv4} from '@core/types/id.types';
import type {BrnDialogState} from '@spartan-ng/brain/dialog';
import type {DirectMessageSettingsAction} from './channel-settings-tab/channel-settings-tab';

const CHANNEL_ICON_EXTENSION_MIME_TYPES: Record<string, AcceptedImageMimeType> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.apng': 'image/apng',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.ico': 'image/x-icon'
};
const CHANNEL_ICON_ACCEPT_TYPES = [
  ...ACCEPTED_IMAGE_MIME_TYPES,
  ...Object.keys(CHANNEL_ICON_EXTENSION_MIME_TYPES)
].join(',');

/** Settings state owned by one channel view, retained when its tab is hidden. */
export class ChannelSettings {
  private readonly confirm = injectConfirmation();
  private readonly channelService = inject(ChannelService);
  private readonly mediaService = inject(MediaService);
  private readonly userService = inject(UserService);

  constructor(
    private readonly channel: Signal<Channel | undefined>,
    private readonly currentUserCanEditChannel: Signal<boolean>,
    private readonly currentUserCanDeleteChannel: Signal<boolean>,
  ) {}

  resetForChannel(): void {
    this.resetDraft();
    this.conversationAction.set(undefined);
    this.conversationError.set(undefined);
    this.deleteDialogState.set('closed');
    this.deleteError.set(undefined);
  }

  destroy(): void {
    this.clearIconPreview();
  }

  private toErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  readonly nameDraft = signal<string | undefined>(undefined);

  readonly descriptionDraft = signal<string | undefined>(undefined);

  readonly callingEnabledDraft = signal<boolean | undefined>(undefined);

  readonly anonymousModeDraft = signal<boolean | undefined>(undefined);

  readonly nsfwDraft = signal<boolean | undefined>(undefined);

  readonly mediaIDDraft = signal<UUIDv4 | null | undefined>(undefined);

  readonly pendingIconFile = signal<File | undefined>(undefined);

  readonly error = signal<string | undefined>(undefined);

  readonly notice = signal<string | undefined>(undefined);

  readonly saving = signal(false);

  readonly deleting = signal(false);

  readonly deleteDialogState = signal<BrnDialogState>('closed');

  readonly deleteError = signal<string | undefined>(undefined);

  readonly conversationAction =
    signal<DirectMessageSettingsAction | undefined>(undefined);

  readonly conversationError = signal<string | undefined>(undefined);

  readonly iconPreviewUrl = signal<string | undefined>(undefined);

  readonly acceptedIconTypes = CHANNEL_ICON_ACCEPT_TYPES;

  readonly descriptionMaxLength = CHANNEL_DESCRIPTION_MAX_LENGTH;

  readonly name = computed(() =>
    this.nameDraft() ?? this.channel()?.name ?? ''
  );

  readonly description = computed(() =>
    this.descriptionDraft() ?? this.channel()?.description ?? ''
  );

  readonly iconEditable = computed(() =>
    this.canEditField('channel.icon.update')
  );

  readonly nameEditable = computed(() =>
    this.canEditField('channel.name.update')
  );

  readonly descriptionEditable = computed(() =>
    this.canEditField('channel.description.update')
  );

  readonly callingEnabled = computed(() =>
    this.callingEnabledDraft() ?? this.channel()?.callingEnabled ?? false
  );

  readonly callingEditable = computed(() =>
    this.canEditField('channel.calling.update')
  );

  readonly anonymousMode = computed(() =>
    this.anonymousModeDraft() ?? this.channel()?.anonymousMode ?? false
  );

  readonly anonymousModeEditable = computed(() => {
    return this.canEditField('channel.anonymous_mode.update');
  });

  readonly nsfw = computed(() =>
    this.nsfwDraft() ?? this.channel()?.nsfw ?? false
  );

  readonly nsfwEditable = computed(() =>
    this.channel()?.kind === 'board'
    && this.canEditField('channel.nsfw.update')
  );

  readonly mediaID = computed(() => {
    const draft = this.mediaIDDraft();

    if (draft !== undefined) {
      return draft ?? undefined;
    }

    return this.channel()?.mediaID;
  });

  readonly hasIcon = computed(() =>
    !!this.pendingIconFile() || !!this.mediaID()
  );

  readonly hasChanges = computed(() => {
    const channel = this.channel();

    if (!channel) {
      return false;
    }

    return (
      this.nameEditable()
      && this.name().trim() !== channel.name
    )
      || (
        this.descriptionEditable()
        && this.description().trim() !== (channel.description ?? '')
      )
      || (
        this.iconEditable()
        && (
          !!this.pendingIconFile()
          || this.mediaID() !== channel.mediaID
        )
      )
      || (
        this.callingEditable()
        && this.callingEnabled() !== channel.callingEnabled
      )
      || (
        this.anonymousModeEditable()
        && this.anonymousMode() !== (channel.anonymousMode ?? false)
      )
      || (
        this.nsfwEditable()
        && this.nsfw() !== (channel.nsfw ?? false)
      );
  });

  readonly busy = computed(() =>
    this.saving()
    || this.deleting()
    || this.conversationAction() !== undefined
  );

  setName(value: string): void {
    this.nameDraft.set(value);
    this.clearMessages();
  }

  setDescription(value: string): void {
    this.descriptionDraft.set(value);
    this.clearMessages();
  }

  setCallingEnabled(value: boolean): void {
    this.callingEnabledDraft.set(value);
    this.clearMessages();
  }

  setAnonymousMode(value: boolean): void {
    this.anonymousModeDraft.set(value);
    this.clearMessages();
  }

  setNsfw(value: boolean): void {
    this.nsfwDraft.set(value);
    this.clearMessages();
  }

  selectIcon(): void {
    if (!this.iconEditable() || this.busy()) {
      return;
    }

    const fileInput = document.createElement('input');

    fileInput.type = 'file';
    fileInput.accept = this.acceptedIconTypes;
    fileInput.addEventListener('change', () => {
      this.stageIcon(fileInput.files?.item(0));
    }, { once: true });

    fileInput.click();
  }

  removeIcon(): void {
    if (!this.iconEditable() || this.busy()) {
      return;
    }

    this.mediaIDDraft.set(null);
    this.pendingIconFile.set(undefined);
    this.clearIconPreview();
    this.clearMessages();
  }

  handleSubmit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  async save(): Promise<void> {
    const channel = this.channel();

    if (!channel || !this.currentUserCanEditChannel() || this.busy()) {
      return;
    }

    this.saving.set(true);
    this.error.set(undefined);
    this.notice.set(undefined);

    try {
      const savedMediaID = this.iconEditable()
        ? await this.savePendingIcon()
        : undefined;
      const request: UpdateChannelRequest = {
        ...(this.nameEditable() ? { name: this.name() } : {}),
        ...(this.descriptionEditable()
          ? { description: this.description().trim() || null }
          : {}),
        ...(this.iconEditable() ? { mediaID: savedMediaID ?? null } : {}),
        ...(this.callingEditable()
          ? { callingEnabled: this.callingEnabled() }
          : {}),
        ...(this.anonymousModeEditable()
          ? { anonymousMode: this.anonymousMode() }
          : {}),
        ...(this.nsfwEditable() ? { nsfw: this.nsfw() } : {})
      };

      await this.channelService.updateChannelInApi(channel.channelID, request);

      this.resetDraft({
        clearChannelIconPreview: savedMediaID === undefined
      });
      this.notice.set('Channel settings saved.');
    } catch (error) {reportError(error,'channel-settings');
      this.error.set(this.toErrorMessage(error, 'Failed to save channel settings.'));
    } finally {
      this.saving.set(false);
    }
  }

  openDeleteDialog(): void {
    const channel = this.channel();

    if (!channel || !this.currentUserCanDeleteChannel() || this.busy()) {
      return;
    }

    this.deleteError.set(undefined);
    this.deleteDialogState.set('open');
  }

  onDeleteDialogStateChanged(state: BrnDialogState): void {
    this.deleteDialogState.set(state);
    if (state === 'closed' && !this.deleting()) {
      this.deleteError.set(undefined);
    }
  }

  async deleteChannel(): Promise<boolean> {
    const channel = this.channel();

    if (
      !channel
      || !this.currentUserCanDeleteChannel()
      || this.busy()
    ) {
      return false;
    }

    this.deleting.set(true);
    this.deleteError.set(undefined);

    try {
      await this.channelService.deleteChannelFromApi(channel.channelID);
      this.deleteDialogState.set('closed');
      this.resetDraft();
      return true;
    } catch (error) {reportError(error,'channel-settings');
      this.deleteError.set(this.toErrorMessage(error, 'Failed to delete channel.'));
      return false;
    } finally {
      this.deleting.set(false);
    }
  }

  resetDraft(
    options: { clearChannelIconPreview: boolean } = { clearChannelIconPreview: true }
  ): void {
    this.nameDraft.set(undefined);
    this.descriptionDraft.set(undefined);
    this.callingEnabledDraft.set(undefined);
    this.anonymousModeDraft.set(undefined);
    this.nsfwDraft.set(undefined);
    this.mediaIDDraft.set(undefined);
    this.pendingIconFile.set(undefined);
    this.error.set(undefined);
    this.notice.set(undefined);
    if (options.clearChannelIconPreview) {
      this.clearIconPreview();
    }
  }

  clearMessages(): void {
    this.error.set(undefined);
    this.notice.set(undefined);
    this.conversationError.set(undefined);
  }

  private canEditField(permission: string): boolean {
    return this.channel()?.currentUserPermissions?.includes(permission) === true;
  }

  private stageIcon(file: File | null | undefined): void {
    if (!file) {
      return;
    }

    this.error.set(undefined);
    this.notice.set(undefined);

    try {
      const uploadFile = this.toChannelIconUploadFile(file);

      this.pendingIconFile.set(uploadFile);
      this.setIconPreview(uploadFile);
      this.notice.set('Channel icon selected. Save changes to upload and apply it.');
    } catch (error) {reportError(error,'channel-settings');
      this.pendingIconFile.set(undefined);
      this.clearIconPreview();
      this.error.set(this.toErrorMessage(error, 'Failed to select channel icon.'));
    }
  }

  private async savePendingIcon(): Promise<UUIDv4 | undefined> {
    const pendingIconFile = this.pendingIconFile();

    if (!pendingIconFile) {
      return this.mediaID();
    }

    const mediaAsset = await this.mediaService.APIUploadMediaFile(pendingIconFile, {
      imageResizePreset: 'compact'
    });

    this.pendingIconFile.set(undefined);
    this.mediaIDDraft.set(mediaAsset.mediaID);

    return mediaAsset.mediaID;
  }

  private toChannelIconUploadFile(file: File): File {
    const mimeType = file.type.trim().toLowerCase();

    if ((ACCEPTED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType)) {
      return file;
    }

    if (mimeType && !mimeType.startsWith('image/') && mimeType !== 'application/octet-stream') {
      throw new Error('Channel icon must be a supported image file.');
    }

    const inferredMimeType = this.inferChannelIconMimeType(file.name);

    if (!inferredMimeType) {
      throw new Error('Channel icon must be a supported image file.');
    }

    return new File([file], file.name, {
      type: inferredMimeType,
      lastModified: file.lastModified
    });
  }

  private inferChannelIconMimeType(fileName: string): AcceptedImageMimeType | undefined {
    const normalizedFileName = fileName.trim().toLowerCase();
    const extension = Object.keys(CHANNEL_ICON_EXTENSION_MIME_TYPES)
      .find(candidateExtension => normalizedFileName.endsWith(candidateExtension));

    return extension
      ? CHANNEL_ICON_EXTENSION_MIME_TYPES[extension]
      : undefined;
  }

  private setIconPreview(file: File): void {
    this.clearIconPreview();
    this.iconPreviewUrl.set(URL.createObjectURL(file));
  }

  private clearIconPreview(): void {
    const previewUrl = this.iconPreviewUrl();

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    this.iconPreviewUrl.set(undefined);
  }

  async ignoreDirectMessage(): Promise<UUIDv4 | undefined> {
    const channel = this.channel();
    if (
      channel?.kind !== 'dm'
      || channel.dmType !== 'direct'
      || this.busy()
    ) {
      return;
    }

    const confirmed = await this.confirm(
      `Ignore "${channel.name}"? It will reappear if they send another message.`, {title: 'Ignore conversation?', action: 'Ignore conversation'}
    );
    if (!confirmed) {
      return;
    }

    this.conversationAction.set('ignore');
    this.conversationError.set(undefined);
    try {
      await this.channelService.ignoreChannelMembershipInApi(channel.channelID);
      return channel.channelID;
    } catch (error) {reportError(error,'channel-settings');
      this.conversationError.set(
        this.toErrorMessage(error, 'Failed to ignore the direct message.')
      );
      return undefined;
    } finally {
      this.conversationAction.set(undefined);
    }
  }

  async leaveGroupDirectMessage(): Promise<UUIDv4 | undefined> {
    const channel = this.channel();
    const currentUserID = this.userService.myUser()?.userID;
    if (
      channel?.kind !== 'dm'
      || channel.dmType !== 'group'
      || !currentUserID
      || this.busy()
    ) {
      return;
    }

    const confirmed = await this.confirm(
      `Leave "${channel.name}"? You will lose access to this conversation.`, {title: 'Leave conversation?', action: 'Leave conversation', destructive: true}
    );
    if (!confirmed) {
      return;
    }

    this.conversationAction.set('leave');
    this.conversationError.set(undefined);
    try {
      await this.channelService.leaveGroupDirectMessageInApi(
        channel.channelID,
        currentUserID
      );
      return channel.channelID;
    } catch (error) {reportError(error,'channel-settings');
      this.conversationError.set(
        this.toErrorMessage(error, 'Failed to leave the group.')
      );
      return undefined;
    } finally {
      this.conversationAction.set(undefined);
    }
  }
}
