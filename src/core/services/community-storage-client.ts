import {jsonByteLength} from '@core/services/sdk-json';
import {administrationRequest, administrationResponse} from './administration-codec';
import {reportError} from '@core/services/report-error';
import {inject, Injectable} from '@angular/core';
import {SDK_REQUEST} from './standard-library-bridge';

import {COMMUNITY_ADMIN_ERRORS, CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';
export interface ConsumptionWindow {average_bytes: string | null; observed_days: number}
export interface CapacityTrend {observed_ms: string; history_bytes: (string | null)[]}
export type CommittedCapacityResult = {kind: 'committed_capacity'; bytes: string; consumed_bytes: string | null; online_available_bytes: string | null; consumption_24h_bytes: string | null} | {kind: 'error'; code: CommunityAdminErrorCode};
export interface CommunityNetworkNode {device_id: string; route: 'direct_quic' | 'direct_tcp' | 'relay'; observed_connection_state: 'live' | 'closed' | 'unknown'; last_observed_ms: string; last_success_ms: string | null; latency_ms: string | null; last_exchange_succeeded: boolean; successes: string; failures: string; success_basis_points: number | null}
export interface CommunityNetworkHour {hour_ms: string; successes: string; failures: string; success_basis_points: number}
export interface CommunityNetworkSummary {
  online_nodes: number; reporting_nodes: number; upload_bytes_per_second: string | null; download_bytes_per_second: string | null;
  sync_delay_ms: string | null; possible_pairs: number; direct_pairs: number; overall_pairs: number;
  node_availability_basis_points: number | null;
  online_nodes_by_time_hundredths: (number | null)[];
}
export interface CommunityNetworkHealth {observed_ms: string; window_start_ms: string; runtime_observed_since_ms: string | null; history_observed_since_ms: string | null; persisted_through_ms: string | null; history_persistence_available: boolean; hourly_samples: CommunityNetworkHour[]; coverage_limited: boolean; rows: CommunityNetworkNode[]}
export type CommunityNetworkResult = {kind: 'network_health'; value: CommunityNetworkHealth} | {kind: 'error'; code: CommunityAdminErrorCode};
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const decimal = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(v) && BigInt(v) <= 18446744073709551615n;
@Injectable({providedIn: 'root'})
export class CommunityStorageClient {
  private readonly invoke = inject(SDK_REQUEST);
  async communityNetwork(communityId: string): Promise<CommunityNetworkSummary | null> {
    const result = await this.network(communityId);
    if (result.kind !== 'network_health') return null;
    const value: unknown = (result.value as unknown as Record<string, unknown>)['community'];
    if (!record(value)) return null;
    for (const key of ['online_nodes', 'reporting_nodes', 'possible_pairs', 'direct_pairs', 'overall_pairs']) {
      if (!Number.isSafeInteger(value[key]) || (value[key] as number) < 0) return null;
    }
    if ((value['reporting_nodes'] as number) > (value['online_nodes'] as number)
      || value['possible_pairs'] !== (value['online_nodes'] as number) * Math.max(0, (value['online_nodes'] as number) - 1)
      || (value['direct_pairs'] as number) > (value['overall_pairs'] as number)
      || (value['overall_pairs'] as number) > (value['possible_pairs'] as number)) return null;
    for (const key of ['upload_bytes_per_second', 'download_bytes_per_second', 'sync_delay_ms']) {
      if (value[key] !== null && !decimal(value[key])) return null;
    }
    const availability = value['node_availability_basis_points'];
    if (availability !== null && (!Number.isSafeInteger(availability) || (availability as number) < 0 || (availability as number) > 10000)) return null;
    const pattern = value['online_nodes_by_time_hundredths'];
    if (!Array.isArray(pattern) || pattern.length !== 8
      || !pattern.every(sample => sample === null || Number.isSafeInteger(sample) && sample >= 0 && sample <= 13_209_600)) return null;
    return value as unknown as CommunityNetworkSummary;
  }
  async committedCapacity(communityId: string): Promise<CommittedCapacityResult> {
    try {
      const raw: unknown = await this.invoke('permission.administration', administrationRequest(({community_id: communityId, operation: {kind: 'committed_capacity'}})));
      if (jsonByteLength(raw) > 4096) return {kind: 'error', code: 'unavailable'};
      const response: unknown = administrationResponse(raw);
      if (!record(response) || !record(response['value'])) return {kind: 'error', code: 'unavailable'};
      const value = response['value'];
      const daily = value['consumption_24h_bytes'];
      const validDaily = daily === null || typeof daily === 'string' && /^(0|-?[1-9][0-9]{0,19})$/.test(daily) && BigInt(daily) >= -18446744073709551615n && BigInt(daily) <= 18446744073709551615n;
      if (validDaily && value['kind'] === 'committed_capacity' && decimal(value['bytes']) && (value['consumed_bytes'] === null || decimal(value['consumed_bytes'])) && (value['online_available_bytes'] === null || decimal(value['online_available_bytes']) && BigInt(value['online_available_bytes']) <= BigInt(value['bytes']))) return {kind: 'committed_capacity', bytes: value['bytes'], consumed_bytes: value['consumed_bytes'], online_available_bytes: value['online_available_bytes'], consumption_24h_bytes: daily as string | null};
      if (value['kind'] === 'error' && typeof value['code'] === 'string' && Object.hasOwn(COMMUNITY_ADMIN_ERRORS, value['code'])) return value as CommittedCapacityResult;
    } catch (caughtError) {reportError(caughtError,'community-storage-client.ts:64'); /* A failed read must not look like zero committed capacity. */ }
    return {kind: 'error', code: 'unavailable'};
  }
  async consumptionPattern(communityId: string): Promise<ConsumptionWindow[] | null> {
    try {
      const raw: unknown = await this.invoke('permission.administration', administrationRequest(({community_id: communityId, operation: {kind: 'consumption_pattern'}})));
      if (jsonByteLength(raw) > 4096) return null;
      const response: unknown = administrationResponse(raw);
      if (!record(response) || !record(response['value'])) return null;
      const value = response['value'], windows = value['windows'];
      if (value['kind'] !== 'consumption_pattern' || !Array.isArray(windows) || windows.length !== 8) return null;
      if (!windows.every(window => record(window) && Number.isInteger(window['observed_days'])
        && (window['observed_days'] as number) >= 0 && (window['observed_days'] as number) <= 30
        && (window['observed_days'] === 0 ? window['average_bytes'] === null : decimal(window['average_bytes'])))) return null;
      return windows as ConsumptionWindow[];
    } catch (caughtError) {reportError(caughtError,'community-storage-client.ts:79');return null;}
  }
  async capacityTrend(communityId: string): Promise<CapacityTrend | null> {
    try {
      const raw: unknown = await this.invoke('permission.administration', administrationRequest(({community_id: communityId, operation: {kind: 'capacity_trend'}})));
      if (jsonByteLength(raw) > 4096) return null;
      const response: unknown = administrationResponse(raw);
      if (!record(response) || !record(response['value'])) return null;
      const value = response['value'], history = value['history_bytes'];
      if (value['kind'] !== 'capacity_trend' || !decimal(value['observed_ms']) || BigInt(value['observed_ms']) > 8640000000000000n
        || !Array.isArray(history) || history.length !== 8 || !history.every(bytes => bytes === null || decimal(bytes))) return null;
      return {observed_ms: value['observed_ms'], history_bytes: history};
    } catch (caughtError) {reportError(caughtError,'community-storage-client.ts:91');return null;}
  }
  async network(communityId: string): Promise<CommunityNetworkResult> {
    try {
      const raw: unknown = await this.invoke('permission.administration', administrationRequest(({community_id: communityId, operation: {kind: 'network_health'}})));
      if (jsonByteLength(raw) > 1048576) return {kind: 'error', code: 'unavailable'};
      const response: unknown = administrationResponse(raw);
      if (!record(response) || !record(response['value'])) return {kind: 'error', code: 'unavailable'};
      const value = response['value'];
      if (value['kind'] === 'error' && typeof value['code'] === 'string' && Object.hasOwn(COMMUNITY_ADMIN_ERRORS, value['code'])) return value as unknown as CommunityNetworkResult;
      if (value['kind'] !== 'network_health' || !record(value['value'])) return {kind: 'error', code: 'unavailable'};
      const data = value['value']; const time = (v: unknown): v is string => decimal(v) && BigInt(v) <= 8640000000000000n;
      if (!time(data['observed_ms']) || !time(data['window_start_ms']) || BigInt(data['window_start_ms']) > BigInt(data['observed_ms']) || data['runtime_observed_since_ms'] !== null && !time(data['runtime_observed_since_ms']) || typeof data['coverage_limited'] !== 'boolean' || !Array.isArray(data['rows']) || data['rows'].length > 1024) return {kind: 'error', code: 'unavailable'};
      if (typeof data['history_persistence_available'] !== 'boolean' || !['history_observed_since_ms', 'persisted_through_ms'].every(key => data[key] === null || time(data[key]) && BigInt(data[key]) <= BigInt(data['observed_ms'] as string))) return {kind: 'error', code: 'unavailable'};
      if (!Array.isArray(data['hourly_samples']) || data['hourly_samples'].length > 24) return {kind: 'error', code: 'unavailable'};
      let previousHour = -1n;
      for (const sample of data['hourly_samples']) {
        if (!record(sample) || !time(sample['hour_ms']) || BigInt(sample['hour_ms']) % 3600000n !== 0n || BigInt(sample['hour_ms']) <= previousHour || BigInt(sample['hour_ms']) < BigInt(data['window_start_ms'] as string) || BigInt(sample['hour_ms']) > BigInt(data['observed_ms'] as string) || !decimal(sample['successes']) || !decimal(sample['failures'])) return {kind: 'error', code: 'unavailable'};
        const total = BigInt(sample['successes']) + BigInt(sample['failures']);
        if (total === 0n || sample['success_basis_points'] !== Number(BigInt(sample['successes']) * 10000n / total)) return {kind: 'error', code: 'unavailable'};
        previousHour = BigInt(sample['hour_ms']);
      }
      const ids = new Set<string>();
      for (const row of data['rows']) {
        if (!record(row) || typeof row['device_id'] !== 'string' || !/^[0-9a-f]{64}$/.test(row['device_id']) || ids.has(row['device_id']) || !['direct_quic', 'direct_tcp', 'relay'].includes(String(row['route'])) || !['live', 'closed', 'unknown'].includes(String(row['observed_connection_state'])) || !time(row['last_observed_ms']) || row['last_success_ms'] !== null && !time(row['last_success_ms']) || row['latency_ms'] !== null && !decimal(row['latency_ms']) || typeof row['last_exchange_succeeded'] !== 'boolean' || !decimal(row['successes']) || !decimal(row['failures'])) return {kind: 'error', code: 'unavailable'};
        const total = BigInt(row['successes']) + BigInt(row['failures']);
        if (row['success_basis_points'] !== (total === 0n ? null : Number(BigInt(row['successes']) * 10000n / total))) return {kind: 'error', code: 'unavailable'};
        ids.add(row['device_id']);
      }
      return {kind: 'network_health', value: data as unknown as CommunityNetworkHealth};
    } catch (caughtError) {reportError(caughtError,'community-storage-client.ts:121');return {kind: 'error', code: 'unavailable'};}
  }

}
