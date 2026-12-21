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
const platformLabels = [
  ['windows','Windows','#3986f6'], ['windows_web','Windows \u2013 Web','#74c5ff'],
  ['macos','macOS','#a477ea'], ['macos_web','macOS \u2013 Web','#d7a4ff'],
  ['linux','Linux','#e78c33'], ['linux_web','Linux \u2013 Web','#fbcc54'],
  ['android_web','Android \u2013 Web','#51be78'], ['ios_web','iOS \u2013 Web','#eb72ae'],
  ['chromeos_web','ChromeOS \u2013 Web','#2ac7c1'], ['other','Other','#bc956e'],
  ['other_web','Other \u2013 Web','#d1af92'], ['multiple','Multiple platforms','#ed6464'],
  ['unknown','Unknown','#9297a3'],
] as const;

const DAY_MS=86_400_000;
const storageUnits=['B','KB','MB','GB','TB','PB'];
function storageUnit(bytes:number) {
  return bytes>0 ? Math.min(storageUnits.length-1,Math.floor(Math.log10(bytes)/3)) : 0;
}

export function storageTrend(
  days:readonly {day_ms:number;storage_bytes?:number|null;storage_payload_bytes?:number|null}[],
  current?:number|null, projection?:readonly number[]|null,
) {
  const dates=days.map(day=>day.day_ms);
  const values=days.map(day=>day.storage_bytes??null);
  if (values.length && current!=null) values[values.length-1]=current;
  const payload=days.at(-1)?.storage_payload_bytes;
  const adjusted=projection?.length===7 && payload!=null;
  // Fit only the remaining storage. The server has already modeled arrivals
  // and expirations, so including those bytes in the slope counts them twice.
  const points=values.flatMap((bytes,index)=>{
    const part=adjusted ? days[index].storage_payload_bytes : 0;
    return bytes==null || part==null ? [] : [{index,bytes:bytes-part}];
  });
  if (!values.some(value=>value!=null)) return null;
  const series=[{label:'Storage',values}];
  const today=values.at(-1);
  let estimate:number|null=null;
  if (today!=null && values.filter(value=>value!=null).length>=3) {
    const base=today-(adjusted ? payload : 0);
    // Fit the daily change against calendar positions, preserving gaps.
    // Anchor projections to today's reading so the lines meet.
    const mean=points.reduce((sum,p)=>sum+p.index,0)/points.length;
    const slope=points.length<3 ? 0 : points.reduce((sum,p)=>sum+(p.index-mean)*(p.bytes-base),0)
      /points.reduce((sum,p)=>sum+(p.index-mean)**2,0);
    const forecast=values.map((_,i)=>i===values.length-1 ? today : null);
    for (let ahead=1;ahead<=7;ahead++) {
      estimate=Math.max(0,Math.round(base+slope*ahead))+(adjusted ? projection[ahead-1] : 0);
      dates.push(dates[dates.length-1]+DAY_MS);
      values.push(null);
      forecast.push(estimate);
    }
    series.push({label:'Forecast',values:forecast});
  }
  return {dates,series,estimate,adjusted};
}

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
    const d=this.data() as (Insights & {storage_bytes?:number|null}) | null;
    const bytes=d?.storage_bytes;
    const index=storageUnit(bytes??0);
    return [
      {title:'Total members',value:d?.total_members,test:'total-members'},
      {title:'Net member growth',value:d?.net_growth,test:'net-growth'},
      {title:'Storage',value:bytes==null ? null : bytes/1000**index,test:'storage',unit:storageUnits[index]},
    ];
  });
  protected readonly storage=computed(()=>{
    const data=this.data() as (Insights & {storage_bytes?:number|null;storage_payload_forecast?:number[]|null}) | null;
    return data ? storageTrend(data.days,data.storage_bytes,data.storage_payload_forecast) : null;
  });
  protected readonly formatStorage=(bytes:number)=>{
    const index=storageUnit(bytes);
    return (bytes/1000**index).toLocaleString(undefined,{maximumFractionDigits:2})+' '+storageUnits[index];
  };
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
  protected readonly platforms=computed(()=>{
    const data=this.data() as (Insights & {platforms?:Record<string,number>}) | null;
    if (!data?.platforms || !data.active_members) return null;
    const counts=data.platforms;
    const total=data.active_members;
    const slices=platformLabels.map(([key,label,color])=>({label,color,count:counts[key]??0}))
      .filter(row=>row.count>0).sort((a,b)=>b.count-a.count);
    let cumulative=0;
    const stops=slices.map(({color,count})=>{
      const start=cumulative;
      cumulative+=count;
      return `${color} ${100*start/total}% ${100*cumulative/total}%`;
    });
    if (cumulative!==total) return null;
    return {slices,total,gradient:`conic-gradient(${stops.join(',')})`};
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
