import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {UserDisplayComponent} from '@shared/components/user-display/user-display';
import type {UserID} from '@core/services/user.service';
import {Skeleton} from '@shared/components/skeleton/skeleton';

@Component({
  selector:'profile-skeleton', imports:[Skeleton, UserDisplayComponent], changeDetection:ChangeDetectionStrategy.OnPush,
  styleUrl:'./profile-skeleton.css',
  template:`<section class="skeleton-panel" role="status" aria-label="Loading profile" aria-busy="true">
    <span class="sr-only">Loading profile</span>
    <header aria-hidden="true">
      @if (userID(); as id) {
        <user-display class="avatar" [userID]="id" [profilePictureSize]="avatarSize()" [profilePictureLoadImmediately]="true"
          [showDisplayName]="false" [showUsername]="false" [clickable]="false" />
      } @else {
        <app-skeleton class="avatar" shape="circle" />
      }
      <div class="identity">
        @if (userID(); as id) {
          <user-display [userID]="id" [showProfilePicture]="false" [showUsername]="false"
            [displayNameSize]="nameSize()" [animateDisplayName]="true" [clickable]="false" />
        } @else {
          <app-skeleton class="name" shape="text" />
        }
        <app-skeleton class="joined" shape="text" />
        <div class="stats">@for (item of [0,1,2]; track item) { <app-skeleton shape="text" /> }</div>
      </div>
      <div class="actions"><app-skeleton /><app-skeleton /></div>
    </header>
    <div class="tabs" aria-hidden="true"><app-skeleton shape="text" /><app-skeleton shape="text" /></div>
    @if (tab() === 'chat') {
      <div class="chat" aria-hidden="true">
        @for (item of [0,1,2]; track item) {
          <div class="message"><app-skeleton class="message-avatar" shape="circle" /><div><app-skeleton class="message-name" shape="text" /><app-skeleton class="message-line" shape="text" /></div></div>
        }
        <app-skeleton class="composer" />
      </div>
    }
  </section>`,
})
export class ProfileSkeleton {
  readonly tab = input<'chat' | 'posts'>('posts');
  readonly userID = input<UserID>();
  readonly avatarSize = input(96);
  readonly nameSize = input('text-3xl');
}
