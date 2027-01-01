import type {Message} from '@pulchra/standard-library/central';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {embedIdentityHex} from '../utils/uuid.utils';
import {commandSpan} from './command-trace';
import {prioritizeCommand,rememberBotReplyScope} from '@core/runtime/client.mjs';
import {jsonByteLength} from '@core/services/sdk-json';
import {inject, Injectable, InjectionToken} from '@angular/core';
import {SDK_REQUEST,accountTransition} from './standard-library-bridge';
import {centralBotForm,centralCardPresentation,cardPresentationReader} from '../interfaces/central-bot-form';
import {centralHost} from '@core/runtime/central-host.mjs';
import {currentRoleAccess} from './current-role-access';
export const CENTRAL_BOT_API=new InjectionToken<Pick<ReturnType<typeof centralHost>['bot'],'list'|'call'|'status'|'replyAction'|'openCatalog'|'watchStatus'>>('CENTRAL_BOT_API',{providedIn:'root',factory:()=>({watchStatus:(...args)=>centralHost().bot.watchStatus(...args),list:(...args)=>centralHost().bot.list(...args),call:(...args)=>centralHost().bot.call(...args),status:(...args)=>centralHost().bot.status(...args),replyAction:(...args)=>centralHost().bot.replyAction(...args),openCatalog:(...args)=>centralHost().bot.openCatalog(...args)})});

import type {BoardMessage} from '../interfaces/message-board';
import {validateBotEmbed, type BotEmbedNode} from '../interfaces/bot-embed';
import type {EmbedChannelPage} from '../interfaces/bot-embed-controls';
import {isBotCommandPath} from '../interfaces/bot-command-path';
import {validateEmbedViewer, type EmbedViewer} from '../interfaces/bot-embed-visibility';

export interface BotCommandOption {
  name: string; description: string; kind: 'string' | 'integer' | 'boolean' | 'user' | 'role' | 'channel' | 'category'; required: boolean;
  choices?: readonly BotCommandChoice[];
}
export interface BotCommandChoice {label: string; value: string | number}
export const isEntityOption = (option: BotCommandOption) => ['user', 'role', 'channel', 'category'].includes(option.kind);
export function parseCommandChoices(value: unknown, kind: BotCommandOption['kind'], dynamic = false): BotCommandChoice[] {
  if (!Array.isArray(value) || value.length > 25 || (!dynamic && value.length === 0)) throw new Error('Invalid command choices.');
  const seen = new Set<string | number>();
  return value.map(choice => {
    if (!record(choice) || typeof choice['label'] !== 'string' || !choice['label'].trim()
      || new TextEncoder().encode(choice['label']).length > (dynamic ? 2000 : 200) || /[\u0000-\u001f\u007f-\u009f]/u.test(choice['label'])) throw new Error('Invalid choice label.');
    const entry = choice['value'];
    const valid = dynamic ? id(entry) : kind === 'integer' ? typeof entry === 'number' && Number.isSafeInteger(entry)
      : kind === 'string' && typeof entry === 'string' && !!entry.trim() && new TextEncoder().encode(entry).length <= 2000;
    if (!valid || (typeof entry !== 'string' && typeof entry !== 'number') || seen.has(entry)) throw new Error('Invalid choice value.');
    seen.add(entry);
    return {label: choice['label'], value: entry};
  });
}
export interface BotCommand {
  commandId?:string; rootScopeId?:string; bot: string; revision: string; name: string; description: string; options: readonly BotCommandOption[];
  uses?: bigint; lastUsed?: bigint;
}
export type BotCommandArguments = Record<string, string | number | boolean>;
export interface EphemeralBotReply { scopeId?:string; id: string; bot: string; body: string; embed?: BotEmbedNode; commandInvocation?: NonNullable<BoardMessage['commandInvocation']> }
export interface BotCommandStatus { state: 'pending' | 'completed' | 'expired' | 'dismissed' | 'failed'; responseID: string | null; reply: EphemeralBotReply | null }
export interface BotCommandSubmission {
  kind: 'write'; operation_id: string; channel_id: string;
  action: {kind: 'invoke'; command_id?:string; catalog_scope_id?:string; bot: string; catalog_revision: string; name: string;
    arguments: BotCommandArguments; requestedAtMs?: number; expires_at_ms: number; embed?: {post_id: string; button: number}};
}
export interface SubmittedBotReply { invocation:string; scopeId:string; sourceScopeId:string; bot:string; expiresAtMs:number }
export interface BotInteractionSubmission {
  kind: 'write'; operation_id: string; channel_id: string;
  action: {kind: 'interact'; bot: string; action_id: string;
    source: {scope_id?:string; post_id: string; button: number; revision: string; element?: string; event?: string}; arguments: BotCommandArguments; expires_at_ms: number};
}
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);

