import { Component, EventEmitter, Input, Output } from '@angular/core';

import type { ChannelMediaItem } from '@core/services/media.service';
import type { UserID, UUIDv7 } from '@core/types/id.types';
import { MediaDisplayComponent } from '../../media-display/media-display';
import { Skeleton } from '../../skeleton/skeleton';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';

@Component({
  selector: 'channel-media-tab',
  templateUrl: './channel-media-tab.html',
  styleUrl: './channel-media-tab.css',
  imports: [
    MediaDisplayComponent,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    Skeleton,
  ],
})
export class ChannelMediaTabComponent {
  readonly initialLoadingPlaceholders = Array.from({ length: 12 }, (_, index) => index);
  readonly paginationLoadingPlaceholders = [0, 1, 2, 3];

  @Input() mediaItems: readonly ChannelMediaItem[] = [];
  @Input() mediaLoaded = false;
  @Input() mediaLoading = false;
  @Input() mediaHasMore = false;
  @Input() mediaLoadError?: string;
  @Input() currentUserID?: UserID;

  @Output() readonly retryLoad = new EventEmitter<void>();
  @Output() readonly loadMore = new EventEmitter<void>();
  @Output() readonly messageJump = new EventEmitter<UUIDv7>();
  @Output() readonly mediaDelete = new EventEmitter<ChannelMediaItem>();
  @Output() readonly mediaReport = new EventEmitter<ChannelMediaItem>();

  canDelete(media: ChannelMediaItem): boolean {
    return media.isOwnMessage === true
      || (!!media.userID && media.userID === this.currentUserID);
  }

  aspectRatio(media: ChannelMediaItem): string {
    if (media.imageWidthPixels !== undefined && media.imageHeightPixels !== undefined) {
      return `${media.imageWidthPixels} / ${media.imageHeightPixels}`;
    }

    return '1 / 1';
  }
}
