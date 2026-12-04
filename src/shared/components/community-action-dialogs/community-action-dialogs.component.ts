import {ChangeDetectionStrategy, Component, input, output, signal} from '@angular/core';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import type {CommunitySummary} from '@core/interfaces/prototype-api';
import {CommunityInviteDialog} from '../community-invite-dialog/community-invite-dialog.component';

@Component({
  selector: 'community-action-dialogs',
  imports: [HlmAlertDialogImports, CommunityInviteDialog],
  templateUrl: './community-action-dialogs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityActionDialogs {
  readonly busy = input(false);
  readonly leaveCommunity = output<string>();
  protected readonly leaveDialogState = signal<'open' | 'closed'>('closed');
  protected readonly selectedCommunity = signal<CommunitySummary | null>(null);
  protected readonly shareCommunity = signal<CommunitySummary | null>(null);

  requestShare(community: CommunitySummary): void {
    this.shareCommunity.set(community);
  }

  requestLeave(community: CommunitySummary): void {
    this.selectedCommunity.set(community);
    this.leaveDialogState.set('open');
  }

  protected confirmLeave(): void {
    const community = this.selectedCommunity();
    if (!community || this.busy()) return;
    this.leaveCommunity.emit(community.community_id);
    this.leaveDialogState.set('closed');
  }
}
