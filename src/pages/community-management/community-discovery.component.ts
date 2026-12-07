import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ChangeDetectionStrategy,Component,DestroyRef,effect,inject,input,signal,untracked} from '@angular/core';
import {FormControl,FormGroup} from '@angular/forms';
import {CommunityManagementContext} from './community-management-context';
import {CommunityDiscoveryClient,DiscoveryOperation,DiscoverySettings} from '@core/services/community-discovery-client';
import {COMMUNITY_INFRASTRUCTURE_ERRORS} from '@core/services/community-infrastructure-errors';
import {newRequestId} from '@pulchra/standard-library/browser';
@Component({selector:'app-community-discovery',imports:[HlmButtonImports, GoogleIcon],templateUrl:'./community-discovery.component.html',styleUrls:['./management-section.css','./community-discovery.component.css'],changeDetection:ChangeDetectionStrategy.OnPush})
export class CommunityDiscoveryComponent {
  private readonly confirm = injectConfirmation();
  readonly disabled=input(false);
  readonly busy=signal(false);
  readonly pending=signal<Extract<DiscoveryOperation,{kind:'set_discovery_policy'}>|null>(null);
  private readonly context=inject(CommunityManagementContext);private readonly client=inject(CommunityDiscoveryClient);private readonly destroy=inject(DestroyRef);
  protected readonly value=signal<DiscoverySettings|null>(null);protected readonly error=signal('');protected readonly notice=signal('');protected readonly stale=signal(false);
  protected readonly form=new FormGroup({visibility:new FormControl('private',{nonNullable:true})});
  private refreshEpoch = 0;
  private retryDelay=2000;
  private readRetry: ReturnType<typeof setTimeout> | null = null;
  constructor(){
    effect(() => {
      const disabled = this.disabled() || !this.value()?.can_manage || this.busy() || !!this.pending() || this.stale();
      untracked(() => {
        if (this.form.disabled !== disabled) {
          if (disabled) this.form.disable({emitEvent: false});
          else this.form.enable({emitEvent: false});
        }
      });
    });
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.refreshEpoch; this.stale.set(true);
      void this.load();
    });
    this.destroy.onDestroy(() => this.clearReadRetry());
    effect(()=>{this.context.scope();untracked(()=>{++this.refreshEpoch;this.clearReadRetry();this.retryDelay=2000;this.value.set(null);this.busy.set(false);this.pending.set(null);this.error.set('');this.notice.set('');this.stale.set(false);this.form.reset();void this.load();});});}
  hasUnsavedChanges():boolean{return this.form.dirty||!!this.pending();}
  protected setVisibility(visibility:'private'|'public'):void {
    if(this.form.disabled||this.form.controls.visibility.value===visibility)return;
    this.form.controls.visibility.setValue(visibility);
    this.form.markAsDirty();
  }
  canManage():boolean{return !!this.value()?.can_manage;}
  canSave():boolean{return !this.busy() && (!!this.pending() || this.canManage() && !!this.value()?.policy_revision && !this.stale());}
  discard():void {
    if(this.busy()||this.pending())return;
    const current=this.value();
    this.form.reset({visibility:current?.public===null?'unconfigured':current?.public?'public':'private'});
    this.error.set('');this.notice.set('');void this.load();
  }
  private clearReadRetry():void {
    if(this.readRetry!==null)clearTimeout(this.readRetry);
    this.readRetry=null;
  }
  private async load():Promise<void>{
    const scope=this.context.scope();if(!scope||this.destroy.destroyed||this.busy()||this.pending())return;
    this.clearReadRetry();
    const epoch=this.refreshEpoch;
    this.busy.set(true);this.error.set('');const r=await this.client.request(scope.id,{kind:'read_discovery_settings'});
    if(this.destroy.destroyed||scope!==this.context.scope())return;this.busy.set(false);
    if(epoch!==this.refreshEpoch){void this.load();return;}
    if(r.kind==='discovery_settings'){
      this.retryDelay=2000;
      const previous=this.value();
      const visibility=r.value.public===null?'unconfigured':r.value.public?'public':'private';
      this.value.set(r.value);
      if(!this.form.dirty||!r.value.can_manage||this.form.controls.visibility.value===visibility){
        this.form.reset({visibility});
      }else if(previous?.public!==r.value.public||previous?.manual_admission!==r.value.manual_admission){
        this.notice.set('Visibility settings changed. Your unsaved selection is preserved.');
      }
      this.stale.set(false);
    }else{
      this.stale.set(true);
      if(r.kind==='error'&&r.code==='unauthorized'){
        this.value.set(null);this.form.reset();this.error.set(COMMUNITY_INFRASTRUCTURE_ERRORS[r.code]);
      }else{
        this.error.set('Visibility could not be loaded.');
        if(r.kind==='error' && r.code==='unavailable'){
          this.readRetry=setTimeout(()=>{this.readRetry=null;void this.load();},this.retryDelay);
          this.retryDelay=Math.min(this.retryDelay*2,30000);
        }
      }
    }
  }
  async save():Promise<boolean>{
    if(!this.hasUnsavedChanges())return true;
    if(!this.canSave())return false;
    const pending=this.pending();if(pending)return this.write(pending);
    const v=this.value();if(!v?.policy_revision)return false;
    if(!['public','private'].includes(this.form.controls.visibility.value))return false;
    const visible=this.form.controls.visibility.value==='public';
    if(visible&&!v.manual_admission){this.error.set('Enable approval-required invitations before making the community public.');return false;}
    if(!await this.confirm(visible?'List this community in discovery with an approval-required invitation?':'Make this community private and remove it from discovery?', {title: 'Change community visibility?', action: 'Change visibility'}))return false;
    return this.write({kind:'set_discovery_policy',public:visible,operation_id:newRequestId(),expected_policy_revision:v.policy_revision});
  }
  private async write(op:Extract<DiscoveryOperation,{kind:'set_discovery_policy'}>):Promise<boolean>{
    const scope=this.context.scope();if(!scope||this.busy())return false;this.busy.set(true);this.pending.set(op);this.error.set('');
    const r=await this.client.request(scope.id,op);if(this.destroy.destroyed||scope!==this.context.scope())return false;this.busy.set(false);
    if(r.kind==='saved'){this.pending.set(null);this.notice.set('');this.form.markAsPristine();await this.load();return true;}
    else{
      const code=r.kind==='error'?r.code:'unavailable';
      this.error.set(COMMUNITY_INFRASTRUCTURE_ERRORS[code]);
      if(code!=='unavailable'&&code!=='commit_ambiguous')this.pending.set(null);
      if(code==='unauthorized'){this.value.set(null);this.form.reset();}
      else if(code==='conflict'||this.stale()&&!this.pending()){
        if(code==='conflict')this.notice.set('Visibility settings changed. Review your selection before saving again.');
        this.stale.set(true);await this.load();
      }
      return false;
    }
  }
}
