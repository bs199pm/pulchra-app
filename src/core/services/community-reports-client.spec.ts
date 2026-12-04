import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {SDK_REQUEST} from './standard-library-bridge';

import {CommunityReportsClient} from './community-reports-client';
const id = 'a'.repeat(64), op = 'b'.repeat(64);
describe('Community report IPC', () => {
  it('rejects truncated image chunks and chunks from another report or offset', async () => {
    const value = {kind: 'image', report_id: id, index: 0, offset: 0, total: 3, bytes: [1, 2, 3]};
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}))}]});
    const client = TestBed.inject(CommunityReportsClient), request = {kind: 'image' as const, report_id: id, index: 0, offset: 0};
    expect(await client.request('alpha', request)).toEqual(value);
    for (const invalid of [{...value, bytes: [1]}, {...value, report_id: op}, {...value, index: 1}, {...value, offset: 1, bytes: [2, 3]}, {...value, bytes: [1, 2, 256]}]) {
      const original = {...value}; Object.assign(value, invalid);
      expect(await client.request('alpha', request)).toEqual({kind: 'error', code: 'unavailable'});
      Object.assign(value, original);
    }
  });
  it('binds a discussion channel to the requested report and rejects malformed channel IDs', async () => {
    const value = {kind: 'discussion', report_id: id, channel_id: 'channel05_' + op};
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}))}]});
    const client = TestBed.inject(CommunityReportsClient), request = {kind: 'discussion' as const, report_id: id, operation_id: op};
    expect(await client.request('alpha', request)).toEqual(value);
    value.report_id = op;
    expect(await client.request('alpha', request)).toEqual({kind: 'error', code: 'unavailable'});
    value.report_id = id; value.channel_id = op;
    expect(await client.request('alpha', request)).toEqual({kind: 'error', code: 'unavailable'});
  });
  it('accepts known appeal statuses and rejects appeal eligibility before a sustained finding', async () => {
    const row = {case_key: id, reporter: id, id, subject: id, offence: {id, version: '1'}, offence_name: 'Harassment', submitted_ms: '1000', state: 'sustained', appeal_status: 'pending' as unknown, head: op};
    const value = {kind: 'cases', rows: [row], next_cursor: null, catalog_revision: '1'};
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}))}]});
    const client = TestBed.inject(CommunityReportsClient), query = {kind: 'list' as const, mine: false, state: null, cursor: null, limit: 25};
    for (const status of ['not_appealed', 'pending', 'upheld', 'overturned']) {
      row.appeal_status = status; expect(await client.request('alpha', query)).toEqual(value);
    }
    for (const status of [undefined, null, 'unknown']) {
      row.appeal_status = status; expect(await client.request('alpha', query)).toEqual({kind: 'error', code: 'unavailable'});
    }
    for (const state of ['pending', 'dismissed']) {
      row.state = state; row.appeal_status = 'pending';
      expect(await client.request('alpha', query)).toEqual({kind: 'error', code: 'unavailable'});
      row.appeal_status = 'not_appealable'; expect(await client.request('alpha', query)).toEqual(value);
    }
  });
  it('accepts the offence name from the report response and rejects missing or invalid names', async () => {
    const row = {case_key: id, reporter: id, id, subject: id, offence: {id, version: '1'}, offence_name: 'Harassment' as unknown, submitted_ms: '1000', state: 'pending', appeal_status: 'not_appealable', head: op};
    const value = {kind: 'cases', rows: [row], next_cursor: null, catalog_revision: '1'};
    const invoke = vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const client = TestBed.inject(CommunityReportsClient);
    const query = {kind: 'list' as const, mine: false, state: null, cursor: null, limit: 25};
    expect(await client.request('alpha', query)).toEqual(value);
    for (const name of [undefined, null, '', '  ', 'x'.repeat(129)]) {
      row.offence_name = name;
      expect(await client.request('alpha', query)).toEqual({kind: 'error', code: 'unavailable'});
    }
  });
  it('applies a direct member punishment through IPC and rejects an ambiguous target', async () => {
    const value = {kind: 'action_saved', action_id: id, operation_id: op, head: op, revision: '1', exact_replay: false};
    const invoke = vi.fn(async (_cmd: string, _bytes: {message: {value: unknown}}) => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const client = TestBed.inject(CommunityReportsClient);
    const request = {kind: 'apply_punishment' as const, action_id: id, operation_id: op, report_id: null, expected_head: null, subject: id,
      expected_policy_revision: '3', action: {kind: 'warning' as const}, reason: 'Be respectful', private_note: '', default: null};
    expect(await client.request('alpha', request)).toEqual(value);
    expect((invoke.mock.calls[0][1]).message.value).toMatchObject({community_id: 'alpha', operation: {kind: 'reports', request}});
    invoke.mockClear();
    expect(await client.request('alpha', {...request, report_id: id, expected_head: op})).toEqual({kind: 'error', code: 'invalid_input'});
    expect(await client.request('alpha', {...request, subject: 'invalid'})).toEqual({kind: 'error', code: 'invalid_input'});
    expect(invoke).not.toHaveBeenCalled();
  });
  it('accepts direct punishments without inventing a report link', async () => {
    const row = {id, report_id: null, actor: op, subject: id, action: {kind: 'warning'}, reason: 'Reason', private_note: '', default: null, starts_ms: '1000', expires_ms: null, state: 'active', head: op, reversal_reason: null};
    const value = {kind: 'punishment_page', rows: [row], revision: '1', next_cursor: null};
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}))}]});
    expect(await TestBed.inject(CommunityReportsClient).request('alpha', {kind: 'punishment_page', state: null, subject: null, cursor: null, limit: 25})).toEqual(value);
  });
  it('validates punishment page filters and rejects oversized or mismatched native rows', async () => {
    const row = {id, report_id: id, actor: op, subject: id, action: {kind: 'warning'}, reason: 'Reason', private_note: '', default: null, starts_ms: '1000', expires_ms: null, state: 'active', head: op, reversal_reason: null};
    const value = {kind: 'punishment_page', rows: [row], revision: '1', next_cursor: null};
    const invoke = vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]}); const client = TestBed.inject(CommunityReportsClient);
    const query = {kind: 'punishment_page' as const, state: 'active' as const, subject: id, cursor: null, limit: 25};
    expect(await client.request('alpha', query)).toEqual(value);
    row.subject = op; expect((await client.request('alpha', query)).kind).toBe('error'); row.subject = id;
    row.state = 'revoked'; expect((await client.request('alpha', query)).kind).toBe('error'); row.state = 'active';
    value.rows = Array.from({length: 26}, (_, i) => ({...row, id: i.toString(16).padStart(64, '0')}));
    expect((await client.request('alpha', query)).kind).toBe('error');
  });
  it('binds receipts to the submitted case, operation and head', async () => {
    const value = {kind: 'saved', report_id: id, operation_id: op, head: op, catalog_revision: '9007199254740993', exact_replay: false};
    const invoke = vi.fn(async (_cmd: string, _bytes: {message: {value: unknown}}) => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value}}}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const client = TestBed.inject(CommunityReportsClient), request = {kind: 'review' as const, report_id: id, operation_id: op, expected_head: id, action: {kind: 'note' as const, text: 'Review context'}};
    expect(await client.request('alpha', request)).toEqual(value);
    expect((invoke.mock.calls[0][1]).message.value).toMatchObject({community_id: 'alpha', operation: {kind: 'reports', request}});
    value.head = id; expect(await client.request('alpha', request)).toEqual({kind: 'error', code: 'unavailable'});
  });
  it('accepts unassigned reports and rejects mismatched detail and subject responses', async () => {
    const row = {case_key: id, reporter: id, id, subject: null as string | null, offence: {id, version: '1'}, offence_name: 'Harassment', submitted_ms: '1000', state: 'pending', appeal_status: 'not_appealable', head: op};
    const invoke = vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'reports', value: {kind: 'cases', rows: [row], next_cursor: null, catalog_revision: '1'}}}}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]}); const client = TestBed.inject(CommunityReportsClient);
    expect((await client.request('alpha', {kind: 'list', mine: true, state: null, cursor: null, limit: 10})).kind).toBe('cases');
    expect(await client.request('alpha', {kind: 'detail', report_id: id})).toEqual({kind: 'error', code: 'unavailable'});
    expect(await client.request('alpha', {kind: 'list', mine:false, state:null, subject:id, cursor:null, limit:10})).toEqual({kind:'error',code:'unavailable'});
    row.subject = id;
    expect((await client.request('alpha', {kind:'list',mine:false,state:null,subject:id,cursor:null,limit:10})).kind).toBe('cases');
    invoke.mockClear();expect(await client.request('alpha',{kind:'list',mine:false,state:null,subject:'invalid',cursor:null,limit:10})).toEqual({kind:'error',code:'invalid_input'});expect(invoke).not.toHaveBeenCalled();
  });
});
