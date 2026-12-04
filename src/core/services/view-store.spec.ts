import {TestBed} from '@angular/core/testing';
import {APP_API_SCHEMA_SHA256, EventBatch, QueryRequest, QueryResult} from '@core/interfaces/app-api';
import {synthetic} from '@core/services/synthetic';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {FixturePresentationClient} from '@core/services/fixture-client';
import {ViewStore} from '@core/services/view-store';

class HostileSnapshotClient extends FixturePresentationClient {
  crossRevision = false;
  fail = false;

  override async query(request: QueryRequest): Promise<QueryResult> {
    if (this.fail && request.query.kind === 'replica_health') throw new Error('hostile partial snapshot');
    const result = await super.query(request);
    if (this.crossRevision && result.kind === 'replica_health') {
      return {kind: 'replica_health', args: {value: {...result.args.value, revision: synthetic('2')}}};
    }
    return result;
  }
}

describe('ViewStore and app-api boundary', () => {
  it('loads lock and governance state without requesting dashboard diagnostics', async () => {
    const client = new FixturePresentationClient();
    const query = vi.spyOn(client, 'query');
    TestBed.configureTestingModule({providers: [ViewStore, {provide: PULCHRA_APP_CLIENT, useValue: client}]});
    const store = TestBed.inject(ViewStore);
    expect(await store.load()).toBe(true);
    expect(store.lock().phase).toBe('unlocked');
    expect(store.sensitiveActionsPaused()).toBe(true);
    expect(query.mock.calls.map(([request]) => request.query.kind)).toEqual(['node_status']);
  });
  it('uses the frozen schema hash and a replaceable client port', async () => {
    const client = new FixturePresentationClient();
    client.info.lock_status.phase = 'unlocked';
    TestBed.configureTestingModule({providers: [ViewStore, {provide: PULCHRA_APP_CLIENT, useValue: client}]});
    const store = TestBed.inject(ViewStore);
    await store.load();
    expect(store.apiInfo()?.schema_sha256).toBe(APP_API_SCHEMA_SHA256);
    expect(store.rows()).toHaveLength(8);
    const stop = store.watchDiagnostics();
    await store.load();
    expect(store.ratchets()).toHaveLength(1);
    expect(store.replicas()[0]).toMatchObject({
      observed_copy_count: 1,
      warning: 'only_one_observed_copy_not_guaranteed_backup',
    });
    expect(store.archives()).toHaveLength(1);
    stop();
    await store.requery();
    expect(store.ratchets()).toEqual([]);
    expect(store.replicas()).toEqual([]);
    expect(store.archives()).toEqual([]);
  });

  it('keeps the fixture mock free of authority-bearing browser storage', () => {
    localStorage.setItem('unrelated', 'kept');
    sessionStorage.setItem('unrelated', 'kept');
    void new FixturePresentationClient();
    expect(localStorage.length).toBe(1);
    expect(sessionStorage.length).toBe(1);
  });

  it('rejects malformed nested events without mutation and clears cursor confidence on resync', async () => {
    const client = new FixturePresentationClient();
    client.info.lock_status.phase = 'unlocked';
    TestBed.configureTestingModule({
      providers: [ViewStore, {provide: PULCHRA_APP_CLIENT, useValue: client}],
    });
    const store = TestBed.inject(ViewStore);
    store.watchDiagnostics();
    await store.load();
    const before = {
      rows: store.rows(),
      ratchets: store.ratchets(),
      replicas: store.replicas(),
      archives: store.archives(),
    };
    expect(store.ingestEventBatch({events: [{event: {kind: 'raw_receipt'}}]})).toBe(false);
    expect(store.rows()).toEqual(before.rows);
    expect(store.ratchets()).toEqual(before.ratchets);
    expect(store.replicas()).toEqual(before.replicas);
    expect(store.archives()).toEqual(before.archives);

    const batch: EventBatch = {
      subscription_id: synthetic('subscription_mock-view'),
      events: [
        {
          core_instance_id: synthetic('core_mock-ui-fixture'),
          revision: synthetic('2'),
          event: {kind: 'resync_required', args: {earliest_available: synthetic('1')}},
        },
      ],
      next_cursor: {
        core_instance_id: synthetic('core_mock-ui-fixture'),
        revision: synthetic('2'),
      },
    };
    expect(store.ingestEventBatch(batch)).toBe(true);
    expect(store.resyncRequired()).toBe(true);
    expect(store.eventCursor()).toBeNull();
  });

  it('clears all sensitive status when a decoded lock event arrives', async () => {
    const client = new FixturePresentationClient();
    client.info.lock_status.phase = 'unlocked';
    TestBed.configureTestingModule({
      providers: [ViewStore, {provide: PULCHRA_APP_CLIENT, useValue: client}],
    });
    const store = TestBed.inject(ViewStore);
    store.watchDiagnostics();
    await store.load();
    const locked = {
      phase: 'locked',
      inactivity_deadline_ms: null,
      absolute_deadline_ms: null,
      degraded_reason: null,
    } as const;
    expect(store.ingestEventBatch({
      subscription_id: 'subscription_mock-view',
      events: [{
        core_instance_id: 'core_mock-ui-fixture',
        revision: '2',
        event: {kind: 'lock_state_changed', args: {status: locked}},
      }],
      next_cursor: {core_instance_id: 'core_mock-ui-fixture', revision: '2'},
    })).toBe(true);
    expect(store.lock().phase).toBe('locked');
    expect(store.rows()).toEqual([]);
    expect(store.ratchets()).toEqual([]);
    expect(store.replicas()).toEqual([]);
    expect(store.archives()).toEqual([]);
    expect(store.operation()).toBeNull();
    expect(store.eventCursor()).toBeNull();
  });

  it('rejects partial or cross-revision snapshots and reports explicit requery failure', async () => {
    const client = new HostileSnapshotClient();
    TestBed.configureTestingModule({providers: [ViewStore, {provide: PULCHRA_APP_CLIENT, useValue: client}]});
    const store = TestBed.inject(ViewStore);
    store.watchDiagnostics();
    expect(await store.load()).toBe(true);
    expect(store.rows().length).toBeGreaterThan(0);

    client.crossRevision = true;
    expect(await store.requery()).toBe(false);
    expect(store.rows()).toEqual([]);
    expect(store.error()).toBe('resource_unavailable');

    client.crossRevision = false;
    client.fail = true;
    expect(await store.requery()).toBe(false);
    expect(store.rows()).toEqual([]);
  });

  it('clears every sensitive cache synchronously for a local lock request', async () => {
    const client = new FixturePresentationClient();
    TestBed.configureTestingModule({providers: [ViewStore, {provide: PULCHRA_APP_CLIENT, useValue: client}]});
    const store = TestBed.inject(ViewStore);
    store.watchDiagnostics();
    await store.load();
    store.clearSensitiveForLocalLockRequest();
    expect(store.rows()).toEqual([]);
    expect(store.ratchets()).toEqual([]);
    expect(store.replicas()).toEqual([]);
    expect(store.archives()).toEqual([]);
    expect(store.operation()).toBeNull();
    expect(store.eventCursor()).toBeNull();
    expect(store.resyncRequired()).toBe(false);
  });
});
