import {ChangeDetectionStrategy, Component, inject, viewChild} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAppealWorkspaceComponent} from './community-appeal-workspace.component';

@Component({
  selector: 'app-community-appeals',
  imports: [CommunityAppealWorkspaceComponent],
  template: `
    @for (scope of context.scopes(); track scope) {<app-community-appeal-workspace [scope]="scope" [reviewMode]="true" />}
  `,
  styles: ``,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityAppealsComponent {
  protected readonly context = inject(CommunityManagementContext);
  private readonly inbox = viewChild(CommunityAppealWorkspaceComponent);
  constructor() {
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => this.inbox()?.invalidate());
  }
  hasUnsavedChanges(): boolean {return !!this.inbox()?.hasUnsavedChanges();}
}
