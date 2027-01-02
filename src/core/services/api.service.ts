import {readLinkPreview} from '@core/utils/link-preview';
import {centralId} from '@core/utils/uuid.utils';
import {watchCentralSignals} from './watch-central-signals';
import {sharedPostMessage,readSharedPostMessage} from './shared-profile-post';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {LOCAL_DELETION_CHANGES} from './message-board-native-changes';
import {reportError} from './report-error';
import {DestroyRef, effect, inject, Injectable, InjectionToken, signal, untracked} from '@angular/core';
import {Subject} from 'rxjs';
import {centralHost} from '@core/runtime/central-host.mjs';
import {messageProgress} from './message-progress';
import {conversationPage} from '@core/runtime/client.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {missingStandardLibraryIntegration} from './standard-library-bridge';

import {RealtimeService} from './realtime.service';
import {LoginService} from './login.service';

import type {ProfilePost} from './posts/post.service';

export type ApiQueryValue = string | number | boolean | null | undefined | readonly (string | number | boolean)[];
export type ApiQueryParams = URLSearchParams | Record<string, ApiQueryValue>;
export type ProfilePostListing = Awaited<ReturnType<ReturnType<typeof centralHost>['post']['list']>>;
export interface ApiRequestOptions {
  authenticated?: boolean;
  body?: unknown;
  headers?: HeadersInit;
  query?: ApiQueryParams;
  existingProfilePosts?: ReadonlyMap<string, ProfilePost>;
  profilePostListing?: Promise<ProfilePostListing>;
  directScopeIds?: readonly string[];
  signal?: AbortSignal;
}
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly statusText: string,
    readonly url: string, readonly payload: unknown) { super(message); this.name = 'ApiError'; }
}

/** A local invalidation superseded this read; a fresh authorized read is needed. */
export class ConversationReadSupersededError extends ApiError {
  constructor() {
    super('Conversation read superseded.', 409, 'conflict', '', null);
    this.name = 'ConversationReadSupersededError';
  }
}

export function profileRegistrationSeconds(profile: object): number | null {
  const ms = 'registeredAtUnixMs' in profile ? profile.registeredAtUnixMs : null;
  return typeof ms === 'number' && Number.isSafeInteger(ms) && ms > 0 ? Math.floor(ms / 1000) : null;
}

export function centralProfileAppearance(value:unknown):Record<string,unknown>{
 if(value==null)return {};
 if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['profilePicture','displayNameStyle','profileTheme','typingIndicator'].includes(key)))throw Error('Invalid profile appearance.');
 return value as Record<string,unknown>;
}

export const LOCAL_PREFERENCES = new InjectionToken<() => ReturnType<typeof centralHost>['preferences']>('LOCAL_PREFERENCES',{providedIn:'root',factory:()=>()=>centralHost().preferences});

export function centralConversationPermissions(accepted:boolean,owner:boolean):string[] {
  return accepted?['message.read','message.create','message.text.update','message.delete','message.reply.create','message.forward',
    'message.reaction.create','message.reaction.delete','message.attachment.add','media.attach','media.upload.image','media.upload.video','channel.typing.update',
    ...(owner?['message.pin','message.unpin','message.delete.any']:[])]:['message.read'];
}

/** PM's presentation-facing interface over authenticated, local protocol IPC. */
@Injectable({providedIn: 'root'})
export class ApiService {
  private readonly preferences = inject(LOCAL_PREFERENCES);
  private readonly realtime = inject(RealtimeService);
  private readonly login = inject(LoginService);
  private readonly generation = signal(0);
  private readonly instanceID = crypto.randomUUID();
  private pendingProfile: {key:string;input:Parameters<ReturnType<typeof centralHost>['profile']['setPublic']>[0]} | null = null;
  private pendingSocial: {key:string;input:Parameters<ReturnType<typeof centralHost>['social']['change']>[0]} | null = null;
  private readonly pendingSettings = new Map<string,{key:string;input:Parameters<ReturnType<typeof centralHost>['social']['change']>[0]}>();
  private pendingChatSetting?: {key:string;requestId:string};
  private pendingChatCreation?: {key:string;requestId:string};
  private pendingChatJoin?: {key:string;requestId:string};
  private readonly pendingReadStates = new Map<string,Parameters<ReturnType<typeof centralHost>['readState']['set']>[0]>();
  private readonly conversationWatches = new Map<string,AbortController>();
  private readonly pendingConversationRemovals = new Map<string,Parameters<ReturnType<typeof centralHost>['member']['remove']>[0]>();
  private readonly pendingConversationDepartures = new Map<string,Parameters<ReturnType<typeof centralHost>['conversation']['leave']>[0]>();
  private readonly pendingMembershipResponses = new Map<string,Parameters<ReturnType<typeof centralHost>['conversation']['respond']>[0]>();
  private readonly pendingConversationMessages = new Map<string,Parameters<ReturnType<typeof centralHost>['message']['send']>[0]>();
  private readonly pendingMessageEdits = new Map<string,Parameters<ReturnType<typeof centralHost>['message']['edit']>[0]>();
  private readonly pendingMessageReactions = new Map<string,Parameters<ReturnType<typeof centralHost>['message']['react']>[0]>();
  private readonly pendingMessagePins = new Map<string,Parameters<ReturnType<typeof centralHost>['message']['pin']>[0]>();
  private readonly pendingMessageForwards = new Map<string,Parameters<ReturnType<typeof centralHost>['forward']['send']>[0]>();
  private readonly pendingMessageDeletes = new Map<string,Parameters<ReturnType<typeof centralHost>['message']['remove']>[0]>();
  private pendingConversation?: {key:string;input:Parameters<ReturnType<typeof centralHost>['conversation']['create']>[0]};
  private identityRead?: {session:string;promise:Promise<string>};
  private readonly relationshipReads = new Map<string, ReturnType<ReturnType<typeof centralHost>['social']['pair']>>();

  // A profile asks for access and follow details together. Only share the
  // outstanding read, so later access checks always get current host state.
  private readRelationship(key: string, identity: string) {
    const existing = this.relationshipReads.get(key);
    if (existing) return existing;
    const read = centralHost().social.pair(identity).finally(() => {
      if (this.relationshipReads.get(key) === read) this.relationshipReads.delete(key);
    });
    this.relationshipReads.set(key, read);
    return read;
  }

  private async ownIdentity(options:{signal?:AbortSignal}={}):Promise<string> {
    options.signal?.throwIfAborted();
    const session=this.sessionToken();
    let cached=this.identityRead;
    if(!cached||cached.session!==session){
      const promise=centralHost().server.session().then(value=>value.identityId);
      cached={session,promise};this.identityRead=cached;
      const current=cached;
      void promise.catch(()=>{if(this.identityRead===current)this.identityRead=undefined;});
    }
    const identity=await cached.promise;
    options.signal?.throwIfAborted();
    if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
    return identity;
  }
  readonly sessionChanged = new Subject<void>();
  sessionToken(): string { return `${this.instanceID}:${this.login.account() ?? ''}:${this.generation()}:${this.login.sessionActive()}`; }
  constructor() {
    inject(DestroyRef).onDestroy(()=>this.stopConversationWatches());
    inject(LOCAL_DELETION_CHANGES).pipe(takeUntilDestroyed()).subscribe(() => {
      this.stopConversationWatches();
      this.generation.update(value => value + 1);
      this.sessionChanged.next();
      this.realtime.setSession(this.login.sessionActive() ? this.sessionToken() : null);
    });
    this.realtime.setTypingTransport(async ({channelID, ...request}) => {
      await this.post(`/channels/${channelID}/typing`, request);
    });
    this.realtime.setTransport(async ({channelID, ...request}) => {
      const response = await this.post<{watch: {stateVersion: string}}>(`/channels/${channelID}/watch`, request);
      if (typeof response.watch?.stateVersion !== 'string') throw new Error('Invalid profile watch response.');
      return response.watch.stateVersion;
    });
    let initialized = false;
    effect(() => {
      this.login.sessionActive();
      this.login.account();
      if (initialized) {
        untracked(() => {
          this.pendingConversationMessages.clear();this.pendingMembershipResponses.clear();this.pendingConversationDepartures.clear();this.pendingConversationRemovals.clear();
          this.pendingMessageForwards.clear();this.pendingMessageEdits.clear();this.pendingMessageDeletes.clear();this.pendingMessagePins.clear();this.pendingMessageReactions.clear();
          this.stopConversationWatches();
          this.generation.update(value => value + 1);
          this.sessionChanged.next();
        });
      }
      initialized = true;
      untracked(() => this.realtime.setSession(this.login.sessionActive() ? this.sessionToken() : null));
    });
  }

  get<T>(path: string, options: ApiRequestOptions = {}): Promise<T> { return this.request('GET', path, options); }
  post<T>(path: string, body?: unknown, options: ApiRequestOptions = {}): Promise<T> { return this.request('POST', path, {...options, body}); }
  patch<T>(path: string, body?: unknown, options: ApiRequestOptions = {}): Promise<T> { return this.request('PATCH', path, {...options, body}); }
  put<T>(path: string, body?: unknown, options: ApiRequestOptions = {}): Promise<T> { return this.request('PUT', path, {...options, body}); }
  delete<T>(path: string, options: ApiRequestOptions = {}): Promise<T> { return this.request('DELETE', path, options); }

