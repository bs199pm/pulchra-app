import {NO_ERRORS_SCHEMA, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY} from 'rxjs';
import {describe,it,expect,vi} from 'vitest';
import {ADMIN_HOST} from '@core/services/community-admin-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityManagementContext} from './community-management-context';
import {CommunityInsightsComponent, storageTrend} from './community-insights.component';
import {InsightsChartComponent} from './insights-chart.component';

// Keep the real Angular view query and render effect. Only stub canvas drawing in jsdom.
const drawRing=vi.hoisted(()=>vi.fn());
vi.mock('chart.js',async importOriginal=>({
  ...await importOriginal<typeof import('chart.js')>(),
  Chart:class {
    static register() {}
    constructor(canvas:HTMLCanvasElement,config:unknown) {drawRing(canvas,config);}
    destroy() {}
  },
}));

describe('Storage over time',()=>{
  const daily=(values:(number|null)[])=>values.map((storage_bytes,i)=>({day_ms:i*86400000,storage_bytes}));
  it('centers today between seven historical and seven forecast days for the 14-day period',()=>{
    const trend=storageTrend(daily([...Array(11).fill(null),100,110,120]))!;
    expect(trend.dates).toEqual(Array.from({length:15},(_,i)=>(6+i)*86400000));
    expect(trend.series[0].values.slice(0,8)).toEqual([null,null,null,null,null,100,110,120]);
    expect(trend.series[1].values.slice(7)).toEqual([120,130,140,150,160,170,180,190]);
  });
  it('keeps missing readings blank and projects seven days from the current total',()=>{
    const trend=storageTrend(daily([100,null,120,null]),130)!;
    expect(trend.dates.at(-1)).toBe(10*86400000);
    expect(trend.series[0].values.slice(0,5)).toEqual([100,null,120,130,null]);
    expect(trend.series[1].values).toEqual([null,null,null,130,140,150,160,170,180,190,200]);
    expect(trend.estimate).toBe(200);
  });
  it('levels off after 30 days of 1 GB per day, keeping permanent storage',()=>{
    const gb=1e9;
    const days=daily([33*gb,34*gb,35*gb]).map((d,i)=>({...d,storage_payload_bytes:(28+i)*gb}));
    const trend=storageTrend(days,35*gb,Array(7).fill(30*gb))!;
    expect(trend.series[1].values.slice(-7)).toEqual(Array(7).fill(35*gb));
  });
  it('keeps permanent growth separate from an earlier purge and upcoming drops',()=>{
    const days=daily([200,160,170]).map((d,i)=>({...d,storage_payload_bytes:i===0 ? 100 : 50}));
    const trend=storageTrend(days,170,[50,50,20,20,20,20,0])!;
    expect(trend.series[1].values.slice(-7)).toEqual([180,190,170,180,190,200,190]);
  });
  it('waits for enough data and never forecasts negative storage',()=>{
    expect(storageTrend(daily([null,null]))).toBeNull();
    expect(storageTrend(daily([0,100]))?.series.length).toBe(1);
    expect(storageTrend(daily([1,2,3,null]))?.estimate).toBeNull();
    expect(storageTrend(daily([300,200,100]))?.estimate).toBe(0);
  });
});

