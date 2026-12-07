import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';
import {DOCUMENT} from '@angular/common';
import {ChangeDetectionStrategy,Component,DestroyRef,computed,effect,inject,input,signal,untracked} from '@angular/core';
import {NgIcon,provideIcons} from '@ng-icons/core';
import {lucideChevronRight,lucideInfo} from '@ng-icons/lucide';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {ChannelUsageDay,ChannelUsageService} from '@core/services/channel-usage.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {InsightsChartComponent} from '../../../../pages/community-management/insights-chart.component';
const duration=(ms:number)=>ms>=3600000?`${(ms/3600000).toLocaleString(undefined,{maximumFractionDigits:1})} h`:ms>=60000?`${(ms/60000).toLocaleString(undefined,{maximumFractionDigits:1})} min`:`${Math.round(ms/1000)} s`;
@Component({selector:'app-channel-usage',imports:[NgIcon,HlmTooltipImports,InsightsChartComponent],providers:[provideIcons({lucideChevronRight,lucideInfo})],changeDetection:ChangeDetectionStrategy.OnPush,
 templateUrl:'./channel-usage.component.html',styleUrl:'./channel-usage.component.css'})
export class ChannelUsageComponent {
 readonly expanded=signal(true);
 readonly channelID=input.required<string>();readonly active=input(true);
 private readonly client=inject(ChannelUsageService);private readonly prototype=inject(PrototypeCoordinator);
 private readonly document=inject(DOCUMENT);private readonly destroy=inject(DestroyRef);
 private readonly scope=computed(()=>({community:this.prototype.activeCommunity()?.community_id,identity:this.prototype.profile()?.identity_id,channel:this.channelID()}),{equal:(a,b)=>a.community===b.community&&a.identity===b.identity&&a.channel===b.channel});
 readonly data=signal<ChannelUsageDay[]|null>(null);readonly denied=signal(false);
 private generation=0;private busy=false;private refreshRequested=false;
 private readonly count=(value:number)=>value.toLocaleString();
 readonly charts=computed(()=>{
   const rows=this.data()??Array.from({length:14},(_,index)=>({day_ms:(Math.floor(Date.now()/86400000)-13+index)*86400000,unique_views:null,total_ms:null,messages:null,reactions:null}));
   const configs=[
    {name:'Unique views per day',time:false,series:[{name:'Viewers',values:rows.map(r=>r.unique_views)}]},
    {name:'Average time per viewer',time:true,series:[{name:'Average',values:rows.map(r=>r.total_ms===null||r.unique_views===null?null:r.unique_views? r.total_ms/r.unique_views:0)}]},
    {name:'Total time per day',time:true,series:[{name:'Total',values:rows.map(r=>r.total_ms)}]},
    {name:'Interactions per day',time:false,series:[{name:'Messages',values:rows.map(r=>r.messages)},{name:'Reactions',values:rows.map(r=>r.reactions)}]},
   ];
   return configs.map(config=>({...config,dates:rows.map(row=>row.day_ms),format:config.time?duration:this.count,
     series:config.series.map(series=>({label:series.name,values:series.values}))}));
 });
 constructor(){
  effect(()=>{this.scope();untracked(()=>{++this.generation;this.busy=false;this.refreshRequested=false;this.data.set(null);this.denied.set(false);void this.refresh();});});
  effect(()=>{if(this.active())untracked(()=>void this.refresh());});
  inject(NATIVE_CATALOG_CHANGES).pipe(takeUntilDestroyed()).subscribe(scopes=>{
    const scope=this.scope(),channel=scope.channel.replace(/^channel05_/,'');
    if(scopes!==null&&!scopes.includes(channel)&&!scopes.includes(scope.community??''))return;
    this.refreshRequested=true;void this.refresh();
  });
  const refresh=()=>void this.refresh();
  this.document.addEventListener('visibilitychange',refresh);
  this.destroy.onDestroy(()=>{this.document.removeEventListener('visibilitychange',refresh);});
 }
 private async refresh():Promise<void>{
  const scope=this.scope(),generation=this.generation;
  if(!scope.community||!this.active()||this.busy||this.destroy.destroyed||this.document.hidden)return;
  this.busy=true;this.refreshRequested=false;
  try {const value=await this.client.read(scope.channel);if(this.destroy.destroyed||generation!==this.generation)return;
    if(value==='unauthorized'){this.denied.set(true);this.data.set(null);}else if(value){this.denied.set(false);this.data.set(value);}
  }finally{if(generation===this.generation){this.busy=false;if(this.refreshRequested&&!this.destroy.destroyed)void this.refresh();}}
 }
}
