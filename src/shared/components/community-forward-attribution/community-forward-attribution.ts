import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked} from '@angular/core';
import {DatePipe} from '@angular/common';
import {Router} from '@angular/router';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import type {BoardForwardSource} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserDisplay} from '../user-display/user-display.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideForward} from '@ng-icons/lucide';

@Component({
  selector: 'community-forward-attribution',
  imports: [DatePipe, HlmButtonImports, UserDisplay, NgIcon],
  providers: [provideIcons({lucideForward})],
  templateUrl: './community-forward-attribution.html',
  styleUrl: './community-forward-attribution.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityForwardAttribution {
  readonly source = input<BoardForwardSource | null>(null);
  private readonly boards = inject(MessageBoardService);
  private readonly router = inject(Router);
  private readonly loadCatalog = effect(() => {
    if (this.source()) untracked(() => void this.boards.ensureChannelCatalog().catch((caughtError) => {reportError(caughtError,'community-forward-attribution.ts:21');return undefined;}));
  });
  readonly sourceChannel = computed(() => {
    const source = this.source();
    return source ? this.boards.boardChannels().find(channel => channel.channelID === source.channelID && ((channel.permissions ?? 0) & 1) !== 0) : undefined;
  });
  readonly sourceAuthor = computed(() => {
    const source = this.source();
    return source ? this.boards.userByID(source.userID) ?? {userID: source.userID, displayName: source.displayName, username: '', status: 'offline' as const} : null;
  });
  openSource(): void {
    const source = this.source();
    if (!source || !this.sourceChannel()) return;
    void this.router.navigate(['/message-boards'], {queryParams: {
      selectedChannelID: source.channelID, selectedMessageID: source.messageID, channelTab: 'messages',
    }, queryParamsHandling: 'merge'});
  }
}