@Injectable({providedIn: 'root'})
export class BotCommandsService {
  private readonly invoke = inject(SDK_REQUEST);
  private readonly bots = inject(CENTRAL_BOT_API);
  async choices(channelID: string, command: BotCommand, option: BotCommandOption, search: string, after: string | null): Promise<{choices: BotCommandChoice[]; next: string | null}> {
    const root=command.rootScopeId;
    if(!root || !channelID.startsWith('scope_'))throw Error('Missing central command context.');
    const host=centralHost(),epoch=accountTransition;
    let choices:BotCommandChoice[],next:string|null=null;
    switch(option.kind){
      case 'user':{
        const page=await host.community.members({scopeId:root,after:after??''});
        choices=page.items.filter(row=>row.state==='active').map(row=>({value:row.identityId,label:row.profile?.displayName||row.profile?.username||row.identityId}));
        if(page.hasMore && !page.next)throw Error('Missing member continuation.');
        next=page.hasMore?page.next??null:null;
        break;
      }
      case 'role':{
        const page=await host.roles.list(root);
        choices=Object.entries(page.roles).filter(([key])=>key.startsWith('role_')).map(([value,row])=>({value,label:row.name}));
        break;
      }
      case 'category':{
        const page=await host.groups.read(root,after??'');
        choices=page.items.map(row=>({value:row.id,label:row.name}));
        next=page.next??null;
        break;
      }
      case 'channel':{
        const page=await host.channel.list({parentScopeId:root,after:Number(after??0)});
        choices=page.channels.filter(row=>row.keyStatus==='available').map(row=>({value:row.scopeId,label:row.name||row.scopeId}));
        next=page.hasMore?String(page.next):null;
        break;
      }
      default:throw Error('Unsupported entity option.');
    }
    if(epoch!==accountTransition)throw Error('Account changed.');
    const query=search.trim().toLocaleLowerCase();
    return {choices:choices.filter(row=>row.label.toLocaleLowerCase().includes(query)),next};
  }
  async embedChannels(channelID: string, bot: string, search: string, after: string | null): Promise<EmbedChannelPage> {
    const value = await this.request({kind: 'embed_channels', channel_id: channelID.replace(/^channel05_/, ''), bot, search, after});
    const page = value['page'];
    if (value['kind'] !== 'embed_channels' || !record(page) || !Array.isArray(page['rows']) || page['rows'].length > 25
      || page['next'] !== null && !id(page['next'])) throw new Error('Invalid channel page.');
    const rows = page['rows'].map(row => {
      if (!record(row) || !id(row['id']) || typeof row['name'] !== 'string') throw new Error('Invalid channel.');
      return {id: row['id'], name: row['name']};
    });
    return {rows, next: page['next'] as string | null};
  }

  private botCatalogReader(scope:string,signal?:AbortSignal) {
    const pages=new Map<string,ReturnType<typeof this.bots.list>>();
    return async (message:Message):Promise<boolean>=>{
      let after='';
      for(let count=0;count<64;count++){
        let pending=pages.get(after);
        if(!pending){
          pending=this.bots.list({scopeId:scope,after},{signal});
          pages.set(after,pending);
        }
        const page=await pending;
        if(page.scopeId!==scope)throw Error('Invalid bot catalog scope.');
        if(page.items.some(c=>c.status==='available' && c.scopeId===page.rootScopeId &&
          c.botIdentity===message.authorIdentity && c.botDevice===message.authorDevice))return true;
        if(!page.next)return false;
        if(page.next===after)throw Error('Invalid bot catalog continuation.');
        after=page.next;
      }
      return false;
    };
  }

