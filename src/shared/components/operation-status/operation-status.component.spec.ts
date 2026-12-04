import {TestBed} from '@angular/core/testing';
import {OperationPhase, OperationStatus as OperationStatusModel} from '@core/interfaces/app-api';
import {synthetic} from '@core/services/synthetic';
import {OperationStatus} from '@shared/components/operation-status/operation-status.component';

describe('OperationStatus', () => {
  it.each<[OperationPhase, boolean]>([
    ['queued', false], ['running', false], ['committing', true], ['succeeded', true], ['failed', true], ['cancelled', true], ['cancellation_requested', true],
  ])('renders %s and its declared cancellation availability', async (phase, disabled) => {
    const fixture = TestBed.createComponent(OperationStatus);
    const operation: OperationStatusModel = {operation_id: synthetic('op_mock-test'), phase, accepted_revision: synthetic('1'), completed_revision: null, terminal_message: null, result: null};
    fixture.componentRef.setInput('operation', operation);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('button')?.disabled).toBe(disabled);
  });
});
