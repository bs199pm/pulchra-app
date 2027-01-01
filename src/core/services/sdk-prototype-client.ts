import {IMAGE_INPUT_ACCEPT, imageInputType, prepareImageInput} from '@core/utils/image-input';
import {centralInviteUri, parseCentralInvite, parseInviteLink, resolveCentralInvite} from './central-invite-uri';
import {jsonByteLength} from '@core/services/sdk-json';
import {reportError} from '@core/services/report-error';
import { Injectable, Provider, InjectionToken, inject } from '@angular/core';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import type {HostResponse} from '@pulchra/standard-library/browser';

import {BROWSER_FILE_SELECT, fileBase64} from './browser-files';
import {CommunityImageCropService} from './community-image-crop';
import {accountTransition, type SdkCallContext} from './standard-library-bridge';
import {
  AutomaticSetupState,
  CommunityJoinRequest,
  CommunityJoinPreview,
  CommunityImageContent,
  CommunityImagePickResult,
  CommunityInviteSummary,
  CommunityInviteApprovalMode,
  CommunityRealtimeProfile,
  CommunityPresence,
  CommunitySummary,
  CommunityBrandingUpdate,
  CreateLocalCommunityInput,
  InvitationTransferResult,
  PROTOTYPE_CLIENT,
  PrototypeClient,
  PublicCommunitySearch,
  PrototypeNodeStatus,
  PrototypeProfileState,
  PrototypeSyncEvidence,
} from '@core/interfaces/prototype-api';

export const COMMUNITY_CATALOG_HOST=new InjectionToken<typeof centralHost>('COMMUNITY_CATALOG_HOST',{providedIn:'root',factory:()=>centralHost});

// A saved selection can outlive membership. Keep explicit selection and sync strict.
async function savedSelection(host:Pick<ReturnType<typeof centralHost>,'community'>){
  return host.community.selection().catch(error=>{
    if(error?.status===403)return {scopeId:null};
    throw error;
  });
}

export const MAX_PROTOTYPE_REQUEST_BYTES = 16 * 1024;
export const MAX_PROTOTYPE_RESPONSE_BYTES = 64 * 1024;
export const MAX_COMMUNITY_IMAGE_RESPONSE_BYTES = 12 * 1024 * 1024;
export const MAX_COMMUNITY_INVITE_RESPONSE_BYTES = 512 * 1024;
export const MAX_AUTOMATIC_SETUP_RESPONSE_BYTES = 20 * 1024 * 1024;

type Validator<T> = (value: unknown) => value is T;
type CentralCommunity = HostResponse<'GET /v1/communities/{scope}'>;
const textEncoder = new TextEncoder();

export class PrototypeBoundaryError extends Error {
  override readonly name = 'PrototypeBoundaryError';

  constructor(readonly kind: 'invalid_input' | 'unavailable' | 'conflict') {
    super('The experimental native operation could not be completed.');
  }
}

export const REALTIME_HOST = new InjectionToken<() => Pick<ReturnType<typeof centralHost>, 'community'|'signals'|'server'>>('REALTIME_HOST',{providedIn:'root',factory:()=>centralHost});

@Injectable()
export class SdkPrototypeClient implements PrototypeClient {
  private readonly invoke = inject(SDK_REQUEST);
  private readonly selectFile = inject(BROWSER_FILE_SELECT);
  private readonly imageCrop = inject(CommunityImageCropService);
  private selectionRevision=0;
  private pendingCreation?: {key:string;rootRequest:string;channelRequest:string;parentRevision?:number};
  private appearanceWrite:{epoch:typeof accountTransition;fingerprint:string;input:Parameters<ReturnType<typeof centralHost>['community']['setAppearance']>[0];assets:{avatar?:string;banner?:string}}|null=null;
  private inspectedJoin: {epoch:typeof accountTransition;uri:string;token:Pick<ReturnType<typeof parseCentralInvite>,'scopeId'|'serverUrl'|'networkId'|'token'|'previewCapability'>;state:AutomaticSetupState;requestId:string|null}|null=null;
  private inviteMutationEpoch=accountTransition;
  private readonly inviteMutations=new Map<string,{args:string;input:Parameters<ReturnType<typeof centralHost>['invite']['change']>[0]}>();

  private catalogLoad: {stamp:string;promise:Promise<CommunitySummary[]>}|null=null;

  private readonly catalogHost=inject(COMMUNITY_CATALOG_HOST);

  private readonly appearanceReads = new Map<string, ReturnType<ReturnType<typeof centralHost>['community']['appearance']>>();

  private readAppearance(scope: string) {
    const key = `${accountTransition}:${this.selectionRevision}:${scope}`;
    const pending = this.appearanceReads.get(key);
    if (pending) return pending;
    const read = this.catalogHost().community.appearance(scope).finally(() => this.appearanceReads.delete(key));
    this.appearanceReads.set(key, read);
    return read;
  }

