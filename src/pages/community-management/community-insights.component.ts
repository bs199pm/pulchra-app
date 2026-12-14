import {ManagementLoadRetry} from './management-load-retry';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked} from '@angular/core';
import {DecimalPipe, DOCUMENT} from '@angular/common';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {ADMIN_HOST} from '@core/services/community-admin-client';
import {reportError} from '@core/services/report-error';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelName} from '@shared/components/channel-name/channel-name.component';
import {Skeleton} from '@shared/components/skeleton/skeleton';
import {InsightsChartComponent} from './insights-chart.component';
import {CommunityManagementContext} from './community-management-context';

type Insights = Awaited<ReturnType<ReturnType<typeof import('@core/runtime/central-host.mjs').centralHost>['insights']['read']>>;
@Component({
  selector: 'app-community-insights',
  imports: [DecimalPipe, HlmSelectImports, HlmButtonImports, HlmTooltipImports, ChannelName, Skeleton, InsightsChartComponent],
  templateUrl: './community-insights.component.html',
  styleUrls: ['./management-section.css', './community-insights.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityInsightsComponent {
  private readonly loadRetry = new ManagementLoadRetry();
  protected readonly context=inject(CommunityManagementContext);
  private readonly host=inject(ADMIN_HOST);
  private readonly boards=inject(MessageBoardService);
  private readonly destroy=inject(DestroyRef);
  private readonly document=inject(DOCUMENT);
  protected readonly periods=[7,14,30,90];
  protected readonly period=signal(14);
  protected readonly data=signal<Insights|null>(null);
  protected readonly busy=signal(false);
  protected readonly error=signal('');
  protected readonly weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  protected readonly hours=Array.from({length:24},(_,hour)=>hour);
  protected readonly hourLabels=this.hours.map(hour=>`${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`);
  protected readonly periodLabel=(value:number)=>'Last '+value+' days';
  private readonly now=signal(new Date());
  protected readonly currentHeatCell=computed(()=>((this.now().getUTCDay()+6)%7)*24+this.now().getUTCHours());
  private generation=0;
  private refreshPending=false;
  protected readonly summaries=computed(()=>{
    const d=this.data();
    return [
      {title:'Total members',value:d?.total_members,test:'total-members'},
      {title:'Participating members',value:d?.participating_members,test:'participating'},
      {title:'Net member growth',value:d?.net_growth,test:'net-growth'},
    ];
  });
  protected readonly charts=computed(()=>{
    const snapshot=this.data(),rows=snapshot?.days??[];
    const starts=snapshot?.coverage_start_ms;
    return [
      {title:'Daily activity',keys:['active_members','participating_members'] as const,labels:['Active members','Participants']},
      {title:'Member growth',keys:['joins','departures'] as const,labels:['Joins','Departures']},
      {title:'Interactions',keys:['messages','reactions'] as const,labels:['Messages','Reactions']},
    ].map(chart=>({...chart,dates:rows.map(row=>row.day_ms),
      series:chart.keys.map((key,index)=>({label:chart.labels[index],values:rows.map(row=>
        !snapshot?.membership_complete && (key==='joins'||key==='departures') &&
        (starts==null||row.day_ms<starts) ? null : row[key]??null)}))}));
  });
  protected readonly channels=computed(()=>this.data()?.channels.slice(0,5).map(row=>({...row,
    catalogID:this.boards.boardChannels().find(channel=>channel.channelID.replace(/^channel05_/,'')===row.channel_id)?.channelID,
  }))??[]);
  protected readonly heatMaximum=computed(()=>Math.max(1,...(this.data()?.heatmap_ms??[])));
  constructor(){
    effect(()=>{this.context.scope();this.period();untracked(()=>{this.loadRetry.reset();++this.generation;this.refreshPending=false;this.busy.set(false);this.data.set(null);void this.refresh();});});
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(()=>void this.refresh());
    effect(onCleanup=>{
      const scope=this.context.scope();
      if(!scope)return;
      const controller=new AbortController();
      onCleanup(()=>controller.abort());
      void (async()=>{
        for await(const _ of this.host().insights.changes(scope.id,{signal:controller.signal})){
          await this.refresh();
        }
      })().catch(error=>{if(!controller.signal.aborted)reportError(error,'community-insights:watch');});
    });
    const refresh=()=>{this.now.set(new Date());void this.refresh();};
    const clock=setInterval(()=>this.now.set(new Date()),60000);
    this.document.addEventListener('visibilitychange',refresh);
    this.destroy.onDestroy(()=>{++this.generation;clearInterval(clock);this.document.removeEventListener('visibilitychange',refresh);});
  }
  protected async refresh():Promise<void>{
    const scope=this.context.scope(),generation=this.generation,period=this.period();
    if(!scope||this.document.hidden)return;
    if(this.busy()){this.refreshPending=true;return;}
    this.loadRetry.cancel();
    this.refreshPending=false;
    this.busy.set(true);this.error.set('');
    try {
      const data=await this.host().insights.read(scope.id,period);
      if(this.destroy.destroyed||generation!==this.generation)return;
      if(data?.period_days!==period||data.days?.length!==period||data.heatmap_ms?.length!==168)throw new Error('Invalid analytics response');
      this.loadRetry.reset();
      this.data.set(data);
      void this.boards.ensureChannelCatalog();
    }catch(error){
      if(this.destroy.destroyed||generation!==this.generation)return;
      if ((error as {status?:number}).status === 403) {
        this.data.set(null);
        this.error.set('You no longer have permission to view community insights.');
      } else {
        this.error.set('Reconnecting to community insights...');
        this.loadRetry.schedule(() => void this.refresh());
      }
    }finally{if(generation===this.generation){this.busy.set(false);if(this.refreshPending&&!this.destroy.destroyed)void this.refresh();}}
  }
  protected duration(ms:number):string{
    return ms>=3600000?(ms/3600000).toLocaleString(undefined,{maximumFractionDigits:1})+' h':ms>=60000?(ms/60000).toLocaleString(undefined,{maximumFractionDigits:1})+' min':Math.round(ms/1000)+' s';
  }
}
