import {nameFontStyles, nameInitial} from '@core/utils/name-fonts';
import {NameFill} from '../user-display/name-fill';
import {ChannelCapture} from '@core/directives/channel-capture.directive';
import {notificationArtwork} from '@core/runtime/client.mjs';
import {NgStyle} from '@angular/common';
import {CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition} from '@angular/cdk/overlay';
import {CdkTrapFocus} from '@angular/cdk/a11y';
import {ChangeDetectionStrategy, Component, computed, effect, input, signal} from '@angular/core';
import type {UserDisplaySnapshot} from '../user-display/user-display';
import {displayNameStyleLayers} from '../user-display/display-name-style';
import {MarkdownRendererComponent, type MarkdownPreviewContext} from '../markdown-renderer/markdown-renderer';
import {NOTIFICATION_MUTE_DURATIONS} from '@core/services/channel-notification-preferences.service';

export interface MessageNotificationToastData {
  captureProtection?: boolean;
  displayName: string;
  channelName: string;
  communityName?: string;
  direct: boolean;
  anonymous: boolean;
  userID?: string;
  sender?: UserDisplaySnapshot;
  preview: string;
  markdown?: string;
  mentions?: MarkdownPreviewContext;
  artwork?: string;
  communityArtwork?: string;
  avatarArtwork?: string;
  emojiArtwork?: Record<string, string>;
  notificationID?: string;
}

