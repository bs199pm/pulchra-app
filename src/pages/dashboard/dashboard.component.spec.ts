import {TestBed} from '@angular/core/testing';
import {provideSdkAuthenticationClient} from '@core/services/authentication-client';
import axe from 'axe-core';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {FixturePresentationClient} from '@core/services/fixture-client';
import {QueryRequest, QueryResult} from '@core/interfaces/app-api';
import {synthetic} from '@core/services/synthetic';
import {ViewStore} from '@core/services/view-store';
import {Dashboard} from '@pages/dashboard/dashboard.component';

class TruthfulStatusClient extends FixturePresentationClient {
  override async query(request: QueryRequest): Promise<QueryResult> {
    if (request.query.kind === 'ratchet_statuses') {
      return {kind: 'ratchet_statuses', args: {value: {rows: [
        {resource_id: synthetic('resource_ratchet-established'), progress: {kind: 'session_established'}},
        {resource_id: synthetic('resource_ratchet-classical'), progress: {kind: 'classical_advance_observed'}},
        {resource_id: synthetic('resource_ratchet-pq-work'), progress: {kind: 'post_quantum_work_in_progress'}},
        {resource_id: synthetic('resource_ratchet-pq-output'), progress: {kind: 'post_quantum_output_observed', args: {epoch: synthetic('1')}}},
        {resource_id: synthetic('resource_ratchet-stalled'), progress: {kind: 'stalled'}},
        {resource_id: synthetic('resource_ratchet-reset'), progress: {kind: 'reset_required'}},
      ], next_cursor: null, revision: synthetic('1')}}};
    }
    if (request.query.kind === 'replica_health') {
      return {kind: 'replica_health', args: {value: {rows: [
        {resource_id: synthetic('resource_replica-zero'), state: 'no_complete_copy_observed', local_complete_copy: false, distinct_remote_observations: 0, observed_copy_count: 0, newest_observation_age_ms: null, warning: null},
        {resource_id: synthetic('resource_replica-one'), state: 'only_one_copy_observed', local_complete_copy: true, distinct_remote_observations: 0, observed_copy_count: 1, newest_observation_age_ms: null, warning: 'only_one_observed_copy_not_guaranteed_backup'},
        {resource_id: synthetic('resource_replica-two'), state: 'below_target_observed', local_complete_copy: true, distinct_remote_observations: 1, observed_copy_count: 2, newest_observation_age_ms: synthetic('5'), warning: null},
        {resource_id: synthetic('resource_replica-three'), state: 'target_count_observed', local_complete_copy: true, distinct_remote_observations: 2, observed_copy_count: 3, newest_observation_age_ms: synthetic('2'), warning: null},
      ], next_cursor: null, revision: synthetic('1')}}};
    }
    if (request.query.kind === 'archive_statuses') {
      return {kind: 'archive_statuses', args: {value: {rows: [
        {resource_id: synthetic('resource_archive-disabled'), policy: {kind: 'no_local_history'}, state: 'disabled'},
        {resource_id: synthetic('resource_archive-bounded'), policy: {kind: 'bounded', args: {maximum_entries: 12}}, state: 'protected_entry_observed'},
        {resource_id: synthetic('resource_archive-persistent'), policy: {kind: 'persistent_encrypted_archive'}, state: 'no_protected_entry_observed'},
      ], next_cursor: null, revision: synthetic('1')}}};
    }
    return super.query(request);
  }
}

describe('Dashboard', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [...provideSdkAuthenticationClient(),{provide: PULCHRA_APP_CLIENT, useClass: TruthfulStatusClient}],
    });
  });

  it('truthfully renders every app-api/0.2 scenario and pauses sensitive work on a fork', async () => {
    const fixture = TestBed.createComponent(Dashboard);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('app-state-row')).toHaveLength(8);
    const text = root.textContent ?? '';
    for (const required of ['Offline', 'Waiting', 'Encrypted', 'Quarantined', 'Governance fork', 'Conflict', 'Decryptable', 'Ready']) {
      expect(text).toContain(required);
    }
    expect(text).toContain('Sensitive actions paused');
    expect(text).toContain('cannot decrypt');
    expect(text).toContain('can be decrypted on this device');
    expect(text).toContain('Post-quantum ratchet output observed');
    expect(text).toContain('endpoint security is not guaranteed');
    expect(text).toContain('Session established; healing has not been observed');
    expect(text).toContain('Classical ratchet advance observed');
    expect(text).toContain('Post-quantum ratchet work observed');
    expect(text).toContain('Healing traffic is stalled');
    expect(text).toContain('Session reset is required');
    expect(root.querySelector('[data-replica-state]')).toBeNull();
    expect(text).toContain('Local history is disabled by policy');
    expect(text).toContain('A protected local archive entry was observed');
    expect(text).toContain('No protected local archive entry was observed');
  });

  it('turns resync into an explicit authoritative re-query flow', async () => {
    const fixture = TestBed.createComponent(Dashboard);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    TestBed.inject(ViewStore).requireResync();
    await fixture.whenStable();
    expect(root.querySelector('app-resync-notice')).not.toBeNull();
    const requery = Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Re-query now'));
    requery?.click();
    await fixture.whenStable();
    expect(root.querySelector('app-resync-notice')).toBeNull();
  });

  it('passes automated accessibility checks for the loaded view', async () => {
    const fixture = TestBed.createComponent(Dashboard);
    await fixture.whenStable();
    const canvas = document.createElement('canvas');
    const pixels = new Uint8ClampedArray(4 * 30 * 30).fill(255);
    const context = {
      canvas,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
      measureText: (text: string) => ({width: Math.max(20, text.length * 20)}),
      fillText: () => undefined,
      clearRect: () => undefined,
      getImageData: () => ({data: pixels}),
    } as unknown as CanvasRenderingContext2D;
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const result = await axe.run(fixture.nativeElement as HTMLElement);
    getContext.mockRestore();
    expect(result.violations).toEqual([]);
  });
});
