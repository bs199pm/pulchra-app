import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {SDK_REQUEST} from './standard-library-bridge';
import {COMMUNITY_PERMISSIONS} from '../interfaces/community-admin-api';

import {ADMIN_HOST, CommunityAdminClient, isCommunityAdminResult, isCommunityRoleResult} from './community-admin-client';

describe('Remaining community administration response validation', () => {
  it('validates owner catalogs and bot command channel permissions', () => {
    const all = String((((1n << 40n) - 1n) & ~(1n << 23n)) | (1n << 41n) | (1n << 42n));
    const value = {kind: 'roles', rows: [{id: 'a'.repeat(64), kind: 'owner', name: 'owner', description: '', color: null,
      position: 4294967295, permissions: all, mentionable: false, display_separately: false, revision: '1'}],
      policy_revision: '1', governance_revision: '1', can_manage: true, highest_position: 4294967295, delegable_permissions: all};
    expect(isCommunityRoleResult(value)).toBe(true);
    expect(isCommunityAdminResult({...value, kind: 'members', rows: [], next_cursor: null, total_matches: 0})).toBe(true);
    for (const bit of [23n, 40n, 50n, 63n]) {
      expect(isCommunityRoleResult({...value, delegable_permissions: String(1n << bit)})).toBe(false);
    }
    expect(isCommunityRoleResult({...value, rows: [{...value.rows[0], permissions: String(BigInt(all) | (1n << 23n))}]})).toBe(false);
    expect(COMMUNITY_PERMISSIONS.some(permission => permission.index === 23)).toBe(false);
    expect(COMMUNITY_PERMISSIONS.find(permission => permission.label === 'Submit reports')?.index).toBe(24);
    expect(COMMUNITY_PERMISSIONS.find(permission => permission.label === 'Administrator')?.index).toBe(39);
  });

  // Central role transport, scope receipts and retry identity are exercised in
  // central-role-administration.spec.ts; do not restore legacy role dispatch.

  it('rejects lossy revisions, unknown permission bits and duplicate role identifiers', () => {
    const row = {id: 'a'.repeat(64), kind: 'custom', name: 'Helpers', description: '', color: null,
      position: 2, permissions: '549755813888', mentionable: false, display_separately: false, revision: '9007199254740993'};
    const catalog = {kind: 'roles', rows: [row], policy_revision: '9007199254740993', governance_revision: '1', can_manage: true, highest_position: 5, delegable_permissions: '1099503239167'};
    expect(isCommunityRoleResult(catalog)).toBe(true);
    expect(isCommunityRoleResult({...catalog, policy_revision: 9007199254740993})).toBe(false);
    expect(isCommunityRoleResult({...catalog, rows: [{...row, permissions: '1099511627776'}]})).toBe(false);
    expect(isCommunityRoleResult({...catalog, rows: [row, {...row, position: 3}]})).toBe(false);
  });
  it('validates member state, assignment revisions and native paging tokens', () => {
    const row = {id: 'a'.repeat(64), display_name: 'Ada', state: 'active', can_assign_roles: true,
      assignments: [{role_id: 'b'.repeat(64), revision: '9007199254740993'}]};
    const page = {kind: 'members', rows: [row], next_cursor: 'page_v05-1', total_matches: 2,
      policy_revision: '10', governance_revision: '2', highest_position: 20, delegable_permissions: '1'};
    expect(isCommunityAdminResult(page)).toBe(true);
    expect(isCommunityAdminResult({...page,rows:[{...row,admission_record:{event_id:'c'.repeat(64),proposed_at_ms:'1704067200000'}}]})).toBe(true);
    expect(isCommunityAdminResult({...page,rows:[{...row,admission_record:{event_id:'c'.repeat(64),proposed_at_ms:'8640000000000001'}}]})).toBe(false);
    expect(isCommunityAdminResult({...page,rows:[row,row]})).toBe(false);
    expect(isCommunityAdminResult({...page, next_cursor: 'arbitrary-cursor'})).toBe(false);
    expect(isCommunityAdminResult({...page, rows: [{...row, state: 'online'}]})).toBe(false);
    expect(isCommunityAdminResult({...page, rows: [{...row, assignments: [{role_id: 'b'.repeat(64), revision: 9007199254740993}]}]})).toBe(false);
  });

  it('rejects overlapping channel masks, extra bits and responses for a different scope', async () => {
    const target = {kind: 'member', id: 'c'.repeat(64)};
    const value = {kind: 'overwrites', scope: {kind: 'channel', id: 'a'.repeat(64)}, scope_revision: '1', category: null,
      synced: false, rows: [{target, value: {allow: '1', deny: '2'}, revision: '1'}], next_cursor: null,
      policy_revision: '9007199254740993', governance_revision: '2', can_manage: true, highest_position: 10, delegable_permissions: '511', viewer_id: 'd'.repeat(64)};
    expect(isCommunityAdminResult(value)).toBe(true);
    expect(isCommunityAdminResult({...value, rows: [{target, value: {allow: String(1n << 41n), deny: '0'}, revision: '1'}]})).toBe(true);
    for (const bit of [43n, 45n, 46n, 47n, 49n]) {
      expect(isCommunityAdminResult({...value, rows: [{target, value: {allow: '0', deny: String(1n << bit)}, revision: '1'}]})).toBe(true);
      expect(isCommunityAdminResult({...value, rows: [{target, value: {allow: String(1n << bit), deny: '0'}, revision: '1'}]})).toBe(true);
    }
    expect(isCommunityAdminResult({...value, rows: [{target, value: {allow: String(1n << 40n), deny: '0'}, revision: '1'}]})).toBe(false);
    expect(isCommunityAdminResult({...value, rows: [{target, value: {allow: '1', deny: '1'}, revision: '1'}]})).toBe(false);
    expect(isCommunityAdminResult({...value, rows: [{target, value: {allow: '512', deny: '0'}, revision: '1'}]})).toBe(false);
    const invoke = vi.fn(async () => ({contract:'app-api/0.5',message:{kind:'administration_response',value:value}}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}, {provide: ADMIN_HOST, useValue: ()=>({})}]});
    expect(await TestBed.inject(CommunityAdminClient).access('alpha', {kind: 'read_overwrites', scope: {kind: 'channel', id: 'b'.repeat(64)}, target: null, cursor: null, limit: 100}))
      .toEqual({kind: 'error', code: 'unavailable'});
  });

});