@Component({
  selector: 'app-message-notification-toast',
  imports: [NameFill, ChannelCapture, NgStyle, MarkdownRendererComponent, CdkConnectedOverlay, CdkOverlayOrigin, CdkTrapFocus],
  template: `
    <article [channelCapture]="data().captureProtection" class="message-notification" [attr.aria-label]="headerName() + ' notification'">
      <header class="notification-brand">
        @if (!data().communityName && artwork(); as channelImage) {
          <img class="channel-artwork" [src]="channelImage" alt="" width="20" height="20" (error)="imageFailed.set(true)" />
        } @else if (communityArtwork(); as image) {
          <img class="community-artwork" [src]="image" alt="" width="20" height="20" (error)="communityImageFailed.set(true)" />
        } @else {
          <span class="community-artwork placeholder" aria-hidden="true">{{ nameInitial(headerName()) }}</span>
        }
        <span class="community-name">{{ headerName() }}</span>
        @if (data().communityName) {
          <span class="header-dot" aria-hidden="true">·</span>
          @if (artwork(); as image) {
            <img class="channel-artwork" [src]="image" alt="" width="18" height="18" (error)="imageFailed.set(true)" />
          } @else { <span class="channel-artwork placeholder" aria-hidden="true">#</span> }
          <span class="channel-name">{{ data().channelName }}</span>
        }
        <span class="notification-actions">
        @if (onMute() && data().communityName) {
          <button cdkOverlayOrigin #muteOrigin="cdkOverlayOrigin" class="mute-toggle" type="button" aria-label="Mute notifications" aria-haspopup="dialog" [attr.aria-expanded]="muteOpen()" (click)="toggleMute()" [disabled]="savingMute()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 3 18 18M10.6 4.2A6 6 0 0 1 18 10c0 1.5.3 2.7.7 3.6M6.3 6.3A6 6 0 0 0 6 10c0 5-3 7-3 7h14M10 21h4" /></svg>
          </button>
          <ng-template cdkConnectedOverlay [cdkConnectedOverlayOrigin]="muteOrigin" [cdkConnectedOverlayOpen]="muteOpen()"
            [cdkConnectedOverlayPositions]="mutePositions" [cdkConnectedOverlayHasBackdrop]="true"
            cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop" [cdkConnectedOverlayPush]="true"
            [cdkConnectedOverlayViewportMargin]="8" (backdropClick)="closeMute()" (overlayKeydown)="muteKeydown($event)">
            <section class="mute-options" role="dialog" aria-modal="true" aria-label="Quick mute" cdkTrapFocus [cdkTrapFocusAutoCapture]="true">
              <div class="mute-scopes" role="group" aria-label="Mute scope">
                <button type="button" [attr.aria-pressed]="muteScope() === 'channel'" [disabled]="savingMute()" (click)="muteScope.set('channel')">Channel</button>
                <button type="button" [attr.aria-pressed]="muteScope() === 'community'" [disabled]="savingMute()" (click)="muteScope.set('community')">Community</button>
              </div>
              <div class="mute-durations">
                @for (option of muteOptions; track option.duration) {
                  <button type="button" [disabled]="savingMute()" (click)="saveMute(option.duration)">{{ option.label }}</button>
                }
              </div>
              @if (savingMute()) {<span role="status">Saving mute…</span>}
              @if (muteError()) {<span role="alert">{{ muteError() }}</span>}
            </section>
          </ng-template>
        }
        @if (onDismiss(); as dismiss) {
          <button class="dismiss" type="button" aria-label="Dismiss notification" (click)="dismiss()">×</button>
        }
        </span>
      </header>
      <button type="button" class="notification-content" (click)="onActivate()()"
        [attr.aria-label]="'Open message from ' + data().displayName + (data().direct ? '' : ' in ' + data().channelName)">
        @if (avatarArtwork(); as image) {
          <img class="notification-avatar" [src]="image" alt="" (error)="avatarImageFailed.set(true)" />
        } @else {
          <span class="notification-avatar placeholder" aria-hidden="true" [style]="initialFont()">{{ nameInitial(data().displayName) }}</span>
        }
        <span class="copy">
          <strong class="heading">
            <span class="display-name-paint" [ngStyle]="nameLayers()?.container ?? null">
              @if (nameLayers()?.outline; as outline) {
                <span class="display-name-outline" aria-hidden="true" [ngStyle]="outline">{{ data().displayName }}</span>
              }
              <span class="display-name-fill" [nameFill]="nameLayers()" [nameText]="data().displayName"></span>
            </span>
          </strong>
          <markdown-renderer class="preview" [markdown]="data().markdown ?? data().preview" [previewContext]="previewContext()" />
        </span>
      </button>
    </article>
  `,
  styleUrls: ['../user-display/user-display.css', './message-notification-toast.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageNotificationToast {
  readonly data = input.required<MessageNotificationToastData>();
  readonly onActivate = input.required<() => void>();
  readonly onDismiss = input<(() => void) | undefined>();
  readonly onMute = input<((scope: 'channel' | 'community', duration: number) => Promise<boolean>) | undefined>();
  readonly onHold = input<((hold: boolean) => void) | undefined>();
  readonly muteOptions = NOTIFICATION_MUTE_DURATIONS;
  readonly mutePositions: ConnectedPosition[] = [
    {originX:'end', originY:'top', overlayX:'end', overlayY:'bottom', offsetY:-18},
    {originX:'end', originY:'bottom', overlayX:'end', overlayY:'top', offsetY:8},
  ];
  readonly muteOpen = signal(false);
  readonly muteScope = signal<'channel' | 'community'>('channel');
  readonly savingMute = signal(false);
  readonly muteError = signal('');
  readonly imageFailed = signal(false);
  readonly communityImageFailed = signal(false);
  readonly avatarImageFailed = signal(false);
  private readonly loadedArtwork = signal<Pick<MessageNotificationToastData, 'artwork' | 'communityArtwork' | 'avatarArtwork' | 'emojiArtwork'>>({});
  readonly previewContext = computed(() => ({...this.data().mentions, emojis:this.data().emojiArtwork ?? this.loadedArtwork().emojiArtwork}));
  readonly artwork = computed(() => this.imageFailed() ? undefined : this.data().artwork ?? this.loadedArtwork().artwork);
  readonly communityArtwork = computed(() => this.communityImageFailed() ? undefined : this.data().communityArtwork ?? this.loadedArtwork().communityArtwork);
  readonly avatarArtwork = computed(() => this.data().anonymous || this.avatarImageFailed() ? undefined : this.data().avatarArtwork ?? this.loadedArtwork().avatarArtwork);
  readonly nameInitial = nameInitial;
  readonly initialFont = computed(() => nameFontStyles(this.data().anonymous ? undefined : this.data().sender?.displayNameStyle?.font));
  readonly nameLayers = computed(() => this.data().anonymous ? null : displayNameStyleLayers(this.data().sender?.displayNameStyle, true));
  readonly headerName = computed(() => this.data().communityName || (this.data().direct ? 'Direct message' : this.data().channelName));

  toggleMute(): void { if (!this.savingMute()) {this.muteOpen.update(value => !value); this.muteError.set('');} }
  closeMute(): void { if (!this.savingMute()) this.muteOpen.set(false); }
  muteKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); this.closeMute();}
  }
  async saveMute(duration: number): Promise<void> {
    const mute = this.onMute(); if (!mute || this.savingMute()) return;
    this.savingMute.set(true); this.muteError.set('');
    try {
      if (await mute(this.muteScope(), duration)) this.onDismiss()?.();
      else this.muteError.set('Could not mute notifications. Please try again.');
    } catch {this.muteError.set('Could not mute notifications. Please try again.');}
    finally {this.savingMute.set(false);}
  }

  constructor() {
    effect(() => this.onHold()?.(this.muteOpen() || this.savingMute()));
    effect(onCleanup => {
      const value = this.data();
      this.imageFailed.set(false); this.communityImageFailed.set(false); this.avatarImageFailed.set(false); this.loadedArtwork.set({});
      if (!value.notificationID) return;
      const controller = new AbortController(); onCleanup(() => controller.abort());
      void notificationArtwork(value.notificationID, controller.signal).then(result => result ?? {})
        .then(result => {
          const image = (value?: string) => /^data:image\/(?:png|webp|jpeg);base64,/u.test(value ?? '') ? value : undefined;
          if (!controller.signal.aborted) this.loadedArtwork.set({artwork: image(result.artwork), communityArtwork: image(result.communityArtwork), avatarArtwork: image(result.avatarArtwork), emojiArtwork: result.emojiArtwork});
        })
        .catch(() => {});
    });
  }
}
