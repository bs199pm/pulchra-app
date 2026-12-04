import {computed, inject, signal, type Signal} from '@angular/core';
import {MediaService, type ChannelMediaItem} from '@core/services/media.service';
import {MessageService} from '@core/services/message.service';
import {UserService} from '@core/services/user.service';
import {reportError} from '@core/services/report-error';
import type {UUIDv4} from '@core/types/id.types';
import {ReportDialogService} from '../report-dialog/report-dialog.service';
import {AppNotificationService} from '@core/services/app-notification.service';

/** Gallery loading and media actions, scoped to one channel view. */
export class ChannelMedia {
  private readonly appNotifications = inject(AppNotificationService);
  private readonly mediaService = inject(MediaService);
  private readonly messageService = inject(MessageService);
  private readonly userService = inject(UserService);
  private readonly reportDialogService = inject(ReportDialogService);

  constructor(private readonly channelIDSignal: Signal<UUIDv4 | undefined>) {}

  private toErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  private readonly loadingIDs = signal<readonly UUIDv4[]>([]);

  private readonly loadErrors = signal<Readonly<Record<string, string>>>({});

  readonly items = computed(() => {
    const channelID = this.channelIDSignal();

    return channelID
      ? this.mediaService.getChannelMediaItems(channelID)
      : [];
  });

  readonly loaded = computed(() => {
    const channelID = this.channelIDSignal();

    return !!channelID && this.mediaService.hasLoadedChannelMedia(channelID);
  });

  readonly hasMore = computed(() => {
    const channelID = this.channelIDSignal();

    return !!channelID && this.mediaService.hasMoreChannelMedia(channelID);
  });

  readonly loading = computed(() => {
    const channelID = this.channelIDSignal();

    return !!channelID && this.loadingIDs().includes(channelID);
  });

  readonly error = computed(() => {
    const channelID = this.channelIDSignal();

    return channelID
      ? this.loadErrors()[channelID]
      : undefined;
  });

  loadMore(): void {
    const channelID = this.channelIDSignal();

    if (
      !channelID
      || !this.mediaService.hasLoadedChannelMedia(channelID)
      || !this.mediaService.hasMoreChannelMedia(channelID)
    ) {
      return;
    }

    this.loadPage(channelID);
  }

  retry(): void {
    const channelID = this.channelIDSignal();

    if (channelID) {
      this.loadPage(channelID);
    }
  }

  loadPage(channelID: UUIDv4): void {
    if (this.loadingIDs().includes(channelID)) {
      return;
    }

    const hasLoadedInitialPage = this.mediaService.hasLoadedChannelMedia(channelID);
    const cursor = this.mediaService.getNextChannelMediaCursor(channelID);

    if (hasLoadedInitialPage && !cursor) {
      return;
    }

    this.loadingIDs.update(channelIDs => [...channelIDs, channelID]);
    this.clearLoadError(channelID);

    void this.mediaService.APILoadChannelMediaPage(channelID, {
      ...(cursor !== undefined ? { cursor } : {})
    })
      .catch(error => {reportError(error,'channel-media');
        this.setLoadError(
          channelID,
          this.toErrorMessage(error, 'Failed to load channel media.')
        );
      })
      .finally(() => {
        this.loadingIDs.update(channelIDs =>
          channelIDs.filter(loadingChannelID => loadingChannelID !== channelID)
        );
      });
  }

  private clearLoadError(channelID: UUIDv4): void {
    this.loadErrors.update(errorsByChannelID => {
      const { [channelID]: _removedError, ...remainingErrors } = errorsByChannelID;

      return remainingErrors;
    });
  }

  private setLoadError(channelID: UUIDv4, errorMessage: string): void {
    this.loadErrors.update(errorsByChannelID => ({
      ...errorsByChannelID,
      [channelID]: errorMessage
    }));
  }

  async deleteMedia(media: ChannelMediaItem): Promise<void> {
    if (!this.isOwnMedia(media)) {
      return;
    }

    try {
      const message = this.messageService.getMessageByID(media.messageID)
        ?? await this.messageService.loadMessageByID(media.channelID, media.messageID);

      if (!message.attachmentIDs?.includes(media.mediaID)) {
        throw new Error('This media is no longer attached to the message.');
      }

      const remainingAttachmentIDs = message.attachmentIDs.filter(
        attachmentID => attachmentID !== media.mediaID
      );

      if (
        message.forwardedMessage
        || (!message.message.trim() && remainingAttachmentIDs.length === 0)
      ) {
        await this.messageService.deleteMessageFromApi(media.channelID, media.messageID);
        message.attachmentIDs.forEach(attachmentID =>
          this.mediaService.removeMediaAsset(attachmentID)
        );
      } else {
        await this.messageService.updateMessageInApi(media.channelID, media.messageID, {
          message: message.message,
          attachmentIDs: remainingAttachmentIDs
        });

        try {
          await this.mediaService.APIDeleteMediaAsset(media.mediaID);
        } catch (cleanupError) {reportError(cleanupError,'channel-media');
          this.mediaService.removeMediaAsset(media.mediaID);
          console.error('Media was detached but its asset could not be deleted.', cleanupError);
        }
      }

      this.appNotifications.sendAppNotification({level: 'success', message: 'Media deleted.'});
    } catch (error) {reportError(error,'channel-media');
      this.appNotifications.sendAppNotification({level: 'error', message: this.toErrorMessage(error, 'Failed to delete media.')});
      console.error('Failed to delete channel media.', error);
    }
  }

  reportMedia(media: ChannelMediaItem): void {
    this.reportDialogService.open({
      contentType: 'image',
      contentID: media.mediaID,
      subjectLabel: 'this media',
    });
  }

  private isOwnMedia(media: ChannelMediaItem): boolean {
    return media.isOwnMessage === true
      || (!!media.userID && media.userID === this.userService.myUser()?.userID);
  }
}
