import {ChangeDetectionStrategy, Component, computed, effect, inject, untracked, viewChild} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {CommunityAccessEvents} from '@core/services/community-access-events';
import {MessageBoardService} from '@core/services/message-board.service';
import {RouterLink} from '@angular/router';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAppealWorkspaceComponent} from './community-appeal-workspace.component';

@Component({
  selector: 'app-community-notices',
  imports: [RouterLink, CommunityAppealWorkspaceComponent],
  providers: [CommunityManagementContext],
  template: `
    <h1 class="visually-hidden">Community notices</h1>
    @for (scope of visibleScopes(); track scope) {<app-community-appeal-workspace [scope]="scope" />}
    @empty {<p>Unlock your profile and select this community to view your notices.</p><a routerLink="/community-hub">Open community hub</a>}
  `,
  styles: `:host {display:block; padding:clamp(1rem,4vw,3rem); max-width:70rem; margin:auto;}`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityNoticesComponent {
  protected readonly context = inject(CommunityManagementContext);
  private readonly boards = inject(MessageBoardService);
  protected readonly visibleScopes = computed(() => {
    const scope=this.context.noticeScope();
    return scope?[scope]:[];
  });
  private readonly inbox = viewChild(CommunityAppealWorkspaceComponent);
  constructor() {
    effect(onCleanup => {
      if (this.visibleScopes().length && this.context.scope()) untracked(() => onCleanup(this.boards.watchManagementAccess()));
    });
    inject(CommunityAccessEvents).changes.pipe(takeUntilDestroyed()).subscribe(change => {
      const scope = this.context.scope(), profile = this.context.prototype.profile();
      if (!scope || !profile || profile.identity_id !== change.identity ||
          profile.device_id !== change.device || profile.network_id !== change.network) return;
      this.inbox()?.invalidate();
    });
  }
  hasUnsavedChanges(): boolean {return !!this.inbox()?.hasUnsavedChanges();}
}