  // Board projections and click receipts often request the very same signed
  // revision together. Never retain its authorization after the read settles.
  private readonly pendingCards = new Map<string, {read: Promise<BotEmbedNode|null>; signal?: AbortSignal}>();
  // Public controls are immutable per object revision. Retain provenance only
  // while the board holds the verified tree. Never reuse a catalog decision.
  private readonly verifiedCards = new WeakMap<BotEmbedNode,string>();

  publicCardReader(scope:string,signal?:AbortSignal) {
    const authorized=this.botCatalogReader(scope,signal);
    const decode=cardPresentationReader();
    return async (message:Message, previous?:BotEmbedNode) => {
      if(message.anonymous||!message.text.startsWith('{"format":"pulchra.bot-form.v1",'))return null;
      const epoch=accountTransition;
      const key=JSON.stringify([epoch,scope,message.operationId,message.objectRevision,message.authorIdentity,message.authorDevice]);
      if(previous && this.verifiedCards.get(previous)===key){
        const allowed=await authorized(message);
        signal?.throwIfAborted();
        if(epoch!==accountTransition)throw Error('Account changed.');
        return allowed ? previous : null;
      }
      const pending=this.pendingCards.get(key);
      if(pending && !pending.signal?.aborted){
        try{
          const card=await pending.read;
          signal?.throwIfAborted();
          if(epoch!==accountTransition)throw Error('Account changed.');
          return card;
        }catch(error){
          if(!pending.signal?.aborted || signal?.aborted || epoch!==accountTransition)throw error;
        }
      }
      signal?.throwIfAborted();
      const read=this.publicCard(scope,message,authorized,decode,signal);
      this.pendingCards.set(key,{read,signal});
      try{
        const tree=await read;
        if(tree)this.verifiedCards.set(tree,key);
        return tree;
      }
      finally{if(this.pendingCards.get(key)?.read===read)this.pendingCards.delete(key);}
    };
  }

  private async publicCard(scope:string,message:Message,authorized:(message:Message)=>Promise<boolean>,decode:typeof centralCardPresentation,signal?:AbortSignal):Promise<BotEmbedNode|null>{
    const client=centralHost(),epoch=accountTransition;
    if(!await authorized(message))return null;
    const state=await client.bot.replyState({scopeId:scope,operationId:message.operationId},{signal});
    if(!('controls' in state)||!state.form||state.dismissed||state.objectRevision!==message.objectRevision)return null;
    const presentation:unknown=JSON.parse(message.text).presentation;
    if(typeof presentation!=='string')return null;
    const tree=await decode(presentation,message.objectRevision,state.controls);
    if(epoch!==accountTransition)throw Error('Account changed.');
    if(tree?.script)tree.script_authorized=true;
    return tree;
  }

  async embeds(channelID: string, postIDs: readonly string[]): Promise<Map<string, BotEmbedNode>> {
    const result = new Map<string, BotEmbedNode>();
    if(channelID.startsWith('scope_')){
      const readCard=this.publicCardReader(channelID);
      for(const operationId of new Set(postIDs)){
        const {message}=await centralHost().message.get(channelID,operationId);
        if(message){const tree=await readCard(message);if(tree)result.set(operationId,tree);}
      }
      return result;
    }
    const ids = postIDs.map(v => v.replace(/^post05_/, '')).filter(id);
    for (let offset = 0; offset < ids.length; offset += 4) {
      const batch = ids.slice(offset, offset + 4);
      const value = await this.request({kind: 'embeds', channel_id: channelID.replace(/^channel05_/, ''), post_ids: batch});
      if (value['kind'] !== 'embeds' || !Array.isArray(value['rows']) || value['rows'].length > batch.length) throw new Error('Invalid embed response.');
      for (const row of value['rows']) {
        if (!record(row) || !id(row['post_id']) || !batch.includes(row['post_id']) || result.has(`post05_${row['post_id']}`)) throw new Error('Invalid embed response.');
        result.set(`post05_${row['post_id']}`, validateBotEmbed(row['embed']));
      }
    }
    return result;
  }

