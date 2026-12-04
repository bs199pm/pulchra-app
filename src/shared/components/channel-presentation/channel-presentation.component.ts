import {ChangeDetectionStrategy, Component, computed, input, ViewEncapsulation} from '@angular/core';

/** Presentation only. The containing adapter supplies its authorized icon and metadata. */
@Component({
  selector: '[channelPresentation]',
  templateUrl: './channel-presentation.component.html',
  styleUrl: './channel-presentation.component.scss',
  host: {
    class: 'channel channel-presentation',
    '[class.channel-presentation-compact]': 'compact()',
  },
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelPresentation {
  readonly name = input<string | null>();
  readonly description = input<string | null>();
  readonly nsfw = input(false);
  readonly anonymous = input(false);
  readonly hasImage = input(false);
  readonly unreadCount = input(0);
  readonly mentioned = input(false);
  readonly compact = input(false);
  readonly read = input(false);
  readonly showDescription = input(true);
  readonly showEmptyDescription = input(false);
  readonly mutedDescription = input(false);
  readonly notchBadge = input(false);

  readonly badge = computed(() => this.mentioned() ? '@'
    : this.unreadCount() > 99 ? '99+' : this.unreadCount() > 0 ? String(this.unreadCount()) : null);
  readonly badgeWidth = computed(() => this.notchBadge() ? [18, 18, 22, 28][this.badge()?.length ?? 0] : null);
  readonly iconMask = computed(() => {
    if (!this.notchBadge() || !this.badge()) return null;
    const width = this.badgeWidth() ?? 18;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 35 35">
      <mask id="channel-icon-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="35" height="35">
        <rect width="35" height="35" rx="6" fill="white"/>
        <rect x="${39 - width}" y="-7" width="${width + 4}" height="22" rx="11" fill="black"/>
      </mask><rect width="35" height="35" fill="white" mask="url(#channel-icon-mask)"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  });
}
