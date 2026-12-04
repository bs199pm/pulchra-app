import { Component, Input, computed, inject, signal } from '@angular/core';
import { User, UserService, type UserID } from '@core/services/user.service';
import { TypingIndicatorComponent } from '../typing-indicator/typing-indicator';

@Component({
  selector: 'users-typing',
  templateUrl: './users-typing.html',
  styleUrl: './users-typing.css',
  imports: [
    TypingIndicatorComponent
  ],
})
export class UsersTypingComponent {
  private readonly userService = inject(UserService);
  private readonly userIDsSignal = signal<UserID[]>([]);
  private readonly anonymousCountSignal = signal(0);

  @Input() set userIDs(value: UserID[] | null | undefined) {
    this.userIDsSignal.set(value ?? []);
  }

  @Input() set anonymousCount(value: number | null | undefined) {
    this.anonymousCountSignal.set(
      Number.isSafeInteger(value) && (value ?? 0) > 0 ? value as number : 0
    );
  }

  readonly anonymousTypingCount = this.anonymousCountSignal.asReadonly();

  readonly usersTyping = computed(() =>
    this.userIDsSignal()
      .map(userID => this.userService.getUserByID(userID))
      .filter((user): user is User => user !== undefined)
  );

  readonly typingLabel = computed(() => {
    const anonymousCount = this.anonymousCountSignal();
    if (anonymousCount > 0) {
      return anonymousCount === 1
        ? '1 anonymous user is typing'
        : `${anonymousCount} anonymous users are typing`;
    }

    const displayNames = this.usersTyping().map(user => user.displayName);

    if (displayNames.length === 0) {
      return '';
    }

    if (displayNames.length === 1) {
      return `${displayNames[0]} is ${this.usersTyping()[0].typingIndicator ?? 'typing'}`;
    }

    return displayNames.length > 3 ? 'Several people are typing' : `${displayNames.length} people are typing`;
  });
}
