import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import axe from 'axe-core';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import {CommunityConsumptionChartComponent} from './community-consumption-chart.component';
import {CommunityManagementContext} from './community-management-context';

describe('Consumption time-of-day chart', () => {
  const scope=signal<object|null>({id:'alpha'});
  const windows=()=>Array.from({length:8},(_,i)=>({average_bytes:i===7?null:String(i*1_000_000),observed_days:i===7?0:12}));
  const invoke=vi.fn();
  beforeEach(()=>{
    vi.restoreAllMocks();scope.set({id:'alpha'});invoke.mockReset();
    invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind:'consumption_pattern',windows:windows()}}}));
    TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke},{provide:CommunityManagementContext,useValue:{scope}}]});
  });
  it('renders eight fixed UTC bars through the production client, with zero distinct from missing',async()=>{
    const fixture=TestBed.createComponent(CommunityConsumptionChartComponent);
    await fixture.whenStable();
    const root=fixture.nativeElement as HTMLElement;
    await vi.waitFor(()=>expect(root.querySelectorAll('.bar-track')[6].getAttribute('aria-label')).toContain('6 MB average'));
    expect((invoke.mock.calls[0][1]).message.value).toEqual({community_id:'alpha',operation:{kind:'consumption_pattern'}});
    expect([...root.querySelectorAll('.time')].map(el=>el.textContent)).toEqual(['03','06','09','12','15','18','21','24']);
    expect(root.querySelectorAll('.bar-track')).toHaveLength(8);
    expect(root.querySelectorAll('.bar-track')[0].getAttribute('aria-label')).toContain('0 B average');
    expect(root.querySelectorAll('.bar-track')[7].getAttribute('aria-label')).toContain('Not enough history');
    expect((root.querySelectorAll('.bar')[3] as HTMLElement).style.height).toBe('50%');
    expect((root.querySelectorAll('.bar')[6] as HTMLElement).style.height).toBe('100%');
    expect(root.querySelectorAll('.bar-track')[6].getAttribute('aria-label')).toContain('12 observed days');
    expect((await axe.run(root,{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
  });
  it('refreshes automatically and clears old community data after access loss',async()=>{
    const interval=vi.spyOn(window,'setInterval'),clear=vi.spyOn(window,'clearInterval');
    const fixture=TestBed.createComponent(CommunityConsumptionChartComponent);
    await fixture.whenStable();
    const root=fixture.nativeElement as HTMLElement;
    await vi.waitFor(()=>expect(root.querySelectorAll('.bar-track')[6].getAttribute('aria-label')).toContain('6 MB average'));
    const index=interval.mock.calls.findIndex(call=>call[1]===60_000);
    const refresh=interval.mock.calls[index][0] as ()=>void;
    invoke.mockResolvedValue(({contract:'app-api/0.5',message:{kind:'administration_response',value:{kind:'error',code:'unauthorized'}}}));
    refresh();await fixture.whenStable();
    await vi.waitFor(()=>expect([...root.querySelectorAll('.bar-track')].every(el=>el.getAttribute('aria-label')?.includes('Not enough history'))).toBe(true));
    scope.set(null);await fixture.whenStable();
    const calls=invoke.mock.calls.length;
    fixture.destroy();refresh();expect(invoke).toHaveBeenCalledTimes(calls);
    expect(clear).toHaveBeenCalledWith(interval.mock.results[index].value);
  });
});
