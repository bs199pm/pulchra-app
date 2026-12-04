import {TestBed} from '@angular/core/testing';
import {LockPhase, LockStatus as LockStatusModel} from '@core/interfaces/app-api';
import {LockStatus} from '@shared/components/lock-status/lock-status.component';

describe('LockStatus', () => {
  it.each<[LockPhase, string]>([
    ['locked', 'Locked'], ['unlocking', 'Unlocking'], ['unlocked', 'Unlocked'], ['locking', 'Locking'], ['degraded_locked', 'cleanup required'],
  ])('renders %s distinctly', async (phase, label) => {
    const fixture = TestBed.createComponent(LockStatus);
    const status: LockStatusModel = {phase, inactivity_deadline_ms: null, absolute_deadline_ms: null, degraded_reason: phase === 'degraded_locked' ? 'cleanup_required' : null};
    fixture.componentRef.setInput('status', status);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(label);
  });
});
