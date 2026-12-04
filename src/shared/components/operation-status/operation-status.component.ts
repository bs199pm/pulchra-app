import {ChangeDetectionStrategy, Component, computed, input, output} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCardImports} from '@spartan-ng/helm/card';
import {OperationPhase, OperationStatus as OperationStatusModel} from '@core/interfaces/app-api';

const PHASE_LABELS: Record<OperationPhase, string> = {
  queued: 'Queued', running: 'Running', committing: 'Committing', succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled', cancellation_requested: 'Cancellation requested',
};

@Component({
  selector: 'app-operation-status',
  imports: [HlmButtonImports, HlmCardImports],
  templateUrl: './operation-status.component.html',
  styleUrl: './operation-status.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OperationStatus {
  readonly operation = input.required<OperationStatusModel>();
  readonly cancelRequested = output<void>();
  protected readonly label = computed(() => PHASE_LABELS[this.operation().phase]);
  protected readonly cancellable = computed(() => ['queued', 'running'].includes(this.operation().phase));
}
