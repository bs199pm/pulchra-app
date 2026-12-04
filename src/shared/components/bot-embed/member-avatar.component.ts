import {ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, signal, ViewEncapsulation} from '@angular/core';
import {embedProfileId} from '@core/utils/uuid.utils';
import {UserDisplay} from '@shared/components/user-display/user-display.component';

@Component({
  selector: 'embed-member-avatar',
  imports: [UserDisplay],
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<user-display [userID]="profileID()" [profilePictureSize]="size()"
    [showDisplayName]="false" [showUsername]="false" [showActivityStatus]="false"
    [showRoleIcon]="false" [clickable]="false" />`,
  styles: ':host {display:block;width:100%;height:100%;overflow:hidden;border-radius:inherit;}',
})
export class EmbedMemberAvatar {
  readonly memberID = input.required<string>();
  readonly profileID = computed(() => embedProfileId(this.memberID()));
  readonly size = signal(32);
  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) this.size.set(entry.contentRect.width);
    });
    observer.observe(element);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }
}