  async profileState(selectedScope?: string, selectedCard?: CommunitySummary): Promise<PrototypeProfileState> {
    const transition=accountTransition,revision=this.selectionRevision,host=this.catalogHost();
    const status=await host.account.status();
    const session=status.kind==='enrollment_required'?null:await host.account.session();
    if(transition!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    // An unlocked account is not a selected community. Scope presentation is
    // supplied by community selection, never by invented peer/profile state.
    const base:PrototypeProfileState={state:session===null?'missing':session.phase==='authenticated'?'ready':'locked',
      disposable:false,community_name:null,network_id:null,identity_id:null,device_id:null,default_channel_id:null};
    if(base.state!=='ready')return base;
    const scopeId=selectedScope ?? (await savedSelection(host)).scopeId;
    if(transition!==accountTransition||revision!==this.selectionRevision)throw new PrototypeBoundaryError('unavailable');
    if(scopeId===null)return base;
    if(!scopeId)throw new PrototypeBoundaryError('unavailable');
    const [name,remote]=await Promise.all([
      selectedCard?.community_id===scopeId&&selectedCard.admission_state==='active'
        ? selectedCard.community_name : this.readAppearance(scopeId).then(value=>value.details.name,async error=>{
          if(error?.status!==403)throw error;
          const card=(await this.listCommunities(selectedScope)).find(row=>row.community_id===scopeId&&row.admission_state==='active');
          if(!card)throw error;
          return card.community_name;
        }),
      host.server.session(),
    ]);
    if(transition!==accountTransition||revision!==this.selectionRevision)throw new PrototypeBoundaryError('unavailable');
    return {...base,community_name:name,network_id:scopeId,
      identity_id:remote.identityId,device_id:remote.deviceId};
  }

  async restoreBoard(communityId: string): Promise<CommunitySummary[]> {
    // The initial URL can identify a board before this device has a saved
    // selection. Verify its membership before changing the native preference.
    const account = accountTransition, revision = this.selectionRevision;
    const [saved, rows] = await Promise.all([
      savedSelection(this.catalogHost()),
      this.listCommunities(communityId, true).catch(error => {
        if (error?.status === 403) return [];
        throw error;
      }),
    ]);
    if (account !== accountTransition || revision !== this.selectionRevision) throw new PrototypeBoundaryError('unavailable');
    const card = rows.find(row => row.community_id === communityId && row.admission_state === 'active');
    if (!card) return this.listCommunities(undefined, true);
    if (saved.scopeId !== communityId) await this.selectCommunity(communityId, card);
    return [card];
  }

  // Tie the in-flight presentation to the exact verified card, never to a
  // reusable scope ID that could survive a lock or account switch.
  private readonly openingCards = new WeakMap<CommunitySummary, Promise<CommunitySummary>>();
  loginBranding(card: CommunitySummary) { return this.openingCards.get(card); }

  listCommunities(selectedScope?: string, forLogin = false, onSelection?: (scope:string)=>void): Promise<CommunitySummary[]> {
    const catalogStamp=()=>JSON.stringify([accountTransition,this.selectionRevision,selectedScope,forLogin]);
    const stamp=catalogStamp();
    if(this.catalogLoad?.stamp===stamp)return this.catalogLoad.promise;
    const promise:Promise<CommunitySummary[]>=(async()=>{
      const host=this.catalogHost();
      const [selection,fullCatalog]=await Promise.all([
        selectedScope ? {scopeId:selectedScope} : savedSelection(host),
        forLogin ? null : host.community.list(),
      ]);
      if(selection.scopeId===undefined)throw new PrototypeBoundaryError('unavailable');
      const rows:CommunitySummary[]=[];
      if(forLogin && selection.scopeId){
        if (!selectedScope && stamp===catalogStamp()) onSelection?.(selection.scopeId);
        // Fetch the selected theme alongside membership. Artwork and counts can wait.
        const appearanceRead=this.readAppearance(selection.scopeId).catch(()=>null);
        const selected=await host.community.get(selection.scopeId);
        if(selected.scopeId!==selection.scopeId)throw new PrototypeBoundaryError('unavailable');
        if(selected.kind==='community' && selected.status==='accepted' && selected.metadataState!=='pending'){
          const card=await this.centralCommunity(selected,selection.scopeId,true);
          if(stamp!==catalogStamp())throw new PrototypeBoundaryError('unavailable');
          const epoch=accountTransition;
          this.openingCards.set(card,appearanceRead.then(async appearance=>{
            if(epoch!==accountTransition || appearance?.scopeId!==selected.scopeId)return card;
            const image=async(kind:'avatar'|'banner',file?:string|null)=>{
              if(!file)return null;
              const result=await this.communityImage(selected.scopeId,kind,file).catch(()=>null);
              return result?.kind==='available'?result.data_url:null;
            };
            const {themeColor,avatarFileId,bannerFileId}=appearance.details;
            const [avatar_url,banner_url]=await Promise.all([image('avatar',avatarFileId),image('banner',bannerFileId)]);
            return {...card,theme_color:themeColor,branding_revision:appearance.brandingRevision,
              has_avatar:!!avatarFileId,has_banner:!!bannerFileId,avatar_url,banner_url};
          }));
          return [card];
        }
      }
      const catalog=fullCatalog??await host.community.list();
      for(const community of catalog.communities){
        if(community.kind!=='community'&&community.kind!=='unknown')continue;
        const card=await this.centralCommunity(community,selection.scopeId).catch(async error=>{
          if(error?.status!==403||community.scopeId===selection.scopeId)throw error;
          // Cached rows can survive a kick. Confirm scope denial before omitting one.
          const accessible=await host.community.get(community.scopeId).catch(detailError=>{
            if(detailError?.status===403)return null;
            throw detailError;
          });
          if(accessible)throw error;
          return null;
        });
        if(card)rows.push(card);
        if(rows.length>32)throw new PrototypeBoundaryError('unavailable');
      }
      if(stamp!==catalogStamp())throw new PrototypeBoundaryError('unavailable');
      if(jsonByteLength(rows)>MAX_PROTOTYPE_RESPONSE_BYTES)throw new PrototypeBoundaryError('unavailable');
      return rows;
    })().finally(()=>{if(this.catalogLoad?.promise===promise)this.catalogLoad=null;});
    this.catalogLoad={stamp,promise};return promise;
  }

  private async centralCommunity(row:CentralCommunity,selected:string|null,deferCounts=false):Promise<CommunitySummary>{
    const host=this.catalogHost(),scope=row.scopeId;
    if(row.status==='accepted'&&row.metadataState==='pending'&&row.name===null){
      // Central membership discovery is not possession of private metadata/keys.
      // Reuse the existing syncing card without inventing dates, counts or branding.
      return {community_id:scope,network_id:scope,community_name:'Encrypted community',
        description:'Waiting for encryption keys from an approved device.',created_at_unix_ms:null,
        member_count:null,unread_count:null,has_avatar:false,has_banner:false,
        admission_state:'syncing',active:false};
    }

    const metadata=row.kind==='community'&&row.name!==null&&row.description!=null&&row.createdAtUnixMs!=null?row:await host.community.get(scope);
    if(metadata.scopeId!==scope)throw new PrototypeBoundaryError('unavailable');
    if(metadata.kind==='community'&&metadata.status==='pending'&&metadata.metadataState==='pending'&&metadata.name===null){
      // get() verified current access and the signed creation event. After a
      // rotation the new member can lack the key for that event's metadata.
      // Use the verified invite for display only, never to authorize access.
      const admission=(await this.outgoingInvitations()).find(item=>
        item.scopeId===scope&&item.observedStatus==='admitted'&&item.keyStatus==='ready'&&item.preview?.preview);
      const preview=admission&&this.pendingInvitationState(admission)?.preview;
      if(preview)return {community_id:scope,network_id:scope,community_name:preview.community_name,
        description:preview.description,created_at_unix_ms:preview.created_at_unix_ms,
        member_count:null,unread_count:null,has_avatar:false,has_banner:false,
        admission_state:'active',active:scope===selected};
    }
    if(metadata.kind!=='community'||metadata.status!=='accepted'||metadata.name==null||metadata.description==null||metadata.createdAtUnixMs==null||
      (metadata.visibility!=='private'&&metadata.visibility!=='public')||!boundedString(metadata.name,128)||
      !boundedString(metadata.description,2048,true)||!safeUnsigned(metadata.createdAtUnixMs))throw new PrototypeBoundaryError('unavailable');

    // Membership comes from the authenticated catalog. A failed aggregate read
    // can leave the counts unknown while the community and its appearance are available.
    const readSummary=()=>host.community.summary(scope).catch((error:unknown)=>{
      const status=(error as {status?:number}|null)?.status;
      if(status===403 || status===429 || (status!==undefined && status>=500))return null;
      throw error;
    });
    let summary=deferCounts?null:await readSummary();
    if(summary && summary.brandingState!=='available'){await host.message.sync(scope);summary=await readSummary();}
    if(summary && (summary.brandingState!=='available'||summary.hasAvatar==null||summary.hasBanner==null||summary.brandingRevision==null||
      !safeUnsigned(summary.memberCount)||(summary.unreadState==='pending'?summary.unreadCount!==null:!safeUnsigned(summary.unreadCount)||summary.unreadCount!>100))){
      throw new PrototypeBoundaryError('unavailable');
    }
    // Older hosts reject appearance after a kick rotates the community key.
    // Require a fresh authorized summary before using the catalog's metadata.
    // On login get() has just verified membership and returned the current
    // metadata. The full catalog refresh supplies artwork afterwards.
    const appearance=deferCounts?null:await this.readAppearance(scope).catch(error=>{
      if(error?.status!==403||summary?.scopeId!==scope)throw error;
      return null;
    });
    if(!appearance)return {community_id:scope,network_id:scope,community_name:metadata.name,description:metadata.description,
      created_at_unix_ms:metadata.createdAtUnixMs,visibility:metadata.visibility,has_avatar:false,has_banner:false,
      member_count:summary?.memberCount??null,unread_count:summary?.unreadCount??null,admission_state:'active',active:scope===selected};
    return {community_id:scope,network_id:scope,community_name:appearance.details.name,description:appearance.details.description,
      created_at_unix_ms:metadata.createdAtUnixMs,visibility:metadata.visibility,has_avatar:appearance.details.avatarFileId!==null,has_banner:appearance.details.bannerFileId!==null,
      branding_revision:appearance.brandingRevision,can_edit_branding:appearance.canManage,theme_color:appearance.details.themeColor,member_count:summary?.memberCount??null,unread_count:summary?.unreadCount??null,
      admission_state:'active',active:scope===selected};
  }

  async updateCommunityBranding(update: CommunityBrandingUpdate): Promise<void> {
    prepareRequest(update, isCommunityBrandingUpdate, 15 * 1024 * 1024);
    const epoch=accountTransition,fingerprint=JSON.stringify(update),host=this.catalogHost();
    if(this.appearanceWrite?.epoch!==epoch||this.appearanceWrite.fingerprint!==fingerprint){
      const current=await host.community.appearance(update.community_id);
      if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
      if(current.brandingRevision!==update.expected_revision)throw new PrototypeBoundaryError('conflict');
      if(!current.canManage)throw new PrototypeBoundaryError('unavailable');
      this.appearanceWrite={epoch,fingerprint,input:{requestId:newRequestId(),scopeId:update.community_id,revision:Number(current.revision),details:{name:update.name,description:update.description,themeColor:update.theme_color??current.details.themeColor,avatarFileId:current.details.avatarFileId,avatarStillFileId:current.details.avatarStillFileId,bannerFileId:current.details.bannerFileId,bannerStillFileId:current.details.bannerStillFileId}},assets:{}};
    }
    const pending=this.appearanceWrite;
    const current=()=>{if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');};
    for(const kind of ['avatar','banner'] as const){
      if(kind==='avatar'?update.keep_avatar:update.keep_banner)continue;
      const image=update[kind];let fileId:string|null=null;
      if(image){
        const requestId=pending.assets[kind]??=newRequestId();
        const asset=await host.asset.create({requestId,scopeId:update.community_id,kind:kind==='avatar'?'avatar':'community-banner',contentBase64:image.content_base64});current();
        let committed=false;
        for(let step=0;step<70;step++){const status=await host.file.upload(asset.fileId);current();if(status.availableRemotely){committed=true;break;}}
        if(!committed)throw new PrototypeBoundaryError('unavailable');fileId=asset.fileId;
      }
      if(kind==='avatar'){pending.input.details.avatarFileId=fileId;pending.input.details.avatarStillFileId=null;}
      else{pending.input.details.bannerFileId=fileId;pending.input.details.bannerStillFileId=null;}
    }
    await host.community.setAppearance(pending.input);
    if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');

  }

  private readonly imageReads = new Map<string, Promise<CommunityImageContent>>();

  async communityImage(communityId: string, kind: 'avatar' | 'banner', verifiedFile?: string): Promise<CommunityImageContent> {
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(communityId)||!['avatar','banner'].includes(kind))throw new PrototypeBoundaryError('invalid_input');
    const epoch=accountTransition,host=this.catalogHost();
    const current=()=>{if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');};
    // The host allows only one active download per file. Share simultaneous
    // catalog/sidebar reads and retry a temporarily busy host within this session.
    const key = JSON.stringify([epoch,this.selectionRevision,communityId,kind]);
    const pending = this.imageReads.get(key);
    if (pending) return pending;
    const load = async (): Promise<CommunityImageContent> => {
      for (let attempt=0; ; attempt++) {
        current();
        try {
          let fileId: string | null | undefined = verifiedFile;
          if (!fileId) {
            const appearance = await this.readAppearance(communityId);
            current();
            fileId = kind==='avatar' ? appearance.details.avatarFileId : appearance.details.bannerFileId;
          }
          if (!fileId) return {kind:'unavailable'};
          if (verifiedFile) {
            // The authenticated host checks access even for local bytes.
            try {
              const content=await host.file.content(fileId);
              current();
              return catalogImageContent(content);
            } catch (error) {
              current();
              if ((error as {status?:number})?.status!==403) throw error;
            }
          }
          return await readCatalogImage(host,fileId,current);
        } catch (error) {
          current();
          if (attempt>=2 || (error as {status?:number} | null)?.status!==503) throw error;
          await new Promise(resolve=>setTimeout(resolve,250 * 2**attempt));
        }
      }
    };
    const read = load().finally(()=>this.imageReads.delete(key));
    this.imageReads.set(key,read);
    return read;
  }

  async selectCommunity(communityId: string, card?: CommunitySummary): Promise<CommunitySummary> {
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(communityId))throw new PrototypeBoundaryError('invalid_input');
    const transition=accountTransition,revision=++this.selectionRevision,host=centralHost();
    if(card?.community_id===communityId && card.admission_state==='active'){
      const receipt=await host.community.select({scopeId:communityId});
      if(receipt.scopeId!==communityId)throw new PrototypeBoundaryError('unavailable');
      if(transition!==accountTransition||revision!==this.selectionRevision)throw new PrototypeBoundaryError('unavailable');
      return {...card,active:true};
    }
    const catalog=await host.community.list(),row=catalog.communities.find(value=>value.scopeId===communityId);
    if(!row)throw new PrototypeBoundaryError('unavailable');
    const summary=await this.centralCommunity(row,communityId);
    if(transition!==accountTransition||revision!==this.selectionRevision)throw new PrototypeBoundaryError('unavailable');
    const receipt=await host.community.select({scopeId:communityId});
    if(receipt.scopeId!==communityId)throw new PrototypeBoundaryError('unavailable');
    if(transition!==accountTransition||revision!==this.selectionRevision)throw new PrototypeBoundaryError('unavailable');
    return summary;
  }

  async listCommunityInvites(communityId: string): Promise<CommunityInviteSummary[]> {
    const host=this.catalogHost(),transition=accountTransition;
    const items:CommunityInviteSummary[]=[],seen=new Set<string>();let after='';
    for(let pageNumber=0;pageNumber<256;pageNumber++){
      const page=await host.invite.catalog({scopeId:communityId,after});
      if(transition!==accountTransition||page.scopeId!==communityId||page.items.length>4)throw new PrototypeBoundaryError('unavailable');
      for(const row of page.items){
        if(seen.has(row.inviteId)||row.expires===undefined||row.maxUses===undefined)throw new PrototypeBoundaryError('unavailable');
        seen.add(row.inviteId);
        const issued=row.issued*1000,expires=row.expires===null?null:row.expires*1000;
        if(!Number.isSafeInteger(issued)||(expires!==null&&!Number.isSafeInteger(expires)))throw new PrototypeBoundaryError('unavailable');
        let uri=row.slug?'https://pulchra.mors/join/'+row.slug:'';
        if(row.invite){
          if(row.invite.scopeId!==communityId||row.invite.inviteId!==row.inviteId)throw new PrototypeBoundaryError('unavailable');
          uri=centralInviteUri(row.invite);
        }
        items.push({invite_id:row.inviteId,invite_uri:uri,creator_identity:row.issuerIdentity,creator_name:'',approval_mode:row.automatic?'automatic':'approval_required',policy:row.maxUses===1?'one_time':row.maxUses===null?'reusable_until_expiry':'registration_limit',issued_at_unix_ms:issued,expires_at_unix_ms:expires,use_count:row.uses,use_limit:row.maxUses,revoked:row.revoked,route_scope:'internet'});
      }
      if(jsonByteLength(items)>MAX_COMMUNITY_INVITE_RESPONSE_BYTES)throw new PrototypeBoundaryError('unavailable');
      if(!page.next)return items.sort((a,b)=>b.issued_at_unix_ms-a.issued_at_unix_ms||a.invite_id.localeCompare(b.invite_id));
      if(page.next===after||!seen.has(page.next))throw new PrototypeBoundaryError('unavailable');
      after=page.next;
    }
    throw new PrototypeBoundaryError('unavailable');
  }

  async createCommunityInvite(communityId: string, useLimit: number | null, expiresAtUnixMs: number | null,
    approvalMode: CommunityInviteApprovalMode = 'approval_required',slug?:string): Promise<CommunityInviteSummary[]> {
    if((useLimit!==null&&(!Number.isSafeInteger(useLimit)||useLimit<1))||(expiresAtUnixMs!==null&&(!Number.isSafeInteger(expiresAtUnixMs)||expiresAtUnixMs%1000!==0))||!['automatic','approval_required'].includes(approvalMode))throw new PrototypeBoundaryError('invalid_input');
    return this.changeCentralInvite(communityId,JSON.stringify(['create',useLimit,expiresAtUnixMs,approvalMode,slug]),()=>{
      const duration=expiresAtUnixMs===null?null:expiresAtUnixMs/1000-Math.floor(Date.now()/1000);
      if(duration!==null&&duration<=0)throw new PrototypeBoundaryError('invalid_input');
      return {kind:'create',duration,maxUses:useLimit,automatic:approvalMode==='automatic',...(slug?{slug}:{})};
    });
  }

  async revokeCommunityInvite(communityId:string,inviteId:string):Promise<CommunityInviteSummary[]>{
    return this.changeCentralInvite(communityId,JSON.stringify(['revoke',inviteId]),()=>({kind:'revoke',inviteId}));
  }
  async removeCommunityInvite(communityId:string,inviteId:string):Promise<CommunityInviteSummary[]>{
    return this.changeCentralInvite(communityId,JSON.stringify(['remove',inviteId]),()=>({kind:'remove',inviteId}));
  }
  private async changeCentralInvite(communityId:string,args:string,change:()=>Parameters<ReturnType<typeof centralHost>['invite']['change']>[0]['change']):Promise<CommunityInviteSummary[]>{
    const transition=accountTransition,host=this.catalogHost();
    if(this.inviteMutationEpoch!==transition){this.inviteMutations.clear();this.inviteMutationEpoch=transition;}
    const key=JSON.stringify([communityId,args]);
    let pending=this.inviteMutations.get(key);
    if(!pending){
      if(this.inviteMutations.size>=32)throw new PrototypeBoundaryError('unavailable');
      await host.message.sync(communityId);
      const state=await host.invite.policy(communityId),revision=Number(state.revision);
      if(transition!==accountTransition||state.scopeId!==communityId||!Number.isSafeInteger(revision)||revision<1)throw new PrototypeBoundaryError('unavailable');
      pending={args,input:{requestId:newRequestId(),scopeId:communityId,revision,change:change()}};
      this.inviteMutations.set(key,pending);
    }
    // Retain this UI operation identity through lost acknowledgements and a
    // failed list refresh. Signed durable requests remain owned by the host.
    const receipt=await host.invite.change(pending.input);
    if(!('revision' in receipt)||receipt.scopeId!==communityId||!Number.isSafeInteger(Number(receipt.revision))||String(Number(receipt.revision))!==receipt.revision||Number(receipt.revision)<=pending.input.revision)throw new PrototypeBoundaryError('unavailable');
    if(transition!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    const rows=await this.listCommunityInvites(communityId);
    if(this.inviteMutations.get(key)===pending)this.inviteMutations.delete(key);
    return rows;
  }


  async deleteCommunity(communityId: string): Promise<CommunitySummary[]> {
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(communityId))throw new PrototypeBoundaryError('invalid_input');
    const epoch=accountTransition,selection=this.selectionRevision,host=this.catalogHost();
    const current=()=>epoch===accountTransition && selection===this.selectionRevision;
    const [session,selected]=await Promise.all([host.server.session(),host.community.selection()]);
    if(!current()||selected.scopeId!==communityId)throw new PrototypeBoundaryError('unavailable');
    // Catch up the signed revision used by the host before checking current ownership.
    let cursor='0';
    for(;;){
      const page=await host.message.sync(communityId,{catchUp:true});
      if(!current()||!('hasMore' in page))throw new PrototypeBoundaryError('unavailable');
      if(!page.hasMore)break;
      if(BigInt(page.cursor)<=BigInt(cursor))throw new PrototypeBoundaryError('unavailable');
      cursor=page.cursor;
    }
    const authority=await host.community.ownership(communityId);
    const revision=Number(authority.revision);
    if(!current()||!authority.ownerActive||authority.owner!==session.identityId||
      !Number.isSafeInteger(revision)||revision<1||String(revision)!==authority.revision){
      throw new PrototypeBoundaryError('unavailable');
    }
    const input={scopeId:communityId,revision,requestId:newRequestId()};
    const receipt=await host.community.delete(input).catch(error=>{
      if(!current()||error?.uncertain!==true)throw error;
      return host.community.delete(input);
    });
    if(!current()||receipt.revision!==String(revision+1))throw new PrototypeBoundaryError('unavailable');
    // GET selection now returns Gone. Clear the deleted scope directly.
    await host.community.select({scopeId:null});
    if(!current())throw new PrototypeBoundaryError('unavailable');
    ++this.selectionRevision;
    this.catalogLoad=null;
    return this.listCommunities();
  }

  private readonly departures=new Map<string,{epoch:number;input:Parameters<ReturnType<typeof centralHost>['community']['leave']>[0]}>();
  async leaveCommunity(communityId: string): Promise<CommunitySummary[]> {
    if(!/^scope_[a-z2-7]{51}[aq]$/.test(communityId))throw new PrototypeBoundaryError('invalid_input');
    const epoch=accountTransition,host=this.catalogHost();
    for(const [scope,pending] of this.departures)if(pending.epoch!==epoch)this.departures.delete(scope);
    let pending=this.departures.get(communityId);
    if(!pending){
      for(let i=0;i<16;i++){const page=await host.message.sync(communityId);if(!('hasMore' in page))throw new PrototypeBoundaryError('unavailable');if(!page.hasMore)break;if(i===15)throw new PrototypeBoundaryError('unavailable');}
      const authority=await host.community.ownership(communityId),revision=Number(authority.revision);
      if(epoch!==accountTransition||!Number.isSafeInteger(revision)||revision<1||String(revision)!==authority.revision)throw new PrototypeBoundaryError('unavailable');
      if(this.departures.size>=16)throw new PrototypeBoundaryError('unavailable');
      pending={epoch,input:{requestId:newRequestId(),scopeId:communityId,revision,successorIdentity:null}};this.departures.set(communityId,pending);
    }
    if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    // A leave can be committed before its reply reaches the renderer. The
    // host retains the signed operation and the server replays its receipt.
    const input=pending.input;
    const receipt=await host.community.leave(input).catch(error=>{
      if(epoch!==accountTransition||error?.uncertain!==true)throw error;
      return host.community.leave(input);
    });
    if(epoch!==accountTransition||receipt.revision!==String(pending.input.revision+1))throw new PrototypeBoundaryError('unavailable');
    // Do not reuse a catalog read that started before membership changed.
    this.catalogLoad=null;
    const communities=await this.listCommunities();
    if(epoch!==accountTransition||communities.some(community=>community.community_id===communityId))throw new PrototypeBoundaryError('unavailable');
    this.departures.delete(communityId);return communities;
  }

  private readonly realtimeHost=inject(REALTIME_HOST);
  async communityRealtimeSnapshot(selectedScope?: string): Promise<CommunityRealtimeProfile[]> {
    const transition=accountTransition,selection=this.selectionRevision,host=this.realtimeHost();
    const scopeId=selectedScope ?? (await savedSelection(host)).scopeId;
    if(!scopeId)return [];
    const rows:CommunityRealtimeProfile[]=[],seen=new Set<string>();let after='',total:number|undefined;
    for(let pageIndex=0;pageIndex<256;pageIndex++){
      const page=await host.community.members({scopeId,after});
      if(page.scopeId!==scopeId||total!==undefined&&total!==page.totalMatches)throw new PrototypeBoundaryError('unavailable');
      total=page.totalMatches;
      for(const member of page.items){
        if(seen.has(member.identityId))throw new PrototypeBoundaryError('unavailable');seen.add(member.identityId);
        const registered = "registeredAtUnixMs" in member ? member.registeredAtUnixMs : null;
        rows.push({registered_at_ms:typeof registered === "number" ? registered : null,joined_at_ms:member.joinedAtMs,identity_id:member.identityId,is_bot:member.isBot,username:member.profile?.username??'',display_name:member.profile?.displayName,presence:'unknown',typing_channel_ids:[],departed:false,account_profile_id:member.profile?member.identityId:null,profile_revision:member.profile?.revision??null});
      }
      if(!page.hasMore)break;
      if(!page.next||page.next===after||pageIndex===255)throw new PrototypeBoundaryError('unavailable');after=page.next;
    }
    if(total!==undefined&&rows.length!==total)throw new PrototypeBoundaryError('unavailable');
    if(transition!==accountTransition||selection!==this.selectionRevision)throw new PrototypeBoundaryError('unavailable');
    return rows;
  }

  async updateCommunityTyping(channelId: string, active: boolean): Promise<void> {
    await this.realtimeHost().signals.publish({scopeId:channelId,kind:'typing',active});
  }

  async updateCommunityPresence(presence: CommunityPresence, channelID: string | null = null): Promise<void> {
    if(channelID!==null)throw new PrototypeBoundaryError('unavailable');
    const host=this.realtimeHost(),transition=accountTransition;
    const {identityId}=await host.server.session();
    if(transition!==accountTransition)return;
    await host.signals.publish({scopeId:identityId,kind:'presence',active:presence!=='offline',...(presence==='offline'?{}:{presence})});
  }

  async beginAddCommunity(): Promise<PrototypeProfileState> {
    const profile = await this.profileState();
    if (profile.state !== 'ready') throw new PrototypeBoundaryError('unavailable');
    return profile;
  }

  async createLocalCommunity(input: CreateLocalCommunityInput): Promise<PrototypeProfileState> {
    const value=prepareRequest({display_name:input.display_name,description:input.description,visibility:input.visibility},isCreateLocalCommunityRequest);
    if(!isCreateLocalCommunityRequest(value))throw new PrototypeBoundaryError('invalid_input');
    const transition=accountTransition;
    const host=centralHost(),key=JSON.stringify([transition,value]);
    if(this.pendingCreation?.key!==key)this.pendingCreation={key,rootRequest:newRequestId(),channelRequest:newRequestId()};
    const pending=this.pendingCreation;
    const created=await host.community.create({requestId:pending.rootRequest,name:value.display_name,
      description:value.description,visibility:value.visibility});
    if(transition!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    pending.parentRevision??=Number(created.revision);
    await host.channel.create({requestId:pending.channelRequest,parentScopeId:created.scopeId,
      parentRevision:pending.parentRevision,name:'general',private:false});
    if(transition!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    await this.selectCommunity(created.scopeId);
    const profile=await this.profileState();
    if(this.pendingCreation===pending)this.pendingCreation=undefined;
    return profile;
  }

  async pickCommunityImage(kind: 'avatar' | 'banner', onPreparing?: () => void): Promise<CommunityImagePickResult> {
    const session=accountTransition;
    let file=await this.selectFile(IMAGE_INPUT_ACCEPT);
    if (!file) return {kind:'cancelled'};
    try {
      file=await prepareImageInput(file);
      if (!imageInputType(file.name, file.type)) return {kind:'unavailable'};
      onPreparing?.();
      const limit=(kind==='avatar' ? 2 : 8)*1024*1024;
      if (file.size > limit) return {kind:'unavailable'};
      const prepared=await this.imageCrop.prepare(file,kind);
      if (!prepared) return {kind:'cancelled'};
      const content_base64=await fileBase64(prepared,limit);
      if(session!==accountTransition) return {kind:'unavailable'};
      return {kind:'selected',content_base64,preview_data_url:`data:${prepared.type};base64,${content_base64}`};
    } catch (caughtError) {reportError(caughtError,'sdk-prototype-client.ts:212');return {kind:'unavailable'};}
  }

  cancelSetup(): Promise<PrototypeProfileState> {
    return this.call('setup.cancel', {}, isEmptyRequest, isProfileState);
  }

  async joinAutomaticInvite(inviteUri: string): Promise<AutomaticSetupState> {
    const epoch=accountTransition;
    const {token,state}=await this.inspectCentralInvitation(inviteUri);
    if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    const requestId=this.inspectedJoin?.epoch===epoch&&this.inspectedJoin.uri===inviteUri?this.inspectedJoin.requestId:null;
    this.inspectedJoin={epoch,uri:inviteUri,token,state,requestId};
    return state;
  }

  async previewCommunityInvite(inviteUri: string): Promise<CommunityJoinPreview> {
    return (await this.inspectCentralInvitation(inviteUri)).state.preview!;
  }

  private async inspectCentralInvitation(uri:string):Promise<{token:ReturnType<typeof parseCentralInvite>;state:AutomaticSetupState}>{
    let token:ReturnType<typeof parseCentralInvite>;
    const epoch=accountTransition,host=this.catalogHost();
    try{parseInviteLink(uri);}catch{throw new PrototypeBoundaryError('invalid_input');}
    token=await resolveCentralInvite(host,uri);
    if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    const result=await host.invite.inspect(token);
    if(epoch!==accountTransition||result.scopeId!==token.scopeId||result.inviteId!==token.inviteId||!result.preview||result.expiresAtUnixMs===undefined)throw new PrototypeBoundaryError('unavailable');
    const preview:CommunityJoinPreview={community_id:result.scopeId,community_name:result.preview.name,
      description:result.preview.description,created_at_unix_ms:uri.includes('/join/#')||uri.includes('/central-v1.')?result.preview.createdAtUnixMs:null,
      approval_required:result.approvalRequired,approximate_member_count:null,
      avatar_data_url:result.preview.avatarDataUrl??null,banner_data_url:result.preview.bannerDataUrl??null};
    if(!isCommunityJoinPreview(preview))throw new PrototypeBoundaryError('unavailable');
    return {token,state:{phase:'invite_preview',invite_uri:null,expires_at_unix_ms:result.expiresAtUnixMs,preview,pending_request:null}};
  }

  async searchPublicCommunities(query: string): Promise<PublicCommunitySearch> {
    const epoch = accountTransition, host = this.catalogHost();
    const listings: PublicCommunitySearch['listings'] = [];
    const cursors = new Set<string>(), ids = new Set<string>();
    let after = '';
    for (let page = 0; page < 32; page++) {
      const result = await host.community.search({after, limit:2, q:query});
      if (epoch !== accountTransition) throw new PrototypeBoundaryError('unavailable');
      for (const item of result.items) {
        if (ids.has(item.scopeId)) throw new PrototypeBoundaryError('unavailable');
        ids.add(item.scopeId);
        listings.push({listing_id:item.scopeId, community_name:item.name, description:item.description,
          member_count:item.memberCount, created_at_unix_ms:item.createdAtUnixMs});
      }
      if (!result.nextScanCursor || listings.length === 64) return {listings};
      after = result.nextScanCursor;
      if (cursors.has(after)) throw new PrototypeBoundaryError('unavailable');
      cursors.add(after);
    }
    throw new PrototypeBoundaryError('unavailable');
  }

  async joinPublicCommunity(listingId: string): Promise<AutomaticSetupState> {
    if (!/^scope_[a-z2-7]{51}[aq]$/.test(listingId)) throw new PrototypeBoundaryError('invalid_input');
    const epoch = accountTransition, row = await this.catalogHost().community.preview(listingId);
    if (epoch !== accountTransition || row.scopeId !== listingId || row.invite.scopeId !== listingId ||
        row.authorization !== 'requires_server_admission') throw new PrototypeBoundaryError('unavailable');
    const state: AutomaticSetupState = {phase:'invite_preview', invite_uri:null, expires_at_unix_ms:null, pending_request:null,
      preview:{community_id:listingId, community_name:row.name, description:row.description, approval_required:row.approvalRequired,
        approximate_member_count:row.memberCount, created_at_unix_ms:row.createdAtUnixMs, avatar_data_url:null, banner_data_url:null}};
    const requestId = this.inspectedJoin?.epoch === epoch && this.inspectedJoin.uri === listingId &&
      this.inspectedJoin.token.token === row.invite.token ? this.inspectedJoin.requestId : null;
    this.inspectedJoin = {epoch, uri:listingId, token:row.invite, state, requestId};
    return state;
  }

  async confirmAutomaticJoin(): Promise<AutomaticSetupState> {
    const selected=this.inspectedJoin;
    if(!selected||selected.epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    const host=this.catalogHost(),session=await host.server.session();
    if(selected!==this.inspectedJoin||selected.epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    selected.requestId??=newRequestId();
    const {scopeId,serverUrl,networkId,token,previewCapability}=selected.token;
    const receipt=await host.invite.change({requestId:selected.requestId,scopeId,revision:0,change:{kind:'redeem',serverUrl,networkId,token,...(previewCapability?{previewCapability}:{})}});
    if(selected!==this.inspectedJoin||selected.epoch!==accountTransition||!('scopeId' in receipt)||receipt.scopeId!==scopeId||
      !('status' in receipt)||!['pending_approval','admitted'].includes(receipt.status??'')||!('keyStatus' in receipt)||receipt.keyStatus!=='pending_client_grant')throw new PrototypeBoundaryError('unavailable');
    // Central admission is not possession of historical content keys.
    return {...selected.state,phase:'waiting_for_approval',pending_request:{username:null,identity_id:session.identityId,device_id:session.deviceId,identity_created_at_unix_ms:null}};
  }

  async cancelAutomaticJoin(): Promise<PrototypeProfileState> {
    const selected=this.inspectedJoin;
    if(selected?.requestId)await this.cancelJoinRequest(selected.requestId);
    const profile=await this.profileState();
    if(selected!==this.inspectedJoin&&this.inspectedJoin!==null)throw new PrototypeBoundaryError('unavailable');
    this.inspectedJoin=null;
    return profile;
  }

  private async outgoingInvitations(): Promise<HostResponse<'POST /v1/invites/outgoing'>['items']> {
    const transition=accountTransition,host=this.catalogHost(),rows:HostResponse<'POST /v1/invites/outgoing'>['items']=[];
    let after:string|undefined;
    // Eight previews with both images fit within the SDK's 1 MiB response limit.
    for(let page=0;page<16;page++){
      const result=await host.invite.outgoing({limit:8,...(after?{after}:{})});
      if(transition!==accountTransition||result.next===undefined)throw new PrototypeBoundaryError('unavailable');
      for(const item of result.items){
        if(rows.some(row=>row.requestId===item.requestId))throw new PrototypeBoundaryError('unavailable');
        rows.push(item);
      }
      if(result.next===null)return rows;
      if(result.next===after||result.items.at(-1)?.requestId!==result.next)throw new PrototypeBoundaryError('unavailable');
      after=result.next;
    }
    throw new PrototypeBoundaryError('unavailable');
  }

  async listJoinRequests(loadCatalog: () => Promise<readonly CommunitySummary[]> = () => this.listCommunities()): Promise<CommunityJoinRequest[]> {
    const epoch=accountTransition;
    const items=(await this.outgoingInvitations()).filter(item=>!['rejected','withdrawn'].includes(item.observedStatus));
    // Completed invitations survive a kick. Only keep a ready invitation
    // visible while its current membership is still being set up.
    const communities=items.some(item=>item.observedStatus==='admitted'&&item.keyStatus==='ready')
      ?await loadCatalog():[];
    if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    return items.filter(item=>item.observedStatus!=='admitted'||item.keyStatus!=='ready'
      ||communities.some(row=>row.community_id===item.scopeId&&row.admission_state!=='active'))
      .map(item=>({request_id:item.requestId,state:this.pendingInvitationState(item)}));
  }

  async cancelJoinRequest(requestId: string): Promise<{cancelled: string}> {
    if(!/^[a-f0-9]{32}$/.test(requestId))throw new PrototypeBoundaryError('invalid_input');
    const epoch=accountTransition,result=await this.catalogHost().invite.withdraw(requestId);
    if(epoch!==accountTransition||result.requestId!==requestId||result.status!=='withdrawn')throw new PrototypeBoundaryError('unavailable');
    if(this.inspectedJoin?.epoch===epoch&&this.inspectedJoin.requestId===requestId)this.inspectedJoin=null;
    return {cancelled:requestId};
  }

  private pendingInvitationState(item:HostResponse<'POST /v1/invites/outgoing'>['items'][number]):AutomaticSetupState|null{
    if(item.preview===undefined)throw new PrototypeBoundaryError('unavailable');
    if(item.observedStatus==='unacknowledged'||item.preview===null)return null;
    const details=item.preview;
    if(details.scopeId!==item.scopeId||details.expiresAtUnixMs===undefined)throw new PrototypeBoundaryError('unavailable');
    if(!details.preview)return null;
    const preview:CommunityJoinPreview={community_id:details.scopeId,community_name:details.preview.name,
      description:details.preview.description,created_at_unix_ms:details.preview.createdAtUnixMs,
      approval_required:details.approvalRequired,approximate_member_count:null,
      avatar_data_url:details.preview.avatarDataUrl??null,banner_data_url:details.preview.bannerDataUrl??null};
    if(!isCommunityJoinPreview(preview))throw new PrototypeBoundaryError('unavailable');
    // Retained server acknowledgement and verified snapshot are sufficient for
    // a pending card. Neither admission nor this snapshot supplies content keys.
    return {phase:'waiting_for_approval',invite_uri:null,expires_at_unix_ms:details.expiresAtUnixMs,preview,pending_request:null};
  }

  async pollAutomaticSetup(): Promise<AutomaticSetupState> {
    const epoch=accountTransition,host=this.catalogHost();
    const pending=(await this.outgoingInvitations()).filter(item=>item.observedStatus==='pending_approval'
      ||(item.observedStatus==='admitted'&&item.keyStatus!=='ready'));
    // One event must cover every pending decision; there is no later polling tick.
    for(const item of pending){
      if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
      const result=await host.invite.refresh(item.requestId);
      if(epoch!==accountTransition||!('scopeId' in result)||result.scopeId!==item.scopeId
        || !('status' in result)||!['pending_approval','admitted','rejected','withdrawn'].includes(result.status??''))throw new PrototypeBoundaryError('unavailable');
    }
    const rows=await this.listJoinRequests();
    if(epoch!==accountTransition)throw new PrototypeBoundaryError('unavailable');
    const selected=this.inspectedJoin?.epoch===epoch?this.inspectedJoin.requestId:null;
    const state=(rows.find(row=>row.request_id===selected)??rows.find(row=>row.state!==null))?.state;
    return state??{phase:'unavailable',invite_uri:null,expires_at_unix_ms:null,preview:null,pending_request:null};
  }

  async importInvitation(): Promise<string | null> {
    const session=accountTransition;
    const file=await this.selectFile('.txt,.pulchra-invite,text/plain');
    if(!file) return null;
    if(file.size<1 || file.size>16*1024) throw new PrototypeBoundaryError('invalid_input');
    const uri=(await file.text()).trim();
    if(session!==accountTransition) throw new PrototypeBoundaryError('unavailable');
    try { parseInviteLink(uri); } catch { throw new PrototypeBoundaryError('invalid_input'); }
    return uri;
  }

  nodeStatus(signal?:AbortSignal): Promise<PrototypeNodeStatus> {
    return this.serverConnection(false,signal);
  }

  connect(signal?:AbortSignal): Promise<PrototypeNodeStatus> {
    return this.serverConnection(true,signal);
  }

  private async serverConnection(enroll: boolean, signal?:AbortSignal): Promise<PrototypeNodeStatus> {
    const revision=accountTransition,host=centralHost();
    const account=await host.account.session({signal});
    const configuration=await host.server.status({signal});
    const server={url:configuration.serverUrl??null,network_id:configuration.pinnedNetworkId??null,identity_id:null as string|null,device_id:null as string|null};
    const finish=(phase:PrototypeNodeStatus['phase']):PrototypeNodeStatus=>{
      if(revision!==accountTransition||signal?.aborted)throw new PrototypeBoundaryError('unavailable');
      return {phase,last_error:null,server};
    };
    if(account.phase!=='authenticated')return finish('locked');
    if(server.url===null)return finish('offline');
    // Enrollment is an explicit connection action, never a response to an
    // authorization failure. The host verifies conflicts with fresh device proof.
    const session=await (enroll?host.server.enroll({signal}):host.server.session({signal}));
    if(!session.authenticated)throw new PrototypeBoundaryError('unavailable');
    server.identity_id=session.identityId;server.device_id=session.deviceId;
    return finish('authenticated');
  }

  async requestSync(): Promise<PrototypeSyncEvidence> {
    const epoch=accountTransition, selection=this.selectionRevision, host=this.catalogHost();
    const {scopeId}=await host.community.selection();
    if(!scopeId||epoch!==accountTransition||selection!==this.selectionRevision)throw new PrototypeBoundaryError('unavailable');
    const page=await host.message.sync(scopeId);
    if(epoch!==accountTransition||selection!==this.selectionRevision||page.scopeId!==scopeId||!('hasMore' in page))throw new PrototypeBoundaryError('unavailable');
    return {received_records:String(page.received),hasMore:page.hasMore};
  }

  private async call<Request, Response>(
    command: string,
    request: Request,
    validateRequest: Validator<Request> | null,
    validateResponse: Validator<Response>,
    maximumResponseBytes = MAX_PROTOTYPE_RESPONSE_BYTES,
    maximumRequestBytes = MAX_PROTOTYPE_REQUEST_BYTES,
    context?: SdkCallContext,
  ): Promise<Response> {
    const body = prepareRequest(request, validateRequest, maximumRequestBytes);
    try {
      const raw = await this.invoke<unknown>(command, body, context);
      return validateResponseValue(raw, validateResponse, maximumResponseBytes);
    } catch (error: unknown) {reportError(error,'sdk-prototype-client.ts:363');
      if (error instanceof PrototypeBoundaryError) throw error;
      if (command === 'community.branding' && error && typeof error === 'object' &&
          ('status' in error && error.status === 409 || 'code' in error && error.code === 'conflict')) {
        throw new PrototypeBoundaryError('conflict');
      }
      throw new PrototypeBoundaryError('unavailable');
    }
  }
}

export function provideSdkPrototypeClient(): Provider[] {
  return [SdkPrototypeClient, { provide: PROTOTYPE_CLIENT, useExisting: SdkPrototypeClient }];
}

function prepareRequest<T>(value: T, validator: Validator<T> | null, maximumBytes=MAX_PROTOTYPE_REQUEST_BYTES): unknown {
  if (validator && !validator(value)) throw new PrototypeBoundaryError('invalid_input');
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch (caughtError) {reportError(caughtError,'sdk-prototype-client.ts:383');
    throw new PrototypeBoundaryError('invalid_input');
  }
  const body = textEncoder.encode(serialized);
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (caughtError) {reportError(caughtError,'sdk-prototype-client.ts:390');
    throw new PrototypeBoundaryError('invalid_input');
  }
  if (body.byteLength > maximumBytes || validator && !validator(parsed)) {
    throw new PrototypeBoundaryError('invalid_input');
  }
  return parsed;
}

function validateResponseValue<T>(raw: unknown, validator: Validator<T>, maximumBytes: number): T {
  if (
    jsonByteLength(raw) > maximumBytes
  ) {
    throw new PrototypeBoundaryError('unavailable');
  }
  if (!validator(raw)) throw new PrototypeBoundaryError('unavailable');
  return raw;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    record(value) && Object.keys(value).length === keys.length && keys.every((key) => key in value)
  );
}

function member<const T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && values.includes(value);
}

function boundedString(value: unknown, maximumBytes: number, allowEmpty = false): value is string {
  return (
    typeof value === 'string' &&
    (allowEmpty || value.length > 0) &&
    textEncoder.encode(value).byteLength <= maximumBytes &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}

function nullableBoundedString(value: unknown, maximumBytes: number): value is string | null {
  return value === null || boundedString(value, maximumBytes);
}

function isEmptyRequest(value: unknown): value is Record<string, never> {
  return exact(value, []);
}

function isImageReference(value: unknown): boolean {
  return exact(value, ['content_base64']) && typeof value['content_base64'] === 'string' &&
    value['content_base64'].length <= 12*1024*1024 && /^[A-Za-z0-9+/]+={0,2}$/u.test(value['content_base64']);
}

function isCreateLocalCommunityRequest(value: unknown): value is Pick<CreateLocalCommunityInput, 'display_name' | 'description' | 'visibility'> {
  return exact(value, ['display_name', 'description', 'visibility']) &&
    boundedString(value['display_name'], 80) &&
    boundedString(value['description'], 2 * 1024, true) &&
    (value['visibility'] === 'private' || value['visibility'] === 'public');
}

function isCommunityImagePreview(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_COMMUNITY_IMAGE_RESPONSE_BYTES) return false;
  const prefix = [
    'data:image/webp;base64,',
    'data:image/apng;base64,',
    'data:image/avif;base64,',
    'data:image/png;base64,',
    'data:image/jpeg;base64,',
    'data:image/gif;base64,',
  ].find((candidate) => value.startsWith(candidate));
  if (prefix === undefined) return false;
  return value.startsWith(prefix) && /^[A-Za-z0-9+/]+={0,2}$/u.test(value.slice(prefix.length));
}

function isCommunityImageRequest(
  value: unknown,
): value is {community_id: string; kind: 'avatar' | 'banner'} {
  return exact(value, ['community_id', 'kind']) &&
    isCommunityId(value['community_id']) &&
    member(['avatar', 'banner'] as const, value['kind']);
}

export async function readCatalogImage(host: ReturnType<typeof centralHost>, fileId: string, current: () => void): Promise<CommunityImageContent> {
  let complete=false;
  for(let step=0;step<70;step++){const status=await host.file.download(fileId);current();if(status.availableLocally){complete=true;break;}}
  if(!complete)throw new PrototypeBoundaryError('unavailable');
  const content=await host.file.content(fileId);current();
  return catalogImageContent(content);
}

function catalogImageContent(content: {mimeType:string;contentBase64:string}): CommunityImageContent {
  if(!['image/webp','image/apng'].includes(content.mimeType)||content.contentBase64.length>5592408)throw new PrototypeBoundaryError('unavailable');
  const result:CommunityImageContent={kind:'available',data_url:'data:'+content.mimeType+';base64,'+content.contentBase64};
  if(!isCommunityImageContent(result))throw new PrototypeBoundaryError('unavailable');return result;
}

function isCommunityImageContent(value: unknown): value is CommunityImageContent {
  const record = value as Record<string, unknown> | null;
  return exact(value, record?.['kind'] === 'available'
    ? ['kind', 'data_url']
    : ['kind']) &&
    (value['kind'] === 'unavailable' ||
      (value['kind'] === 'available' && isCommunityImagePreview(value['data_url'])));
}

function isSelectCommunityRequest(value: unknown): value is {community_id: string} {
  return exact(value, ['community_id']) && isCommunityId(value['community_id']);
}

function isCreateCommunityInviteRequest(value: unknown): value is {
  approval_mode: CommunityInviteApprovalMode;
  community_id: string;
  use_limit: number | null;
  expires_at_unix_ms: number | null;
} {
  return exact(value, ['community_id', 'use_limit', 'expires_at_unix_ms', 'approval_mode']) &&
    member(['approval_required', 'automatic'] as const, value['approval_mode']) &&
    isCommunityId(value['community_id']) &&
    (value['use_limit'] === null || positiveSafeInteger(value['use_limit'])) &&
    (value['expires_at_unix_ms'] === null ||
      (positiveSafeInteger(value['expires_at_unix_ms']) &&
       value['expires_at_unix_ms'] > Date.now() && value['expires_at_unix_ms'] <= 253_402_300_799_999));
}

function positiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isRevokeCommunityInviteRequest(value: unknown): value is {
  community_id: string;
  invite_id: string;
} {
  return exact(value, ['community_id', 'invite_id']) &&
    isCommunityId(value['community_id']) &&
    typeof value['invite_id'] === 'string' &&
    /^[0-9a-f]{64}$/u.test(value['invite_id']);
}

function isCommunityInviteSummary(value: unknown): value is CommunityInviteSummary {
  if (!value || typeof value !== 'object') return false;
  const fields = value as Record<string, unknown>;
  const creatorKeys = ['creator_identity', 'creator_name'].filter(key => fields[key] !== undefined);
  if (creatorKeys.length !== 0 && (creatorKeys.length !== 2 ||
    typeof fields['creator_identity'] !== 'string' || !/^[0-9a-f]{64}$/u.test(fields['creator_identity']) ||
    !boundedString(fields['creator_name'], 256))) return false;
  return exact(value, [
    'invite_id', 'invite_uri', 'policy', 'issued_at_unix_ms', 'expires_at_unix_ms',
    'use_count', 'use_limit', 'revoked', 'route_scope', 'approval_mode', ...creatorKeys,
  ]) &&
    typeof value['invite_id'] === 'string' && /^[0-9a-f]{64}$/u.test(value['invite_id']) &&
    ((creatorKeys.length === 2 && value['invite_uri'] === '') ||
      (boundedString(value['invite_uri'], 16 * 1024) && value['invite_uri'].startsWith('https://pulchra.mors/join/'))) &&
    member(['one_time', 'reusable_until_expiry', 'registration_limit'] as const, value['policy']) &&
    typeof value['issued_at_unix_ms'] === 'number' && Number.isSafeInteger(value['issued_at_unix_ms']) &&
    (value['expires_at_unix_ms'] === null || positiveSafeInteger(value['expires_at_unix_ms'])) &&
    typeof value['use_count'] === 'number' && Number.isSafeInteger(value['use_count']) && value['use_count'] >= 0 &&
    (value['use_limit'] === null || (positiveSafeInteger(value['use_limit']) && value['use_count'] <= value['use_limit'])) && typeof value['revoked'] === 'boolean' &&
    member(['internet', 'local_network'] as const, value['route_scope']) &&
    member(['approval_required', 'automatic'] as const, value['approval_mode']);
}

interface CommunityInvitePage {items: CommunityInviteSummary[]; next: string | null;}
type CommunityInviteResult = CommunityInviteSummary[] | CommunityInvitePage;
function isCommunityInvitePage(value: unknown): value is CommunityInvitePage {
  return exact(value, ['items', 'next']) && isCommunityInviteSummaryList(value['items']) &&
    value['items'].length <= 16 && value['items'].every((item, i, items) => i === 0 || items[i-1].invite_id < item.invite_id) &&
    (value['next'] === null || (value['items'].length > 0 && value['next'] === value['items'].at(-1)?.invite_id));
}
function isCommunityInviteResult(value: unknown): value is CommunityInviteResult {
  return isCommunityInviteSummaryList(value) || isCommunityInvitePage(value);
}

function isCommunityInviteSummaryList(value: unknown): value is CommunityInviteSummary[] {
  return Array.isArray(value) && value.every(isCommunityInviteSummary);
}

function isCommunityId(value: unknown): value is string {
  return typeof value === 'string' && /^community_(?:legacy|[0-9a-f]{32})$/u.test(value);
}

function isCommunitySummary(value: unknown): value is CommunitySummary {
  if (!value || typeof value !== 'object') return false;
  const visibility = (value as Record<string, unknown>)['visibility'];
  const fields = value as Record<string, unknown>;
  const presence = fields['presence_counts'];
  if (presence !== undefined && (!exact(presence, ['online', 'away', 'busy', 'offline']) ||
    !Object.values(presence).every(safeUnsigned))) return false;
  const brandingKeys = ['branding_revision', 'can_edit_branding', 'theme_color'].filter(key => fields[key] !== undefined);
  const networkKeys = fields['network_id'] === undefined ? [] : ['network_id'];
  if (fields['network_id'] !== undefined && (typeof fields['network_id'] !== 'string' || !/^[a-f0-9]{64}$/.test(fields['network_id']))) return false;
  if (fields['theme_color'] != null && (typeof fields['theme_color'] !== 'string' || !/^#[0-9a-f]{6}$/.test(fields['theme_color']))) return false;
  if (fields['branding_revision'] !== undefined && (typeof fields['branding_revision'] !== 'string' || !/^(0|[a-f0-9]{64})$/.test(fields['branding_revision']))) return false;
  if (fields['can_edit_branding'] !== undefined && typeof fields['can_edit_branding'] !== 'boolean') return false;
  if (visibility !== undefined && visibility !== 'private' && visibility !== 'public') return false;
  return exact(value, ['admission_state', 'community_id', 'community_name', 'description', 'created_at_unix_ms', 'has_avatar', 'has_banner', 'active', 'member_count', 'unread_count', ...networkKeys, ...brandingKeys, ...(presence === undefined ? [] : ['presence_counts']), ...(visibility === undefined ? [] : ['visibility'])]) &&
    (value['admission_state'] === 'active' || value['admission_state'] === 'pending' || value['admission_state'] === 'syncing' || value['admission_state'] === 'unavailable') &&
    isCommunityId(value['community_id']) &&
    boundedString(value['community_name'], 128) &&
    boundedString(value['description'], 2 * 1024, true) &&
    ((value['admission_state'] === 'syncing' && value['created_at_unix_ms'] === null) ||
      typeof value['created_at_unix_ms'] === 'number' && Number.isSafeInteger(value['created_at_unix_ms']) && value['created_at_unix_ms'] >= 0) &&
    typeof value['has_avatar'] === 'boolean' &&
    typeof value['has_banner'] === 'boolean' &&
    typeof value['active'] === 'boolean' &&
    ((value['admission_state'] === 'syncing' && value['member_count'] === null) ||
      typeof value['member_count'] === 'number' && Number.isSafeInteger(value['member_count']) && value['member_count'] >= 0) &&
    (value['unread_count'] === null || typeof value['unread_count'] === 'number' && Number.isSafeInteger(value['unread_count']) &&
    value['unread_count'] >= 0 && value['unread_count'] <= 100);
}

function isCommunityBrandingUpdate(value: unknown): value is CommunityBrandingUpdate {
  return record(value) && exact(value, ['community_id', 'expected_revision', 'name', 'description', 'avatar', 'banner', 'keep_avatar', 'keep_banner', ...('theme_color' in value ? ['theme_color'] : [])]) &&
    (value['theme_color'] === undefined || typeof value['theme_color'] === 'string' && /^#[0-9a-f]{6}$/.test(value['theme_color'])) &&
    typeof value['expected_revision'] === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value['expected_revision']) && BigInt(value['expected_revision']) <= 9223372036854775807n &&
    typeof value['community_id'] === 'string' && /^scope_[a-z2-7]{51}[aq]$/.test(value['community_id']) && boundedString(value['name'], 128) && boundedString(value['description'], 2048, true) &&
    (value['avatar'] === null || isImageReference(value['avatar'])) && (value['banner'] === null || isImageReference(value['banner'])) &&
    typeof value['keep_avatar'] === 'boolean' && typeof value['keep_banner'] === 'boolean';
}

function isCommunitySummaryList(value: unknown): value is CommunitySummary[] {
  return Array.isArray(value) && value.length <= 32 && value.every(isCommunitySummary) &&
    value.filter((community) => community.active).length <= 1;
}

function isJoinAutomaticRequest(value: unknown): value is { invite_uri: string } {
  return (
    exact(value, ['invite_uri']) &&
    boundedString(value['invite_uri'], 12 * 1024) &&
    value['invite_uri'].startsWith('https://pulchra.mors/join/')
  );
}

export function isAutomaticSetupState(value: unknown): value is AutomaticSetupState {
  if (
    !exact(value, ['phase', 'invite_uri', 'expires_at_unix_ms', 'preview', 'pending_request']) ||
    !member(
      [
        'unavailable',
        'invite_ready',
        'invite_preview',
        'waiting_for_join',
        'approval_required',
        'relay_authorization_required',
        'waiting_for_approval',
        'complete',
      ] as const,
      value['phase'],
    ) ||
    !nullableBoundedString(value['invite_uri'], 12 * 1024) ||
    !(
      value['expires_at_unix_ms'] === null ||
      (typeof value['expires_at_unix_ms'] === 'number' &&
        Number.isSafeInteger(value['expires_at_unix_ms']) &&
        value['expires_at_unix_ms'] > 0)
    )
  ) {
    return false;
  }
  const phase = value['phase'];
  const invite = value['invite_uri'];
  const expiry = value['expires_at_unix_ms'];
  const preview = value['preview'];
  const pending = value['pending_request'];
  if (!(preview === null || isCommunityJoinPreview(preview))) return false;
  if (!(pending === null || isPendingJoinRequest(pending))) return false;
  const routeValid =
    phase === 'invite_ready' || phase === 'waiting_for_join' || phase === 'approval_required'
      ? typeof invite === 'string' && invite.startsWith('https://pulchra.mors/join/') && expiry !== null
      : invite === null || phase === 'invite_preview';
  if (!routeValid) return false;
  if ((phase === 'invite_preview' || phase === 'waiting_for_approval') && preview === null) {
    return false;
  }
  return phase !== 'approval_required' || pending === null || isPendingJoinRequest(pending);
}

function isCommunityJoinPreview(value: unknown): value is CommunityJoinPreview {
  return exact(value, [
    'approval_required',
    'community_id',
    'community_name',
    'description',
    'created_at_unix_ms',
    'approximate_member_count',
    'avatar_data_url',
    'banner_data_url',
  ]) &&
    typeof value['approval_required'] === 'boolean' && boundedString(value['community_id'], 192) &&
    boundedString(value['community_name'], 128) &&
    boundedString(value['description'], 2 * 1024, true) &&
    (value['created_at_unix_ms']===null||safeUnsigned(value['created_at_unix_ms'])) &&
    (value['approximate_member_count'] === null || safeUnsigned(value['approximate_member_count'])) &&
    nullableImageDataUrl(value['avatar_data_url']) &&
    nullableImageDataUrl(value['banner_data_url']);
}

function isPendingJoinRequest(value: unknown): boolean {
  return exact(value, [
    'username',
    'identity_id',
    'device_id',
    'identity_created_at_unix_ms',
  ]) &&
    nullableBoundedString(value['username'], 64) &&
    boundedString(value['identity_id'], 192) &&
    boundedString(value['device_id'], 192) &&
    (value['identity_created_at_unix_ms'] === null || safeUnsigned(value['identity_created_at_unix_ms']));
}

function safeUnsigned(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function nullableImageDataUrl(value: unknown): boolean {
  return value === null ||
    (boundedString(value, MAX_COMMUNITY_IMAGE_RESPONSE_BYTES) && value.startsWith('data:image/'));
}

function isProfileState(value: unknown): value is PrototypeProfileState {
  return (
    exact(value, [
      'state',
      'disposable',
      'community_name',
      'network_id',
      'identity_id',
      'device_id',
      'default_channel_id',
      'relay_configured',
      'relay_setup',
    ]) &&
    member(['missing', 'locked', 'ready'] as const, value['state']) &&
    typeof value['disposable'] === 'boolean' &&
    nullableBoundedString(value['community_name'], 128) &&
    nullableBoundedString(value['network_id'], 192) &&
    nullableBoundedString(value['identity_id'], 192) &&
    nullableBoundedString(value['device_id'], 192) &&
    (value['default_channel_id'] === null ||
      (boundedString(value['default_channel_id'], 73) &&
        /^resource_[0-9a-f]{64}$/.test(value['default_channel_id']))) &&
    typeof value['relay_configured'] === 'boolean' &&
    member(
      [
        'not_configured',
        'registration_verified',
        'authorization_export_required',
        'authorization_exported',
        'provisioned',
      ] as const,
      value['relay_setup'],
    )
  );
}

function isPublicError(value: unknown): value is NonNullable<PrototypeNodeStatus['last_error']> {
  return (
    exact(value, ['code', 'retryable']) &&
    member(
      [
        'invalid_endpoint',
        'invalid_peer_id',
        'unavailable',
        'authentication_failed',
        'sync_failed',
        'resource_limit',
      ] as const,
      value['code'],
    ) &&
    typeof value['retryable'] === 'boolean'
  );
}

function isNullableTimestamp(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
}
