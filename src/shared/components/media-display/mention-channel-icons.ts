import {ComponentRef, untracked, ViewContainerRef} from '@angular/core';
import {MediaDisplay} from './media-display.component';

/** Retain mounted icons across mention rerenders; the view container owns cleanup. */
export class MentionChannelIcons {
  private readonly icons = new Map<string, ComponentRef<MediaDisplay>[]>();
  private readonly used = new Map<string, number>();

  constructor(private readonly views: ViewContainerRef) {}

  begin(): void { this.used.clear(); }

  get(channelID: string, mediaID: string): HTMLElement {
    const key = `${channelID}:${mediaID}`;
    const index = this.used.get(key) ?? 0;
    this.used.set(key, index + 1);
    const icons = this.icons.get(key) ?? [];
    let icon = icons[index];
    if (!icon) {
      icon = untracked(() => this.views.createComponent(MediaDisplay));
      icon.setInput('channelID', channelID);
      icon.setInput('mediaID', mediaID);
      icon.setInput('channelIcon', true);
      icon.setInput('animate', false);
      icon.setInput('interactive', false);
      icon.setInput('alt', 'Channel icon');
      const element = icon.location.nativeElement as HTMLElement;
      element.classList.add('inline-channel-mention-icon');
      element.setAttribute('aria-hidden', 'true');
      icons.push(icon);
      this.icons.set(key, icons);
    }
    return icon.location.nativeElement;
  }

  end(): void {
    for (const [key, icons] of this.icons) {
      for (const icon of icons.splice(this.used.get(key) ?? 0)) icon.destroy();
      if (!icons.length) this.icons.delete(key);
    }
  }
}
