import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {HlmBadgeImports} from '@spartan-ng/helm/badge';
import {HlmCardImports} from '@spartan-ng/helm/card';
import {SummaryRow, ViewState} from '@core/interfaces/app-api';

const STATE_COPY: Record<ViewState, {label: string; detail: string}> = {
  ready: {label: 'Ready', detail: 'Available from the current materialized view.'},
  decryptable: {label: 'Decryptable', detail: 'The core reports this content can be decrypted on this device.'},
  offline: {label: 'Offline', detail: 'Showing local information. Network updates are unavailable.'},
  pending_dependency: {label: 'Waiting', detail: 'A required dependency has not arrived yet.'},
  opaque_authorized: {label: 'Encrypted', detail: 'Authorized metadata is present, but this device cannot decrypt the content.'},
  quarantined: {label: 'Quarantined', detail: 'The core isolated this item. It is not treated as valid content.'},
  governance_fork: {label: 'Governance fork', detail: 'Sensitive actions are paused while the core reports competing governance heads.'},
  conflict: {label: 'Conflict', detail: 'Multiple valid heads remain visible; the UI does not choose a winner.'},
};

@Component({
  selector: 'app-state-row',
  imports: [HlmBadgeImports, HlmCardImports],
  templateUrl: './state-row.component.html',
  styleUrl: './state-row.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StateRow {
  readonly row = input.required<SummaryRow>();
  protected readonly copy = computed(() => STATE_COPY[this.row().state]);
}
