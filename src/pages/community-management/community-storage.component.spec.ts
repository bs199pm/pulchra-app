import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {ChannelStorageClient} from '@core/services/channel-storage-client';
import {Subject} from 'rxjs';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityReplicationClient} from '@core/services/community-replication-client';
import {CommunityStorageComponent} from './community-storage.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityStorageClient} from '@core/services/community-storage-client';

const policy = {
  value: {desired_copies: 2, retention_days: 90, include_attachments: true, include_community_resources: true},
  revision: '0', reconciled_revision: '0', policy_revision: '1', updated_ms: '0', can_manage: true,
};

describe('Community storage and networking', () => {
  const scope = signal<object | null>({id: 'alpha'});
  const resyncs = new Subject<void>();
  const read = vi.fn(), network = vi.fn();
  const committedCapacity = vi.fn();
  const communityNetwork = vi.fn();
  const request = vi.fn();

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    scope.set({id: 'alpha'});
    request.mockResolvedValue({kind: 'replication_policy', value: policy});
    committedCapacity.mockResolvedValue({kind: 'committed_capacity', bytes: '5000000000', consumed_bytes: '1000000000', online_available_bytes: '4000000000', consumption_24h_bytes: '800000000'});
    communityNetwork.mockResolvedValue({online_nodes: 3, reporting_nodes: 2, upload_bytes_per_second: '2400000', download_bytes_per_second: '2300000', sync_delay_ms: '1200', node_availability_basis_points: 9925, online_nodes_by_time_hundredths: [125,250,0,null,null,null,null,null], possible_pairs: 6, direct_pairs: 1, overall_pairs: 2});
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide:MessageBoardService,useValue:{boardChannels:signal([])}},
      {provide:CommunityAdminClient,useValue:{access:async()=>({kind:'scopes',rows:[],next_cursor:null})}},
      {provide:ChannelStorageClient,useValue:{read:async()=>null}},
      {provide: CommunityManagementContext, useValue: {scope, resyncs}},
      {provide: CommunityReplicationClient, useValue: {request}},
      {provide: CommunityStorageClient, useValue: {read, network, committedCapacity, communityNetwork, consumptionPattern: vi.fn().mockResolvedValue(null), capacityTrend: vi.fn().mockResolvedValue(null)}},
    ]});
  });

  it('shows community capacity and consumption without placeholders or device measurements', async () => {
    const fixture = TestBed.createComponent(CommunityStorageComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    for (const label of ['Local content inventory', 'Your contribution budget', 'Refresh measurements', 'Refresh network', 'Refresh capacity', 'Manage this device', 'Reserved incoming bytes', 'Verified copies', 'Repair backlog']) {
      expect(root.textContent).not.toContain(label);
    }
    expect(root.querySelector('app-community-network')).toBeNull();
    expect(root.querySelector('app-community-contribution-budget')).toBeNull();
    expect(root.textContent).toContain('Community capacity');
    expect(root.querySelector('.network-metrics dt')?.textContent?.trim()).toBe('Up/Down rate');
    expect(root.textContent).not.toContain('Unknown');
    expect(root.querySelector('#committed-capacity')?.textContent).toBe('5 GB');
    expect(root.querySelector('#consumed-capacity')?.textContent).toBe('1 GB (20%)');
    expect(root.querySelector('#online-available-capacity')?.textContent).toBe('4 GB');
    expect(root.querySelectorAll('.metrics > div')).toHaveLength(10);
    expect(root.querySelector('#consumption-24h')?.textContent).toBe('+800 MB');
    expect(root.querySelector('app-community-replication-policy')!.compareDocumentPosition(root.querySelector('.network-metrics')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(root.querySelector('#community-node-availability')?.textContent).toBe('99.25%');
    expect(root.querySelector('#community-traffic')?.textContent).toBe('↑ 2.4 MB/s · ↓ 2.3 MB/s');
    expect(root.querySelector('#community-online-nodes')?.textContent).toBe('3');
    const chart = root.querySelector('app-community-online-nodes-chart')!;
    expect([...chart.querySelectorAll('.time')].map(el => el.textContent)).toEqual(['03','06','09','12','15','18','21','24']);
    expect(chart.querySelectorAll('.bar-track')[0].getAttribute('aria-label')).toContain('1.25 nodes online on average');
    expect((chart.querySelectorAll('.bar')[0] as HTMLElement).style.height).toBe('50%');
    expect((chart.querySelectorAll('.bar')[1] as HTMLElement).style.height).toBe('100%');
    expect(chart.querySelectorAll('.bar-track')[2].getAttribute('aria-label')).toContain('0 nodes online on average');
    expect(chart.querySelectorAll('.bar-track.missing')).toHaveLength(5);
    expect(root.querySelector('#community-sync-delay')?.textContent).toBe('1.2 s');
    expect(root.querySelector('#community-direct-reachability')?.textContent).toBe('16.7% confirmed');
    expect(root.querySelector('#community-overall-reachability')?.textContent).toBe('33.3% confirmed');
    expect(root.querySelector('#replication-copies')).not.toBeNull();
    resyncs.next();
    scope.set({id: 'beta'});
    await fixture.whenStable();
    expect(read).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });

  it('renders the reported capacities with readable units and at most two decimals', async () => {
    committedCapacity.mockResolvedValueOnce({kind: 'committed_capacity', bytes: '1000000000', consumed_bytes: '89940614', online_available_bytes: '910059386', consumption_24h_bytes: '37158'});
    const fixture = TestBed.createComponent(CommunityStorageComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('#consumed-capacity')?.textContent).toBe('89.94 MB (8.99%)');
    expect(root.querySelector('#online-available-capacity')?.textContent).toBe('910.06 MB');
    expect(root.querySelector('#consumption-24h')?.textContent).toBe('+37.16 KB');
  });

  it('updates capacity automatically, pauses when hidden, and stops after leaving', async () => {
    const interval = vi.spyOn(window, 'setInterval'), clear = vi.spyOn(window, 'clearInterval');
    const fixture = TestBed.createComponent(CommunityStorageComponent);
    await fixture.whenStable();
    const index = interval.mock.calls.findIndex(call => call[1] === 2000);
    const update = interval.mock.calls[index][0] as () => void;
    const timer = interval.mock.results[index].value;
    const root = fixture.nativeElement as HTMLElement;
    committedCapacity.mockResolvedValue({kind: 'committed_capacity', bytes: '3000000000', consumed_bytes: '1500000000', online_available_bytes: '1500000000', consumption_24h_bytes: '-250000000'});
    update();
    update();
    await vi.waitFor(() => expect(root.querySelector('#committed-capacity')?.textContent).toBe('3 GB'));
    expect(committedCapacity).toHaveBeenCalledTimes(2);
    expect(root.querySelector('#committed-capacity')?.textContent).toBe('3 GB');
    expect(root.querySelector('#consumed-capacity')?.textContent).toBe('1.5 GB (50%)');
    expect(root.querySelector('#online-available-capacity')?.textContent).toBe('1.5 GB');
    expect(root.querySelector('#consumption-24h')?.textContent).toBe('-250 MB');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    update();
    expect(committedCapacity).toHaveBeenCalledTimes(2);
    committedCapacity.mockResolvedValue({kind: 'committed_capacity', bytes: '1000000000', consumed_bytes: '1500000000', online_available_bytes: '0', consumption_24h_bytes: '0'});
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(root.querySelector('#committed-capacity')?.textContent).toBe('1 GB'));
    expect(root.querySelector('#committed-capacity')?.textContent).toBe('1 GB');
    expect(root.querySelector('#consumed-capacity')?.textContent).toBe('1.5 GB (150%)');
    expect(root.querySelector('#online-available-capacity')?.textContent).toBe('0 B');
    expect(root.querySelector('#consumption-24h')?.textContent).toBe('0 B');
    fixture.destroy();
    expect(clear).toHaveBeenCalledWith(timer);
    document.dispatchEvent(new Event('visibilitychange'));
    update();
    expect(committedCapacity).toHaveBeenCalledTimes(3);
  });

  it('distinguishes zero offers from a failed read and clears capacity on loss of scope', async () => {
    const fixture = TestBed.createComponent(CommunityStorageComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    committedCapacity.mockResolvedValueOnce({kind: 'committed_capacity', bytes: '0', consumed_bytes: '0', online_available_bytes: '0', consumption_24h_bytes: '0'});
    resyncs.next();
    await vi.waitFor(() => expect(root.querySelector('#committed-capacity')?.textContent).toBe('0 B'));
    expect(root.querySelector('#committed-capacity')?.textContent).toBe('0 B');
    expect(root.querySelector('#consumed-capacity')?.textContent).toBe('0 B (0%)');
    committedCapacity.mockResolvedValueOnce({kind: 'error', code: 'unavailable'});
    resyncs.next();
    await vi.waitFor(() => expect(root.querySelector('#committed-capacity')?.textContent).toBe('-'));
    expect(root.querySelector('#committed-capacity')?.textContent).toBe('-');
    expect(root.querySelector('#consumed-capacity')?.textContent).toBe('-');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    scope.set(null);
    await fixture.whenStable();
    expect(root.querySelector('#committed-capacity')?.textContent).toBe('-');
  });

  it('distinguishes missing usage reports and small nonzero consumption from zero', async () => {
    committedCapacity.mockResolvedValueOnce({kind: 'committed_capacity', bytes: '5000000000', consumed_bytes: null, online_available_bytes: null, consumption_24h_bytes: null});
    const fixture = TestBed.createComponent(CommunityStorageComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('#consumed-capacity')?.textContent).toBe('-');
    expect(root.querySelector('#online-available-capacity')?.textContent).toBe('-');
    expect(root.querySelector('#consumption-24h')?.textContent).toBe('-');
    committedCapacity.mockResolvedValueOnce({kind: 'committed_capacity', bytes: '5000000000', consumed_bytes: '1000', online_available_bytes: '4999999000', consumption_24h_bytes: '800000000'});
    resyncs.next();
    await vi.waitFor(() => expect(root.querySelector('#consumed-capacity')?.textContent).toBe('1 KB (<0.01%)'));
  });

  it('still protects unsaved community replication policy changes', async () => {
    const fixture = TestBed.createComponent(CommunityStorageComponent);
    await fixture.whenStable();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#replication-copies')!;
    input.value = '3';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
  });

  it('updates network reports live and clears measurements after scope or read failure', async () => {
    const fixture = TestBed.createComponent(CommunityStorageComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    communityNetwork.mockResolvedValue({online_nodes: 1, reporting_nodes: 1, upload_bytes_per_second: '0', download_bytes_per_second: '0', sync_delay_ms: null, node_availability_basis_points: 7500, online_nodes_by_time_hundredths: [100,null,null,null,null,null,null,null], possible_pairs: 0, direct_pairs: 0, overall_pairs: 0});
    resyncs.next();
    await vi.waitFor(() => expect(root.querySelector('#community-online-nodes')?.textContent).toBe('1'));
    expect(root.querySelector('app-community-online-nodes-chart .bar-track')?.getAttribute('aria-label')).toContain('1 nodes online on average');
    expect(root.querySelector('#community-sync-delay')?.textContent).toBe('-');
    expect(root.querySelector('#community-node-availability')?.textContent).toBe('75%');
    expect(root.querySelector('#community-overall-reachability')?.textContent).toBe('-');
    communityNetwork.mockResolvedValue(null);
    resyncs.next();
    await vi.waitFor(() => expect(root.querySelector('#community-online-nodes')?.textContent).toBe('-'));
    expect(root.querySelectorAll('app-community-online-nodes-chart .bar-track.missing')).toHaveLength(8);
    expect(root.querySelector('#community-traffic')?.textContent?.trim()).toBe('-');
    expect(root.querySelector('#community-node-availability')?.textContent).toBe('-');
    scope.set(null);
    await fixture.whenStable();
    expect(root.querySelector('#community-traffic')?.textContent).not.toContain('2.4');
  });
});