  private async request(request: unknown): Promise<Record<string, unknown>> {
    const metadata = request as {kind?: string; operation_id?: string; invocation_id?: string; action?: {kind?: string; invocation?: string}};
    const end = commandSpan('commands.request', {kind:metadata.kind, action:metadata.action?.kind,
      invocationId:metadata.invocation_id ?? metadata.action?.invocation ?? metadata.operation_id});
    let outcome = 'error', rows: number | undefined;
    try {
      const raw: unknown = await this.invoke('command.request', (request));
      if (jsonByteLength(raw) > 4 * 1024 * 1024) throw new Error('Bot commands could not be reached.');
      const envelope: unknown = raw;
      if (!record(envelope)) throw new Error('Invalid command response.');
      if (envelope['error']) throw new Error('This command is unavailable or your permissions have changed.');
      rows = Array.isArray(envelope['rows']) ? envelope['rows'].length : undefined;
      outcome = 'success';
      return envelope;
    } finally {end({outcome, rows});}
  }

  async catalog(channelID: string, onCatalogReady?: (commands: BotCommand[], complete: boolean) => void, includeUsage = true, signal?: AbortSignal): Promise<{commands: BotCommand[]; canUse: boolean}> {
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(channelID))throw Error('Invalid command scope.');
    const epoch=accountTransition,commands:BotCommand[]=[];let after='';let canUse=false;
    for(let count=0;count<64;count++){
      signal?.throwIfAborted();const page=await this.bots.list({scopeId:channelID,after},{signal});
      if(epoch!==accountTransition)throw Error('Account changed.');signal?.throwIfAborted();
      if(page.scopeId!==channelID||!/^scope_[a-z2-7]{51}[aq]$/.test(page.rootScopeId)||!/^\d+$/.test(page.permissions))throw Error('Invalid command catalog.');
      const permissions=BigInt(page.permissions);canUse=(permissions&(1n<<41n))!==0n;
      for(const catalog of page.items){
        if(catalog.status==='pending_client_grant')continue;
        if(catalog.scopeId!==page.rootScopeId)throw Error('Invalid catalog scope.');
        for(const command of catalog.commands){
          if(!command.name||command.name.includes('\0'))throw Error('Invalid command name.');
          if(canUse&&(permissions&BigInt(command.permissions))===BigInt(command.permissions))commands.push({bot:catalog.botIdentity,revision:catalog.catalogRevision,commandId:command.commandId,rootScopeId:page.rootScopeId,name:command.name,description:command.description,options:(command.options??[]).map(option=>({...option, ...(option.choices ? {choices:parseCommandChoices(option.choices,option.kind)} : {})}))});
        }
      }
      onCatalogReady?.([...commands],page.next==null);
      if(page.next==null)return {commands,canUse};
      if(page.next===after)throw Error('Invalid command continuation.');after=page.next;
    }
    throw Error('Command catalog exceeds the bounded page limit.');
  }

  async withUsage(channelID: string, commands: readonly BotCommand[]): Promise<BotCommand[]> {
    if(/^scope_[a-z2-7]{51}[aq]$/.test(channelID))return [...commands];
    const usage = await this.usage(channelID.replace(/^channel05_/, ''));
    return commands.map(command => ({...command, uses: 0n, lastUsed: 0n, ...usage.get(`${command.bot}/${command.name}`)}));
  }

  private async usage(channel: string): Promise<Map<string, {uses: bigint; lastUsed: bigint}>> {
    const usage = new Map<string, {uses: bigint; lastUsed: bigint}>();
    let after = '0';
    for (;;) {
      const page = await this.request({kind: 'usage', channel_id: channel, after});
      if (page['kind'] !== 'usage' || !Array.isArray(page['rows']) || page['rows'].length > 100
        || typeof page['next'] !== 'string' || !/^\d+$/.test(page['next']) || BigInt(page['next']) < BigInt(after)) throw new Error('Invalid command usage.');
      let previous = BigInt(after);
      for (const row of page['rows']) {
        if (!record(row) || !id(row['bot']) || !isBotCommandPath(row['name']) || typeof row['last_used'] !== 'string'
          || !/^\d+$/.test(row['last_used']) || BigInt(row['last_used']) <= previous || BigInt(row['last_used']) > BigInt(page['next'])) throw new Error('Invalid command usage.');
        previous = BigInt(row['last_used']);
        const key = `${row['bot']}/${row['name']}`;
        usage.set(key, {uses: (usage.get(key)?.uses ?? 0n) + 1n, lastUsed: previous});
      }
      if (page['next'] === after) return usage;
      after = page['next'];
    }
  }

  prepare(channelID: string, command: BotCommand, values: BotCommandArguments): BotCommandSubmission {
    const requestedAtMs = Date.now();
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return {kind: 'write', operation_id: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''),
      channel_id: channelID.replace(/^channel05_/, ''), action: {kind: 'invoke', command_id:command.commandId,catalog_scope_id:command.rootScopeId,bot: command.bot,
        catalog_revision: command.revision, name: command.name, arguments: values, requestedAtMs, expires_at_ms: requestedAtMs + 60_000}};
  }

  prepareInteraction(channelID: string, bot: string, source: BotInteractionSubmission['action']['source'], actionID: string, values: BotCommandArguments): BotInteractionSubmission {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return {kind: 'write', operation_id: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''),
      channel_id: channelID.replace(/^channel05_/, ''), action: {kind: 'interact', bot, action_id: actionID,
        source, arguments: values, expires_at_ms: Date.now() + 900_000}};
  }

  async submit(request: BotCommandSubmission | BotInteractionSubmission): Promise<string> {
    if(!id(request.operation_id)||!/^scope_[a-z2-7]{51}[aq]$/.test(request.channel_id))throw Error('Invalid bot invocation.');
    const epoch=accountTransition,action=request.action;
    prioritizeCommand();
    let receipt;
    if(action.kind==='invoke'){
      if(!action.command_id||!action.catalog_scope_id)throw Error('Command catalog context unavailable.');
      receipt=await this.bots.call({requestId:request.operation_id.slice(0,32),sourceScopeId:request.channel_id,catalogScopeId:action.catalog_scope_id,expectedCatalogRevision:action.catalog_revision,botIdentity:action.bot,entities:[],invocation:{kind:'command',commandId:action.command_id,arguments:JSON.stringify(action.name === 'morsbot ping' ? {...action.arguments, requestedAtMs:action.requestedAtMs} : action.arguments)}});
    }else{
      if(!action.source.scope_id)throw Error('Private reply context unavailable.');
      receipt=await this.bots.call({requestId:request.operation_id.slice(0,32),sourceScopeId:request.channel_id,botIdentity:action.bot,entities:[],invocation:{kind:'interaction',scopeId:action.source.scope_id,operationId:action.source.post_id,objectRevision:Number(action.source.revision),actionId:action.action_id,values:action.arguments}});
    }
    if(epoch!==accountTransition)throw Error('Account changed.');
    rememberBotReplyScope(receipt.scopeId);
    return receipt.scopeId;
  }

  async displayed(scopeId:string,invocation:string,responseID:string,elapsedMs:number):Promise<void>{
    if(!id(invocation))throw Error('Invalid invocation.');
    await this.bots.replyAction({requestId:invocation.slice(0,32),scopeId,operationId:responseID,
      change:{kind:'displayed',elapsedMilliseconds:Math.max(0,Math.min(86400000,Math.round(elapsedMs)))}});
  }
  async dismiss(channelID:string,responseID:string,invocation?:string):Promise<void>{
    if(!invocation||!id(invocation))throw Error('Private reply context unavailable.');const epoch=accountTransition,state=await this.bots.status(invocation.slice(0,32));
    if(epoch!==accountTransition||state.sourceScopeId!==channelID||!state.messages.messages.some(row=>row.operationId===responseID))throw Error('Invalid private reply.');
    if(state.reply&&'dismissed' in state.reply&&state.reply.dismissed)return;
    await this.bots.replyAction({requestId:invocation.slice(32),scopeId:state.scopeId,operationId:responseID,change:{kind:'dismiss'}});
  }
  async status(invocation:string,interaction=false,submitted?:{bot:string;attribution:NonNullable<BoardMessage['commandInvocation']>}):Promise<BotCommandStatus>{
    if(!id(invocation))throw Error('Invalid invocation.');const epoch=accountTransition,state=await this.bots.status(invocation.slice(0,32));
    const result=await this.readStatus(state,interaction,submitted);
    if(epoch!==accountTransition)throw Error('Account changed.');return result;
  }
  async *watch(invocation:string,interaction:boolean,submitted:{bot:string;attribution:NonNullable<BoardMessage['commandInvocation']>}|undefined,signal:AbortSignal):AsyncGenerator<BotCommandStatus>{
    if(!id(invocation))throw Error('Invalid invocation.');const epoch=accountTransition;
    let recoveryDelay=500;
    while(true){
      signal.throwIfAborted();
      if(epoch!==accountTransition)throw Error('Account changed.');
      try{
        for await(const state of this.bots.watchStatus(invocation.slice(0,32),{signal,replyScopeOnly:!interaction})){
          const result=await this.readStatus(state,interaction,submitted);
          if(epoch!==accountTransition)throw Error('Account changed.');
          recoveryDelay=500;
          yield result;
        }
        return;
      }catch(error){
        signal.throwIfAborted();
        if(!(error instanceof CentralHostError) || (!['transport','unavailable'].includes(error.code)
          && ![429,502,503,504].includes(error.status ?? 0)))throw error;
        await new Promise<void>(resolve=>{
          const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
          const timer=setTimeout(done,recoveryDelay);signal.addEventListener('abort',done,{once:true});
          if(signal.aborted)done();
        });
        recoveryDelay=Math.min(recoveryDelay*2,30000);
      }
    }
  }

  async *watchSubmitted(context:SubmittedBotReply,attribution:NonNullable<BoardMessage['commandInvocation']>|undefined,signal:AbortSignal):AsyncGenerator<BotCommandStatus>{
    const host=centralHost(), epoch=accountTransition, {scopeId,bot,sourceScopeId,invocation,expiresAtMs}=context;
    const deadline=new AbortController();
    const active=AbortSignal.any([signal,deadline.signal]);
    const timer=setTimeout(()=>deadline.abort(),Math.max(0,expiresAtMs-Date.now()));
    let message:Message|undefined, projectedThrough:string|undefined;
    try{
      for await(const event of host.message.events(scopeId,{signal:active,currentState:true})){
        if(epoch!==accountTransition)throw Error('Account changed.');
        if(event.type==='message'){
          if(message && message.operationId!==event.message.operationId)throw Error('Unexpected second private reply.');
          message=event.message;
        }else if(message){
          if(event.through===projectedThrough)continue;
          message=(await host.message.get(scopeId,message.operationId,{signal:active})).message??undefined;
        }
        if(!message)continue;
        projectedThrough=event.through;
        const reply=message.privateReply;
        if(!reply || reply.scopeId!==scopeId || reply.objectRevision!==message.objectRevision)throw Error('Invalid private reply state.');
        const result=await this.renderReply(message,reply,scopeId,sourceScopeId,bot,attribution?{bot,attribution}:undefined);
        if(epoch!==accountTransition)throw Error('Account changed.');
        clearTimeout(timer);
        yield result;
      }
    }catch(error){
      if(!deadline.signal.aborted && !(error instanceof Error && 'status' in error && error.status===503))throw error;
    }
    finally{clearTimeout(timer);}
    signal.throwIfAborted();
    yield* this.watch(invocation,false,attribution?{bot,attribution}:undefined,signal);
  }
  private async readStatus(state:Awaited<ReturnType<ReturnType<typeof centralHost>['bot']['status']>>,interaction:boolean,submitted?:{bot:string;attribution:NonNullable<BoardMessage['commandInvocation']>}):Promise<BotCommandStatus>{
    if(submitted&&submitted.bot!==state.botIdentity)throw Error('Invalid bot author.');
    const message=state.messages.messages[0],reply=state.reply;
    if(state.historyPending||reply&&'status' in reply)return {state:'pending',responseID:null,reply:null};
    if(interaction && state.updatedSource)return {state:'completed',responseID:null,reply:null};
    if(!message)return {state:Date.now()>=state.expiresAt*1000?'expired':'pending',responseID:null,reply:null};
    return this.renderReply(message,reply,state.scopeId,state.sourceScopeId,state.botIdentity,interaction?undefined:submitted);
  }

  private async renderReply(message:Message,reply:Awaited<ReturnType<ReturnType<typeof centralHost>['bot']['status']>>['reply'],
    scopeId:string,sourceScopeId:string,botIdentity:string,submitted?:{bot:string;attribution:NonNullable<BoardMessage['commandInvocation']>}):Promise<BotCommandStatus>{
    if(!reply||!('dismissed' in reply)||reply.operationId!==message.operationId||message.authorIdentity!==botIdentity)throw Error('Invalid private reply.');
    if(reply.dismissed)return {state:'dismissed',responseID:message.operationId,reply:null};
    const publicReceipt = 'pulchra.bot-public-reply.v1\n';
    if (message.text.startsWith(publicReceipt)) {
      const receipt = JSON.parse(message.text.slice(publicReceipt.length));
      if (!receipt || Object.keys(receipt).sort().join(',') !== 'operationId,scopeId'
        || receipt.scopeId !== sourceScopeId || typeof receipt.operationId !== 'string'
        || !/^op_[a-z2-7]{52}$/.test(receipt.operationId)) throw Error('Invalid public reply receipt.');
      // Link the public message to its pending invocation so the timeline can
      // replace it in place without displaying the private delivery receipt.
      return {state:'completed',responseID:receipt.operationId,reply:null};
    }
    let embed:BotEmbedNode|undefined;
    if(reply.form){
      const form=JSON.parse(message.text);
      if(typeof form.presentation==='string'){
        const tree=await centralCardPresentation(form.presentation,message.objectRevision,reply.controls);
        if(!tree)return {state:'pending',responseID:null,reply:null};
        if(tree.script)tree.script_authorized=await this.botCatalogReader(sourceScopeId)(message);
        embed=tree;
      }else embed=centralBotForm(reply.form,message.objectRevision,reply.controls);
    }
    let body=embed?'':message.text;
    const prefix='pulchra.bot-card.v1\n';
    if(!embed && body.startsWith(prefix)){
      const card:unknown=JSON.parse(body.slice(prefix.length));
      if(!record(card)||typeof card['text']!=='string')throw Error('Invalid private bot card.');
      const tree=validateBotEmbed(card['tree']);
      const passive=(node:BotEmbedNode):boolean=>!node.script && !node.script_authorized && !node.viewer_state && !node.visibility &&
        !node.action && !node.field && !node.events && !node.command && node.tag!=='button' && node.children.every(passive);
      if(!passive(tree))throw Error('Invalid controls in a read-only bot card.');
      body=card['text'];embed=tree;
    }
    return {state:'completed',responseID:message.operationId,reply:{id:message.operationId,scopeId:scopeId,bot:botIdentity,body,...(embed?{embed}:{}),...(submitted?{commandInvocation:submitted.attribution}:{})}};
  }

  async viewer(channelID: string,communityId?:string,signal?:AbortSignal): Promise<EmbedViewer | null> {
    if(!communityId)return null;
    const host=centralHost(),epoch=accountTransition;
    const [session,access]=await Promise.all([host.server.session({signal}),currentRoleAccess(host,communityId,channelID,signal)]);
    if(epoch!==accountTransition || !session.authenticated || !access)return null;
    const {roles,capabilities}=access;
    return validateEmbedViewer({member_id:embedIdentityHex(session.identityId),permissions:String(capabilities.permissions),
      role_ids:Object.entries(roles.roles).filter(([id,role])=>id.startsWith('role_') && role.members.includes(session.identityId)).map(([id])=>embedIdentityHex(id))});
  }

  async attributions(channelID: string, responseIDs: readonly string[]): Promise<Map<string, NonNullable<BoardMessage['commandInvocation']>>> {
    const result = new Map<string, NonNullable<BoardMessage['commandInvocation']>>();
    const ids = responseIDs.map(value => value.replace(/^post05_/, '')).filter(id);
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      const value = await this.request({kind: 'attributions', channel_id: channelID.replace(/^channel05_/, ''), response_ids: batch});
      if (value['kind'] !== 'attributions' || !Array.isArray(value['rows']) || value['rows'].length > batch.length) throw new Error('Invalid command attribution.');
      for (const row of value['rows']) {
        if (!record(row) || !id(row['response_id']) || !batch.includes(row['response_id']) || !id(row['invoker'])
          || !isBotCommandPath(row['name'])) throw new Error('Invalid command attribution.');
        result.set(`post05_${row['response_id']}`, {userID: `profile05_${row['invoker']}`, name: row['name']});
      }
    }
    return result;
  }
}
