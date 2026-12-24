import {afterRenderEffect, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, signal, viewChild} from '@angular/core';
import {ArcElement, DoughnutController, Chart, ChartData, CategoryScale, LinearScale, LineController, LineElement, PointElement, Tooltip} from 'chart.js';

Chart.register(ArcElement, DoughnutController, CategoryScale, LinearScale, LineController, LineElement, PointElement, Tooltip);

@Component({
  selector: 'app-platform-ring',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<canvas #canvas aria-hidden="true"></canvas>',
  styles: ':host { display:block; position:relative; width:100%; aspect-ratio:1; }',
})
export class PlatformRingComponent {
  readonly slices=input.required<readonly {count:number;color:string}[]>();
  private readonly canvas=viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    afterRenderEffect(onCleanup=>{
      const slices=this.slices();
      const segmented=slices.length>1;
      const counts=slices.map(slice=>slice.count);
      // Keep at least half of the smallest slice visible at the inner rim.
      const smallest=Math.min(...counts)/counts.reduce((sum,count)=>sum+count,0);
      const spacing=segmented ? Math.min(4,smallest*Math.PI*48) : 0;
      const chart=new Chart(this.canvas().nativeElement,{
        type:'doughnut',
        data:{datasets:[{
          data:counts,
          backgroundColor:slices.map(slice=>slice.color),
          borderWidth:0, spacing, borderRadius:segmented ? 7 : 0,
        }]},
        options:{cutout:'50%',animation:false,events:[],plugins:{legend:{display:false},tooltip:{enabled:false}}},
      });
      onCleanup(()=>chart.destroy());
    });
  }
}

export interface InsightsSeries {label:string; values:(number|null)[]}

@Component({
  selector: 'app-insights-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="legend" role="group" [attr.aria-label]="title() + ' series'">
      @for (item of series(); track item.label; let i=$index) {
        <button type="button" [class.secondary]="i===1" [attr.aria-pressed]="!hidden().has(item.label)"
          (mouseenter)="highlight(item.label)" (mouseleave)="highlight(null)"
          (focus)="highlight(item.label)" (blur)="highlight(null)" (click)="toggle(item.label)">
          <i aria-hidden="true"></i>{{item.label}}
        </button>
      }
    </div>
    <div class="plot"><canvas #canvas role="img" [attr.aria-label]="title()+' over '+dates().length+' intervals of '+intervalMinutes()+' minutes.'"></canvas></div>
  `,
  styleUrl: './insights-chart.component.css',
})
export class InsightsChartComponent {
  readonly title=input.required<string>();
  readonly intervalMinutes=input(1440);
  readonly dates=input.required<number[]>();
  readonly series=input.required<InsightsSeries[]>();
  readonly formatValue=input<(value:number)=>string>(value=>value.toLocaleString());
  private readonly canvas=viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  protected tooltipTime(at:number):string {
    if(this.intervalMinutes()>=1440) return new Date(at).toLocaleDateString(undefined,{dateStyle:'full',timeZone:'UTC'});
    const start=new Date(at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
    const end=new Date(at+this.intervalMinutes()*60000).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
    return `${start} ? ${end} UTC`;
  }

  protected readonly hidden = signal<ReadonlySet<string>>(new Set());
  private highlighted: string | null = null;
  private chart?: Chart<'line',(number|null)[],string>;

  protected highlight(label: string | null): void {
    if (label === this.highlighted) return;
    this.highlighted = label;
    this.chart?.draw();
  }

  protected toggle(label: string): void {
    const hidden = new Set(this.hidden());
    if (hidden.has(label)) hidden.delete(label);
    else hidden.add(label);
    this.hidden.set(hidden);
  }

  constructor() {
    let observer:MutationObserver|undefined;
    inject(DestroyRef).onDestroy(()=>{observer?.disconnect();this.chart?.destroy();});
    afterRenderEffect(()=>{
      const canvas=this.canvas().nativeElement, dates=this.dates(), series=this.series();
      const style=getComputedStyle(canvas);
      const color=(name:string)=>style.getPropertyValue(name).trim();
      this.formatValue();
      const intraday=this.intervalMinutes()<1440;
      const data:ChartData<'line',(number|null)[],string>={
        labels:dates.map(date=>new Date(date).toLocaleString(undefined,{month:'short',day:'numeric',...(intraday?{hour:'2-digit',minute:'2-digit'} as const:{}),timeZone:'UTC'})),
        datasets:series.map((item,index)=>({label:item.label,data:item.values,hidden:this.hidden().has(item.label),
          borderColor:color(index===0?'--primary':'--info'),backgroundColor:color(index===0?'--primary':'--info'),
          borderWidth:2,pointRadius:dates.length>30 ? item.values.map((_,i)=>item.values[i-1]==null && item.values[i+1]==null ? 3 : 0) : 3,pointHoverRadius:5,pointHitRadius:12,
          borderDash:index===1?[5,3]:[],tension:0.2,cubicInterpolationMode:'monotone',spanGaps:false})),
      };
      if(this.chart){
        this.chart.data=data;
        this.chart.update('none');
        return;
      }
      const chart=this.chart=new Chart<'line',(number|null)[],string>(canvas, {
        type:'line',data,
        plugins:[{
          id:'legend-emphasis',
          beforeDatasetDraw: (chart, {index}) => {
            chart.ctx.save();
            const label = this.highlighted;
            if (label && !this.hidden().has(label) && chart.data.datasets[index].label !== label) {
              chart.ctx.globalAlpha *= .2;
            }
          },
          afterDatasetDraw: chart => chart.ctx.restore(),
        }],
        options:{responsive:true,maintainAspectRatio:false,animation:false,
          interaction:{mode:'index',intersect:false},
          scales:{
            x:{grid:{display:false},border:{display:false},ticks:{color:color('--muted-foreground'),maxRotation:0,maxTicksLimit:6}},
            y:{beginAtZero:true,suggestedMax:1,border:{display:false},
              grid:{color:color('--border')},ticks:{color:color('--muted-foreground'),precision:0,maxTicksLimit:5,callback:value=>this.formatValue()(Number(value))}},
          },
          plugins:{tooltip:{backgroundColor:color('--popover'),titleColor:color('--popover-foreground'),
            bodyColor:color('--popover-foreground'),borderColor:color('--border'),borderWidth:1,padding:12,
            cornerRadius:8,displayColors:true,
            callbacks:{label:item=>`${item.dataset.label}: ${this.formatValue()(item.parsed.y??0)}`,title:items=>this.tooltipTime(this.dates()[items[0].dataIndex])}}},
        },
      });
      observer=new MutationObserver(()=>{
        const colors=getComputedStyle(canvas);
        const value=(name:string)=>colors.getPropertyValue(name).trim();
        chart.data.datasets.forEach((dataset,index)=>{
          dataset.borderColor=value(index===0?'--primary':'--info');
          dataset.backgroundColor=dataset.borderColor;
        });
        for (const axis of ['x','y'] as const) chart.options.scales![axis]!.ticks!.color=value('--muted-foreground');
        chart.options.scales!['y']!.grid!.color=value('--border');
        Object.assign(chart.options.plugins!.tooltip!,{backgroundColor:value('--popover'),titleColor:value('--popover-foreground'),bodyColor:value('--popover-foreground'),borderColor:value('--border')});
        chart.update('none');
      });
      for(let parent=canvas.parentElement;parent;parent=parent.parentElement) observer.observe(parent,{attributes:true,attributeFilter:['class','style','data-theme']});

    });
  }
}