  private centralSequence(value:string):number {
    const number=Number(value);
    if(!Number.isSafeInteger(number)||number<0||String(number)!==value)throw new ApiError('Invalid central sequence.',502,'invalid_response','',null);
    return number;
  }
  private centralReadState(scopeId:string,own:string,state:Awaited<ReturnType<ReturnType<typeof centralHost>['readState']['get']>>){
    return {channelID:scopeId,userID:own,lastReadSequence:this.centralSequence(state.read),
      localThrough:this.centralSequence(state.localThrough),unreadCount:state.unreadCount,updatedAt:null};
  }
  private stopConversationWatches():void {
    for(const controller of this.conversationWatches.values())controller.abort();
    this.conversationWatches.clear();
  }
  private typingRevision=0;
  private watchConversation(scope:string,own:string,after:string,session:string):void {
    if(this.conversationWatches.has(scope))return;
    if(this.conversationWatches.size>=34)throw new ApiError('Too many watched conversations.',429,'limit','',null);
    const controller=new AbortController();this.conversationWatches.set(scope,controller);
    let previous=new Set<string>();
    void watchCentralSignals(scope,'typing',controller.signal,signals=>{
      const users=new Set(signals.keys());
      if(controller.signal.aborted||session!==this.sessionToken())return;
      for(const uid of new Set([...previous,...users])){
        if(uid===own)continue;
        this.realtime.publish({type:'typing.changed',channelID:scope,occurredAt:Math.floor(Date.now()/1000),payload:{userID:uid,sourceID:'central',active:users.has(uid),revision:++this.typingRevision}});
      }
      previous=users;
    }).catch(error=>{if(!controller.signal.aborted)reportError(error,'conversation.typing');});
    void(async()=>{
      const progress=messageProgress(after);
      for await(const event of centralHost().message.events(scope,{after,signal:controller.signal})){
        if(controller.signal.aborted||session!==this.sessionToken())return;
        if(event.type==='message'){
          const message=await this.conversationMessage(scope,own,event.message);
          if(controller.signal.aborted||session!==this.sessionToken())return;
          this.realtime.publish({type:'message.created',channelID:scope,occurredAt:Math.floor(Date.now()/1000),payload:{message}});
          progress.appended(event.message.sequence);
        }
        else if(!progress.needsHistory(event.through))continue;
        else this.realtime.publish({type:'direct.chat.changed',channelID:scope,occurredAt:Math.floor(Date.now()/1000),payload:{messageIDs:[],refresh:true}});
      }
    })().catch(error=>{
      if(controller.signal.aborted||session!==this.sessionToken())return;
      if(error&&typeof error==='object'&&'status' in error&&error.status===403)this.realtime.publish({type:'channel.access.revoked',channelID:scope,occurredAt:Math.floor(Date.now()/1000),payload:{channelID:scope}});
      else reportError(error,'messages.central-watch');
    }).finally(()=>{controller.abort();if(this.conversationWatches.get(scope)===controller)this.conversationWatches.delete(scope);});
  }

  async namedReactions(scopeId:string,operationId:string,signal?:AbortSignal):Promise<Record<string,string[]>> {
    const session=this.sessionToken(),reactions:Record<string,string[]>=Object.create(null);let after='';
    const cursors=new Set<string>();
    for(let pageNumber=0;pageNumber<=4096;pageNumber++){
      const page=await centralHost().message.reactions({scopeId,operationId,after},{signal});
      signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      if('anonymous' in page)throw new ApiError('Unexpected anonymous reaction list.',502,'invalid_response','',null);
      for(const item of page.items){const actors=reactions[item.reaction]??=[];if(actors.includes(item.actor))throw new ApiError('Repeated reaction.',502,'invalid_response','',null);actors.push(item.actor);}
      if(!page.next)return reactions;
      if(cursors.has(page.next))throw new ApiError('Repeated reaction cursor.',502,'invalid_response','',null);
      cursors.add(page.next);after=page.next;
    }
    throw new ApiError('Reaction list exceeded its server bound.',502,'invalid_response','',null);
  }

  private async conversationMessage(scope:string,own:string,row:Awaited<ReturnType<ReturnType<typeof centralHost>['conversation']['messages']>>['messages'][number]) {
    if(!Number.isSafeInteger(row.acceptedAtMs)||row.acceptedAtMs!<=0)throw new ApiError('Message timestamp unavailable.',503,'history_pending','',null);
    const session=this.sessionToken(),shared=readSharedPostMessage(row.text);let forwardedMessage;
    if(row.forwardReference){
      try{
        const resolved=await centralHost().forward.resolve(row.forwardReference),source=resolved.message;
        if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
        if(source&&!resolved.historyPending){
          if(!resolved.verified||source.operationId!==resolved.operationId||source.anonymous||source.forwardReference||source.acceptedAtMs==null)throw new ApiError('Invalid forward source.',502,'invalid_response','',null);
          forwardedMessage={originalUserID:source.authorIdentity,originalIsOwnMessage:source.authorIdentity===own,originalTimestamp:Math.floor(source.acceptedAtMs/1000),message:source.text,attachmentIDs:source.attachments,linkPreview:readLinkPreview(source.linkPreview,source.text,source.attachments),
            source:{restricted:false,privateSource:true,captureProtection:resolved.captureProtection,channelID:resolved.scopeId,messageID:resolved.operationId}};
        }
      }catch(error){if(!(error&&typeof error==='object'&&'status' in error&&[403,404,410].includes(Number(error.status))))throw error;}
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
    }
    return {...(forwardedMessage?{forwardedMessage}:{}),...(!row.anonymous?{reactions:row.lastReactionSequence==='0'?{}:await this.namedReactions(scope,row.operationId)}:{}),messageID:row.operationId,messageSequence:this.centralSequence(row.sequence),channelID:scope,
      ...(row.anonymous?{}:{userID:row.authorIdentity}),isAnonymous:row.anonymous,isOwnMessage:row.anonymous?row.anonymousOwned:row.authorIdentity===own,
      acceptedAtMs:row.acceptedAtMs,timestamp:Math.floor(row.acceptedAtMs!/1000),message:shared?.text??row.text,...(shared?{sharedPostID:shared.postID,sharedPostOwnerID:shared.ownerID}:{}),isEdited:row.editedSequence!=null,
      linkPreview:readLinkPreview(row.linkPreview,row.text,row.attachments),...(row.expiresAtMs ? {expiresAtMs:row.expiresAtMs} : {}),...(row.viewOnce?{galleryIDs:row.attachments}:{attachmentIDs:row.attachments}),isPinned:row.pinState?.active===true,...(row.replyTo?{parentMessageID:row.replyTo}:{}),deliveryStatus:'delivered'};
  }

  private conversationChannel(scopeId:string,name:string,state:Awaited<ReturnType<ReturnType<typeof centralHost>['conversation']['state']>>,own:string,catalog?:{requestedPeerIdentity?:string|null;archivedDirect?:boolean|null}){
    const member=state.members.find(row=>row.identityId===own);
    if(!member)throw new ApiError('Invalid conversation membership.',502,'invalid_response','/channels',null);
    const archived=state.kind==='direct' && catalog?.archivedDirect===true;
    return {channelID:scopeId,kind:'dm',dmType:state.kind,name:archived?'Deleted account':name,creationTimestamp:null,position:0,
      restricted:true,callingEnabled:false,anonymousMode:false,nsfw:false,
      ...(state.kind==='direct'
        ? archived ? {archivedDirect:true,directPeerUserID:null} : {directPeerUserID:state.members.find(row=>row.identityId!==own)?.identityId??catalog?.requestedPeerIdentity??null,
           ...(state.members.length === 1 ? {awaitingDirectPeer:true} : {})}
        : {groupPictureUserIDs:state.members.slice(0,4).map(row=>row.identityId)}),
      ownerUserID:state.members.find(row=>row.role==='owner')?.identityId,
      currentUserAccepted:member.accepted,...(member.ignoredAt==null?{}:{currentUserIgnoredAtMessageSequence:Number(member.ignoredAt)}),
      currentUserPermissions:centralConversationPermissions(member.accepted && !archived,member.role==='owner')};
  }

