import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {SDK_REQUEST} from './standard-library-bridge';

import {CommunityStorageClient} from './community-storage-client';
describe('Community storage IPC', () => {
  it('validates eight daily capacity checkpoints without losing byte precision', async () => {
    const history = ['9007199254740993', null, null, null, null, null, null, '9007199254740994'];
    const invoke = vi.fn();
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const client = TestBed.inject(CommunityStorageClient);
    const reply = (history_bytes: unknown, observed_ms: unknown = '1468800000') => invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'capacity_trend', observed_ms, history_bytes}}}));
    reply(history);
    expect(await client.capacityTrend('alpha')).toEqual({observed_ms: '1468800000', history_bytes: history});
    for (const invalid of [[], history.slice(1), [0,...history.slice(1)], ['-1',...history.slice(1)], ['18446744073709551616',...history.slice(1)]]) {
      reply(invalid); expect(await client.capacityTrend('alpha')).toBeNull();
    }
    reply(history, '8640000000000001'); expect(await client.capacityTrend('alpha')).toBeNull();
  });
  it('requires eight valid consumption windows and distinguishes missing observations from zero', async () => {
    const windows=Array.from({length:8},()=>({average_bytes:'0',observed_days:30}));
    const invoke=vi.fn();
    TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});
    const client=TestBed.inject(CommunityStorageClient);
    const reply=(rows:unknown)=>invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind:'consumption_pattern',windows:rows}}}));
    reply(windows);expect(await client.consumptionPattern('alpha')).toEqual(windows);
    for (const invalid of [{average_bytes:null,observed_days:1},{average_bytes:'0',observed_days:0},{average_bytes:'1',observed_days:31},{average_bytes:'-1',observed_days:1}]) {
      reply([invalid,...windows.slice(1)]);expect(await client.consumptionPattern('alpha')).toBeNull();
    }
    reply(windows.slice(1));expect(await client.consumptionPattern('alpha')).toBeNull();
    const empty=windows.map(()=>({average_bytes:null,observed_days:0}));
    reply(empty);expect(await client.consumptionPattern('alpha')).toEqual(empty);
  });
  it('validates aggregate network counts and nullable measurements', async () => {
    const community = {online_nodes: 2, reporting_nodes: 2, upload_bytes_per_second: '42', download_bytes_per_second: '43', sync_delay_ms: null, node_availability_basis_points: 10000 as number | null, online_nodes_by_time_hundredths: [125,0,null,null,null,null,null,null] as unknown, possible_pairs: 2, direct_pairs: 1, overall_pairs: 2};
    const value = {community, observed_ms:'1000', window_start_ms:'0', runtime_observed_since_ms:null, history_observed_since_ms:null, persisted_through_ms:null, history_persistence_available:true, hourly_samples:[], coverage_limited:false, rows:[]};
    const invoke = vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind:'network_health',value}}}));
    TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});
    const client = TestBed.inject(CommunityStorageClient);
    expect(await client.communityNetwork('alpha')).toEqual(community);
    for (const invalid of [undefined, [], [0], [-1,0,null,null,null,null,null,null], [1.5,0,null,null,null,null,null,null], [13_209_601,0,null,null,null,null,null,null]]) {
      community.online_nodes_by_time_hundredths = invalid;
      expect(await client.communityNetwork('alpha')).toBeNull();
    }
    community.online_nodes_by_time_hundredths = [125,0,null,null,null,null,null,null];
    for (const availability of [null, 0, 7500, 10000]) {
      community.node_availability_basis_points = availability;
      expect(await client.communityNetwork('alpha')).toEqual(community);
    }
    for (const availability of [-1, 10001, 0.5]) {
      community.node_availability_basis_points = availability;
      expect(await client.communityNetwork('alpha')).toBeNull();
    }
    community.node_availability_basis_points = 10000;
    community.direct_pairs = 3;
    expect(await client.communityNetwork('alpha')).toBeNull();
    community.direct_pairs = 1; community.possible_pairs = 3;
    expect(await client.communityNetwork('alpha')).toBeNull();
    community.possible_pairs = 2; community.upload_bytes_per_second = '-1';
    expect(await client.communityNetwork('alpha')).toBeNull();
  });
  it('reads aggregate consumption exactly and rejects invalid or missing usage fields', async () => {
    const value = {kind:'committed_capacity', bytes:'10000000000', consumed_bytes:'1250000000', online_available_bytes:'8750000000', consumption_24h_bytes:'800000000'};
    const invoke = vi.fn().mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:value}}));
    TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});
    const client = TestBed.inject(CommunityStorageClient);
    expect(await client.committedCapacity('alpha')).toEqual(value);
    expect((invoke.mock.calls[0][1]).message.value).toEqual({community_id:'alpha',operation:{kind:'committed_capacity'}});
    for (const consumed_bytes of [null, '0', '9007199254740993']) {
      invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{...value,consumed_bytes}}}));
      expect(await client.committedCapacity('alpha')).toEqual({...value,consumed_bytes});
    }
    for (const consumed_bytes of [undefined, 1, '-1', '18446744073709551616']) {
      invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{...value,consumed_bytes}}}));
      expect(await client.committedCapacity('alpha')).toEqual({kind:'error',code:'unavailable'});
    }
    for (const consumption_24h_bytes of [null, '0', '-250000000', '9007199254740993']) {
      invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{...value,consumption_24h_bytes}}}));
      expect(await client.committedCapacity('alpha')).toEqual({...value,consumption_24h_bytes});
    }
    for (const consumption_24h_bytes of [undefined, 1, '-0', '+1', '01', '-18446744073709551616']) {
      invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{...value,consumption_24h_bytes}}}));
      expect(await client.committedCapacity('alpha')).toEqual({kind:'error',code:'unavailable'});
    }
    for (const online_available_bytes of [null, '0', '8750000000']) {
      invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{...value,online_available_bytes}}}));
      expect(await client.committedCapacity('alpha')).toEqual({...value,online_available_bytes});
    }
    for (const online_available_bytes of [undefined, 1, '-1', '10000000001']) {
      invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{...value,online_available_bytes}}}));
      expect(await client.committedCapacity('alpha')).toEqual({kind:'error',code:'unavailable'});
    }
  });

  it('rejects forged success ratios and duplicate node observations', async () => {
    const row={device_id:'a'.repeat(64),route:'direct_quic',observed_connection_state:'live',last_observed_ms:'1000',last_success_ms:'1000',latency_ms:'10',last_exchange_succeeded:true,successes:'1',failures:'1',success_basis_points:5000};
    const value={observed_ms:'1000',window_start_ms:'0',runtime_observed_since_ms:'1000',history_observed_since_ms:null,persisted_through_ms:null,history_persistence_available:true,hourly_samples:[{hour_ms:'0',successes:'1',failures:'1',success_basis_points:5000}],coverage_limited:false,rows:[row]};
    const invoke=vi.fn(async()=>({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind:'network_health',value}}}));TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});const client=TestBed.inject(CommunityStorageClient);
    expect((await client.network('alpha')).kind).toBe('network_health');row.success_basis_points=10000;expect((await client.network('alpha')).kind).toBe('error');row.success_basis_points=5000;value.hourly_samples[0].success_basis_points=10000;expect((await client.network('alpha')).kind).toBe('error');value.hourly_samples[0].success_basis_points=5000;value.hourly_samples[0].hour_ms='3600000';expect((await client.network('alpha')).kind).toBe('error');value.hourly_samples[0].hour_ms='0';value.rows.push(row);expect((await client.network('alpha')).kind).toBe('error');
  });

});
