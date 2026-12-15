import {ChangeDetectionStrategy, Component, computed, effect, inject} from '@angular/core';
import {ActivatedRoute, Router} from '@angular/router';
import {toSignal} from '@angular/core/rxjs-interop';
import {ProfileSkeleton} from './profile-skeleton';
import {UserService} from '@core/services/user.service';

@Component({
  selector: 'own-profile',
  imports: [ProfileSkeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {style:'display:block;height:100%;min-height:0'},
  template: `@if (error()) {
    <section class="p-6" aria-label="My profile">
      <p role="status">Reconnecting to your profile...</p>
    </section>
  } @else { <profile-skeleton [tab]="query()?.get('tab') === 'chat' ? 'chat' : 'posts'" /> }`,
})
export class OwnProfileComponent {
  readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly users = inject(UserService);
  private readonly router = inject(Router);
  readonly error = computed(() => !this.users.myUserLoading() && this.users.myUserError() !== null);
  constructor() {
    // An unlock/session refresh can supersede the initial read. Follow the
    // current authorized profile, not the promise from the discarded session.
    effect(() => {
      const user = this.users.myUser();
      if (user) void this.router.navigate(['/a/u', user.username], {replaceUrl: true, queryParamsHandling:'preserve'});
    });
    let retryDelay = 1000;
    effect(onCleanup => {
      if (!this.error()) return;
      const timer = window.setTimeout(() => this.load(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
      onCleanup(() => window.clearTimeout(timer));
    });
    this.load();
  }
  load(): void { void this.users.loadMyUser(); }
}