describe('Insights change notifications',()=>{
  it('shows channel activity and the ANON label without a personal unread badge', async ({onTestFinished}) => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const channel = {channelID: 'vent', name: 'Anon Vent', anonymousEnabled: true};
    const response = {
      period_days: 14, storage_bytes: 1250000000, days: Array.from({length: 14}, (_, i) => ({day_ms: i * 86400000})),
      heatmap_ms: Array(168).fill(0), active_members: 4, platforms: {windows: 2, macos_web: 1, linux: 1},
      channels: [{channel_id: 'vent', active_members: 4, participants: 0, messages: 2, reactions: 0, total_ms: 6000}],
    };
    TestBed.configureTestingModule({providers: [
      {provide: ADMIN_HOST, useValue: () => ({insights: {read: async () => response, changes: async function*() {}}})},
      {provide: CommunityManagementContext, useValue: {scope: signal({id: 'scope', session: 'one'}), resyncs: EMPTY}},
      {provide: MessageBoardService, useValue: {
        boardChannels: signal([channel]), selectedChannel: signal(null), ensureChannelCatalog: vi.fn(), unreadCountForChannel: () => 1,
      }},
    ]});
    TestBed.overrideComponent(CommunityInsightsComponent, {
      remove: {imports: [InsightsChartComponent]}, add: {schemas: [NO_ERRORS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(CommunityInsightsComponent);
    await fixture.whenStable();
    const headings = Array.from(fixture.nativeElement.querySelectorAll('h3'), (heading: HTMLHeadingElement) => heading.textContent);
    expect(headings.slice(0, 3)).toEqual(['Total members', 'Net member growth', 'Storage']);
    expect(fixture.nativeElement.querySelector('.storage-chart app-insights-chart')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="storage"]').textContent.trim()).toBe('1.25 GB');
    expect(headings).not.toContain('Participating members');
    expect(fixture.nativeElement.querySelector('[data-testid="active-members"]')).not.toBeNull();
    expect(headings).not.toContain('New-member activation');
    expect(headings).not.toContain('New-member retention');
    expect(headings.slice(headings.indexOf('Activity totals'), headings.indexOf('Channel activity')+1))
      .toEqual(['Activity totals','Storage over time','Operating systems','Channel activity']);
    expect(fixture.nativeElement.querySelector('.insights-grid > .storage-chart + .platform-card:last-child #platform-heading')).not.toBeNull();
    const canvas=fixture.nativeElement.querySelector('app-platform-ring canvas');
    expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(drawRing).toHaveBeenCalledWith(canvas,expect.objectContaining({
      type:'doughnut',data:{datasets:[expect.objectContaining({data:[2,1,1]})]},
    }));
    const legend = fixture.nativeElement.querySelector('.platform-list');
    expect(fixture.nativeElement.querySelector('.platform-breakdown').textContent.trim()).toBe(legend.textContent.trim());
    expect(legend.textContent).toContain('Windows250%');
    expect(legend.textContent).toContain('macOS \u2013 Web125%');
    expect(legend.textContent).toContain('Linux125%');
    const row = fixture.nativeElement.querySelector('tbody tr');
    expect(row.textContent).toContain('Anon Vent');
    expect(row.querySelector('.anonymous-tag')?.textContent).toContain('ANON');
    expect(row.cells[3].textContent).toBe('2');
    expect(row.querySelector('.unread-count')).toBeNull();
  });
  it('catches an update during an outstanding read and releases its subscription on exit',async()=>{
    let wake:()=>void=()=>{},finish:(value:unknown)=>void=()=>{},stopped=false;
    const response={period_days:14,days:Array(14).fill({}),heatmap_ms:Array(168).fill(0),channels:[]};
    const read=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue(response);
    const changes=vi.fn(async function*(_scope:string,{signal:abort}:{signal:AbortSignal}){
      try{while(!abort.aborted){await new Promise<void>(resolve=>{wake=resolve;abort.addEventListener('abort',()=>resolve(),{once:true});});if(!abort.aborted)yield;}}
      finally{stopped=true;}
    });
    TestBed.configureTestingModule({imports:[CommunityInsightsComponent],providers:[
      {provide:ADMIN_HOST,useValue:()=>({insights:{read,changes}})},
      {provide:CommunityManagementContext,useValue:{scope:signal({id:'scope',session:'one'}),resyncs:EMPTY}},
      {provide:MessageBoardService,useValue:{boardChannels:signal([]),ensureChannelCatalog:vi.fn()}},
    ]});
    TestBed.overrideComponent(CommunityInsightsComponent,{set:{template:'',imports:[]}});
    const fixture=TestBed.createComponent(CommunityInsightsComponent);await fixture.whenStable();
    expect(read).toHaveBeenCalledTimes(1);expect(changes).toHaveBeenCalledTimes(1);
    wake();await Promise.resolve();await Promise.resolve();finish(response);
    await vi.waitFor(()=>expect(read).toHaveBeenCalledTimes(2));
    fixture.destroy();await vi.waitFor(()=>expect(stopped).toBe(true));
  });
});
