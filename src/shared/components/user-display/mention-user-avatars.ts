import {ComponentRef, untracked, ViewContainerRef} from '@angular/core';
import {UserDisplay} from './user-display.component';

/** Keep profile pictures mounted while their mention text is edited or refreshed. */
export class MentionUserAvatars {
  private readonly avatars = new Map<string, ComponentRef<UserDisplay>[]>();
  private readonly used = new Map<string, number>();

  constructor(private readonly views: ViewContainerRef) {}

  begin(): void { this.used.clear(); }

  get(userID: string): HTMLElement {
    const index = this.used.get(userID) ?? 0;
    this.used.set(userID, index + 1);
    const avatars = this.avatars.get(userID) ?? [];
    let avatar = avatars[index];
    if (!avatar) {
      avatar = untracked(() => this.views.createComponent(UserDisplay));
      avatar.setInput('userID', userID);
      avatar.setInput('profilePictureSize', 14);
      for (const input of ['showDisplayName', 'showUsername', 'showActivityStatus', 'showRoleIcon', 'clickable']) avatar.setInput(input, false);
      const element = avatar.location.nativeElement as HTMLElement;
      element.classList.add('inline-user-mention-avatar');
      element.setAttribute('aria-hidden', 'true');
      avatars.push(avatar);
      this.avatars.set(userID, avatars);
    }
    return avatar.location.nativeElement;
  }

  end(): void {
    for (const [key, avatars] of this.avatars) {
      for (const avatar of avatars.splice(this.used.get(key) ?? 0)) avatar.destroy();
      if (!avatars.length) this.avatars.delete(key);
    }
  }
}
