import {DOCUMENT} from '@angular/common';
import {computed, DestroyRef, effect, inject, Injectable, PendingTasks, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {CommunityJoinRequestsClient, type PendingCommunityJoin, type JoinDecision} from '@core/services/community-join-requests-client';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {RealtimeService} from '@core/services/realtime.service';
import {CommunityManagementContext} from './community-management-context';

@Injectable()
export class PendingJoinRequests {
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityJoinRequestsClient);
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private readonly tasks = inject(PendingTasks);
  readonly rows = signal<readonly PendingCommunityJoin[]>([]);
  readonly loaded = signal(false);
  readonly busy = signal(false);
  readonly loadError = signal('');
  private readonly nativeCanReview=signal(false);
  private readonly access=computed(()=>{
    const v=this.context.capabilities();
    return v?.kind==='error'&&v.code==='activation_required' || v?.kind==='capabilities'&&(BigInt(v.effective_permissions)&((1n<<16n)|(1n<<17n)))!==0n;
  });
  readonly canReview=computed(()=>{
    const v=this.context.capabilities();
    return this.nativeCanReview()&&(v?.kind==='error'&&v.code==='activation_required'||v?.kind==='capabilities'&&(BigInt(v.effective_permissions)&(1n<<17n))!==0n);
  });
  private epoch=0;
  private reading=false;
  private readAgain=false;
  constructor(){
    effect(onCleanup=>{
      const deadlines=this.rows().map(row=>row.expires_at_unix_ms).filter((at):at is number=>at!==null&&at>Date.now());
      if(!deadlines.length)return;
      const timer=setTimeout(()=>this.rows.update(rows=>rows.filter(row=>(row.expires_at_unix_ms===null||row.expires_at_unix_ms>Date.now()))),Math.min(2147483647,Math.max(0,Math.min(...deadlines)-Date.now())));
      onCleanup(()=>clearTimeout(timer));
    });
    effect(() => {
      this.context.scope();
      this.access();
      untracked(() => {
        ++this.epoch;
        this.rows.set([]);
        this.loaded.set(false);
        this.nativeCanReview.set(false);
        this.loadError.set('');
        this.busy.set(false);
        void this.load();
      });
    });
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(()=>{++this.epoch;void this.load();});
    const update=()=>{if(this.document.visibilityState!=='hidden')void this.load();};
    inject(RealtimeService).onEvent('profile.notifications.changed').pipe(takeUntilDestroyed()).subscribe(update);
    const changes=inject(MESSAGE_BOARD_NATIVE_CHANGES).subscribe(update);
    this.document.addEventListener('visibilitychange',update);
    this.destroy.onDestroy(()=>{++this.epoch;changes.unsubscribe();this.document.removeEventListener('visibilitychange',update);});
  }
  available(request:JoinDecision):boolean {
    return this.rows().some(r=>r.request_id===request.request_id&&r.host_device===request.host_device&&
      r.identity_id===request.identity_id&&r.device_id===request.device_id&&r.decision===null&&(r.expires_at_unix_ms===null||r.expires_at_unix_ms>Date.now()));
  }
  private async load():Promise<void>{
    const scope=this.context.scope();
    if(!scope||!this.access()||this.destroy.destroyed||this.document.visibilityState==='hidden')return;
    if(this.busy()||this.reading){this.readAgain=true;return;}
    this.reading=true;const epoch=this.epoch;const done=this.tasks.add();
    try{
      const result=await this.client.list(scope.id);
      if(this.destroy.destroyed||scope!==this.context.scope()||epoch!==this.epoch){this.readAgain=true;return;}
      this.loaded.set(true);
      if(!result){this.rows.set([]);this.nativeCanReview.set(false);this.loadError.set('Pending requests could not be loaded. Retrying automatically.');return;}
      this.rows.set(result.rows.filter(r=>r.decision===null&&(r.expires_at_unix_ms===null||r.expires_at_unix_ms>Date.now())));this.nativeCanReview.set(result.can_review);this.loadError.set('');
    }finally{this.reading=false;if(this.readAgain&&!this.destroy.destroyed){this.readAgain=false;void this.load();}done();}
  }
  async decide(scope: NonNullable<ReturnType<CommunityManagementContext['scope']>>, request: JoinDecision): Promise<boolean> {
    ++this.epoch;
    this.busy.set(true);
    try {
      const queued = await this.client.review(scope.id, request);
      if (queued && !this.destroy.destroyed && scope === this.context.scope()) {
        this.rows.update(rows => rows.filter(row => row.request_id !== request.request_id || row.host_device !== request.host_device));
      }
      return queued;
    } finally {
      if (!this.destroy.destroyed && scope === this.context.scope()) {
        this.busy.set(false);
        void this.load();
      }
    }
  }
}
