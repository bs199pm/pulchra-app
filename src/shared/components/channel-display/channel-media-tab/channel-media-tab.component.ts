import {ChangeDetectionStrategy, Component, computed, inject, input, viewChildren} from '@angular/core';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {MessageBoardService} from '@core/services/message-board.service';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {Skeleton} from '@shared/components/skeleton/skeleton';
import {UserDisplay} from '@shared/components/user-display/user-display.component';

@Component({
  selector: 'channel-media-tab',
  imports: [HlmEmptyImports, MediaDisplay, UserDisplay, Skeleton],
  template: `
    <section class="media-tab">
      @if (mediaIDs().length) {
      @if (!layoutReady()) {
        <div class="media-sizing" role="status" aria-label="Loading media"><app-skeleton /></div>
      }
      <div class="channel-media-mosaic" [class.media-sizing-pending]="!layoutReady()" [attr.inert]="!layoutReady() ? '' : null">
        @for (mediaID of mediaIDs(); track mediaID) {
          <article class="channel-media-tile">
            <media-display [channelID]="channelID()" [mediaID]="mediaID" [naturalSize]="true" [visualOnly]="true" [spoilered]="spoilerIDs().has(mediaID)" fallbackLabel="Attachment" />
            @if (uploaders().get(mediaID); as uploader) {
              <div class="media-uploader" role="group" [attr.aria-label]="'Uploaded by ' + (boards.userByID(uploader)?.displayName || 'Unknown user')">
                <user-display [userID]="uploader" [userSnapshot]="boards.userByID(uploader)"
                  [showDisplayName]="false" [showUsername]="false" [showActivityStatus]="false" [profilePictureSize]="28" />
              </div>
            }
          </article>
        }
      </div>
      }
      @if (!mediaIDs().length || !hasGalleryItems()) {
          <div hlmEmpty class="media-empty">
            <div hlmEmptyHeader>
              <h3 hlmEmptyTitle>No media yet</h3>
              <p hlmEmptyDescription>Images and videos shared in this channel will appear here.</p>
            </div>
          </div>
      }
    </section>
  `,
  styles: `
    :host { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
    .media-tab { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; position: relative; }
    .media-sizing { position: absolute; inset: .75rem; }
    .media-sizing app-skeleton { width: 100%; height: 100%; }
    .media-sizing-pending { visibility: hidden; }
    .media-empty h3, .media-empty p { margin: 0; }
    .media-empty p { color: var(--muted-foreground); }
    .channel-media-mosaic { flex: 0 0 auto; columns: 14rem; column-gap: .5rem; padding: .75rem; }
    .channel-media-tile { display: block; width: 100%; margin-bottom: .5rem; break-inside: avoid; background: var(--muted); border: 1px solid var(--border); border-radius: 6px; overflow: hidden; }
    .channel-media-tile:has(> media-display.media-nonvisual) { display: none; }
    .channel-media-mosaic:not(:has(.channel-media-tile > media-display:not(.media-nonvisual))) { display: none; }
    .media-empty { padding: 2rem 1rem; text-align: center; }
    .channel-media-tile { position: relative; }
    .media-uploader { position: absolute; bottom: 8px; left: 8px; z-index: 2; border: 2px solid var(--background); border-radius: 50%; background: var(--background); box-shadow: 0 1px 4px #0006; }
    @media (max-width: 639px) {
      .channel-media-mosaic { columns: 9rem; padding: .5rem; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelMediaTab {
  readonly boards = inject(MessageBoardService);
  readonly channelID = input.required<string>();
  private readonly mediaDisplays = viewChildren(MediaDisplay);
  readonly hasGalleryItems = computed(() => this.mediaDisplays().some(media => !media.nonVisual()));
  readonly layoutReady = computed(() => {
    const displays = this.mediaDisplays();
    return displays.length === this.mediaIDs().length && displays.every(media => media.sizeReady());
  });
  readonly uploaders = computed(() => {
    const uploaders = new Map<string, string>();
    for (const message of this.boards.messages()) {
      if (message.channelID !== this.channelID()) continue;
      for (const id of message.attachmentIDs ?? []) {
        if (!uploaders.has(id)) uploaders.set(id, message.userID);
      }
    }
    return uploaders;
  });
  readonly spoilerIDs = computed(() => new Set(this.boards.messages()
    .filter(message => message.channelID === this.channelID())
    .flatMap(message => message.spoilerAttachmentIDs ?? [])));
  readonly mediaIDs = computed(() => [...new Set(
    this.boards.messages()
      .filter((message) => message.channelID === this.channelID())
      .flatMap((message) => (message.attachmentIDs ?? [])
        .filter((_, index) => index !== message.linkPreview?.image_attachment_index)),
  )]);
}
