import {NO_ERRORS_SCHEMA, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY} from 'rxjs';
import {describe,it,expect,vi} from 'vitest';
import {ADMIN_HOST} from '@core/services/community-admin-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityManagementContext} from './community-management-context';
import {CommunityInsightsComponent} from './community-insights.component';
import {InsightsChartComponent} from './insights-chart.component';

describe('Insights change notifications',()=>{
  it('shows channel activity and the ANON label without a personal unread badge', async ({onTestFinished}) => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const channel = {channelID: 'vent', name: 'Anon Vent', anonymousEnabled: true};
    const response = {
      period_days: 14, days: Array.from({length: 14}, (_, i) => ({day_ms: i * 86400000})),
      heatmap_ms: Array(168).fill(0), activation: {}, retention: {},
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
