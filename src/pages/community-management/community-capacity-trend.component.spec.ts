import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import {CommunityCapacityTrendComponent} from './community-capacity-trend.component';
import {CommunityManagementContext} from './community-management-context';

describe('Consumed capacity history and forecast', () => {
  const scope = signal<object | null>({id: 'alpha'});
  const invoke = vi.fn();
  const reply = (bytes: (string | null)[]) => invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{
    kind: 'capacity_trend', observed_ms: '1468800000', history_bytes: bytes,
  }}}));
  beforeEach(() => {
    vi.restoreAllMocks(); scope.set({id: 'alpha'}); invoke.mockReset();
    reply(Array.from({length: 8}, (_, i) => String((i + 1) * 1_000_000_000)));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}, {provide: CommunityManagementContext, useValue: {scope}}]});
  });

  it('plots seven days either side of now and forecasts net growth through the production client', async () => {
    const fixture = TestBed.createComponent(CommunityCapacityTrendComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('[data-day="7"]')?.getAttribute('aria-label')).toBe('In 7 days (estimate): 15 GB'));
    expect((invoke.mock.calls[0][1]).message.value).toEqual({community_id: 'alpha', operation: {kind: 'capacity_trend'}});
    expect(root.querySelectorAll('.point')).toHaveLength(15);
    expect(root.querySelector('[data-day="-7"]')?.getAttribute('aria-label')).toBe('7 days ago: 1 GB');
    expect(root.querySelector('[data-day="0"]')?.getAttribute('aria-label')).toBe('Now: 8 GB');
    expect((root.querySelector('[data-day="0"]') as HTMLElement).style.left).toBe('50%');
    expect(root.querySelector('path.forecast')?.getAttribute('d')).toMatch(/^M280,/);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations.map(v => v.id)).toEqual([]);
  });

  it.each([
    {history: ['8000000000', null, null, null, null, null, null, '1000000000'], expected: '0 B'},
    {history: [null, null, null, null, null, null, '3000000000', '3000000000'], expected: '3 GB'},
    {history: [null, null, null, null, null, null, '1000000000', '2000000000'], expected: '9 GB'},
  ])('includes deletions, flat usage and shorter available history: $expected', async ({history, expected}) => {
    reply(history);
    const fixture = TestBed.createComponent(CommunityCapacityTrendComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('[data-day="7"]')?.getAttribute('aria-label')).toBe(`In 7 days (estimate): ${expected}`));
    expect(root.querySelector('path.actual')?.getAttribute('d')).not.toContain('L40,');
  });

  it.each([
    [null, null, null, null, null, null, null, '1000000000'],
    ['1000000000', null, null, null, null, null, null, null],
  ])('withholds forecasts without a fresh current value and an earlier daily checkpoint', async (...history) => {
    reply(history);
    const fixture = TestBed.createComponent(CommunityCapacityTrendComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelectorAll('.point')).toHaveLength(1));
    expect(root.querySelector('path.forecast')?.getAttribute('d')).toBe('');
    expect(root.querySelectorAll('.estimated')).toHaveLength(0);
  });

  it('updates automatically, clears on lost access, and discards a previous community response', async () => {
    const interval = vi.spyOn(window, 'setInterval'), clear = vi.spyOn(window, 'clearInterval');
    const fixture = TestBed.createComponent(CommunityCapacityTrendComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelectorAll('.point')).toHaveLength(15));
    const index = interval.mock.calls.findIndex(call => call[1] === 60_000);
    const refresh = interval.mock.calls[index][0] as () => void;
    invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'error', code: 'unauthorized'}}}));
    refresh(); await fixture.whenStable();
    await vi.waitFor(() => expect(root.querySelectorAll('.point')).toHaveLength(0));
    let resolve!: (value: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise<unknown>(done => {resolve = done;}));
    refresh();
    scope.set({id: 'beta'}); await fixture.whenStable();
    resolve(({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind: 'capacity_trend', observed_ms: '1468800000', history_bytes: Array(8).fill('1000000000')}}}));
    await fixture.whenStable();
    expect(root.querySelectorAll('.point')).toHaveLength(0);
    const calls = invoke.mock.calls.length;
    fixture.destroy(); refresh();
    expect(invoke).toHaveBeenCalledTimes(calls);
    expect(clear).toHaveBeenCalledWith(interval.mock.results[index].value);
  });
});
