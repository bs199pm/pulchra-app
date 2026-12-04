import {computed, inject, Injectable, signal} from '@angular/core';
import {toObservable} from '@angular/core/rxjs-interop';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {MessageBoardService} from './message-board.service';

@Injectable({providedIn: 'root'})
export class LoginService {
  private readonly ui = inject(UiCoordinator);
  private readonly boards = inject(MessageBoardService);
  readonly shielded = signal(false);
  readonly account = this.boards.accountUsername;
  // Focus shielding conceals an existing session; it does not revoke its caches.
  readonly sessionActive = computed(() => this.ui.unlocked() || this.account() !== null);
  readonly authenticated = computed(() => !this.shielded() && this.sessionActive());
  readonly authStateChanges = toObservable(this.authenticated);
  async isAuthenticated(): Promise<boolean> { return this.authenticated(); }
}