  async request<T>(method: string, path: string, options: ApiRequestOptions = {}): Promise<T> {
    options.signal?.throwIfAborted();
    if (!this.login.authenticated()) throw new ApiError('Unlock your account to use profiles.', 401, 'locked', '', null);
    const session = this.sessionToken();
    if (!/^\/(users|posts|media|channels|channel-read-states|messages|capabilities|authorization|reports|report-types)(?:[/?]|$)/u.test(path)) {
      throw new ApiError('Unsupported profile operation.', 400, 'invalid_input', '', null);
    }
    const separator = path.indexOf('?');
    const route = separator < 0 ? path : path.slice(0, separator);
    const query = new URLSearchParams(separator < 0 ? '' : path.slice(separator + 1));
    if (options.query instanceof URLSearchParams) {
      options.query.forEach((value, key) => query.append(key, value));
    } else {
      for (const [key, value] of Object.entries(options.query ?? {})) {
        if (value !== null && value !== undefined) query.set(key, Array.isArray(value) ? value.join(',') : String(value));
      }
    }
    if(route==='/users/me/settings'&&(method==='GET'||method==='PATCH')){
      const host=centralHost(),requestOptions={signal:options.signal};
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      const permissions=['anyone','followers','nobody'] as const;
      const body=method==='PATCH'?options.body as Record<string,unknown>:{};
      const kinds={dmPermission:'dm.policy',postsPermission:'posts.policy',storiesPermission:'stories.policy',postSharingEnabled:'posts.sharing',postViewCountsPublic:'posts.views',followApprovalRequired:'follow.policy'} as const;
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.entries(body).some(([key,value])=>
        !(Object.hasOwn(kinds,key)||key==='profileChatPermission')||(['dmPermission','postsPermission','storiesPermission','profileChatPermission'].includes(key)?!permissions.some(p=>p===value):typeof value!=='boolean')))
        throw new ApiError('Invalid social settings.',400,'invalid_input',route,null);
      const own=(await host.account.profile(requestOptions)).identityId;current();
      if(!own)throw new ApiError('Connect your account to the server.',409,'not_enrolled',route,null);
      const readPolicy=async()=>{
        const policy=await host.social.policy(requestOptions);
        return {...policy,storiesPermission:'storiesPermission' in policy && typeof policy.storiesPermission==='number'?policy.storiesPermission:0};
      };
      let policy=await readPolicy();current();
      for(const key of Object.keys(kinds) as (keyof typeof kinds)[]){
        if(!(key in body))continue;
        const value=key==='dmPermission'||key==='postsPermission'||key==='storiesPermission'?permissions.indexOf(body[key] as typeof permissions[number]):body[key] as boolean;
        if(policy[key]===value){this.pendingSettings.delete(key);continue;}
        const binding=JSON.stringify([session,key,value]);let pending=this.pendingSettings.get(key);
        if(pending?.key!==binding){const revision=Number(policy.revision);if(!Number.isSafeInteger(revision))throw Error('Invalid policy revision.');pending={key:binding,input:{requestId:newRequestId(),kind:kinds[key],targetIdentity:own,revision,value}};this.pendingSettings.set(key,pending);}
        await host.social.change(pending.input,requestOptions);current();this.pendingSettings.delete(key);
        policy=await readPolicy();current();
      }
      let chat=await host.profileChat.get(own,requestOptions);current();
      if('profileChatPermission' in body){
        const postingPolicy=permissions.indexOf(body['profileChatPermission'] as typeof permissions[number]);
        if((chat?.postingPolicy??2)!==postingPolicy){
          const key=JSON.stringify([session,chat?.scopeId??null,chat?.revision??null,postingPolicy]);
          if(this.pendingChatSetting?.key!==key)this.pendingChatSetting={key,requestId:newRequestId()};
          const requestId=this.pendingChatSetting.requestId;
          if(chat){const revision=Number(chat.revision);if(!Number.isSafeInteger(revision))throw Error('Invalid chat revision.');await host.profileChat.policy({requestId,scopeId:chat.scopeId,revision,postingPolicy},requestOptions);}
          else await host.profileChat.create({requestId,postingPolicy},requestOptions);
          current();this.pendingChatSetting=undefined;chat=await host.profileChat.get(own,requestOptions);current();
        }
      }
      return {settings:{dmPermission:permissions[policy.dmPermission],postsPermission:permissions[policy.postsPermission],
        storiesPermission:permissions[policy.storiesPermission],
        profileChatPermission:permissions[chat?.postingPolicy??2],postSharingEnabled:policy.postSharingEnabled,
        postViewCountsPublic:policy.postViewCountsPublic,followApprovalRequired:policy.followApprovalRequired}} as T;
    }
    if(route==='/users/me/preferences/channel-notifications'){
      const preferences=this.preferences(),requestOptions={signal:options.signal};let result;
      if(method==='GET')result=await preferences.notifications(requestOptions);
      else if(method==='PUT'){
        const body=options.body as {mutes?:unknown}|null;
        if(!body||Object.keys(body).some(key=>key!=='mutes')||!body.mutes||typeof body.mutes!=='object'||Array.isArray(body.mutes)||Object.values(body.mutes).some(value=>typeof value!=='number'))throw new ApiError('Invalid notification preferences.',400,'invalid_input',route,null);
        result=await preferences.setNotifications({mutes:body.mutes as Record<string,number>},requestOptions);
      }else throw new ApiError('Unsupported notification preference operation.',400,'invalid_input',route,null);
      options.signal?.throwIfAborted();
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return result as T;
    }
    if(route==='/users/me/preferences/emoji-usage'){
      const preferences=this.preferences(),requestOptions={signal:options.signal};let result;
      if(method==='GET')result=await preferences.emojiUsage(requestOptions);
      else if(method==='PUT'){
        const body=options.body;
        if(!body||typeof body!=='object'||Array.isArray(body))throw new ApiError('Invalid emoji usage.',400,'invalid_input',route,null);
        result=await preferences.setEmojiUsage({entries:body as Record<string,{count:number;score:number;lastUsedAt:number}>},requestOptions);
      }else throw new ApiError('Unsupported emoji usage operation.',400,'invalid_input',route,null);
      options.signal?.throwIfAborted();
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return result.entries as T;
    }
    const profilePosts=route.match(/^\/users\/(pid_[a-z2-7]{51}[aq])\/posts$/);
    if(profilePosts&&method==='GET'){
      const page=await (options.profilePostListing ?? centralHost().post.list({identityId:profilePosts[1],...(query.get('operationId')?{operationId:query.get('operationId')!}:{}),after:query.get('cursor')??'',sort:query.get('sort')??'curated',direction:query.get('direction')??'asc'},{signal:options.signal}));
      options.signal?.throwIfAborted();if(session!==this.sessionToken())throw new ConversationReadSupersededError();
      const limit=Number(query.get('limit'));
      const selected=Number.isInteger(limit)&&limit>0?page.items.slice(0,limit):page.items;
      // The host bounds each page to four posts. Resolve independent scopes
      // concurrently while preserving the server's pinned and sorted order.
      const items=await Promise.all(selected.map(async item=>{
        const existing = options.existingProfilePosts?.get(item.scopeId);
        if (existing && existing.userID === profilePosts[1] && existing.scopeRevision === Number(item.revision)) {
          return existing;
        }
        const host=centralHost(),read=await host.post.read({scopeId:item.scopeId},{signal:options.signal});
        options.signal?.throwIfAborted();if(session!==this.sessionToken())throw new ConversationReadSupersededError();
        const row=read.message;
        if(read.historyPending||!row||row.acceptedAtMs==null||read.updatedAtMs==null)throw new ApiError('Post history is still synchronizing.',503,'history_pending',route,null);
        const timestamp=Math.floor(row.acceptedAtMs/1000),media=[];
        // Bound host requests for large carousels and preserve slide order.
        for (let start=0; start<row.attachments.length; start+=4) {
          const batch = row.attachments.slice(start, start+4);
          const files = await Promise.all(batch.map(id => host.file.description(id,{signal:options.signal})));
          options.signal?.throwIfAborted();if(session!==this.sessionToken())throw new ConversationReadSupersededError();
          for (const [index,file] of files.entries()) {
            if(file.scopeId!==item.scopeId)throw new ApiError('Invalid post attachment.',502,'invalid_response',route,null);
            media.push({mediaID:batch[index],url:'',mimeType:file.mimeType,fileSizeBytes:file.plaintextBytes,position:start+index,processingProgress:100,processingStage:'ready',processingUpdatedAt:timestamp,uploadStatus:'ready'});
          }
        }
        let reactions:Record<string,string[]>={};
        if(read.reactionCount!=='0'){
          try{reactions=await this.namedReactions(item.scopeId,row.operationId,options.signal);}
          catch(error){
            options.signal?.throwIfAborted();
            if(item.followersOnly||!error||typeof error!=='object'||!('status' in error)||![403,503].includes(Number(error.status)))throw error;
          }
        }
        const own=Object.keys(reactions).length?await this.ownIdentity({signal:options.signal}):'';
        return {reactionSummaries:Object.fromEntries(Object.entries(reactions).map(([label,actors])=>[label,actors.length])),viewerReactions:Object.entries(reactions).filter(([,actors])=>actors.includes(own)).map(([label])=>label),scopeId:item.scopeId,scopeRevision:this.centralSequence(item.revision),userID:profilePosts[1],postID:row.operationId,description:row.text,audience:item.followersOnly?'followers':'anyone',nsfw:read.nsfw,spoilered:read.spoilered,
          state:'posted',progress:100,position:item.position??null,media,reactionCount:this.centralSequence(read.reactionCount),shareCount:this.centralSequence(read.shareCount),viewCount:read.viewCount,
          sharingEnabled:read.sharingEnabled,pinned:item.pinned,createdAt:timestamp,postedAt:timestamp,updatedAt:Math.floor(read.updatedAtMs/1000)};
      }));
      return {pinnedItems:[],items,cursor:selected.length<page.items.length?selected.at(-1)?.orderKey:page.next??null} as T;
    }
    if(route==='/users/me/preferences/post-draft'){
      const preferences=this.preferences(),requestOptions={signal:options.signal};let result;
      if(method==='GET')result=await preferences.postDraft(requestOptions);
      else if(method==='PUT'||method==='DELETE')result=await preferences.setPostDraft({draft:method==='DELETE'?null:options.body as NonNullable<Parameters<typeof preferences.setPostDraft>[0]['draft']>},requestOptions);
      else throw new ApiError('Unsupported draft operation.',400,'invalid_input',route,null);
      options.signal?.throwIfAborted();if(session!==this.sessionToken())throw new ConversationReadSupersededError();
      return result.draft as T;
    }
    if(route==='/users/me/preferences/pinned-channels'){
      const preferences=this.preferences(),requestOptions={signal:options.signal};let result;
      if(method==='GET')result=await preferences.pinnedChannels(requestOptions);
      else if(method==='PUT'){
        const body=options.body as {channelIDs?:unknown}|null;
        if(!body||Object.keys(body).some(key=>key!=='channelIDs')||!Array.isArray(body.channelIDs)||body.channelIDs.some(id=>typeof id!=='string'))throw new ApiError('Invalid pinned channels.',400,'invalid_input',route,null);
        result=await preferences.setPinnedChannels({channelIDs:body.channelIDs},requestOptions);
      }else throw new ApiError('Unsupported pinned-channel operation.',400,'invalid_input',route,null);
      options.signal?.throwIfAborted();
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return result as T;
    }
    if(route==='/users/me/preferences/nsfw-warnings'){
      const preferences=this.preferences(),requestOptions={signal:options.signal};let result;
      if(method==='GET')result=await preferences.contentWarnings(requestOptions);
      else if(method==='PUT'){
        const body=options.body as {disableAll?:unknown;channelIDs?:unknown}|null;
        if(!body||Object.keys(body).some(key=>!['disableAll','channelIDs'].includes(key))||typeof body.disableAll!=='boolean'||!Array.isArray(body.channelIDs)||body.channelIDs.some(id=>typeof id!=='string'))throw new ApiError('Invalid warning preferences.',400,'invalid_input',route,null);
        result=await preferences.setContentWarnings({disableAll:body.disableAll,channelIDs:body.channelIDs},requestOptions);
      }else throw new ApiError('Unsupported warning preference operation.',400,'invalid_input',route,null);
      options.signal?.throwIfAborted();
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return result as T;
    }
    if(route==='/users/me/notifications') {
      const host=centralHost(),requestOptions={signal:options.signal};
      let result:unknown;
      if(method==='GET') {
        if([...query.keys()].some(key=>!['limit','cursor'].includes(key)))throw new ApiError('Invalid notification query.',400,'invalid_input',route,null);
        const limit=Number(query.get('limit')??'5');let before=query.get('cursor');
        if(!Number.isInteger(limit)||limit<1||limit>100||before!==null&&!/^[1-9][0-9]{0,18}$/.test(before))throw new ApiError('Invalid notification page.',400,'invalid_input',route,null);
        const items=[];let cursor:string|null=null;
        for(let page=0;page<25;page++) {
          const response=await host.inbox.list({before,limit:Math.min(4,limit-items.length)},requestOptions);
          if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
          if(response.cursor===undefined)throw new ApiError('Invalid notification cursor.',502,'invalid_response',route,null);
          for (const item of response.items) {
            if ('scopeId' in item && typeof item.scopeId === 'string') {
              const name='communityName' in item && typeof item.communityName==='string' ? item.communityName : undefined;
              items.push({...item, community:{id:item.scopeId,name}});
            } else items.push(item);
          }
          cursor=response.cursor;
          if(cursor===null||items.length>=limit)break;
          if(cursor===before)throw new ApiError('Invalid notification cursor.',502,'invalid_response',route,null);
          before=cursor;
        }
        result={items,cursor};
      } else if(method==='PATCH') {
        const body=options.body as {read?:unknown;ids?:unknown}|null;
        if(!body||body.read!==true||Object.keys(body).some(key=>!['read','ids'].includes(key))||body.ids!==undefined&&(!Array.isArray(body.ids)||body.ids.some(id=>typeof id!=='string')))throw new ApiError('Invalid notification update.',400,'invalid_input',route,null);
        result=await host.inbox.update({action:body.ids===undefined?'read_all':'read',ids:(body.ids??[]) as string[]},requestOptions);
      } else if(method==='DELETE')result=await host.inbox.update({action:'clear',ids:[]},requestOptions);
      else throw new ApiError('Unsupported notification operation.',400,'invalid_input',route,null);
      options.signal?.throwIfAborted();
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      if(method!=='GET')this.realtime.publish({type:'profile.notifications.changed',occurredAt:Math.floor(Date.now()/1000),payload:{}});
      return result as T;
    }
    if(route==='/channels'&&method==='POST'&&(options.body as {kind?:unknown}|null)?.kind==='dm'){
      const body=options.body as Record<string,unknown>;
      if(Object.keys(body).some(key=>!['kind','dmType','name','restricted'].includes(key))||!['direct','group'].includes(body['dmType'] as string)||typeof body['name']!=='string'||body['restricted']!==true)
        throw new ApiError('Invalid conversation creation.',400,'invalid_input',route,null);
      const host=centralHost(),requestOptions={signal:options.signal};
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      const own=await this.ownIdentity(requestOptions);current();
      const key=JSON.stringify([session,body['dmType'],body['name']]);
      if(this.pendingConversation?.key!==key)this.pendingConversation={key,input:{requestId:newRequestId(),kind:body['dmType'] as 'direct'|'group',name:body['name']}};
      const pending=this.pendingConversation,created=await host.conversation.create(pending.input,requestOptions);current();
      // A first message can be sent before the channel view starts its normal sync.
      await host.message.sync(created.scopeId,requestOptions);current();
      const state=await host.conversation.state(created.scopeId,requestOptions);current();
      if(this.pendingConversation===pending)this.pendingConversation=undefined;
      return {channel:this.conversationChannel(created.scopeId,pending.input.name,state,own)} as T;
    }
    if(route==='/messages/batch-get'&&method==='POST'){
      const body=options.body as {items?:{channelID:string;messageID:string;sequence?:number}[]}|null;
      if(!Array.isArray(body?.items)||body.items.length>12||body.items.some(item=>!/^scope_[a-z2-7]{51}[aq]$/.test(item.channelID)||!/^op_[a-z2-7]{51}[aq]$/.test(item.messageID)))
        throw new ApiError('Invalid message reference.',400,'invalid_input',route,null);
      const host=centralHost(),requestOptions={signal:options.signal},own=await this.ownIdentity(requestOptions),items=[];
      for(const item of body.items){
        const result=await host.message.get(item.channelID,item.messageID,requestOptions);
        options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
        const row=result.message;
        if(row)items.push(await this.conversationMessage(item.channelID,own,row));
      }
      return {items,unprocessedKeys:[]} as T;
    }
    const forwardMessage=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/messages\/(op_[a-z2-7]{51}[aq])\/forward$/);
    if(forwardMessage&&method==='POST'){
      const body=options.body as {destinationChannelID?:unknown;message?:unknown}|null;
      if(!body||Object.keys(body).some(key=>!['destinationChannelID','message'].includes(key))||typeof body.destinationChannelID!=='string'||!/^scope_[a-z2-7]{51}[aq]$/.test(body.destinationChannelID)||body.message!==undefined&&body.message!=='')throw new ApiError('Unsupported forward input.',400,'invalid_input',route,null);
      const host=centralHost(),requestOptions={signal:options.signal},current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      const key=JSON.stringify([session,route,body.destinationChannelID]);let input=this.pendingMessageForwards.get(key);
      if(!input){if(this.pendingMessageForwards.size>=32)throw new ApiError('Too many pending forwards.',429,'limit',route,null);input={requestId:newRequestId(),sourceScopeId:forwardMessage[1],sourceOperationId:forwardMessage[2],targetScopeId:body.destinationChannelID};this.pendingMessageForwards.set(key,input);}
      const receipt=await host.forward.send(input,requestOptions);current();
      if(receipt.status!=='accepted'||!receipt.sequence)throw new ApiError('Forward is still pending.',503,'history_pending',route,null);
      await host.message.sync(input.targetScopeId,requestOptions);current();const own=await this.ownIdentity(requestOptions);current();
      const rows=await host.message.read(input.targetScopeId,requestOptions);current();const row=rows.messages.find(row=>row.sequence===receipt.sequence);
      if(!row)throw new ApiError('Forward is synchronizing.',503,'history_pending',route,null);
      const message=await this.conversationMessage(input.targetScopeId,own,row);current();this.pendingMessageForwards.delete(key);return {message} as T;
    }
    const messageObject=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/messages\/(op_[a-z2-7]{51}[aq])$/);
    if(messageObject&&['GET','PATCH','DELETE'].includes(method)){
      const [,scope,operation]=messageObject,host=centralHost(),requestOptions={signal:options.signal};
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      const own=await this.ownIdentity(requestOptions);current();
      const key=JSON.stringify([session,route,options.body??null]);
      const retryDelete=method==='DELETE'?this.pendingMessageDeletes.get(key):undefined;
      if(retryDelete){await host.message.remove(retryDelete,requestOptions);current();this.pendingMessageDeletes.delete(key);return undefined as T;}
      const row=(await host.message.get(scope,operation,requestOptions)).message;current();
      if(!row)throw new ApiError('Message not found.',404,'not_found',route,null);
      if(method==='GET')return {message:await this.conversationMessage(scope,own,row)} as T;
      if(method==='PATCH'){
        const reactionBody=options.body as {reaction?:{emoji?:unknown;active?:unknown}}|null;
        if(reactionBody&&Object.keys(reactionBody).length===1&&reactionBody.reaction){
          const reaction=reactionBody.reaction;
          if(Object.keys(reaction).some(key=>!['emoji','active'].includes(key))||typeof reaction.emoji!=='string'||typeof reaction.active!=='boolean')throw new ApiError('Invalid reaction.',400,'invalid_input',route,null);
          let input=this.pendingMessageReactions.get(key);
          if(!input){
            if(this.pendingMessageReactions.size>=32)throw new ApiError('Too many pending reactions.',429,'limit',route,null);
            const state=await host.message.reactions({scopeId:scope,operationId:operation,reaction:reaction.emoji},requestOptions);current();
            if(!('ownReaction' in state)||!state.ownReaction)throw new ApiError('Reaction state unavailable.',502,'invalid_response',route,null);
            input={requestId:newRequestId(),scopeId:scope,operationId:operation,revision:this.centralSequence(state.ownReaction.revision),reaction:reaction.emoji,active:reaction.active};this.pendingMessageReactions.set(key,input);
          }
          await host.message.react(input,requestOptions);current();
          // The row predates this reaction, so its zero marker is stale.
          const message=await this.conversationMessage(scope,own,{...row,lastReactionSequence:undefined});current();this.pendingMessageReactions.delete(key);return {message} as T;
        }
        const pinBody=options.body as {isPinned?:unknown}|null;
        if(pinBody&&Object.keys(pinBody).length===1&&typeof pinBody.isPinned==='boolean'){
          let input=this.pendingMessagePins.get(key);
          if(!input){if(this.pendingMessagePins.size>=32)throw new ApiError('Too many pending pin changes.',429,'limit',route,null);
            input={requestId:newRequestId(),scopeId:scope,operationId:operation,revision:this.centralSequence(row.pinState?.revision??'0'),active:pinBody.isPinned};this.pendingMessagePins.set(key,input);}
          await host.message.pin(input,requestOptions);current();
          await host.message.sync(scope,requestOptions);current();
          const updated=(await host.message.get(scope,operation,requestOptions)).message;current();
          if(!updated||updated.pinState?.active!==input.active)throw new ApiError('Pin is synchronizing.',503,'history_pending',route,null);
          this.pendingMessagePins.delete(key);return {message:await this.conversationMessage(scope,own,updated)} as T;
        }
        const body=options.body as {message?:unknown;attachmentIDs?:unknown}|null;
        if(!body||Object.keys(body).some(key=>!['message','attachmentIDs'].includes(key))||body.message!==undefined&&typeof body.message!=='string'||body.attachmentIDs!==undefined&&(!Array.isArray(body.attachmentIDs)||body.attachmentIDs.some(id=>typeof id!=='string')))
          throw new ApiError('Invalid edit.',400,'invalid_input',route,null);
        let input=this.pendingMessageEdits.get(key);
        if(!input){if(this.pendingMessageEdits.size>=32)throw new ApiError('Too many pending edits.',429,'limit',route,null);
          const shared=readSharedPostMessage(row.text);
          input={requestId:newRequestId(),scopeId:scope,operationId:operation,objectRevision:this.centralSequence(row.objectRevision),text:shared?sharedPostMessage(shared.ownerID,shared.postID,body.message as string??shared.text):body.message as string??row.text,...(body.attachmentIDs?{attachments:body.attachmentIDs as string[]}:{})};this.pendingMessageEdits.set(key,input);}
        await host.message.edit(input,requestOptions);current();
        await host.message.sync(scope,requestOptions);current();
        const updated=(await host.message.get(scope,operation,requestOptions)).message;current();
        if(!updated||this.centralSequence(updated.objectRevision)<=input.objectRevision)throw new ApiError('Edit is synchronizing.',503,'history_pending',route,null);
        this.pendingMessageEdits.delete(key);
        return {message:await this.conversationMessage(scope,own,updated)} as T;
      }
      let input=this.pendingMessageDeletes.get(key);
      if(!input){if(this.pendingMessageDeletes.size>=32)throw new ApiError('Too many pending deletes.',429,'limit',route,null);
        input={requestId:newRequestId(),scopeId:scope,operationId:operation,objectRevision:this.centralSequence(row.objectRevision)};this.pendingMessageDeletes.set(key,input);}
      await host.message.remove(input,requestOptions);current();this.pendingMessageDeletes.delete(key);return undefined as T;
    }
    const pinnedMessages=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/messages\/pinned$/);
    if(pinnedMessages&&method==='GET'){
      const scope=pinnedMessages[1],host=centralHost(),requestOptions={signal:options.signal};
      const own=await this.ownIdentity(requestOptions);
      const page=await host.message.pins({scopeId:scope,after:query.get('cursor')??''},requestOptions);
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      if(page.items.some(item=>item.historyPending||!item.message))throw new ApiError('Pinned history is synchronizing.',503,'history_pending',route,null);
      return {items:await Promise.all(page.items.map(item=>this.conversationMessage(scope,own,item.message!))),cursor:page.next??null} as T;
    }
    const conversationMessages=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/messages$/);
    if(conversationMessages&&(method==='GET'||method==='POST')){
      const scope=conversationMessages[1],host=centralHost(),requestOptions={signal:options.signal};
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      const own=await this.ownIdentity(requestOptions);current();
      if(method==='GET'){
        if(query.has('afterSequence')){
          const after=query.get('afterSequence')!;this.centralSequence(after);
          const page=await host.message.page({scopeId:scope,after},requestOptions);current();
          return {items:await Promise.all(page.messages.map(row=>this.conversationMessage(scope,own,row))),afterSequence:this.centralSequence(page.nextAfter),latestSequence:this.centralSequence(page.localThrough),hasMore:page.hasMoreCached,gap:null,cursor:null,newerCursor:page.hasMoreCached?page.nextAfter:null} as T;
        }
        let before=query.get('cursor');
        if(query.has('aroundMessageID')){
          const target=(await host.message.get(scope,query.get('aroundMessageID')!,requestOptions)).message;current();
          if(!target)throw new ApiError('Message not found.',404,'not_found',route,null);
          before=String(this.centralSequence(target.sequence)+1);
        }
        const page:Awaited<ReturnType<typeof host.message.history>> & {membershipEvents?:Array<{
          operationId:string;sequence:string;actorIdentity:string;acceptedAtMs?:number|null;memberIdentity:string;
          action:'added'|'removed'|'left';historyDays?:number|null;batchId?:string|null;
        }>} = await host.message.history({scopeId:scope,before},requestOptions);current();
        const messages=await Promise.all(page.messages.map(row=>this.conversationMessage(scope,own,row)));
        const pins=(page.pinEvents??[]).map(pin=>({messageID:pin.operationId,channelID:scope,messageSequence:this.centralSequence(pin.sequence),
          userID:pin.actorIdentity,pinTarget:pin.messageId,timestamp:Math.floor((pin.acceptedAtMs??0)/1000),message:'pinned a message.',isEdited:false,deliveryStatus:'delivered'}));
        const changes=(page.membershipEvents??[]).map(change=>({
          messageID:change.operationId,channelID:scope,messageSequence:this.centralSequence(change.sequence),
          userID:change.actorIdentity,timestamp:Math.floor((change.acceptedAtMs??0)/1000),
          membership:{action:change.action,historyDays:change.historyDays,batchId:change.batchId,userIDs:[change.memberIdentity]},
          message:change.action==='left'?'Left the chat.':change.action==='added'?'Added to the chat.':'Removed from the chat.',isEdited:false,deliveryStatus:'delivered',
        }));
        return {items:[...messages,...pins,...changes].sort((a,b)=>a.messageSequence-b.messageSequence),cursor:page.nextBefore??null,newerCursor:null} as T;
      }
      const body=options.body as {message?:unknown;attachmentIDs?:unknown;parentMessageID?:unknown;sharedPostID?:unknown;sharedPostOwnerID?:unknown;linkPreview?:unknown;expiresInSeconds?:number;viewOnce?:number[]}|null;
      if(!body||typeof body.message!=='string'||Object.keys(body).some(key=>!['message','attachmentIDs','parentMessageID','sharedPostID','sharedPostOwnerID','linkPreview','viewOnce','expiresInSeconds'].includes(key))
        ||(body.attachmentIDs!==undefined&&(!Array.isArray(body.attachmentIDs)||body.attachmentIDs.some(id=>typeof id!=='string')))
        ||(body.parentMessageID!==undefined&&typeof body.parentMessageID!=='string'))throw new ApiError('Unsupported message payload.',400,'invalid_input',route,null);
      const shared=body.sharedPostID!==undefined||body.sharedPostOwnerID!==undefined;
      if(shared&&(typeof body.sharedPostID!=='string'||typeof body.sharedPostOwnerID!=='string'||body.parentMessageID||(body.attachmentIDs as string[]|undefined)?.length))throw new ApiError('Invalid shared post.',400,'invalid_input',route,null);
      const requestId=new Headers(options.headers).get('Idempotency-Key');
      const key=requestId && /^[a-f0-9]{32}$/.test(requestId) ? null : JSON.stringify([session,scope,body]);
      let pending=key===null ? undefined : this.pendingConversationMessages.get(key);
      if(!pending){
        if(key!==null && this.pendingConversationMessages.size>=32)throw new ApiError('Too many pending messages.',429,'limit',route,null);
        const attachments=(body.attachmentIDs??[]) as string[];
        pending={requestId:key===null ? requestId! : newRequestId(),scopeId:scope,attachments,
          text:shared?sharedPostMessage(body.sharedPostOwnerID as string,body.sharedPostID as string,body.message):body.message,
          ...(body.expiresInSeconds?{expiresInSeconds:body.expiresInSeconds}:{}),
          ...(body.viewOnce?{viewOnce:body.viewOnce}:{}),
          ...(body.linkPreview?{linkPreview:readLinkPreview(body.linkPreview,body.message,attachments)}:{}),
          ...(body.parentMessageID?{replyTo:body.parentMessageID as string}:{})};
        if(key!==null)this.pendingConversationMessages.set(key,pending);
      }
      const sentAt=Date.now();
      let receipt;
      try {
        receipt=await host.message.send(pending,requestOptions);
      } catch(error) {
        current();
        if(!(error && typeof error==='object' && 'uncertain' in error && error.uncertain))throw error;
        const status=await host.message.status(pending.requestId,requestOptions).catch(()=>null);
        if(status?.status!=='accepted')throw error;
        receipt=status;
      }
      current();
      if(receipt.status!=='accepted'||!receipt.sequence)throw new ApiError('Message is still pending.',503,'pending',route,null);
      // The receipt and the watch carry the same operation in base64 and op_ form.
      // The watch supplies the authoritative timestamp and subsequent edits.
      const operation=Uint8Array.from(atob(receipt.operationId),c=>c.charCodeAt(0));
      if(operation.length!==32||receipt.scopeId!==scope||receipt.requestId!==pending.requestId)
        throw new ApiError('Invalid message receipt.',502,'invalid_response',route,null);
      if(key!==null)this.pendingConversationMessages.delete(key);
      return {message:{messageID:centralId('op_',operation),messageSequence:this.centralSequence(receipt.sequence),
        channelID:scope,userID:own,isOwnMessage:true,timestamp:Math.floor(sentAt/1000),deliveryStatus:'delivered',
        message:body.message,isEdited:false,linkPreview:pending.linkPreview,
        ...(shared?{sharedPostID:body.sharedPostID,sharedPostOwnerID:body.sharedPostOwnerID}:{}),
        ...(pending.replyTo?{parentMessageID:pending.replyTo}:{}),
        ...(pending.expiresInSeconds?{expiresAtMs:sentAt+pending.expiresInSeconds*1000}:{}),
        ...(pending.viewOnce?{galleryIDs:pending.attachments}:{attachmentIDs:pending.attachments})}} as T;
    }
    const conversationWatch=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/(watch|typing)$/);
    if(conversationWatch&&method==='POST'){
      const body=options.body as {active?:unknown}|null;
      if(!body||typeof body.active!=='boolean')throw new ApiError('Invalid activity request.',400,'invalid_input',route,null);
      if(conversationWatch[2]==='watch'&&!body.active){this.conversationWatches.get(conversationWatch[1])?.abort();this.conversationWatches.delete(conversationWatch[1]);return {watch:{stateVersion:''}} as T;}
      const host=centralHost(),scope=conversationWatch[1],requestOptions={signal:options.signal};
      if(conversationWatch[2]==='typing'){
        await host.signals.publish({scopeId:scope,kind:'typing',active:body.active},requestOptions);
        return undefined as T;
      }
      if(!this.conversationWatches.has(scope))await host.message.sync(scope,requestOptions);
      const state=await host.readState.get({scopeId:scope},requestOptions);
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      const own=await this.ownIdentity(requestOptions);
      options.signal?.throwIfAborted();if(session!==this.sessionToken())throw new ConversationReadSupersededError();
      this.watchConversation(scope,own,state.localThrough,session);
      return {watch:{stateVersion:state.localThrough}} as T;
    }
    const conversationDetail=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])$/);
    if(conversationDetail&&method==='GET'){
      const host=centralHost(),requestOptions={signal:options.signal},own=await this.ownIdentity(requestOptions);
      let after='';
      for(let pageNumber=0;pageNumber<64;pageNumber++){
        const page=await conversationPage(host,own,after,options.signal);
        options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
        const item=page.items.find(row=>row.scopeId===conversationDetail[1]);
        if(item)return {channel:this.conversationChannel(item.scopeId,item.name,item.state,own,item)} as T;
        if(!page.next)throw new ApiError('Conversation unavailable.',404,'not_found',route,null);
        after=page.next;
      }
      throw new ApiError('Conversation catalog limit exceeded.',503,'limit',route,null);
    }
    const departing=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/members\/(pid_[a-z2-7]{51}[aq])$/);
    if(departing&&method==='DELETE'){
      const scope=departing[1],host=centralHost(),requestOptions={signal:options.signal};
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      const own=await this.ownIdentity(requestOptions);current();
      if(own!==departing[2]){
        const key=JSON.stringify([session,scope,departing[2]]);let input=this.pendingConversationRemovals.get(key);
        if(!input){
          await host.message.sync(scope,requestOptions);current();
          const state=await host.conversation.state(scope,requestOptions);current();
          if(state.kind!=='group')throw new ApiError('Only group members can be removed.',400,'invalid_input',route,null);
          if(this.pendingConversationRemovals.size>=32)throw new ApiError('Too many pending removals.',429,'limit',route,null);
          input={requestId:newRequestId(),scopeId:scope,revision:this.centralSequence(state.revision),identityId:departing[2],action:'kick'};this.pendingConversationRemovals.set(key,input);
        }
        await host.member.remove(input,requestOptions);current();this.pendingConversationRemovals.delete(key);
        return undefined as T;
      }
      const key=JSON.stringify([session,scope]);let input=this.pendingConversationDepartures.get(key);
      if(!input){
        await host.message.sync(scope,requestOptions);current();
        const state=await host.conversation.state(scope,requestOptions);current();
        if(state.kind!=='group')throw new ApiError('Only group conversations can be left.',400,'invalid_input',route,null);
        if(this.pendingConversationDepartures.size>=32)throw new ApiError('Too many pending departures.',429,'limit',route,null);
        input={requestId:newRequestId(),scopeId:scope,revision:this.centralSequence(state.revision)};this.pendingConversationDepartures.set(key,input);
      }
      await host.conversation.leave(input,requestOptions);current();this.pendingConversationDepartures.delete(key);
      return undefined as T;
    }
    const membership=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/membership$/);
    if(membership&&method==='PATCH'){
      const body=options.body as {accepted?:unknown;ignored?:unknown}|null;
      if(!body||Object.keys(body).length!==1||(body.accepted!==true&&body.ignored!==true))throw new ApiError('Invalid membership response.',400,'invalid_input',route,null);
      const scope=membership[1],accept=body.accepted===true,host=centralHost(),requestOptions={signal:options.signal};
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      const own=await this.ownIdentity(requestOptions);current();
      const key=JSON.stringify([session,scope,accept]);let input=this.pendingMembershipResponses.get(key);
      if(!input){const state=await host.conversation.state(scope,requestOptions);current();
        if(this.pendingMembershipResponses.size>=32)throw new ApiError('Too many pending responses.',429,'limit',route,null);
        input={requestId:newRequestId(),scopeId:scope,revision:this.centralSequence(state.revision),accept};this.pendingMembershipResponses.set(key,input);}
      await host.conversation.respond(input,requestOptions);current();
      const state=await host.conversation.state(scope,requestOptions);current();
      const member=state.members.find(row=>row.identityId===own);
      if(!member)throw new ApiError('Membership unavailable.',403,'rejected',route,null);
      this.pendingMembershipResponses.delete(key);
      return {member:{channelMemberID:`${scope}:${own}`,channelID:scope,userID:own,creationTimestamp:null,accepted:member.accepted,
        ...(member.ignoredAt==null?{}:{ignoredAtMessageSequence:this.centralSequence(member.ignoredAt)})}} as T;
    }
    const conversationMemberRequest=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/members$/);
    if(conversationMemberRequest&&method==='GET'){
      if(query.get('cursor'))throw new ApiError('Invalid member cursor.',400,'invalid_input',route,null);
      const scope=conversationMemberRequest[1],state=await centralHost().conversation.state(scope,{signal:options.signal});
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return {items:state.members.map(member=>({channelMemberID:`${scope}:${member.identityId}`,channelID:scope,userID:member.identityId,
        creationTimestamp:null,accepted:member.accepted,...(member.ignoredAt==null?{}:{ignoredAtMessageSequence:this.centralSequence(member.ignoredAt)})})),cursor:null} as T;
    }
    if(conversationMemberRequest&&method==='POST'){
      const body=options.body as {userID?:unknown;batchId?:string;historyAccess?:{mode?:unknown;days?:number}}|null;
      const access=body?.historyAccess;
      const days=access?.mode==='from_now'?0:access?.mode==='all'?undefined:access?.days;
      if(!body||typeof body.userID!=='string'||Object.keys(body).some(key=>!['userID','historyAccess','batchId'].includes(key))
        ||!access||!['all','from_now','days'].includes(String(access.mode))
        ||Object.keys(access).some(key=>key!=='mode'&&!(key==='days'&&access.mode==='days'))
        ||(access.mode==='days'&&(!days||!Number.isSafeInteger(days)||days<1||days>3650))
        ||(days!==undefined&&!body.batchId))
        throw new ApiError('Invalid invitation history.',400,'invalid_input',route,null);
      const input={scopeId:conversationMemberRequest[1],recipientIdentity:body.userID,
        ...(body.batchId?{batchId:body.batchId}:{}),...(days!==undefined?{historyDays:days}:{})};
      const result=await centralHost().conversation.request(input,{signal:options.signal});
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return {invitation:{userID:result.recipientIdentity,pending:result.pending}} as T;
    }
    if(route==='/channel-read-states'&&method==='GET'&&query.get('kind')==='dm'){
      const host=centralHost(),requestOptions={signal:options.signal},own=await this.ownIdentity(requestOptions);
      // Reuse the inbox scan. Each read still checks current access at the host.
      const page=options.directScopeIds ? null : await host.conversation.list({after:query.get('cursor')??''},requestOptions);
      const ids=options.directScopeIds ?? page!.items.map(item=>item.scopeId);
      const items=[];
      for(let index=0;index<ids.length;index+=4){
        options.signal?.throwIfAborted();
        if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
        items.push(...await Promise.all(ids.slice(index,index+4).map(async scopeId=>
          this.centralReadState(scopeId,own,await host.readState.get({scopeId},requestOptions)))));
      }
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return {items,cursor:page?.next??null} as T;
    }
    const conversationRead=route.match(/^\/channels\/(scope_[a-z2-7]{51}[aq])\/read-state$/);
    if(conversationRead&&method==='PATCH'){
      const body=options.body as {lastReadSequence?:unknown}|null,sequence=body?.lastReadSequence;
      if(!body||Object.keys(body).length!==1||typeof sequence!=='number'||!Number.isSafeInteger(sequence)||sequence<0)throw new ApiError('Invalid read position.',400,'invalid_input',route,null);
      const host=centralHost(),requestOptions={signal:options.signal},scopeId=conversationRead[1],own=await this.ownIdentity(requestOptions);
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      let state=await host.readState.get({scopeId},requestOptions);current();
      if(sequence>this.centralSequence(state.read)){
        if(sequence>this.centralSequence(state.localThrough))throw new ApiError('Message history has not caught up.',409,'history_pending',route,null);
        const key=JSON.stringify([session,scopeId,sequence]);let pending=this.pendingReadStates.get(key);
        if(!pending){pending={requestId:newRequestId(),scopeId,revision:this.centralSequence(state.revision),read:sequence,delivered:Math.max(sequence,this.centralSequence(state.delivered))};this.pendingReadStates.set(key,pending);}
        await host.readState.set(pending,requestOptions);current();state=await host.readState.get({scopeId},requestOptions);current();this.pendingReadStates.delete(key);
      }
      return {readState:this.centralReadState(scopeId,own,state)} as T;
    }
    const contributionRoute=/^\/users\/(me|pid_[a-z2-7]{51}[aq])\/contributions(\/breakdown)?$/.exec(route);
    if(method==='GET'&&contributionRoute){
      const host=centralHost(),requestOptions={signal:options.signal};
      const identity=contributionRoute[1]==='me'?await this.ownIdentity(requestOptions):contributionRoute[1];
      const breakdown=Boolean(contributionRoute[2]);
      const result=await host.profile.contributions(identity,requestOptions);
      if(breakdown&&result.visibility!=='all')throw new ApiError('Only you can view your contribution breakdown.',403,'forbidden',route,null);
      const names=new Map<string,string>();
      if(breakdown&&result.items.some(row=>row.scopeId)){
        for(const item of (await host.community.list(requestOptions)).communities){
          if(item.name)names.set(item.scopeId,item.name);
        }
      }
      options.signal?.throwIfAborted();
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      const total={messages:0,reactions:0,posts:0},other={...total};
      const communities=[];
      for(const {scopeId,counts:{messages,reactions,posts}} of result.items){
        const counts={messages,reactions,posts};
        const name=names.get(scopeId);
        for(const key of ['messages','reactions','posts'] as const){
          total[key]+=counts[key];
          if(!name)other[key]+=counts[key];
        }
        if(name)communities.push({communityId:scopeId,name,counts});
      }
      return (breakdown?{communities,other,total}:{...total,total:Object.values(total).reduce((a,b)=>a+b,0),visibility:result.visibility}) as T;
    }
    const profileChatBody=method==='POST' ? options.body as {kind?:unknown;profileUserID?:unknown}|null : null;
    const createProfileChat=profileChatBody?.kind==='profile_chat';
    if(route==='/channels'&&((method==='GET'&&query.get('kind')==='profile_chat')||createProfileChat)){
      const identity=createProfileChat?profileChatBody.profileUserID:query.get('profileUserID');
      if(typeof identity!=='string'||!/^pid_[a-z2-7]{51}[aq]$/.test(identity)||query.get('cursor'))throw new ApiError('Invalid profile chat lookup.',400,'invalid_input',route,null);
      const host=centralHost(),requestOptions={signal:options.signal};
      const own=await this.ownIdentity(requestOptions);
      if(createProfileChat&&identity!==own)throw new ApiError('Only the owner can create profile chat.',403,'forbidden',route,null);
      let chat=await host.profileChat.get(identity,requestOptions);
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      current();
      if(createProfileChat&&!chat){
        const key=JSON.stringify([session,identity]);
        if(this.pendingChatCreation?.key!==key)this.pendingChatCreation={key,requestId:newRequestId()};
        await host.profileChat.create({requestId:this.pendingChatCreation.requestId,postingPolicy:2},requestOptions);
        current();
        chat=await host.profileChat.get(identity,requestOptions);
        current();
        if(!chat)throw new ApiError('Profile chat could not be loaded.',503,'unavailable',route,null);
        this.pendingChatCreation=undefined;
      }
      // A disabled chat can still have a scope from an earlier visit.
      if(chat?.postingPolicy===2 && identity!==own)return {items:[],cursor:null} as T;
      let canPost=identity===own;
      if(chat&&identity!==own){
        const key=JSON.stringify([session,identity,chat.scopeId]);
        if(this.pendingChatJoin?.key!==key)this.pendingChatJoin={key,requestId:newRequestId()};
        await host.profileChat.join({requestId:this.pendingChatJoin.requestId,identityId:identity},requestOptions);
        canPost=chat.postingPolicy===0||chat.postingPolicy===1&&(await host.social.pair(identity,requestOptions)).following;
        options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      }
      const channel=chat?{channelID:chat.scopeId,kind:'profile_chat',profileUserID:identity,ownerUserID:identity,
        name:'Profile chat',creationTimestamp:null,position:0,restricted:false,callingEnabled:false,anonymousMode:false,nsfw:false,
        currentUserPermissions:centralConversationPermissions(canPost,identity===own)}:null;
      return (createProfileChat?{channel}:{items:channel?[channel]:[],cursor:null}) as T;
    }
    if(route==='/channels'&&method==='GET'&&query.get('kind')==='dm'){
      const host=centralHost(),requestOptions={signal:options.signal};
      const own=await this.ownIdentity(requestOptions);
      const page=await conversationPage(host,own,query.get('cursor')??'',options.signal);
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      const items=await Promise.all(page.items.map(async item=>{
        const channel=this.conversationChannel(item.scopeId,item.name,item.state,own,item);
        // Only ignored requests need a message sequence to decide visibility.
        // The sidebar loads previews independently once the catalog is visible.
        if(channel.currentUserIgnoredAtMessageSequence===undefined)return channel;
        const messages=await host.conversation.messages(item.scopeId,requestOptions);
        return {...channel,latestMessageSequence:this.centralSequence(messages.messages.at(-1)?.sequence??'0')};
      }));
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return {items,cursor:page.next} as T;
    }
    if(route==='/users'&&method==='GET'){
      if([...query.keys()].some(key=>!['nameContains','usernameContains','limit','cursor','fields'].includes(key))||query.has('nameContains')&&query.has('usernameContains'))throw new ApiError('Unsupported profile search.',400,'invalid_input',route,null);
      const limit=Number(query.get('limit')??2);
      if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new ApiError('Invalid profile page.',400,'invalid_input',route,null);
      const page=await centralHost().profile.search({q:query.get('nameContains')??query.get('usernameContains')??'',after:query.get('cursor')??'',limit:Math.min(2,limit)},{signal:options.signal});
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      if(page.items.some(profile=>!profile.keyBindingVerified||!profile.listed))throw new ApiError('Unverified profile directory.',502,'invalid_response',route,null);
      return {items:page.items.map(profile=>({profilePicture:{},...centralProfileAppearance(profile.appearance),userID:profile.identityId,username:profile.username,displayName:profile.displayName,description:profile.bio,creationTimestamp:profileRegistrationSeconds(profile)})),cursor:page.next||null} as T;
    }
    if(route==='/users/me/link'&&method==='GET'){
      const own=await centralHost().profile.getPublic({signal:options.signal});
      options.signal?.throwIfAborted();
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      return {link:`https://pulchra.mors/a/u/${own.username}`} as T;
    }
    if((route==='/users/me'&&method==='PATCH')||(route==='/users'&&method==='POST')){
      const body=options.body as Record<string,unknown>|null;
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['username','displayName','description','fields','clearFields','profilePicture','profileTheme','displayNameStyle','typingIndicator'].includes(key)))throw new ApiError('This profile field requires its central contract.',400,'unsupported_field',route,null);
      if(body['clearFields']!==undefined&&(!Array.isArray(body['clearFields'])||body['clearFields'].some(field=>!['description','displayNameStyle','profilePicture.imageMediaID'].includes(field))))throw new ApiError('Unsupported profile field.',400,'unsupported_field',route,null);
      const host=centralHost(),requestOptions={signal:options.signal},own=await host.account.profile(requestOptions);
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};current();
      if(own.phase==='not_enrolled'||!own.identityId)throw new ApiError('Connect this account before publishing a profile.',403,'not_enrolled',route,null);
      const old=own.profile,revision=Number(old?.revision??'0');
      if(!Number.isSafeInteger(revision)||revision<0)throw new ApiError('Invalid profile revision.',502,'invalid_response',route,null);
      const key=JSON.stringify([session,method,options.body]);let pending=this.pendingProfile;
      if(!pending||pending.key!==key){
        const username=body['username']??old?.username??own.username,displayName=body['displayName']??old?.displayName??username;
        const bio=Array.isArray(body['clearFields'])&&body['clearFields'].includes('description')?'':body['description']===null?'':body['description']??old?.bio??'';
        if(typeof username!=='string'||typeof displayName!=='string'||typeof bio!=='string')throw new ApiError('Invalid profile fields.',400,'invalid_input',route,null);
        const appearance={...centralProfileAppearance(old?.appearance)};
        for(const field of ['profilePicture','profileTheme','displayNameStyle','typingIndicator'])if(body[field]!==undefined){
          if(body[field]===null)delete appearance[field];
          else if(field==='profilePicture')appearance[field]={...(appearance[field] as Record<string,unknown>??{}),...(body[field] as Record<string,unknown>)};
          else appearance[field]=body[field];
        }
        if(Array.isArray(body['clearFields'])&&body['clearFields'].includes('displayNameStyle'))delete appearance['displayNameStyle'];
        const picture=appearance['profilePicture'] as Record<string,unknown>|undefined;
        if(picture&&(picture['imageMediaID']===null||Array.isArray(body['clearFields'])&&body['clearFields'].includes('profilePicture.imageMediaID')))delete picture['imageMediaID'];
        pending=this.pendingProfile={key,input:{requestId:newRequestId(),revision,username,displayName,bio,appearance,listed:old?.listed??true}};
      }
      try{await host.profile.setPublic(pending.input,requestOptions);current();}
      catch(error){if(!(error as {uncertain?:boolean}).uncertain&&this.pendingProfile===pending)this.pendingProfile=null;throw error;}
      const profile=await host.profile.getPublic(requestOptions);current();
      if(this.pendingProfile===pending)this.pendingProfile=null;
      return {profile:{...centralProfileAppearance(profile.appearance),userID:profile.identityId,username:profile.username,displayName:profile.displayName,description:profile.bio,creationTimestamp:own.registeredAtUnixMs==null?null:Math.floor(own.registeredAtUnixMs/1000)}} as T;
    }
    const socialTarget=route.match(/^\/users\/(pid_[a-z2-7]{52})\/(block|follow)$/);
    const removeFollower=route.match(/^\/users\/me\/followers\/(pid_[a-z2-7]{52})$/);
    if((socialTarget&&['GET','POST','DELETE'].includes(method))||(removeFollower&&method==='DELETE')){
      const host=centralHost(),targetIdentity=(socialTarget??removeFollower)![1],requestOptions={signal:options.signal};
      const own=await this.ownIdentity(requestOptions);
      const current=()=>{options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();};
      current();
      if(method!=='GET'){
        const key=JSON.stringify([session,method,route]);
        let pending=this.pendingSocial;
        if(!pending||pending.key!==key){
          const pair=await host.social.pair(targetIdentity,requestOptions);current();
          const revision=Number(pair.revision);if(!Number.isSafeInteger(revision)||revision<0)throw new ApiError('Invalid relationship revision.',502,'invalid_response',route,null);
          pending=this.pendingSocial={key,input:{requestId:newRequestId(),kind:removeFollower?'follower.remove':socialTarget![2]==='block'?'block.set':'follow.set',targetIdentity,revision,value:method==='POST'}};
        }
        try{await host.social.change(pending.input,requestOptions);current();}
        catch(error){if(!(error as {uncertain?:boolean}).uncertain&&this.pendingSocial===pending)this.pendingSocial=null;throw error;}
        if(this.pendingSocial===pending)this.pendingSocial=null;
      }
      const relationshipKey = session + ':' + targetIdentity;
      if (method !== 'GET') this.relationshipReads.delete(relationshipKey);
      const relationship = targetIdentity === own ? null : (
        method === 'GET' && !options.signal
          ? this.readRelationship(relationshipKey, targetIdentity)
          : host.social.pair(targetIdentity, requestOptions)
      );
      // The server deliberately does not disclose another account's block list.
      if(socialTarget?.[2]==='block'){
        const pair=await relationship;
        current();
        return {block:{userID:targetIdentity,isBlockedByMe:pair?.blockedByMe??false,interactionBlocked:pair?.blockedByMe??false}} as T;
      }
      const [pair,followers,following]=await Promise.all([
        relationship,
        host.social.edges({identityId:targetIdentity,kind:'followers',after:'',limit:1},requestOptions),
        host.social.edges({identityId:targetIdentity,kind:'following',after:'',limit:1},requestOptions),
      ]);
      current();
      return {follow:{userID:targetIdentity,isFollowing:pair?.following??false,requestPending:pair?.outgoingPending??false,followerCount:Number(followers.totalCount),followingCount:Number(following.totalCount)}} as T;
    }
    const socialList=route.match(/^\/users\/(pid_[a-z2-7]{52})\/(followers|following|requests|sentRequests)$/);
    if(socialList&&method==='GET'){
      const limit=Number(query.get('limit')??50),after=query.get('cursor')??'';
      if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new ApiError('Invalid list limit.',400,'invalid_input',route,null);
      if((socialList[2]==='requests'||socialList[2]==='sentRequests')&&socialList[1]!==await this.ownIdentity({signal:options.signal}))throw new ConversationReadSupersededError();
      const result=await centralHost().social.edges({identityId:socialList[1],kind:socialList[2],after,limit:Math.min(limit,4)},{signal:options.signal});
      options.signal?.throwIfAborted();if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      const lastPage=result.items.length<Math.min(limit,4)||(!after&&result.items.length===Number(result.totalCount));
      return {items:result.items.map(userID=>({userID})),cursor:lastPage?null:result.next??null} as T;
    }
    const followRequest=route.match(/^\/users\/me\/follow-requests\/(pid_[a-z2-7]{52})$/);
    if(followRequest&&(method==='POST'||method==='DELETE')) {
      const cancel=method==='DELETE';
      const body=options.body as {approve?:unknown}|null;
      const value=cancel?false:body?.approve;
      if(typeof value!=='boolean'||(!cancel&&Object.keys(body??{}).length!==1))throw new ApiError('Invalid follow decision.',400,'invalid_input',route,null);
      const host=centralHost(),requestOptions={signal:options.signal},targetIdentity=followRequest[1];
      const pair=await host.social.pair(targetIdentity,requestOptions);
      // A late cancellation must never unfollow an already approved request.
      if(!(cancel?pair.outgoingPending:pair.incomingPending)||session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      const revision=Number(pair.revision);if(!Number.isSafeInteger(revision))throw new ApiError('Invalid relationship revision.',502,'invalid_response',route,null);
      const result=await host.social.change({requestId:newRequestId(),kind:cancel?'follow.set':'follow.decide',targetIdentity,revision,value},requestOptions);
      if(session!==this.sessionToken()||!this.login.sessionActive())throw new ConversationReadSupersededError();
      this.realtime.publish({type:'profile.notifications.changed',occurredAt:Math.floor(Date.now()/1000),payload:{}});return result as T;
    }
    options.signal?.throwIfAborted();
    missingStandardLibraryIntegration.set('social.request');
    throw new ApiError('This profile operation is unavailable.',503,'unavailable','',null);
  }
}
