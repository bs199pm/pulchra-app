import {reportError} from '@core/services/report-error';
import {MESSAGE_BOARD_NATIVE_CHANGES} from './message-board-native-changes';
import {DestroyRef, Injectable, InjectionToken, computed, inject, signal} from '@angular/core';
import {accountTransition} from './standard-library-bridge';
import {centralHost} from '@core/runtime/central-host.mjs';
import {CentralHostError,newRequestId} from '@pulchra/standard-library';

export const CHANNEL_POSTING_HOST = new InjectionToken<() => Pick<ReturnType<typeof centralHost>, 'channel'|'message'>>('CHANNEL_POSTING_HOST', {providedIn:'root',factory:()=>centralHost});
export interface AnonymousPost {
  id: string; text: string | null; reply_to: string | null; revision: string;
  own: boolean; pending: boolean; attachments?:string[]; sent_at_ms?: number | null;
}
interface AnonymousState {
  enabled: boolean; keys_ready: boolean; can_post: boolean;
  posts: AnonymousPost[];
}

/** Channel mode comes from the host's verified ordered policy, never peer readiness. */
@Injectable({providedIn: 'root'})
export class AnonymousBoardService {
  private readonly host = inject(CHANNEL_POSTING_HOST);
  private readonly destroy = inject(DestroyRef);
  private generation = 0;
  private pendingAccount = accountTransition;
  private channelID = '';
  private history: {scope:string;posts:AnonymousPost[]} | null = null;
  private pendingEdit: {scopeId:string;operationId:string;objectRevision:number;requestId:string;text:string|null;account:number} | null = null;
  private refreshing = false;
  private refreshAgain = false;
  private controller: AbortController | null = null;
  private readonly pendingEnable = new Map<string, {requestId:string;scopeId:string;revision:number}>();
  readonly state = signal<AnonymousState | null>(null);
  readonly unavailable = signal(false);
  readonly enabled = computed(() => this.state()?.enabled === true);
  readonly status = computed(() => this.unavailable() ? 'Channel posting status is unavailable. Reconnect to continue.'
    : !this.state() ? 'Checking channel posting status.'
    : this.enabled() ? (this.state()?.keys_ready ? 'Anonymous posting is enabled.' : 'Loading anonymous messages.') : 'Anonymous posting is not enabled.');

