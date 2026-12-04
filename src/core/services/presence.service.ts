import {inject, Injectable} from '@angular/core';
import {AccountPresenceService} from './account-presence.service';
import {MessageBoardService} from './message-board.service';
import type {PresenceStatus} from '../interfaces/message-board';
import {UserService} from './user.service';
import {LoginService} from './login.service';

@Injectable({providedIn: 'root'})
export class PresenceService {
  private readonly accounts = inject(AccountPresenceService);
  private readonly users = inject(UserService);
  private readonly login = inject(LoginService);
  private readonly boards = inject(MessageBoardService);
  statusForUser(id: string | undefined): PresenceStatus {
    if (!id) return 'offline';
    const identity = id.replace(/^(?:profile05_|profile_)/u, '');
    const local = this.boards.currentUser();
    const localIdentity = local?.userID.replace(/^(?:profile05_|profile_)/u, '');
    const accountIdentity = this.users.myUser()?.userID.replace(/^(?:profile05_|profile_)/u, '');
    if (identity === localIdentity || identity === accountIdentity) {
      if (!this.login.authenticated()) return 'offline';
      return local?.status ?? 'online';
    }
    return this.accounts.status(identity);
  }
}
