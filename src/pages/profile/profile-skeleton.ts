import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {Skeleton} from '@shared/components/skeleton/skeleton';

@Component({
  selector:'profile-skeleton', imports:[Skeleton], changeDetection:ChangeDetectionStrategy.OnPush,
  styleUrl:'./profile-skeleton.css',
  template:`<section class="skeleton-panel" role="status" aria-label="Loading profile" aria-busy="true">
    <span class="sr-only">Loading profile</span>
    <header aria-hidden="true">
      <app-skeleton class="avatar" shape="circle" />
      <div class="identity">
        <app-skeleton class="name" shape="text" />
        <app-skeleton class="joined" shape="text" />
        <div class="stats">@for (item of [0,1,2]; track item) { <app-skeleton shape="text" /> }</div>
      </div>
      <div class="actions"><app-skeleton /><app-skeleton /></div>
    </header>
    <div class="tabs" aria-hidden="true"><app-skeleton shape="text" /><app-skeleton shape="text" /></div>
    @if (tab() === 'posts') {
      <div class="posts" aria-hidden="true">@for (item of [0,1,2,3,4,5,6,7,8,9,10,11]; track item) { <app-skeleton /> }</div>
    } @else {
      <div class="chat" aria-hidden="true">
        @for (item of [0,1,2]; track item) {
          <div class="message"><app-skeleton class="message-avatar" shape="circle" /><div><app-skeleton class="message-name" shape="text" /><app-skeleton class="message-line" shape="text" /></div></div>
        }
        <app-skeleton class="composer" />
      </div>
    }
  </section>`,
})
export class ProfileSkeleton { readonly tab=input<'chat' | 'posts'>('posts'); }