  constructor() {
    const changes=inject(MESSAGE_BOARD_NATIVE_CHANGES).subscribe(()=>void this.refresh());
    this.destroy.onDestroy(() => { changes.unsubscribe(); this.generation++; this.controller?.abort(); });
  }
  select(channelID: string): void {
    if (this.channelID === channelID) return;
    this.generation++; this.channelID = channelID; this.controller?.abort();
    this.history=null;this.pendingEdit=null;this.state.set(null); this.unavailable.set(false);
    void this.refresh();
  }
  async refresh(): Promise<void> {
    if (!this.channelID || this.destroy.destroyed) return;
    if (this.refreshing) {this.refreshAgain=true;return;}
    this.refreshAgain=false;
    const generation=this.generation, account=accountTransition, scope=this.channelID;
    const controller=new AbortController(); this.controller=controller; this.refreshing=true;
    try {
      const mode=await this.host().channel.postingMode(scope,{signal:controller.signal});
      if(generation!==this.generation || account!==accountTransition || this.destroy.destroyed)return;
      if(mode.scopeId!==scope)throw new Error('Channel posting response has the wrong scope.');
      const history=this.history?.scope===scope?this.history.posts:null;
      this.state.set({enabled:mode.anonymousOnly,keys_ready:history!==null,can_post:mode.canPost,posts:history??[]});
      this.unavailable.set(false);
    } catch(error) {
      if(generation===this.generation && account===accountTransition && !this.destroy.destroyed && !controller.signal.aborted) {
        this.unavailable.set(true); reportError(error,'anonymous-board.service.ts:refresh');
      }
    } finally {
      this.refreshing=false;
      if(generation!==this.generation || this.refreshAgain)void this.refresh();
    }
  }
  async enable(): Promise<void> {await this.enableForChannel(this.channelID);await this.refresh();}
  async enableForChannel(channelID:string): Promise<void> {
    const account=accountTransition;
    if(this.pendingAccount!==account){this.pendingEnable.clear();this.pendingAccount=account;}
    let input=this.pendingEnable.get(channelID);
    if(!input){
      const mode=await this.host().channel.postingMode(channelID);
      if(account!==accountTransition)throw new Error('Account changed.');
      if(mode.anonymousOnly)return;
      if(!mode.canEnable)throw new Error('You cannot change this channel posting mode.');
      const revision=Number(mode.scopeRevision);
      if(!Number.isSafeInteger(revision)||revision<1)throw new Error('Channel revision is unavailable.');
      input={requestId:newRequestId(),scopeId:channelID,revision};
      this.pendingEnable.set(channelID,input);
    }
    await this.host().channel.enableAnonymous(input);
    if(account!==accountTransition)throw new Error('Account changed.');
    this.pendingEnable.delete(channelID);
  }
  /** Reuse the board's verified message read and subscription; no second scheduler. */
  acceptMessages(scope:string,rows:ReadonlyArray<{operationId:string;text:string;anonymous:boolean;anonymousOwned:boolean;objectRevision:string;replyTo?:string|null;attachments?:string[]}>,prepend=false):void {
    if(scope!==this.channelID)return;
    const posts:AnonymousPost[]=rows.filter(row=>row.anonymous).map(row=>({id:row.operationId,text:row.text,reply_to:row.replyTo??null,revision:row.objectRevision,own:row.anonymousOwned,pending:false,attachments:[...(row.attachments??[])]}));
    if(prepend&&this.history?.scope===scope){const ids=new Set(posts.map(post=>post.id));posts.push(...this.history.posts.filter(post=>!ids.has(post.id)));}
    this.history={scope,posts};this.state.update(state=>state?{...state,keys_ready:true,posts}:state);
  }
  invalidateMessages(scope:string):void {
    if(scope!==this.channelID)return;this.history=null;this.state.update(state=>state?{...state,keys_ready:false,posts:[]}:state);
  }
  async create(text:string,reply:string|null,operation:string):Promise<void> {
    const scope=this.channelID,account=accountTransition;
    if(!this.state()?.can_post||!this.state()?.keys_ready||this.unavailable())throw new Error('Anonymous posting is unavailable.');
    try {await this.host().message.anonymous({requestId:operation,scopeId:scope,text,replyTo:reply});}
    catch(error){if(scope===this.channelID&&account===accountTransition&&error instanceof CentralHostError&&error.status===429)throw new Error('Slowmode is on in this channel. Wait before sending another message.');throw error;}
    if(scope!==this.channelID||account!==accountTransition)throw new Error('Account or channel changed.');
  }
  async revise(post:AnonymousPost,text:string|null):Promise<void> {
    const scope=this.channelID,account=accountTransition;
    if(!post.own||!this.state()?.keys_ready||this.unavailable())throw new Error('Anonymous editing is unavailable.');
    const revision=Number(post.revision);if(!Number.isSafeInteger(revision)||revision<1)throw new Error('Message revision is unavailable.');
    let input=this.pendingEdit;
    if(!input||input.scopeId!==scope||input.operationId!==post.id||input.objectRevision!==revision||input.text!==text||input.account!==account)
      input=this.pendingEdit={scopeId:scope,operationId:post.id,objectRevision:revision,requestId:newRequestId(),text,account};
    const {account:_,text:content,...request}=input;
    if(content===null)await this.host().message.remove(request);
    else await this.host().message.edit({...request,text:content,attachments:[...(post.attachments??[])]});
    if(scope!==this.channelID||account!==accountTransition)throw new Error('Account or channel changed.');
    this.pendingEdit=null;
  }
}
