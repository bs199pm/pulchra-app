import {nameFontStyles} from '@core/utils/name-fonts';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {AppNotificationService} from '@core/services/app-notification.service';
import {PendingJoinRequests} from './pending-join-requests';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {ChangeDetectionStrategy,Component,computed,DestroyRef,effect,inject,LOCALE_ID,output,PendingTasks,signal,TemplateRef,untracked,viewChild} from '@angular/core';
import {DatePipe,formatDate} from '@angular/common';
import {takeUntilDestroyed,toSignal} from '@angular/core/rxjs-interop';
import {FormControl,FormGroup,ReactiveFormsModule} from '@angular/forms';
import {HlmPagination,HlmPaginationContent,HlmPaginationItem,HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {NgIcon,provideIcons} from '@ng-icons/core';
import {lucideChevronLeft,lucideChevronRight,lucideArrowUp,lucideArrowDown,lucideArrowUpDown, lucideSearch} from '@ng-icons/lucide';
import {CellContext,ColumnDef,createSortedRowModel,FlexRender,injectTable,rowSortingFeature,SortingState,sortFn_basic,sortFn_text,tableFeatures} from '@tanstack/angular-table';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {PendingCommunityJoin,JoinDecision} from '@core/services/community-join-requests-client';
import {toUUID} from '@core/utils/uuid.utils';
import {defaultAvatarColor} from '@core/utils/profile-color';
import {UserDisplay, type UserDisplayPreview} from '@shared/components/user-display/user-display.component';
import type {BoardUser} from '@core/interfaces/message-board';
import {COMMUNITY_PERMISSIONS} from '@core/interfaces/community-admin-api';
import {CommunityManagementContext} from './community-management-context';
const joinTableFeatures=tableFeatures({rowSortingFeature,sortedRowModel:createSortedRowModel()});
type JoinCell=TemplateRef<{$implicit:CellContext<typeof joinTableFeatures,PendingCommunityJoin,unknown>}>;

@Component({host: {class:'table-page', '[class.collapsed]':'collapsed()'}, selector:'app-community-current-join',imports:[HlmInputGroupImports, NotificationSeenDirective,NgIcon,ReactiveFormsModule,HlmPagination,HlmPaginationContent,HlmPaginationItem,HlmPaginationLink,HlmTableImports,FlexRender,DatePipe,UserDisplay,HlmAlertDialogImports,HlmButtonImports],
  providers:[provideIcons({lucideSearch, lucideChevronLeft,lucideChevronRight,lucideArrowUp,lucideArrowDown,lucideArrowUpDown})],
  templateUrl:'./community-current-join.component.html',styleUrls:['./management-section.css','./community-current-join.component.css','../../shared/styles/collapsible-tables.css'],
  changeDetection:ChangeDetectionStrategy.OnPush})
export class CommunityCurrentJoinComponent {
  protected readonly collapsed=signal(false);
  protected readonly context=inject(CommunityManagementContext);
  private readonly pending=inject(PendingJoinRequests);
  private readonly appNotifications=inject(AppNotificationService);
  private readonly destroy=inject(DestroyRef);
  private readonly locale=inject(LOCALE_ID);
  private readonly tasks=inject(PendingTasks);
  readonly completed=output<void>();
  protected readonly busy=this.pending.busy;
  protected readonly loaded=this.pending.loaded;
  protected readonly rows=this.pending.rows;
  protected readonly filters=new FormGroup({search:new FormControl('',{nonNullable:true})});
  private readonly filterValue=toSignal(this.filters.valueChanges,{initialValue:this.filters.getRawValue()});
  protected readonly filtered=computed(()=>{
    const filter=this.filterValue(),tokens=(filter.search ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    return this.rows().filter(row=>{
      const text=[row.profile?.display_name,row.username,row.identity_id,row.request_id,'Pending',row.expires_at_unix_ms===null?'':formatDate(row.expires_at_unix_ms,'medium',this.locale)].join(' ').toLowerCase();
      return tokens.every(token=>text.includes(token));
    });
  });
  protected readonly page=signal(0);
  protected readonly pages=computed(()=>Math.max(1,Math.ceil(this.filtered().length/25)));
  protected readonly currentPage=computed(()=>Math.min(this.page(),this.pages()-1));
  private readonly userCell=viewChild<JoinCell>('userCell');
  private readonly expiresCell=viewChild<JoinCell>('expiresCell');
  private readonly statusCell=viewChild<JoinCell>('statusCell');
  private readonly actionsCell=viewChild<JoinCell>('actionsCell');
  private readonly columns:ColumnDef<typeof joinTableFeatures,PendingCommunityJoin>[]=[
    {id:'user',header:'User',accessorFn:row=>row.profile?.display_name ?? row.username,sortFn:sortFn_text,cell:()=>this.userCell()},
    {id:'expires',header:'Expires',accessorKey:'expires_at_unix_ms',sortFn:sortFn_basic,cell:()=>this.expiresCell()},
    {id:'status',header:'Status',enableSorting:false,cell:()=>this.statusCell()},
    {id:'actions',header:'Actions',enableSorting:false,cell:()=>this.actionsCell()},
  ];
  protected readonly sorting=signal<SortingState>([]);
  protected readonly table=injectTable(()=>({features:joinTableFeatures,columns:this.columns,data:this.filtered(),getRowId:(row:PendingCommunityJoin)=>row.host_device+':'+row.request_id,
    enableMultiSort:false,enableSortingRemoval:false,sortDescFirst:false,state:{sorting:this.sorting()},
    onSortingChange:update=>{this.sorting.update(current=>typeof update==='function'?update(current):update);this.page.set(0);},
  }));
  protected readonly visible=computed(()=>this.table.getRowModel().rows.slice(this.currentPage()*25,(this.currentPage()+1)*25));
  protected readonly canReview=this.pending.canReview;
  protected readonly users=computed(()=>new Map(this.rows().map(r=>[r.host_device + ':' + r.request_id,{
    userID:r.identity_id,username:'',displayName:r.profile?.display_name ?? r.username,status:'unknown',
    preview:{
      userID:r.profile?.userID ?? (/^pid_[a-z2-7]{51}[aq]$/.test(r.identity_id) ? toUUID(r.identity_id) : undefined),
      displayName:r.profile?.display_name ?? r.username,
      displayNameStyle:r.profile?.display_name_style ?? undefined,isBot:!!r.bot_channel,
      profilePicture:r.profile?.profilePicture ?? {backgroundColor:defaultAvatarColor(r.identity_id)},
    },
  } satisfies BoardUser & {preview:UserDisplayPreview|null}])));
  protected readonly loadError=this.pending.loadError;
  protected readonly selection=signal<{request:JoinDecision;name:string;font:ReturnType<typeof nameFontStyles>;bot:boolean;role:PendingCommunityJoin['bot_role'];scope:NonNullable<ReturnType<CommunityManagementContext['scope']>>}|null>(null);
  protected readonly requestedPermissions=computed(()=>COMMUNITY_PERMISSIONS.filter(p=>(BigInt(this.selection()?.role?.permissions ?? '0')&p.bit)!==0n));
  constructor(){
    this.filters.valueChanges.pipe(takeUntilDestroyed()).subscribe(()=>this.page.set(0));
    effect(()=>{
      this.context.scope();
      untracked(()=>{this.filters.reset();this.page.set(0);this.sorting.set([]);this.selection.set(null);});
    });
    effect(()=>{
      const selected=this.selection();
      if(selected&&(!this.canReview()||selected.scope!==this.context.scope()||!this.pending.available(selected.request)))this.selection.set(null);
    });
  }
  protected choose(row:PendingCommunityJoin,approve:boolean):void{
    const scope=this.context.scope();
    if(!scope||!this.canReview()||this.busy())return;
    const request={host_device:row.host_device,request_id:row.request_id,identity_id:row.identity_id,device_id:row.device_id,approve,...(approve&&row.bot_role?{botPermissions:Number(row.bot_role.permissions)}:{})};
    if(this.pending.available(request))this.selection.set({scope,name:row.profile?.display_name ?? row.username,font:nameFontStyles(row.profile?.display_name_style?.font),bot:!!row.bot_channel,role:row.bot_role,request});
  }
  protected async confirm():Promise<void>{
    const selected=this.selection();
    if(!selected||!this.canReview()||selected.scope!==this.context.scope()||this.busy()||!this.pending.available(selected.request))return;
    this.selection.set(null);
    const done=this.tasks.add();
    try{
      const queued=await this.pending.decide(selected.scope,selected.request);
      if(this.destroy.destroyed||selected.scope!==this.context.scope())return;
      if(queued){
        this.appNotifications.sendAppNotification({level:'success',message:selected.request.approve?'Join request approved.':'Rejection recorded.'});
        this.completed.emit();
      }else this.appNotifications.sendAppNotification({level:'error',message:'The decision could not be confirmed. The list will update automatically.'});
    }finally{
      done();
    }
  }
}
