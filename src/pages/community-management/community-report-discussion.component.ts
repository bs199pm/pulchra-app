import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked, viewChild} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityPresenceService} from '@core/services/community-presence.service';
import {REPORT_ERRORS, reportOperationId} from '@core/interfaces/community-reports-api';
import {ChannelMessagesTab} from '@shared/components/channel-display/channel-messages-tab/channel-messages-tab.component';

@Component({
  selector: 'app-community-report-discussion',
  imports: [SkeletonLayout, ChannelMessagesTab, HlmButtonImports],
  template: `
    @if (loading()) {<app-skeleton-layout label="Opening discussion" layout="list" />}
    @if (error()) {<p role="alert">{{ error() }}</p><button hlmBtn variant="outline" type="button" (click)="open()">Retry discussion</button>}
    @if (channelID(); as id) {
      <channel-messages-tab [channelID]="id" [active]="active()" emptyHeading="Discuss this report" />
    }
  `,
  styles: [':host {display:flex; flex-direction:column; min-height:0; height:100%; min-width:0;} channel-messages-tab {flex:1; min-height:0;}'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityReportDiscussionComponent {
  readonly communityID = input.required<string>();
  readonly reportID = input.required<string>();
  readonly active = input(false);
  private readonly client = inject(CommunityReportsClient);
  private readonly boards = inject(MessageBoardService);
  private readonly presence = inject(CommunityPresenceService);
  private readonly destroy = inject(DestroyRef);
  private readonly messages = viewChild(ChannelMessagesTab);
  protected readonly channelID = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  private operation = reportOperationId();
  private generation = 0;

  constructor() {
    effect(onCleanup => {
      const channel = this.channelID();
      if (this.active() && channel) onCleanup(untracked(() => this.presence.viewChannel(channel)));
    });
    effect(() => {
      this.communityID(); this.reportID();
      untracked(() => {++this.generation; this.operation = reportOperationId(); this.channelID.set(null); this.error.set(''); this.loading.set(false);});
    });
    effect(() => {
      if (this.active() && !this.channelID() && !this.loading() && !this.error()) untracked(() => void this.open());
    });
    effect(() => {
      const channelID = this.channelID();
      if (!this.active() || !channelID) return;
      const state = this.boards.channelLoadState();
      const channel = this.boards.boardChannels().find(row => row.channelID === channelID);
      if (state === 'loading') return;
      untracked(() => {
        if (!channel || state === 'unavailable') {this.error.set('The conversation is unavailable with your current access.'); return;}
        this.error.set('');
        if (this.boards.selectedChannel()?.channelID === channelID) return;
        if (this.boards.selectChannel(channel)) void this.boards.refreshMessages();
      });
    });
  }
  hasUnsavedChanges(): boolean {return this.messages()?.hasUnsavedChanges() ?? false;}
  isPending(): boolean {return this.loading() || (this.messages()?.isPending() ?? false);}

  protected async open(): Promise<void> {
    if (this.loading()) return;
    const generation = this.generation, community = this.communityID(), report = this.reportID();
    const current = () => !this.destroy.destroyed && this.generation === generation;
    this.loading.set(true); this.error.set('');
    try {
      const result = await this.client.request(community, {kind: 'discussion', report_id: report, operation_id: this.operation});
      if (!current()) return;
      if (result.kind !== 'discussion') {this.error.set(REPORT_ERRORS[result.kind === 'error' ? result.code : 'unavailable']); return;}
      await this.boards.ensureChannelCatalog();
      if (!current()) return;
      await this.boards.refreshChannels();
      if (!current()) return;
      this.channelID.set(result.channel_id);
    } catch (caughtError) {reportError(caughtError,'community-report-discussion.component.ts:87');if (current()) this.error.set('The discussion could not be opened. Please retry.');}
    finally {if (current()) this.loading.set(false);}
  }
}
