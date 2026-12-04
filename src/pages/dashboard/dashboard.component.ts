import {ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit} from '@angular/core';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCardImports} from '@spartan-ng/helm/card';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {ArchiveStatusRow, RatchetProgress} from '@core/interfaces/app-api';
import {ViewStore} from '@core/services/view-store';
import {displayCopy} from '@core/services/display-copy';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {LockStatus} from '@shared/components/lock-status/lock-status.component';
import {OperationStatus} from '@shared/components/operation-status/operation-status.component';
import {ResyncNotice} from '@shared/components/resync-notice/resync-notice.component';
import {StateRow} from '@shared/components/state-row/state-row.component';

@Component({
  selector: 'app-dashboard',
  imports: [
    LockStatus,
    OperationStatus,
    ResyncNotice,
    StateRow,
    HlmAlertImports,
    HlmButtonImports,
    HlmCardImports,
    HlmSpinnerImports,
  ],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Dashboard implements OnInit {
  protected readonly store = inject(ViewStore);
  protected readonly ui = inject(UiCoordinator);
  protected readonly displayCopy = displayCopy;
  private readonly destroy = inject(DestroyRef);

  async ngOnInit(): Promise<void> {
    await this.ui.initialize();
    if (this.destroy.destroyed) return;
    this.destroy.onDestroy(this.store.watchDiagnostics());
    await this.store.load();
  }

  protected ratchetCopy(progress: RatchetProgress): string {
    switch (progress.kind) {
      case 'session_established': return 'Session established; healing has not been observed.';
      case 'classical_advance_observed': return 'Classical ratchet advance observed; post-quantum healing not yet observed.';
      case 'post_quantum_work_in_progress': return 'Post-quantum ratchet work observed; healing output not yet observed.';
      case 'post_quantum_output_observed': return `Post-quantum ratchet output observed at epoch ${progress.args.epoch}; endpoint security is not guaranteed.`;
      case 'stalled': return 'Healing traffic is stalled.';
      case 'reset_required': return 'Session reset is required.';
    }
  }

  protected archiveCopy(row: ArchiveStatusRow): string {
    if (row.policy.kind === 'no_local_history') return 'Local history is disabled by policy.';
    if (row.state === 'protected_entry_observed') return 'A protected local archive entry was observed.';
    return 'No protected local archive entry was observed.';
  }
}
