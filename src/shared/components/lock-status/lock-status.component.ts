import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmCardImports} from '@spartan-ng/helm/card';
import {LockStatus as LockStatusModel} from '@core/interfaces/app-api';

const LOCK_LABELS: Record<LockStatusModel['phase'], string> = {
  locked: 'Locked', unlocking: 'Unlocking', unlocked: 'Unlocked', locking: 'Locking', degraded_locked: 'Locked - cleanup required',
};

@Component({
  selector: 'app-lock-status',
  imports: [HlmAlertImports, HlmCardImports],
  templateUrl: './lock-status.component.html',
  styleUrl: './lock-status.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LockStatus {
  readonly status = input.required<LockStatusModel>();
  protected readonly label = computed(() => LOCK_LABELS[this.status().phase]);
}
