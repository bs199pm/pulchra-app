import {embedProfileId} from '@core/utils/uuid.utils';
import {ChangeDetectionStrategy, Component, computed, input, ViewEncapsulation} from '@angular/core';
import {UserDisplay} from '@shared/components/user-display/user-display.component';

@Component({
  selector: 'embed-member-name',
  imports: [UserDisplay],
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<user-display [userID]="profileID()" [showProfilePicture]="false"
    [showUsername]="false" [showActivityStatus]="false" [animateDisplayName]="true" />`,
  styleUrl: './member-name.component.scss',
  styles: ':host {display:block; min-width:0; max-width:100%; overflow:hidden; contain:layout paint; font-family:var(--font-sans); color:var(--foreground);}',
})
export class EmbedMemberName {
  readonly memberID = input.required<string>();
  readonly profileID = computed(() => embedProfileId(this.memberID()));
}
