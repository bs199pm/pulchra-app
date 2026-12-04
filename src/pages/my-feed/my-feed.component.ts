import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-my-feed',
  template: `<h1 class="visually-hidden">My Feed</h1>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyFeedComponent {}
