import {TestBed} from '@angular/core/testing';
import {SummaryRow} from '@core/interfaces/app-api';
import {synthetic} from '@core/services/synthetic';
import {StateRow} from '@shared/components/state-row/state-row.component';

describe('StateRow', () => {
  it('renders hostile safe text through interpolation, never as markup', async () => {
    const fixture = TestBed.createComponent(StateRow);
    const row: SummaryRow = {
      resource_id: synthetic('resource_mock-hostile'),
      title: synthetic('<img src=x onerror=alert(1)>'),
      state: 'quarantined',
      validation_state: 'quarantined',
    };
    fixture.componentRef.setInput('row', row);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
