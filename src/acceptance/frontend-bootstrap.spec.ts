import {defaultAvatarColor} from '@core/utils/profile-color';
import {LoginService} from '@core/services/login.service';
import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import {ContentSharingService} from '@core/services/content-sharing.service';
import {PostEmbedCardComponent} from '@shared/components/post-embed-card/post-embed-card';
import {PostDraftService} from '@core/services/posts/post-draft.service';
import {ProfilePostsComponent} from '@shared/components/profile-posts/profile-posts';
import {connectCentralHost} from '@pulchra/standard-library/central';
import {MessageService} from '@core/services/message.service';
import {ChannelDisplay} from '@shared/components/channel-display/channel-display.component';
import {UserSettingsComponent} from '../pages/user-settings/user-settings';
import {UserMessage} from '@shared/components/user-message/user-message.component';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {MediaService} from '@core/services/media.service';
import {ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {PostService} from '@core/services/posts/post.service';
import {FollowService} from '@core/services/follow.service';
import {UserSettingsService} from '@core/services/user-settings.service';
import {BlockService} from '@core/services/block.service';
import {commands,page,userEvent} from 'vitest/browser';
import {AnonymousBoardService} from '@core/services/anonymous-board.service';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {CommunityOwnershipService} from '@core/services/community-ownership.service';
import {missingStandardLibraryIntegration} from '@core/services/standard-library-bridge';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserService} from '@core/services/user.service';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {By} from '@angular/platform-browser';
import {inject as fixtureValue} from 'vitest';
import {AppShell,WINDOW_FOCUS_SHIELD_ENABLED} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {centralHost} from '@core/runtime/central-host.mjs';
import {SessionService} from '@core/services/session.service';
import {SecuritySettingsComponent} from '../pages/user-settings/security-settings.component';
import {listenStandardLibrary} from '@core/services/standard-library-events';
import {refreshSession} from '@core/runtime/client.mjs';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {PrototypeConnection} from '@core/services/orchestration/prototype-connection';
import {signal} from '@angular/core';
import {newRequestId} from '@pulchra/standard-library/browser';

declare module 'vitest/internal/browser' {interface BrowserCommands {pairingExchange(key:string,value?:string):Promise<string>;fetchLinkPreview(url:string):Promise<{url:string;title:string;description:string;image?:string}|null>;}}

declare module 'vitest' {
  export interface ProvidedContext {centralFrontend:{hostOrigin:string;token:string;browserPort:number;multipleAccounts?:boolean;ownerStartup?:boolean;idleCatalog?:boolean;managementUnlock?:boolean;callRoster?:boolean;contributions?:boolean;profileGallery?:boolean;profileAppearance?:boolean;profileVisitor?:boolean;profileControls?:boolean;socialIdentity?:string;socialConnection?:{endpoint:string;token:string};forwardOnly?:boolean;messagesRoute?:boolean;messagesRich?:boolean;richDirect?:boolean;membershipOnly?:boolean;removeMember?:boolean;transferMember?:boolean;postsOnly?:boolean;draftOnly?:boolean;postPublished?:boolean;postVideoSource?:string;iconSource?:string;password?:string;sessionOnly?:boolean;connectionOnly?:boolean;summaryGap?:boolean;selectionOnly?:boolean;hub?:boolean;accountFlow?:boolean;restored?:boolean;mfa?:boolean;pin?:boolean;conversation?:boolean;historyPages?:boolean;scopeSwitch?:boolean;messageActions?:boolean;messageReply?:boolean;messageReactions?:boolean;messageAttachments?:boolean;linkPreview?:boolean;voiceMemo?:boolean;attachmentOnly?:boolean;attachmentImage?:boolean;imageSource?:string;videoSource?:string;videoFormat?:string;attachmentLarge?:boolean;attachmentFinishRetry?:boolean;attachmentBounds?:boolean;attachmentCancel?:boolean;attachmentSwitch?:boolean;attachmentLock?:boolean;attachmentCleanup?:boolean;attachmentCleanupRetry?:boolean;reactionRestored?:boolean;attachmentRead?:string;attachmentRejected?:boolean;readState?:boolean;readAll?:boolean;readStateRetry?:boolean;creationSettings?:boolean;channelGroups?:boolean;groupPlacement?:boolean;groupLifecycle?:boolean;anonymousCreation?:boolean;offlineSetup?:boolean;conversationSend?:string;conversationRead?:string;slowmodeDenial?:boolean;username?:string;openSelected?:boolean;uncertainSend?:boolean;cancellation?:boolean;administration?:boolean;administrationRoles?:boolean;administrationAccess?:boolean;accessResilience?:boolean;administrationDevices?:boolean;devicePairing?:boolean;deviceHistory?:boolean;deviceRevoke?:boolean;deviceRevokeRetry?:boolean;pairingInvitation?:Record<string,unknown>;pairingRole?:'owner'|'destination';administrationCleanup?:boolean;administrationRetention?:boolean;administrationRules?:boolean;administrationOffences?:boolean;administrationBranding?:boolean;brandingImage?:boolean;brandingRetry?:boolean;brandingAssetRetry?:boolean;administrationChannelEdit?:boolean;administrationChannelDelete?:boolean;administrationChannelSlowmode?:boolean;administrationChannelCalling?:boolean;administrationChannelPresentation?:boolean;administrationMembers?:boolean;memberSearch?:boolean;memberResilience?:boolean;memberModeration?:boolean;memberOwnership?:boolean;memberLeave?:boolean;memberAssignmentVerify?:boolean;memberAssignment?:{identityId:string;roleId:string};roleResume?:boolean;roleReorder?:boolean;roleIcon?:boolean;roleResilience?:boolean;inviteUri?:string;invitationSubmit?:boolean;invitationResume?:boolean;invitationWithdraw?:boolean;invitationReject?:boolean;invitationApprove?:boolean;reviewScope?:string};}
}

describe.skipIf(!fixtureValue('centralFrontend'))('real central frontend bootstrap',()=>{
  it('renders the existing fresh-account form with production providers',async()=>{
    const connection=fixtureValue('centralFrontend');
    if(connection.readAll&&!connection.openSelected)vi.spyOn(document,'hidden','get').mockReturnValue(true);
    if(connection.attachmentLarge)console.info('Large attachment checkpoint: test entered');
    // Test-owned credential bootstrap; native desktop controls are not qualified here.
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:connection.hostOrigin,hostToken:connection.token,onOpenLink:()=>()=>{},...(connection.linkPreview?{linkPreview:(url:string)=>commands.fetchLinkPreview(url)}:{})}});
    const failures:string[]=[];
    // The current release has no additional-device account entry point.
    const original=console.error;
    const observer=vi.spyOn(console,'error').mockImplementation((...args:unknown[])=>{
      failures.push(args.filter(value=>typeof value==='string').join(' ').slice(0,1024));
      original(...args);
    });
    TestBed.configureTestingModule({providers:[...appStandardLibraryConfig.providers,...(connection.pin||connection.managementUnlock?[{provide:WINDOW_FOCUS_SHIELD_ENABLED,useValue:true}]:[])]});
    if(connection.connectionOnly){
      try {
        const account=centralHost().account,client=TestBed.inject(PROTOTYPE_CLIENT);
        expect((await client.profileState()).state).toBe('missing');
        expect((await client.nodeStatus()).phase).toBe('locked');
        await account.create({username:'frontend_browser',passphrase:connection.password!});
        expect((await client.profileState()).state).toBe('ready');
        await expect(client.nodeStatus()).rejects.toBeDefined();
        const workflow=TestBed.runInInjectionContext(()=>new PrototypeConnection(signal(null),signal([])));
        await workflow.connect();
        expect(workflow.error()).toBeNull();
        const connected=workflow.nodeState()!;
        expect(connected.phase).toBe('authenticated');
        expect(Object.keys(connected).sort()).toEqual(['last_error','phase','server']);
        expect(connected.server?.identity_id).toBeTruthy();
        expect((await client.connect()).server?.identity_id).toBe(connected.server?.identity_id);
        expect((await client.nodeStatus()).server?.device_id).toBe(connected.server?.device_id);
        if(connection.selectionOnly){
          const community=await centralHost().community.create({requestId:newRequestId(),name:'Selection proof',description:'Existing selection workflow',visibility:'private'});
          const second=await centralHost().community.create({requestId:newRequestId(),name:'Second selection',description:'Other retained card',visibility:'private'});
          const catalog=await client.listCommunities();expect(catalog).toHaveLength(2);
          expect(catalog.find(row=>row.community_id===community.scopeId)).toMatchObject({community_name:'Selection proof',description:'Existing selection workflow',member_count:1,unread_count:0,has_avatar:false,has_banner:false,active:false});
          expect((await client.selectCommunity(community.scopeId)).active).toBe(true);
          expect((await client.profileState()).network_id).toBe(community.scopeId);
          expect((await client.selectCommunity(second.scopeId)).active).toBe(true);
          expect((await client.listCommunities()).filter(row=>row.active).map(row=>row.community_id)).toEqual([second.scopeId]);
          window.dispatchEvent(new Event('pagehide'));
          expect((await client.profileState()).network_id).toBe(second.scopeId);
          expect((await centralHost().community.get(community.scopeId)).name).toBe('Selection proof');
        }
        if(connection.summaryGap){
          const community=await centralHost().community.create({requestId:newRequestId(),name:'Summary proof',description:'Private metadata',visibility:'private'});
          const verified=await centralHost().community.get(community.scopeId);
          expect(verified.name).toBe('Summary proof');expect(verified.description).toBe('Private metadata');
          const rows=(await centralHost().community.list()).communities;
          const listed=rows.find(row=>row.scopeId===community.scopeId)!;
          expect(listed).toBeDefined();
          for(const value of [verified,listed])for(const field of ['memberCount','unreadCount','hasAvatar','hasBanner','brandingRevision'])expect(Object.hasOwn(value,field),field).toBe(false);
        }
        await centralHost().account.lock();
        expect((await client.profileState()).state).toBe('locked');
        expect((await client.nodeStatus()).phase).toBe('locked');
        expect(failures).toEqual([]);
      } finally {observer.mockRestore();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
      return;
    }
    if(connection.sessionOnly){
      let stop: (()=>void) | undefined;
      try {
        const account=centralHost().account,session=TestBed.inject(SessionService);
        await account.create({username:'frontend_browser',passphrase:connection.password!,pin:'2468'});
        const invalidations: unknown[]=[];
        stop=await listenStandardLibrary('pulchra://session-invalidated',event=>invalidations.push(event.payload));
        await refreshSession();
        expect((await session.resume('authenticated')).kind).toBe('ready');
        const security=TestBed.createComponent(SecuritySettingsComponent);
        security.detectChanges();
        try {
          for(const enabled of [false,true]){
            const toggle=()=>security.nativeElement.querySelector('button[role=switch]:enabled') as HTMLButtonElement;
            await vi.waitFor(()=>{security.detectChanges();expect(toggle()).toBeTruthy();});
            toggle().click();
            await vi.waitFor(()=>{security.detectChanges();expect(document.querySelector('#verification-password')).toBeTruthy();});
            const verify=async(passphrase:string)=>{
              const input=document.querySelector<HTMLInputElement>('#verification-password')!;
              input.value=passphrase;input.dispatchEvent(new Event('input',{bubbles:true}));security.detectChanges();
              (input.closest('form')!.querySelector('button[type=submit]') as HTMLButtonElement).click();
            };
            if(!enabled){
              await verify('Incorrect!Passphrase17');
              await vi.waitFor(()=>{security.detectChanges();expect(document.querySelector('#verification-password')?.closest('form')?.querySelector('[role=alert]')?.textContent).toContain('current password');});
              expect((await account.security()).lock_on_blur).toBe(true);
            }
            await verify(connection.password!);
            await vi.waitFor(()=>{security.detectChanges();expect(security.componentInstance.status()?.lock_on_blur).toBe(enabled);});
            expect((await account.security()).lock_on_blur).toBe(enabled);
            expect(missingStandardLibraryIntegration()).toBeNull();
          }
        } finally {security.destroy();}
        await account.focusLock();
        expect((await session.resume('focus')).kind).toBe('pin_required');
        expect((await session.resume('focus','0000')).kind).toBe('rejected');
        expect((await account.session()).phase).toBe('focus_required');
        expect((await session.resume('focus','2468')).kind).toBe('ready');
        expect((await account.session()).phase).toBe('authenticated');
        expect(invalidations).toEqual(['focus_required']);
        await account.lock();
        expect((await session.resume('authenticated')).kind).toBe('sign_in_required');
        expect((await session.resume('focus','2468')).kind).toBe('sign_in_required');
        expect(invalidations.at(-1)).toBeNull();
        expect(failures).toEqual([]);
      } finally {stop?.();observer.mockRestore();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
      return;
    }
    let interruptedOwnerReads=0;
    let pendingGrant=false, channelListReads=0;
    const inboxStatuses:number[]=[];
    const requestTimings:{route:string;state:string;elapsedMs?:number}[]=[];
    const originalFetch=globalThis.fetch;
    const groupRemovalAttempts=new Map<string,string[]>();
    const channelOrderAttempts:string[]=[];let droppedChannelOrder=false;
    const groupOrderAttempts:string[]=[];let droppedGroupOrder=false;const groupWriteStatuses:number[]=[];
    const metadataAttempts:string[]=[];let droppedMetadata=false;
    const revocationAttempts:string[]=[];let droppedRevocation=false;
    const ownershipAttempts:string[]=[];let droppedOwnership=false;
    const appearanceAttempts:string[]=[];let droppedAppearance=false;
    const creationAttempts:string[]=[];let droppedCreation=false;
    const postPublishAttempts:string[]=[];let droppedPostPublish=false;
    const assetAttempts:string[]=[];let droppedAsset=false;
    const anonymousAttempts:string[]=[];let droppedAnonymous=false;
    const messageEditAttempts:string[]=[];let droppedMessageEdit=false;
    const reactionAttempts:string[]=[];let droppedReactionRemoval=false;
    let heldHistoryScope:string|null=null,historyHeld=false,releaseHistory:()=>void=()=>{};
    const finishAttempts:string[]=[];let droppedFinish=false;
    const cleanupAttempts:string[]=[];let droppedCleanup=false;
    let heldAttachmentUpload=false;let releaseAttachmentUpload=()=>{};
    const createdAttachmentIds:string[]=[];
    const readAttempts:string[]=[];let droppedRead=false;
    const deleteAttempts:{body:string;status:number}[]=[];let droppedDelete=false;
    const sendAttempts:string[]=[],roleAttempts:string[]=[],moderationAttempts:string[]=[];let droppedModeration=false,droppedRole=false,droppedSend=false,invitationRefreshes=0;
    const networkHold={next:false,held:undefined as {aborted:boolean;release:()=>void}|undefined};
    let outboundMessageGate: Promise<void> | undefined;
    const fetchObserver=vi.spyOn(globalThis,'fetch').mockImplementation(async (...args:Parameters<typeof fetch>)=>{
      const request=args[0];const url=request instanceof Request?request.url:String(request);
      const route=new URL(url,location.href).pathname;
      if(route==='/v1/channels/list')channelListReads++;
      const started=performance.now(),timing:{route:string;state:string;elapsedMs?:number}={route,state:'pending'};
      requestTimings.push(timing);if(requestTimings.length>64)requestTimings.shift();
      if (outboundMessageGate && route === '/v1/messages' && args[1]?.method === 'POST') await outboundMessageGate;
      if(interruptedOwnerReads>0 && route==='/v1/channels/list'){
        interruptedOwnerReads--;
        throw new TypeError('Acceptance: interrupted channel list');
      }
      let response:Response;
      try{response=await originalFetch(...args);timing.state=String(response.status);}
      catch(error){timing.state='fetch failed';throw error;}
      finally{timing.elapsedMs=Math.round(performance.now()-started);if(connection.attachmentLarge&&route.startsWith('/v1/files'))console.info('Large attachment request',JSON.stringify(timing));}
      if(pendingGrant && route==='/v1/channels/list' && response.ok){
        const page=await response.json();
        const channels=[...page.channels,{scopeId:'scope_'+'a'.repeat(52),keyStatus:'pending_client_grant'}];
        return Response.json({...page,channels});
      }
      if(connection.transferMember&&route==='/v1/communities/transfer'){
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(args[1]?.body)));
        ownershipAttempts.push([...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join(''));
        if(!droppedOwnership&&response.ok){await response.arrayBuffer();droppedOwnership=true;throw new TypeError('Acceptance: lost accepted ownership acknowledgement');}
      }
      if(heldHistoryScope&&route==='/v1/messages/history'&&JSON.parse(String(args[1]?.body??'{}')).scopeId===heldHistoryScope&&response.ok){
        heldHistoryScope=null;historyHeld=true;
        await new Promise<void>(resolve=>{const timer=setTimeout(resolve,10000);releaseHistory=()=>{clearTimeout(timer);resolve();};});
      }
      if(/^\/v1\/invites\/[a-f0-9]{32}\/refresh$/.test(route)&&response.ok)invitationRefreshes++;
      if((connection.attachmentSwitch||connection.attachmentLock)&&!heldAttachmentUpload&&route.endsWith('/upload')&&response.ok){
        heldAttachmentUpload=true;await new Promise<void>(resolve=>{const timer=setTimeout(resolve,15000);releaseAttachmentUpload=()=>{clearTimeout(timer);resolve();};});
      }
      if(connection.attachmentCancel&&!heldAttachmentUpload&&route.startsWith('/v1/files/')&&route.endsWith('/upload')&&response.ok){
        await response.arrayBuffer();heldAttachmentUpload=true;
        const abortSignal=args[1]?.signal??(request instanceof Request?request.signal:undefined);
        await new Promise<void>((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('Attachment cancellation was not observed')),15000);
          const abort=()=>{clearTimeout(timer);reject(new DOMException('Acceptance canceled upload reply','AbortError'));};
          if(abortSignal?.aborted)abort();else abortSignal?.addEventListener('abort',abort,{once:true});
        });
      }
      if(connection.attachmentFinishRetry&&route.startsWith('/v1/files/staging/')&&route.endsWith('/finish')){
        finishAttempts.push(route);
        if(!droppedFinish&&response.ok){await response.arrayBuffer();droppedFinish=true;throw new TypeError('Acceptance: lost accepted source finish acknowledgement');}
      }
      if(connection.attachmentCleanupRetry&&route.endsWith('/references')&&JSON.parse(String(args[1]?.body??'{}')).action==='release'){
        cleanupAttempts.push(String(args[1]?.body));
        if(!droppedCleanup&&response.ok){await response.arrayBuffer();droppedCleanup=true;throw new TypeError('Acceptance: lost accepted attachment cleanup acknowledgment');}
      }
      if((connection.attachmentCleanup||connection.attachmentCancel||connection.attachmentBounds||connection.attachmentLock)&&route==='/v1/files'&&response.ok)createdAttachmentIds.push((await response.clone().json()).fileId);
      if(route==='/v1/notification-inbox')inboxStatuses.push(response.status);
      if(connection.groupPlacement&&route==='/v1/channels/placement'){
        channelOrderAttempts.push(String(args[1]?.body));
        if(!droppedChannelOrder&&response.ok){await response.arrayBuffer();droppedChannelOrder=true;throw new TypeError('Acceptance: lost accepted channel placement acknowledgement');}
      }
      if(connection.groupLifecycle&&route==='/v1/communities/groups'){
        const body=String(args[1]?.body),input=JSON.parse(body);
        if(input.change.kind==='remove'){
          const attempts=groupRemovalAttempts.get(input.change.groupId)??[];attempts.push(body);groupRemovalAttempts.set(input.change.groupId,attempts);
          if(attempts.length===1&&response.ok){await response.arrayBuffer();throw new TypeError('Acceptance: lost accepted group deletion acknowledgement');}
        }
      }
      if(connection.channelGroups&&route==='/v1/communities/groups')groupWriteStatuses.push(response.status);
      if(connection.channelGroups&&route==='/v1/communities/groups'&&JSON.parse(String(args[1]?.body)).change.kind==='order'){
        groupOrderAttempts.push(String(args[1]?.body));
        if(!droppedGroupOrder&&response.ok){await response.arrayBuffer();droppedGroupOrder=true;throw new TypeError('Acceptance: lost accepted group order acknowledgement');}
      }
      if(connection.readStateRetry&&!connection.openSelected&&route==='/v1/read-state'){
        const body=String(args[1]?.body??'');readAttempts.push(body);
        if(!droppedRead&&response.ok){await response.arrayBuffer();droppedRead=true;throw new TypeError('Acceptance: lost accepted read acknowledgement');}
      }
      if(connection.messageReactions&&route==='/v1/messages/react'){
        const body=String(args[1]?.body);reactionAttempts.push(body);
        if(!droppedReactionRemoval&&JSON.parse(body).active===false&&response.ok){await response.arrayBuffer();droppedReactionRemoval=true;throw new TypeError('Acceptance: lost accepted reaction removal acknowledgement');}
      }
      if(connection.messageActions&&route==='/v1/messages/edit'){
        messageEditAttempts.push(String(args[1]?.body));
        if(!droppedMessageEdit&&response.ok){await response.arrayBuffer();droppedMessageEdit=true;throw new TypeError('Acceptance: lost accepted edit acknowledgement');}
      }
      if(connection.anonymousCreation&&route==='/v1/messages/anonymous'){
        anonymousAttempts.push(String(args[1]?.body));
        if(!droppedAnonymous&&response.ok){await response.arrayBuffer();droppedAnonymous=true;throw new TypeError('Acceptance: lost accepted anonymous acknowledgement');}
      }
      if(connection.creationSettings&&route==='/v1/channels'&&(args[1]?.method??'GET')==='POST'&&JSON.parse(String(args[1]?.body)).name==='custom board'){
        creationAttempts.push(String(args[1]?.body));
        if(!droppedCreation&&response.ok){await response.arrayBuffer();droppedCreation=true;throw new TypeError('Acceptance: lost accepted channel creation acknowledgement');}
      }
      if(connection.deviceRevokeRetry&&route==='/v1/devices/revoke'){
        revocationAttempts.push(String(args[1]?.body));
        if(!droppedRevocation&&response.ok){await response.arrayBuffer();droppedRevocation=true;throw new TypeError('Acceptance: lost committed device revocation acknowledgement');}
      }
      if(connection.brandingRetry&&route==='/v1/communities/appearance'){
        appearanceAttempts.push(String(args[1]?.body));
        if(!droppedAppearance&&response.ok){await response.arrayBuffer();droppedAppearance=true;throw new TypeError('Acceptance: lost accepted appearance acknowledgement');}
      }
      if((connection.creationSettings||connection.brandingAssetRetry)&&route==='/v1/assets'){
        assetAttempts.push(String(args[1]?.body));
        if(!droppedAsset&&response.ok){await response.arrayBuffer();droppedAsset=true;throw new TypeError('Acceptance: lost accepted icon asset acknowledgement');}
      }
      if(connection.creationSettings&&route==='/v1/channels/metadata'){
        metadataAttempts.push(String(args[1]?.body));
        if(!droppedMetadata&&response.ok){await response.arrayBuffer();droppedMetadata=true;throw new TypeError('Acceptance: lost accepted icon metadata acknowledgement');}
      }
      if(connection.administrationChannelDelete&&route==='/v1/channels/delete'){
        deleteAttempts.push({body:String(args[1]?.body),status:response.status});
        if(!droppedDelete&&response.ok){await response.arrayBuffer();droppedDelete=true;throw new TypeError('Acceptance: lost accepted deletion acknowledgement');}
      }
      if(connection.administrationChannelEdit&&!connection.administrationChannelDelete&&!connection.administrationChannelPresentation&&!connection.administrationChannelSlowmode&&!connection.administrationChannelCalling && route==='/v1/channels/metadata'){
        metadataAttempts.push(String(args[1]?.body));
        if(!droppedMetadata&&response.ok){await response.arrayBuffer();droppedMetadata=true;throw new TypeError('Acceptance: lost accepted channel metadata acknowledgement');}
      }
      if(connection.cancellation && networkHold.next && route==='/v1/messages/page' && response.ok){
        networkHold.next=false;
        const signal=args[1]?.signal;expect(signal,'SDK message watch must supply cancellation').toBeTruthy();
        return new Promise<Response>((resolve,reject)=>{
          const held={aborted:false,release:()=>resolve(response)};networkHold.held=held;
          const abort=()=>{held.aborted=true;reject(signal!.reason);};
          signal!.addEventListener('abort',abort,{once:true});if(signal!.aborted)abort();
        });
      }
      if((connection.roleResilience||connection.memberResilience) && route==='/v1/roles' && (args[1]?.method??'GET')==='POST'){
        roleAttempts.push(String(args[1]?.body));
        if(!droppedRole&&response.ok){await response.arrayBuffer();droppedRole=true;throw new TypeError('Acceptance: lost accepted role acknowledgement');}
      }
      if(connection.memberModeration && route==='/v1/members/remove' && (args[1]?.method??'GET')==='POST'){
        moderationAttempts.push(String(args[1]?.body));
        if(!droppedModeration&&response.ok){await response.arrayBuffer();droppedModeration=true;throw new TypeError('Acceptance: lost accepted moderation acknowledgement');}
      }
      if(connection.forwardOnly&&route==='/v1/conversations'&&(args[1]?.method??'GET')==='POST'&&JSON.parse(String(args[1]?.body??'{}')).name==='Created through retained channel service'){
        creationAttempts.push(String(args[1]?.body));
        if(!droppedCreation&&response.ok){await response.arrayBuffer();droppedCreation=true;throw new TypeError('Acceptance: lost conversation creation acknowledgement');}
      }
      if(connection.postsOnly&&connection.postPublished&&route==='/v1/posts/publish'){
        postPublishAttempts.push(String(args[1]?.body));
        if(!droppedPostPublish&&response.ok){await response.arrayBuffer();droppedPostPublish=true;throw new TypeError('Acceptance: lost accepted post publication acknowledgement');}
      }
      if(connection.uncertainSend && route==='/v1/messages' && (args[1]?.method??'GET')==='POST'){
        sendAttempts.push(String(args[1]?.body));
        if(!droppedSend && response.ok){
          await response.arrayBuffer();droppedSend=true;
          // Only drop the real host's reply. Authentication, signing, encryption
          // and the accepted server mutation have already run in production.
          throw new TypeError('Acceptance: lost local-host acknowledgement');
        }
      }
      return response;
    });
    const component=TestBed.createComponent(AppShell);
    try {
      component.detectChanges();
      await TestBed.inject(Router).navigateByUrl('/login');
      await vi.waitFor(() => {
        const heading=component.nativeElement.querySelector('#account-title') as HTMLElement | null;
        expect(heading?.textContent?.trim()).toBe(connection.restored?'Sign in':'Create your account');
        expect(heading?.getBoundingClientRect().height).toBeGreaterThan(0);
      }, {timeout:10000});
      expect(failures,'Production startup errors must not be hidden by a rendered error fallback').toEqual([]);
      expect(document.querySelector('#register-pairing-invitation')).toBeNull();
      if(connection.pairingRole==='destination')connection.pairingInvitation=JSON.parse(await commands.pairingExchange('invitation'));
      if(connection.password){
        let mfaSecret='';
        const fill=(selector:string,value:string)=>{
          const input=component.nativeElement.querySelector(selector) as HTMLInputElement;
          expect(input,selector).toBeTruthy();input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
          component.detectChanges();
        };
        if(connection.restored){
          expect((await centralHost().account.session()).phase).toBe('locked');
          fill('#login-username',connection.username??'frontend_browser');fill('#login-passphrase',connection.password);
          await component.whenStable();component.detectChanges();
          const submit=component.nativeElement.querySelector('.account-form button[type="submit"]') as HTMLButtonElement;
          expect(submit.disabled).toBe(false);submit.click();
        }else{
        fill('#register-username','frontend_browser');
        if(connection.pairingInvitation)fill('#register-pairing-invitation',JSON.stringify(connection.pairingInvitation));
        fill('#register-passphrase',connection.password);
        fill('#register-repeat-passphrase',connection.password);
        for(let step=0;step<3;step++){
          if(step===1&&connection.mfa){
            (component.nativeElement.querySelector('#enable-mfa') as HTMLElement).click();
            component.detectChanges();await component.whenStable();
            expect(component.nativeElement.querySelector('#enable-mfa')?.getAttribute('aria-checked')).toBe('true');
          }
          if(step===2&&connection.pin){
            (component.nativeElement.querySelector('#enable-focus-pin') as HTMLElement).click();
            component.detectChanges();await component.whenStable();
            expect(component.nativeElement.querySelector('#enable-focus-pin')?.getAttribute('aria-checked')).toBe('true');
            fill('#focus-pin','2468');fill('#repeat-focus-pin','2468');
          }
          const button=component.nativeElement.querySelector('.account-form--enrollment button[type="submit"]') as HTMLButtonElement;
          expect(button.disabled).toBe(false);button.click();component.detectChanges();await component.whenStable();
        }
        if(connection.mfa){
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#enrollment-mfa-code')).toBeTruthy();},{timeout:10000});
          mfaSecret=component.nativeElement.querySelector('.authentication-secret code').textContent.trim();
          expect(/^[A-Z2-7]+$/.test(mfaSecret)).toBe(true);
          fill('#enrollment-mfa-code',await authenticatorCode(mfaSecret));
          await component.whenStable();component.detectChanges();
          (component.nativeElement.querySelector('.account-form button[type="submit"]') as HTMLButtonElement).click();
        }
        }
        if(connection.pairingInvitation){
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#account-title')?.textContent,JSON.stringify({errors:failures,requests:requestTimings.slice(-12)})).toContain('Approve this device');expect(component.nativeElement.querySelector('#device-pairing-status')?.textContent).toContain('step 1');},{timeout:15000});
          expect(TestBed.inject(Router).url).toBe('/login');expect(component.nativeElement.querySelector('#register-pairing-invitation')).toBeNull();
          (Array.from(component.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Refresh pairing')!).click();
          await vi.waitFor(()=>{component.detectChanges();expect((Array.from(component.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Refresh pairing')!).disabled).toBe(false);expect(component.nativeElement.querySelector('#device-pairing-status')?.textContent).toContain('step 1');},{timeout:10000});
          if(connection.pairingRole==='destination'){
            const refresh=()=>Array.from(component.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Refresh pairing')!;
            const advance=async(phase:number)=>{refresh().click();await vi.waitFor(()=>{component.detectChanges();expect(refresh().disabled).toBe(false);expect(component.nativeElement.querySelector('#device-pairing-status')?.textContent).toContain('step '+phase);},{timeout:10000});};
            await commands.pairingExchange('joined','ready');await commands.pairingExchange('phase2');await advance(3);await commands.pairingExchange('phase3','ready');
            await commands.pairingExchange('phase4');await advance(5);await commands.pairingExchange('phase5','ready');
            await commands.pairingExchange('approved');refresh().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url).toBe('/community-hub');},{timeout:15000});
            if(connection.deviceHistory){
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.pending-community-card')?.textContent,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toContain('Waiting for encryption keys from an approved device.');},{timeout:10000});
              expect(document.querySelector('.empty-communities')).toBeNull();
            }
            if(connection.deviceRevoke)await commands.pairingExchange('destinationReady','ready');
          }
          expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();return;
        }
        const restoredBoards=(!!connection.conversationSend&&!connection.slowmodeDenial)||connection.openSelected===true;
        await vi.waitFor(()=>{component.detectChanges();if(connection.roleResume)expect(TestBed.inject(Router).url,JSON.stringify({errors:failures,requests:requestTimings.slice(-12)})).not.toBe('/login');else if(connection.reviewScope)expect(TestBed.inject(Router).url.split('?')[0]).toBe('/a/c/'+connection.reviewScope);else expect(TestBed.inject(Router).url).toBe(restoredBoards?'/message-boards':'/community-hub');},{timeout:15000});
        if(connection.hub&&!restoredBoards&&!connection.reviewScope&&!connection.roleResume){
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#my-communities-title')?.textContent).toContain('My Communities');},{timeout:10000});
          await component.whenStable();
          if(connection.multipleAccounts){
            const host=centralHost();
            const button=(selector:string)=>document.querySelector<HTMLButtonElement>(selector);
            const waitFor=async(check:()=>void)=>vi.waitFor(()=>{component.detectChanges();check();},{timeout:12000});
            const logout=async()=>{
              button('button[aria-label="Open account menu"]')!.click();
              await waitFor(()=>expect(button('.switch-account')).toBeTruthy());button('.switch-account')!.click();
              await waitFor(()=>expect(button('#login-passphrase')).toBeTruthy());
            };
            const first=(await host.account.info()).identityFingerprint;
            const privateCommunity=await host.community.create({requestId:newRequestId(),name:'First local account only',visibility:'private'});
            await logout();
            button('.account-mode-link')!.click();
            await waitFor(()=>expect(button('#register-username')).toBeTruthy());
            expect(missingStandardLibraryIntegration()).toBeNull();
            fill('#register-username','second_local');fill('#register-passphrase',connection.password+'B');fill('#register-repeat-passphrase',connection.password+'B');
            for(let step=0;step<3;step++){
              const submit=button('.account-form--enrollment button[type="submit"]')!;
              expect(submit.disabled).toBe(false);submit.click();component.detectChanges();await component.whenStable();
            }
            await waitFor(()=>expect(document.querySelector('#my-communities-title')).toBeTruthy());
            const second=await host.account.info();
            expect((await host.community.list()).communities).toEqual([]);
            expect(second.username).toBe('second_local');expect(second.identityFingerprint).not.toBe(first);
            await logout();
            fill('#login-username','frontend_browser');fill('#login-passphrase',connection.password);
            button('.account-form button[type="submit"]')!.click();
            await waitFor(()=>expect(document.querySelector('#my-communities-title')).toBeTruthy());
            expect((await host.account.info()).identityFingerprint).toBe(first);
            expect((await host.community.list()).communities.map(row=>row.scopeId)).toContain(privateCommunity.scopeId);
            expect(missingStandardLibraryIntegration()).toBeNull();return;
          }
          if(connection.ownerStartup){
            const router=TestBed.inject(Router),host=centralHost();
            const button=(selector:string)=>document.querySelector<HTMLButtonElement>(selector);
            const waitFor=async(check:()=>void)=>vi.waitFor(()=>{component.detectChanges();check();},{timeout:15000});
            await page.viewport(1400,900);
            button('.community-list-controls button')!.click();
            await waitFor(()=>expect(button('#prototype-display-name')).toBeTruthy());
            fill('#prototype-display-name','Creator test');fill('#prototype-description','Creator startup');
            await waitFor(()=>expect(button('.create-community-action')?.disabled).toBe(false));
            button('.create-community-action')!.click();
            await waitFor(()=>expect(button('[aria-label="Community menu"]')).toBeTruthy());
            const root=(await host.community.selection()).scopeId!;
            const caps=await host.channel.capabilities(root);
            expect(caps.highestRolePosition).toBe(4294967295);
            const names=()=>[...document.querySelectorAll('.channel-button')].map(el=>el.textContent?.trim());
            const initial=(await host.channel.list({parentScopeId:root})).channels;
            if(connection.idleCatalog){
              pendingGrant=true;
              const boards=TestBed.inject(MessageBoardService);
              await boards.refreshChannels();
              await waitFor(()=>expect(names()).toContain('general'));
              await new Promise(resolve=>setTimeout(resolve,3000));
              const counts=new Map<string,number>();
              const start=fetchObserver.mock.calls.length;
              await new Promise(resolve=>setTimeout(resolve,30000));
              for(const [input] of fetchObserver.mock.calls.slice(start)){
                const path=new URL(input instanceof Request?input.url:String(input),location.href).pathname;
                counts.set(path,1+(counts.get(path)??0));
              }
              console.info('Idle renderer fetches in 30 seconds',JSON.stringify(Object.fromEntries(counts)));
              expect(counts.get('/v1/channels/list')??0).toBe(0);
              expect(names()).toContain('general');
              return;
            }
            if(!connection.pin){
              const editor=page.getByRole('textbox',{name:'New message text'});
              await editor.click();
              await userEvent.keyboard('@');
              await waitFor(()=>{
                expect(button('[role="option"][aria-label="@frontend_browser"]')).toBeTruthy();
                expect(button('[role="option"][aria-label="@Owner"]'),JSON.stringify({options:[...document.querySelectorAll('[role="option"]')].map(el=>el.getAttribute('aria-label')),errors:failures})).toBeTruthy();
                expect(button('[role="option"][aria-label="@Everyone"]')).toBeTruthy();
              });
              await page.getByRole('option',{name:'@Owner',exact:true}).click();
              await waitFor(()=>expect(document.querySelector('.editor-mention')?.textContent).toBe('@Owner'));
              await userEvent.keyboard('check out #gen');
              await page.getByRole('option',{name:'#general',exact:true}).click();
              await waitFor(()=>expect([...document.querySelectorAll('.editor-mention')].map(el=>el.textContent)).toContain('#general'));
              // Use the same SDK writes as the builder without touching the board's local edit handlers.
              const labels = Array.from({length: 12}, (_, i) => 'Builder category ' + (i + 1));
              for (const [position, name] of labels.entries()) {
                const catalog = await host.groups.read(root, '');
                await host.groups.change({requestId:newRequestId(), scopeId:root, revision:Number(catalog.communityRevision),
                  change:{kind:'put',group:{id:'cg_' + newRequestId(), name, description:'', position}}});
              }
              await waitFor(() => expect([...document.querySelectorAll('channel-list .channel-group-label')]
                .map(el => el.textContent?.trim())).toEqual(['Uncategorized', ...labels]));
              expect(names()).toEqual(['general']);
              await host.channel.create({requestId:newRequestId(),parentScopeId:root,parentRevision:Number((await host.roles.list(root)).revision),name:'Builder channel',private:false});
              await waitFor(() => expect(names()).toContain('Builder channel'));
              const management='/a/c/'+root+'/community-management/';
              const revision=async()=>Number((await host.roles.list(root)).revision);
              await editor.click();
              await userEvent.keyboard(' @Builder');
              await host.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),
                change:{kind:'put',roleId:'role_'+'b'.repeat(51)+'a',roleRevision:0,position:2,permissions:1,name:'Builder admin'}});
              await waitFor(()=>expect(button('[role="option"][aria-label="@Builder admin"]')).toBeTruthy());
              await page.getByRole('option',{name:'@Builder admin',exact:true}).click();
              await waitFor(()=>expect([...document.querySelectorAll('.editor-mention')].map(el=>el.textContent)).toContain('@Builder admin'));
              await router.navigateByUrl(management+'roles');
              await waitFor(()=>expect(button('[aria-label="Create role"]')?.disabled).toBe(false));
              await host.roles.change({scopeId:root,requestId:newRequestId(),revision:await revision(),
                change:{kind:'put',roleId:'role_'+'a'.repeat(52),roleRevision:0,position:1,permissions:1,name:'Builder helpers'}});
              await waitFor(()=>expect(button('[aria-label="Edit Builder helpers"]')).toBeTruthy());
              const general=initial[0].scopeId;
              await router.navigateByUrl(management+'roles/channels/'+general);
              await waitFor(()=>expect(document.querySelector('.saved-access'),document.querySelector('app-community-access')?.textContent ?? router.url).toBeTruthy());
              const channel=(await host.channel.list({parentScopeId:root})).channels.find(c=>c.scopeId===general)!;
              if (!('revision' in channel)) throw Error('General channel key unavailable');
              await host.channel.access({scopeId:general,requestId:newRequestId(),revision:Number(channel.revision),communityRevision:await revision(),subject:{kind:'everyone'},allow:0,deny:2});
              await waitFor(()=>expect(button('[aria-label="View permissions for Everyone"]')).toBeTruthy());
              await router.navigateByUrl(management+'reports/definitions');
              await waitFor(()=>expect(button('[aria-label="Add default punishment"]')?.disabled).toBe(false));
              await host.punishmentTemplates.change({requestId:newRequestId(),scopeId:root,revision:await revision(),
                definition:{id:'template_'+'a'.repeat(52),version:1,name:'Builder warning',description:'',enabled:true,action:{kind:'warning'},publicReason:'Reminder',privateGuidance:''}});
              await waitFor(()=>expect(document.querySelector('tbody')?.textContent).toContain('Builder warning'));
              await router.navigateByUrl(management+'reports/types');
              await waitFor(()=>expect(button('[aria-label="Add report type"]')?.disabled).toBe(false));
              await host.offences.change({requestId:newRequestId(),scopeId:root,revision:await revision(),
                definition:{id:'offence_'+'a'.repeat(52),version:1,name:'Builder offence',description:'Moderator review',enabled:true,targets:['post']}});
              await waitFor(()=>expect(document.querySelector('tbody')?.textContent).toContain('Builder offence'));
              document.querySelector<HTMLAnchorElement>('.back-to-channels')!.click();
              await waitFor(()=>expect(button('[aria-label="Community menu"]')).toBeTruthy());
            }
            const manage=async()=>{
              button('[aria-label="Community menu"]')!.click();
              await waitFor(()=>expect(document.querySelector('a[href*="community-management"]'),JSON.stringify({url:router.url,errors:failures})).toBeTruthy());
              document.querySelector<HTMLAnchorElement>('a[href*="community-management"]')!.click();
              await waitFor(()=>expect(document.querySelector('#management-navigation')?.textContent).toContain('Roles & Access'));
              document.querySelector<HTMLAnchorElement>('.back-to-channels')!.click();
              await waitFor(()=>expect(button('[aria-label="Community menu"]')).toBeTruthy());
            };
            if(connection.pin){
              const {CallRuntimeService}=await import('@core/services/call-runtime.service');
              const call=TestBed.inject(CallRuntimeService);
              const connections: RTCPeerConnection[] = [];
              const NativeConnection = window.RTCPeerConnection;
              vi.stubGlobal('RTCPeerConnection', class extends NativeConnection {
                constructor(config?: RTCConfiguration) { super(config); connections.push(this); }
              });
              const join = async () => {
                await waitFor(()=>expect(button('.call-join')?.disabled).toBe(false));
                button('.call-join')!.click();
                await waitFor(()=>expect(call.inCall()).toBe(true));
              };
              await waitFor(()=>expect(button('[aria-label="Voice Chat"]')).toBeTruthy());
              button('[aria-label="Voice Chat"]')!.click();
              await join();
              const roster = () => document.querySelector('[aria-label="In voice call in general"]');
              await waitFor(() => expect(roster()?.querySelector('[aria-label="Microphone on"]')).toBeTruthy());
              expect(roster()?.querySelector('[aria-label="Camera off"]')).toBeTruthy();
              await call.setMicrophoneEnabled(false);
              await waitFor(() => expect(roster()?.querySelector('[aria-label="Muted"]')).toBeTruthy());
              if (connection.callRoster) {
                let published: {microphoneEnabled:boolean|null;cameraEnabled:boolean|null;screenSharing:boolean|null} | undefined;
                const stopWatching = call.observeCall(initial[0].scopeId, update => {
                  published = update.activeCall?.participantStates?.find(row => row.participant.deviceID === call.localParticipant()?.deviceID);
                });
                try {
                  await call.setCameraEnabled(true);
                  await waitFor(() => expect(roster()?.querySelector('[aria-label="Camera on"]')).toBeTruthy());
                  await waitFor(() => expect(published).toMatchObject({microphoneEnabled:false,cameraEnabled:true,screenSharing:false}));
                  const {WEBRTC_PLATFORM} = await import('@core/interfaces/calls-v1');
                  const capture = vi.spyOn(TestBed.inject(WEBRTC_PLATFORM),'getDisplayMedia').mockImplementation(() => navigator.mediaDevices.getUserMedia({video:true}));
                  try {
                    expect(await call.startScreenShare()).toBe(true);
                    await waitFor(() => expect(roster()?.querySelector('[aria-label="Sharing screen"]')).toBeTruthy());
                    expect((await host.account.session()).phase).toBe('authenticated');
                    const screenStatus = await host.signals.list({kind:'call',scopeId:initial[0].scopeId,after:''});
                    expect(screenStatus.items[0]?.callMedia?.screenSharing).toBe(true);
                    await waitFor(() => expect(published?.screenSharing).toBe(true));
                    await call.stopScreenShare();
                  } finally { capture.mockRestore(); }
                  await call.setCameraEnabled(false);
                } finally { stopWatching(); }
                await call.leaveCall();
                await waitFor(() => expect(roster()).toBeNull());
                return;
              }
              const capture=call.localStream()!.getAudioTracks()[0];
              const focus=vi.spyOn(document,'hasFocus').mockReturnValue(false);
              try{window.dispatchEvent(new Event('blur'));}finally{focus.mockRestore();}
              await waitFor(()=>expect(button('#focus-lock-title')).toBeTruthy());
              window.dispatchEvent(new Event('focus'));
              await waitFor(()=>expect(button('#focus-unlock-pin')).toBeTruthy());
              expect(call.phase()).toBe('held');
              expect(capture.readyState).toBe('ended');
              expect(connections.length).toBeGreaterThan(0);
              expect(connections.every(pc=>pc.signalingState==='closed')).toBe(true);
              fill('#focus-unlock-pin','2468');button('.focus-pin-form button')!.click();
              await waitFor(()=>expect(button('#focus-lock-title')).toBeNull());
              await waitFor(()=>expect(call.inCall()).toBe(true));
              expect(call.activeChannelID()).toBe(initial[0].scopeId);
              expect(call.microphoneEnabled()).toBe(false);
              expect(connections.at(-1)?.signalingState).toBe('stable');
              await waitFor(()=>expect(button('[aria-label="Leave call"]')).toBeTruthy());
              button('[aria-label="Leave call"]')!.click();
              await join();
              await call.leaveCall();
              await waitFor(() => expect(roster()).toBeNull());
              vi.stubGlobal('RTCPeerConnection',NativeConnection);
              await waitFor(()=>expect(TestBed.inject(MessageBoardService).channelLoadState(),JSON.stringify({url:router.url,errors:failures})).toBe('ready'));
            }
            await manage();
            button('button[aria-label="Open account menu"]')!.click();
            await waitFor(()=>expect(button('.switch-account')).toBeTruthy());button('.switch-account')!.click();
            await waitFor(()=>expect(button('#login-passphrase')).toBeTruthy());
            fill('#login-username','frontend_browser');fill('#login-passphrase',connection.password);
            await waitFor(()=>expect(button('.account-form button[type="submit"]')?.disabled).toBe(false));
            button('.account-form button[type="submit"]')!.click();
            await waitFor(()=>expect(router.url).not.toBe('/login'));
            if(router.url==='/community-hub'){
              await waitFor(()=>expect(button('[aria-label="Open Creator test"]')).toBeTruthy());
              button('[aria-label="Open Creator test"]')!.click();
            }
            await waitFor(()=>expect(TestBed.inject(MessageBoardService).channelLoadState(),JSON.stringify({url:router.url,errors:failures})).toBe('ready'));
            await manage();
            interruptedOwnerReads=2;
            pendingGrant=true;
            await TestBed.inject(MessageBoardService).refreshChannels();
            const retry=()=>Array.from(document.querySelectorAll('button')).find(el=>el.textContent?.trim()==='Retry loading channels');
            expect(TestBed.inject(MessageBoardService).channelLoadState()).toBe('ready');
            expect(names().some(name=>name?.includes('general'))).toBe(true);
            expect(retry()).toBeUndefined();
            await waitFor(()=>expect(interruptedOwnerReads).toBe(0));
            expect(initial.map(row=>'name' in row?row.name:null)).toEqual(['general']);
            await waitFor(()=>expect(names().some(name=>name?.includes('general'))).toBe(true));
            await waitFor(()=>expect(TestBed.inject(MessageBoardService).channelRecoveryAttempts()).toBe(0));
            const settledReads=channelListReads;
            await new Promise(resolve=>setTimeout(resolve,3500));
            expect(channelListReads).toBe(settledReads);
            pendingGrant=false;
            button('.channel-button')!.click();
            const boards = TestBed.inject(MessageBoardService);
            await waitFor(() => expect(boards.canSendMessages()).toBe(true));
            const body = 'Server receipt in a single-member community';
            const rendered = () => Array.from(document.querySelectorAll<HTMLElement>('.message-body')).find(el => el.textContent?.includes(body));
            let releaseSend!: () => void;
            outboundMessageGate = new Promise<void>(resolve => { releaseSend = resolve; });
            const sending = boards.sendMessage(body);
            try {
              await waitFor(() => expect(rendered()?.title).toBe('Waiting for the server to save this message'));
              expect(getComputedStyle(rendered()!).opacity).toBe('0.6');
            } finally { releaseSend(); outboundMessageGate = undefined; }
            expect(await sending).toBe(true);
            await waitFor(() => {
              expect(rendered()?.hasAttribute('title')).toBe(false);
              expect(getComputedStyle(rendered()!).opacity).toBe('1');
            });
            return;
          }
          if(connection.contributions){
            const host=centralHost(),owner=(await host.server.session()).identityId;
            const router=TestBed.inject(Router);
            const expectedColor=document.createElement('span').style;
            expectedColor.backgroundColor=defaultAvatarColor(owner);
            await vi.waitFor(()=>{
              component.detectChanges();
              const menu=document.querySelector('button[aria-label="Open account menu"]');
              expect(menu?.querySelector<HTMLElement>('.pfp')?.style.backgroundColor).toBe(expectedColor.backgroundColor);
              expect(menu?.querySelector('.status-indicator')?.getAttribute('aria-label')).toBe('Presence: online');
            },{timeout:10000});
            const button=()=>document.querySelector<HTMLButtonElement>('[aria-label="View contributions"]');
            async function openProfile(total:string){
              await router.navigateByUrl('/a/u/'+(await TestBed.inject(UserService).getUserProfile(owner)).username);
              await vi.waitFor(()=>{component.detectChanges();expect(button()?.querySelector('.stat-value')?.textContent?.trim()).toBe(total);},{timeout:15000});
              await component.whenStable();
              expect(missingStandardLibraryIntegration()).toBeNull();
              expect(component.nativeElement.textContent).not.toContain('This feature is unavailable in this version of Pulchra.');
            }
            await openProfile('0');
            const chat=await vi.waitFor(async()=>{
              const ready=await host.profileChat.get(owner);
              expect(ready).toBeTruthy();
              return ready!;
            },{timeout:10000,interval:200});
            expect(chat?.postingPolicy).toBe(2);
            await router.navigateByUrl('/community-hub');
            const {scopeId}=await host.community.create({requestId:newRequestId(),name:'Profile counter',visibility:'private'});
            const room=await host.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:1,name:'general',private:false});
            await host.message.send({requestId:newRequestId(),scopeId:room.scopeId,text:'Count this once'});
            await openProfile('1');
            expect((await host.profileChat.get(owner))?.scopeId).toBe(chat!.scopeId);
            button()!.click();
            await vi.waitFor(()=>{
              component.detectChanges();expect(document.querySelector('[data-contribution-category="messages"]')?.textContent).toMatch(/Messages\s*1/i);
            });
            document.querySelector<HTMLButtonElement>('[data-contribution-category="messages"]')!.click();
            await vi.waitFor(()=>{
              component.detectChanges();expect(document.querySelector('[aria-label="Community contribution breakdown"]')?.textContent).toMatch(/Profile counter\s*1/);
            },{timeout:10000});
            return;
          }
          await vi.waitFor(()=>expect(TestBed.inject(UserService).myUser()?.username).toBe(connection.username??'frontend_browser'),{timeout:10000});
          await vi.waitFor(()=>expect(inboxStatuses).toContain(200),{timeout:10000});
          await component.whenStable();
          expect(inboxStatuses.every(status=>status===200)).toBe(true);
          console.info('FE own profile and actual inbox read verified through rendered enrollment');
          if(connection.profileAppearance){
            await page.viewport(1280,900);
            let settings=TestBed.createComponent(UserSettingsComponent);
            try{
              settings.detectChanges();
              await vi.waitFor(()=>{settings.detectChanges();expect(settings.componentInstance.loading()).toBe(false);expect(settings.componentInstance.loadError()).toBeNull();},{timeout:15000});
              const form=settings.componentInstance.form;
              form.controls.typingIndicator.setValue('writing');form.controls.typingIndicator.markAsDirty();
              form.controls.avatarBackgroundColor.setValue('#123456');form.controls.avatarBackgroundColor.markAsDirty();
              form.controls.displayNameFill.setValue('solid');form.controls.displayNameFill.markAsDirty();
              form.controls.colorStop1.setValue('#abcdef');form.controls.colorStop1.markAsDirty();
              form.controls.letterSpacing.setValue(1);form.controls.letterSpacing.markAsDirty();
              form.controls.pageBackgroundColor.setValue('#202020');form.controls.pageBackgroundColor.markAsDirty();
              settings.detectChanges();
              const image=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
              const choose=(label:string,name:string)=>{const transfer=new DataTransfer();transfer.items.add(new File([image],name,{type:'image/png'}));const input=(settings.nativeElement as HTMLElement).querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;expect(input).toBeTruthy();input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));};
              choose('Choose profile picture','avatar.png');
              await vi.waitFor(()=>expect(Array.from(document.querySelectorAll('button')).some(b=>b.textContent?.trim()==='Use picture')).toBe(true));
              Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()==='Use picture')!.click();
              await vi.waitFor(()=>{settings.detectChanges();expect(settings.nativeElement.querySelector('img[alt="Selected profile picture"]')).toBeTruthy();});
              choose('Choose profile background image','background.png');settings.detectChanges();
              const save=async()=>{await vi.waitFor(()=>{settings.detectChanges();expect((settings.nativeElement as HTMLElement).querySelector('[aria-label="Save changes"]')).toBeTruthy();});const button=(settings.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[aria-label="Save changes"]')!;expect(button).toBeTruthy();expect(button.disabled).toBe(false);button.click();};
              await save();
              await vi.waitFor(()=>{settings.detectChanges();expect(settings.componentInstance.saveError()).toBeNull();expect(settings.componentInstance.saving()).toBe(false);expect(settings.componentInstance.saveSuccess()).toBe(true);},{timeout:30000});
              const profile=await centralHost().profile.getPublic();
              const appearance=profile.appearance as {profilePicture:{imageMediaID:string;backgroundColor:string};profileTheme:{pageBackgroundMediaID:string;pageBackgroundColor:string};displayNameStyle:{colorStop1:string};typingIndicator:string};
              expect(appearance.typingIndicator).toBe('writing');expect(appearance.profilePicture.backgroundColor).toBe('#123456');expect(appearance.profileTheme.pageBackgroundColor).toBe('#202020');expect(appearance.displayNameStyle.colorStop1).toBe('#abcdef');
              expect(appearance.profilePicture.imageMediaID).toMatch(/^blob_/);expect(appearance.profileTheme.pageBackgroundMediaID).toMatch(/^blob_/);
              expect((await centralHost().account.profile()).avatarState).toBe('present');expect((await centralHost().profileChat.get(profile.identityId))?.postingPolicy).toBe(2);
              settings.destroy();settings=TestBed.createComponent(UserSettingsComponent);settings.detectChanges();
              await vi.waitFor(()=>{settings.detectChanges();expect(settings.componentInstance.loading()).toBe(false);expect(settings.componentInstance.form.controls.typingIndicator.value).toBe('writing');expect(settings.nativeElement.querySelector('img[alt="Selected profile picture"]')?.getAttribute('src')).toMatch(/^blob:/);},{timeout:15000});
              settings.componentInstance.clearAvatarImage();settings.componentInstance.clearBackgroundImage();await save();
              await vi.waitFor(()=>{settings.detectChanges();expect(settings.componentInstance.saveError()).toBeNull();expect(settings.componentInstance.saving()).toBe(false);expect(settings.componentInstance.saveSuccess()).toBe(true);},{timeout:15000});
              expect((await centralHost().account.profile()).avatarState).toBe('absent');
              console.info('FE-P07 retained appearance editor selects/crops avatar, uploads encrypted background, saves colors/name style/typing, reopens and removes images');
              expect(failures).toEqual([]);if(!connection.profileGallery)return;
            }finally{settings.destroy();}
          }
          if(connection.profileGallery){
            await page.viewport(1280,900);component.detectChanges();await component.whenStable();
            const owner=connectCentralHost(connection.socialConnection!),viewer=centralHost(),identity=connection.socialIdentity!;
            const requestId=newRequestId(),prepared=await owner.post.prepare({requestId,followersOnly:false,text:'Foreign gallery caption'});
            const asset=await owner.file.create({requestId:newRequestId(),scopeId:prepared.scopeId,filename:'gallery.png',mimeType:'image/png',contentBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII='});
            for(let n=0;n<8;n++)if((await owner.file.upload(asset.fileId)).availableRemotely)break;
            await owner.post.publish({requestId,attachments:[asset.fileId]});
            await viewer.post.list({identityId:identity});
            await expect(viewer.post.read({scopeId:prepared.scopeId})).rejects.toMatchObject({status:503});
            await owner.post.read({scopeId:prepared.scopeId});
            component.detectChanges();await component.whenStable();
            const nativeSession=await viewer.account.session();
            await vi.waitFor(()=>{component.detectChanges();const login=TestBed.inject(LoginService);expect(login.authenticated(),JSON.stringify({nativeSession,shielded:login.shielded(),active:login.sessionActive(),route:TestBed.inject(Router).url,requests:requestTimings.filter(row=>row.route.includes('/account/')||row.state!=='200').slice(-24)})).toBe(true);},{timeout:5000});
            const gallery=TestBed.createComponent(ProfilePostsComponent);
            gallery.componentRef.setInput('userID',identity);gallery.componentRef.setInput('ownProfile',false);gallery.detectChanges();
            try{
              await vi.waitFor(()=>{gallery.detectChanges();expect(gallery.componentInstance.posts()).toHaveLength(1);expect(gallery.nativeElement.querySelector('media-display img')?.getAttribute('src')).toMatch(/^blob:/);},{timeout:20000});
              const post=gallery.componentInstance.posts()[0];expect(post.description).toBe('Foreign gallery caption');expect(post.createdAt).toBeGreaterThan(0);
              gallery.nativeElement.querySelector('.post-tile').click();
              await vi.waitFor(()=>{gallery.detectChanges();expect(document.querySelector('.post-viewer-dialog post-feed')?.textContent).toContain('Foreign gallery caption');expect(document.querySelector('.post-viewer-dialog media-display img')?.getAttribute('src')).toMatch(/^blob:/);},{timeout:15000});
              document.querySelector<HTMLButtonElement>('.post-viewer-dialog .reaction-add-button button')!.click();gallery.detectChanges();
              await vi.waitFor(()=>expect(document.querySelector('emoji-panel button.grid-cell')).toBeTruthy());
              document.querySelector<HTMLButtonElement>('emoji-panel button.grid-cell')!.click();
              await vi.waitFor(()=>{gallery.detectChanges();expect(document.querySelector('.post-viewer-dialog button[messageReaction]')).toBeTruthy();},{timeout:10000});
              document.querySelector<HTMLButtonElement>('.post-viewer-dialog button[messageReaction]')!.click();
              await vi.waitFor(async()=>{gallery.detectChanges();expect((await viewer.post.read({scopeId:prepared.scopeId})).reactionCount).toBe('0');},{timeout:10000});
              await TestBed.inject(PostService).recordView(post.postID,post);expect((await owner.post.read({scopeId:prepared.scopeId})).viewCount).toBe(1);
              gallery.componentInstance.closePost();gallery.detectChanges();
              const destination=await viewer.conversation.create({requestId:newRequestId(),kind:'group',name:'Post share destination'});await viewer.message.sync(destination.scopeId);
              await TestBed.inject(ChannelService).loadChannelsFromApi({kind:'dm'});
              gallery.componentInstance.sharePost(post);gallery.detectChanges();
              await vi.waitFor(()=>{gallery.detectChanges();expect(document.querySelector('.forward-dialog forward-destination-picker')).toBeTruthy();expect(TestBed.inject(MessageForwardingService).loading()).toBe(false);expect(TestBed.inject(PostShareDestinations).loading()).toBe(false);expect(TestBed.inject(PostShareDestinations).error()).toBe('');},{timeout:15000});
              document.querySelector<HTMLButtonElement>('.forward-dialog .destination-trigger')!.click();gallery.detectChanges();
              await vi.waitFor(()=>expect(Array.from(document.querySelectorAll('.destination-option')).some(button=>button.textContent?.includes('Post share destination'))).toBe(true));
              Array.from(document.querySelectorAll<HTMLButtonElement>('.destination-option')).find(button=>button.textContent?.includes('Post share destination'))!.click();gallery.detectChanges();
              const shareButton=Array.from(document.querySelectorAll<HTMLButtonElement>('.forward-dialog button')).find(button=>button.textContent?.trim()==='Share')!;expect(shareButton.disabled).toBe(false);shareButton.click();
              await vi.waitFor(()=>{gallery.detectChanges();expect(document.querySelector('.forward-dialog')).toBeNull();},{timeout:15000});
              const shared=(await TestBed.inject(MessageService).listChannelMessagesFromApi(destination.scopeId)).items[0];
              expect(shared.sharedPostID).toBe(post.postID);expect(shared.sharedPostOwnerID).toBe(identity);
              expect((await owner.post.read({scopeId:prepared.scopeId})).shareCount).toBe('1');
              const embed=TestBed.createComponent(PostEmbedCardComponent);embed.componentRef.setInput('postID',post.postID);embed.componentRef.setInput('ownerID',identity);embed.detectChanges();
              try{await vi.waitFor(()=>{embed.detectChanges();expect(embed.componentInstance.loading()).toBe(false);expect(embed.componentInstance.unavailable()).toBe(false);expect(embed.nativeElement.textContent).toContain('Foreign gallery caption');expect(embed.nativeElement.querySelector('media-display img')?.getAttribute('src')).toMatch(/^blob:/);},{timeout:15000});}finally{embed.destroy();}
              const community=await viewer.community.create({requestId:newRequestId(),name:'Share community',visibility:'private'});
              await viewer.message.sync(community.scopeId);
              const channel=await viewer.channel.create({requestId:newRequestId(),parentScopeId:community.scopeId,parentRevision:Number((await viewer.roles.list(community.scopeId)).revision),name:'Shared posts',private:false});await viewer.message.sync(channel.scopeId);
              const destinations=TestBed.inject(PostShareDestinations);await destinations.refresh();expect(destinations.error()).toBe('');
              const communityDestination=destinations.destinations().find(row=>row.scopeId===channel.scopeId);expect(communityDestination).toBeTruthy();
              await TestBed.inject(ContentSharingService).share({kind:'post',post},{destinationChannelID:communityDestination!.id,message:'Community post reference'});
              expect((await TestBed.inject(MessageService).listChannelMessagesFromApi(channel.scopeId)).items[0].sharedPostID).toBe(post.postID);
              const posts=TestBed.inject(PostService);
              const global=await posts.listFeed({scope:'global'});expect(global.items.some(row=>row.postID===post.postID)).toBe(true);
              const pair=await viewer.social.pair(identity);await viewer.social.change({requestId:newRequestId(),kind:'follow.set',targetIdentity:identity,revision:Number(pair.revision),value:true});
              const status=await posts.feedStatus();expect(status.hasUnread).toBe(true);expect((await posts.markFeedRead(status.latestPostSortKey)).hasUnread).toBe(false);
              const policy=await owner.social.policy();await owner.social.change({requestId:newRequestId(),kind:'posts.sharing',targetIdentity:identity,revision:Number(policy.revision),value:false});
              expect((await posts.listFeed({scope:'following'})).items.some(row=>row.postID===post.postID)).toBe(true);
              await expect(posts.getEmbed(post.postID,identity)).rejects.toMatchObject({status:403});
              console.info('FE-P07 foreign encrypted gallery/viewer, reaction add/button removal, deduplicated view, encrypted shared reference and authorized retained embed pass');
              expect(failures).toEqual([]);return;
            }finally{gallery.destroy();owner.disconnect();}
          }
          if(connection.postsOnly&&connection.draftOnly){
            const drafts=TestBed.inject(PostDraftService);
            expect(await drafts.load()).toBeNull();
            const draft={id:'fe-protected-post-draft',description:'Saved private post draft',audience:'followers' as const,media:[],createdAt:Date.now(),updatedAt:Date.now(),nsfw:true,spoilered:false};
            await drafts.save(draft);expect(await drafts.load()).toEqual(draft);
            await expect(centralHost().preferences.setPostDraft({draft:{...draft,description:'x'.repeat(16001)}})).rejects.toMatchObject({status:403});
            expect(await drafts.load()).toEqual(draft);
            expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();return;
          }
          if(connection.postsOnly){
            const own=(await centralHost().server.session()).identityId;
            if(connection.postPublished)await centralHost().post.create({requestId:newRequestId(),followersOnly:false,text:'Published central post'});
            let posts=TestBed.createComponent(ProfilePostsComponent);
            posts.componentRef.setInput('userID',own);posts.componentRef.setInput('ownProfile',true);
            try{
              posts.detectChanges();
              await vi.waitFor(()=>{posts.detectChanges();if(connection.postPublished)expect(posts.nativeElement.querySelectorAll('.post-tile')).toHaveLength(1);else expect(posts.nativeElement.textContent).toContain('No posts yet');},{timeout:10000});
              if(connection.postPublished){
                posts.componentInstance.openComposer();posts.detectChanges();
                const image=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII='),character=>character.charCodeAt(0));
                const transfer=new DataTransfer();transfer.items.add(new File([image],'post.png',{type:'image/png'}));
                await vi.waitFor(()=>expect(document.querySelector('.composer-add input')).not.toBeNull());
                const picker=document.querySelector<HTMLInputElement>('.composer-add input')!;picker.files=transfer.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
                await vi.waitFor(()=>{posts.detectChanges();expect(posts.componentInstance.canSubmit()).toBe(true);},{timeout:20000});
                const saved=await TestBed.inject(PostDraftService).load();expect(saved?.media).toHaveLength(1);expect(saved?.media[0].type).toBe('image/webp');
                posts.destroy();posts=TestBed.createComponent(ProfilePostsComponent);
                posts.componentRef.setInput('userID',own);posts.componentRef.setInput('ownProfile',true);posts.detectChanges();
                await vi.waitFor(()=>{posts.detectChanges();expect(posts.componentInstance.composerFiles()).toHaveLength(1);expect(posts.componentInstance.canSubmit()).toBe(true);},{timeout:15000});
                posts.componentInstance.openComposer();posts.detectChanges();
                const removal=document.querySelector<HTMLButtonElement>('.composer-remove-button')!;expect(removal).toBeTruthy();removal.click();posts.detectChanges();
                await vi.waitFor(async()=>expect((await TestBed.inject(PostDraftService).load())?.media).toHaveLength(0),{timeout:10000});
                const replacement=new DataTransfer();const replacementName=connection.postVideoSource?'replacement.mp4':'replacement.png';replacement.items.add(connection.postVideoSource?new File([Uint8Array.from(atob(connection.postVideoSource),c=>c.charCodeAt(0))],replacementName,{type:'video/mp4'}):new File([image],replacementName,{type:'image/png'}));
                const replacementPicker=document.querySelector<HTMLInputElement>('.composer-add input')!;replacementPicker.files=replacement.files;replacementPicker.dispatchEvent(new Event('change',{bubbles:true}));
                await vi.waitFor(()=>{posts.detectChanges();expect(posts.componentInstance.canSubmit()).toBe(true);},{timeout:20000});
                const replaced=await TestBed.inject(PostDraftService).load();expect(replaced?.media).toHaveLength(1);expect(replaced?.media[0].name).toBe(replacementName);
                await vi.waitFor(()=>expect(document.querySelector('.post-composer__footer button[type=submit]')).not.toBeNull());
                const submit=document.querySelector<HTMLButtonElement>('.post-composer__footer button[type=submit]')!;expect(submit.disabled).toBe(false);submit.click();
                await vi.waitFor(()=>{posts.detectChanges();expect(droppedPostPublish).toBe(true);expect(posts.componentInstance.submitting()).toBe(false);},{timeout:30000});
                expect((await TestBed.inject(PostDraftService).load())?.media).toHaveLength(1);
                const expectedPublishFailure=failures.filter(error=>error.includes('profile-posts.ts:688')&&error.includes('transport'));expect(expectedPublishFailure).toHaveLength(1);failures.splice(failures.indexOf(expectedPublishFailure[0]),1);
                document.querySelector<HTMLButtonElement>('.post-composer__footer button[type=submit]')!.click();
                await vi.waitFor(()=>{posts.detectChanges();expect(posts.nativeElement.querySelectorAll('.post-tile')).toHaveLength(2);expect(posts.componentInstance.submitting()).toBe(false);},{timeout:30000});
                expect(postPublishAttempts).toHaveLength(2);expect(postPublishAttempts[1]).toBe(postPublishAttempts[0]);
                await vi.waitFor(()=>{posts.detectChanges();expect(posts.nativeElement.querySelector(connection.postVideoSource?'media-display video':'media-display img')?.getAttribute('src')).toMatch(/^blob:/);},{timeout:15000});
                expect(await TestBed.inject(PostDraftService).load()).toBeNull();
                posts.componentRef.setInput('canReorder',true);posts.detectChanges();
                const originalOrder=[...posts.componentInstance.posts()];
                await posts.componentInstance.beginReordering();expect(posts.componentInstance.reordering()).toBe(true);
                posts.componentInstance.reorderPosts({item:{data:originalOrder[0]},previousIndex:0,currentIndex:1} as never);
                expect(await posts.componentInstance.saveReordering()).toBe(true);
                const reordered=await centralHost().post.list({identityId:own,sort:'curated',direction:'asc'});
                expect(reordered.items.map(row=>row.scopeId)).toEqual(originalOrder.map(row=>row.scopeId).reverse());
                const published=posts.componentInstance.posts().find(post=>post.media.length===1)!;
                expect(published.scopeId).toMatch(/^scope_/);
                const mediaTile=Array.from((posts.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.post-tile')).find((tile:HTMLButtonElement)=>tile.querySelector('media-display'))!;
                mediaTile.click();
                await vi.waitFor(()=>{posts.detectChanges();expect(document.querySelector(connection.postVideoSource?'.post-viewer-dialog post-feed media-display video':'.post-viewer-dialog post-feed media-display img')?.getAttribute('src')).toMatch(/^blob:/);},{timeout:15000});
                posts.componentInstance.closePost();posts.detectChanges();
                await vi.waitFor(()=>{posts.detectChanges();expect(document.querySelector('.post-viewer-dialog')).toBeNull();},{timeout:5000});

                posts.componentInstance.editPost(published);posts.detectChanges();
                await vi.waitFor(()=>expect(document.querySelector('.post-edit-form [contenteditable=true]')).not.toBeNull());
                const editor=document.querySelector<HTMLElement>('.post-edit-form [contenteditable=true]')!;
                editor.textContent='Edited retained caption';editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'Edited retained caption'}));posts.detectChanges();
                document.querySelector<HTMLButtonElement>('.post-edit-form button[type=submit]')!.click();
                await vi.waitFor(()=>{posts.detectChanges();expect(posts.componentInstance.editingPost()).toBeNull();expect(posts.componentInstance.posts().find(post=>post.postID===published.postID)?.description).toBe('Edited retained caption');},{timeout:15000});
                const currentPost=()=>posts.componentInstance.posts().find(post=>post.postID===published.postID)!;
                await posts.componentInstance.togglePin(currentPost());posts.detectChanges();expect(currentPost().pinned).toBe(true);
                await posts.componentInstance.changeAudience(currentPost(),'followers');posts.detectChanges();expect(currentPost().audience).toBe('followers');
                expect((await centralHost().post.read({scopeId:published.scopeId!})).message?.text).toBe('Edited retained caption');
                posts.componentInstance.requestDelete(currentPost());posts.detectChanges();
                await vi.waitFor(()=>expect(Array.from(document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')).some(button=>button.textContent?.trim()==='Delete post')).toBe(true));
                Array.from(document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')).find(button=>button.textContent?.trim()==='Delete post')!.click();
                await vi.waitFor(()=>{posts.detectChanges();expect(posts.componentInstance.posts()).toHaveLength(1);},{timeout:15000});
                await expect(centralHost().post.read({scopeId:published.scopeId!})).rejects.toMatchObject({status:403});
                console.info('FE-P07 file input, protected media draft reopen, captionless publication, gallery image, retained reorder handlers, edit/delete dialogs and pin/audience handlers pass');
              }
              expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
            }finally{posts.destroy();}
            if(!connection.profileControls)return;
          }
          if(connection.profileVisitor){
            const target=connection.socialIdentity!,other=connectCentralHost(connection.socialConnection!);
            try{
              const created=await other.profileChat.create({requestId:newRequestId(),postingPolicy:0});
              await other.message.sync(created.scopeId);
              await other.message.send({requestId:newRequestId(),scopeId:created.scopeId,text:'Another account profile chat',attachments:[]});
              const channels=await TestBed.inject(ChannelService).loadChannelsFromApi({kind:'profile_chat',profileUserID:target});
              expect(channels[0].currentUserPermissions).toContain('message.create');
              await expect(centralHost().message.sync(created.scopeId)).rejects.toMatchObject({status:503});
              await other.message.sync(created.scopeId);await centralHost().message.sync(created.scopeId);
              await TestBed.inject(Router).navigateByUrl('/a/u/'+(await TestBed.inject(UserService).getUserProfile(target)).username);component.detectChanges();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('button[aria-label^="Chat"]')).toBeTruthy();},{timeout:15000});
              document.querySelector<HTMLButtonElement>('button[aria-label^="Chat"]')!.click();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.chat-tab-panel')?.textContent).toContain('Another account profile chat');},{timeout:15000});
              const editor=document.querySelector<HTMLElement>('.chat-tab-panel [aria-label="New message text"][contenteditable=true]')!;
              expect(editor).toBeTruthy();editor.textContent='Reply through another profile screen';editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:editor.textContent}));
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('.chat-tab-panel button[aria-label="Send message"]')?.disabled).toBe(false);});
              document.querySelector<HTMLButtonElement>('.chat-tab-panel button[aria-label="Send message"]')!.click();
              await vi.waitFor(async()=>{await other.message.sync(created.scopeId);expect((await other.message.history({scopeId:created.scopeId})).messages.filter(row=>row.text==='Reply through another profile screen')).toHaveLength(1);},{timeout:15000});
              expect(failures).toEqual([]);console.info('FE-P07 retained other-account profile Chat tab, decrypted timeline and composer delivery PASS');
            }finally{other.disconnect();}
            return;
          }
          if(connection.profileControls){
            await TestBed.inject(UserService).updateOwnUserProfile({displayName:'Profile controls reader',description:'Published for cross-account privacy verification'});
            const target=connection.socialIdentity!,other=connectCentralHost(connection.socialConnection!);
            try{
              await TestBed.inject(Router).navigateByUrl('/a/u/'+(await TestBed.inject(UserService).getUserProfile(target)).username);component.detectChanges();
              const follow=()=>[...(component.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.profile-header button')].find(button=>['Follow','Following'].includes(button.textContent?.trim()??''));
              await vi.waitFor(()=>{component.detectChanges();expect(follow()?.disabled).toBe(false);expect(follow()?.textContent?.trim()).toBe('Follow');},{timeout:15000});
              follow()!.click();
              await vi.waitFor(()=>{component.detectChanges();expect(follow()?.textContent?.trim()).toBe('Following');expect(follow()?.disabled).toBe(false);},{timeout:10000});
              expect((await centralHost().social.pair(target)).following).toBe(true);
              follow()!.click();
              await vi.waitFor(()=>{component.detectChanges();expect(follow()?.textContent?.trim()).toBe('Follow');expect(follow()?.disabled).toBe(false);},{timeout:10000});
              (component.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Block user"]')!.click();component.detectChanges();
              await vi.waitFor(()=>expect(document.querySelector('[role=alertdialog]')).not.toBeNull());
              const confirm=[...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find(button=>button.textContent?.trim()==='Block user')!;expect(confirm).toBeTruthy();confirm.click();
              await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.private-profile-state')?.textContent).toContain('You blocked this user');},{timeout:10000});
              expect(component.nativeElement.querySelector('profile-posts')).toBeNull();
              expect((await centralHost().social.pair(target)).blockedByMe).toBe(true);
              const own=(await centralHost().server.session()).identityId;
              await expect(other.identity.get(own)).rejects.toMatchObject({status:403});
              const unblock=[...(component.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.private-profile-state button')].find(button=>button.textContent?.trim()==='Unblock user')!;expect(unblock).toBeTruthy();unblock.click();
              await vi.waitFor(()=>{component.detectChanges();expect(follow()?.disabled).toBe(false);expect(component.nativeElement.querySelector('.private-profile-state')).toBeNull();},{timeout:10000});
              expect((await centralHost().social.pair(target)).blockedByMe).toBe(false);
              expect((await other.identity.get(own)).identityId).toBe(own);
              expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
              console.info('FE-P07 retained profile Follow/Following, Block confirmation, private profile concealment, cross-account denial and Unblock controls pass');
            }finally{other.disconnect();}
            return;
          }
          if(connection.socialIdentity){
            const direct=await centralHost().conversation.create({requestId:newRequestId(),name:'Central private conversation',kind:'direct'});
            if(connection.messagesRoute){
              if(!connection.membershipOnly){
              await centralHost().message.sync(direct.scopeId);
              await centralHost().message.send({requestId:newRequestId(),scopeId:direct.scopeId,text:'Central sidebar preview',attachments:[]});
              await page.viewport(1280,900);
              await TestBed.inject(Router).navigateByUrl('/a/dm');component.detectChanges();
              await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.textContent).toContain('Central private conversation');expect(component.nativeElement.textContent).toContain('you: Central sidebar preview');expect(component.nativeElement.textContent).not.toContain('Conversations could not be loaded.');expect(component.nativeElement.textContent).not.toContain('Loading conversations');},{timeout:15000});
              const preview=(await centralHost().conversation.messages(direct.scopeId)).messages.at(-1)!;
              expect(preview.acceptedAtMs).toBeGreaterThan(0);
              expect(component.nativeElement.querySelector('channel-list time')?.getAttribute('datetime')).toBe(new Date(Math.floor(preview.acceptedAtMs!/1000)*1000).toISOString());
              expect(TestBed.inject(ChannelService).unreadCountForChannel(direct.scopeId)).toBe(0);
              const conversationButton=[...component.nativeElement.querySelectorAll('channel-list button')].find((button:any)=>button.textContent.includes('Central private conversation')) as HTMLButtonElement;
              expect(conversationButton).toBeTruthy();conversationButton.click();component.detectChanges();
              await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('channel-display')?.textContent).toContain('Central sidebar preview');expect(component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]')).toBeTruthy();},{timeout:15000});
              const editor=component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]') as HTMLElement,text='Sent through full Messages page';
              editor.textContent=text;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));component.detectChanges();await component.whenStable();
              const send=component.nativeElement.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
              await vi.waitFor(()=>{component.detectChanges();expect(send.disabled).toBe(false);});send.click();
              await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageService).messages().some(row=>row.channelID===direct.scopeId&&row.message===text&&row.deliveryStatus==='delivered')).toBe(true);expect(component.nativeElement.querySelector('channel-display')?.textContent).toContain(text);},{timeout:15000});
              expect((await centralHost().conversation.messages(direct.scopeId)).messages.filter(row=>row.text===text)).toHaveLength(1);
              } else {await page.viewport(1280,900);await TestBed.inject(Router).navigateByUrl('/a/dm');await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(ChannelService).getChannelByID(direct.scopeId as never)).toBeTruthy();},{timeout:10000});}
              await TestBed.inject(UserService).updateOwnUserProfile({displayName:'Messages recipient',description:'Invitation acceptance'});
              const other=connectCentralHost(connection.socialConnection!);
              try {
                const own=(await centralHost().server.session()).identityId;
                if(connection.removeMember){
                  const managed=await centralHost().conversation.create({requestId:newRequestId(),kind:'group',name:'Managed central group'});
                  await centralHost().conversation.request({scopeId:managed.scopeId,recipientIdentity:connection.socialIdentity!});
                  await vi.waitFor(async()=>{await other.conversation.refresh();expect((await other.conversation.list({})).items.some(row=>row.scopeId===managed.scopeId)).toBe(true);},{timeout:15000});
                  const state=await other.conversation.state(managed.scopeId);
                  await other.conversation.respond({requestId:newRequestId(),scopeId:managed.scopeId,revision:Number(state.revision),accept:true});
                  await centralHost().message.sync(managed.scopeId);
                  await TestBed.inject(ChannelService).refreshDirectChannels();component.detectChanges();
                  const group=[...component.nativeElement.querySelectorAll('channel-list button')].find((button:any)=>button.textContent.includes('Managed central group')) as HTMLButtonElement;
                  expect(group).toBeTruthy();group.click();component.detectChanges();
                  await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url).toContain(managed.scopeId);},{timeout:5000});await component.whenStable();
                  (component.nativeElement.querySelector('channel-display button[aria-label="Channel Users"]') as HTMLButtonElement).click();component.detectChanges();
                  await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('channel-users-tab button[aria-label="Member actions"]')).toBeTruthy();},{timeout:10000});await component.whenStable();
                  (component.nativeElement.querySelector('channel-users-tab button[aria-label="Member actions"]') as HTMLButtonElement).click();component.detectChanges();
                  const actionLabel=connection.transferMember?'Make channel owner':'Kick from channel';
                  await vi.waitFor(()=>expect([...document.querySelectorAll('button')].some(button=>button.textContent?.trim()===actionLabel)).toBe(true),{timeout:3000});
                  ([...document.querySelectorAll('button')].find(button=>button.textContent?.trim()===actionLabel) as HTMLButtonElement).click();component.detectChanges();
                  await vi.waitFor(()=>expect(document.querySelector('channel-member-confirm-dialog')).toBeTruthy(),{timeout:3000});
                  if(connection.transferMember){
                    const password=document.querySelector('channel-member-confirm-dialog input[type="password"]') as HTMLInputElement;
                    expect(password).toBeTruthy();password.value='Incorrect ownership password';password.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();
                    if(connection.mfa)await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('channel-member-confirm-dialog input[autocomplete="one-time-code"]')).toBeTruthy();},{timeout:3000});
                    const code=document.querySelector('channel-member-confirm-dialog input[autocomplete="one-time-code"]') as HTMLInputElement|null;
                    if(connection.mfa){expect(code).toBeTruthy();code!.value=await authenticatorCode(mfaSecret);code!.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();}
                    const confirm=[...document.querySelectorAll('channel-member-confirm-dialog button')].find(button=>button.textContent?.trim()==='Transfer ownership') as HTMLButtonElement;
                    await vi.waitFor(()=>{component.detectChanges();expect(confirm.disabled).toBe(false);},{timeout:3000});confirm.click();
                    await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('channel-member-confirm-dialog p.text-destructive[role="alert"]')?.textContent).toContain('verification');},{timeout:5000});
                    expect((await centralHost().conversation.state(managed.scopeId)).members.find(row=>row.role==='owner')?.identityId).toBe(own);
                    const beforeTransfer=(await centralHost().conversation.state(managed.scopeId)).revision;
                    password.value=connection.password!;password.dispatchEvent(new Event('input',{bubbles:true}));
                    if(code){code.value=await authenticatorCode(mfaSecret);code.dispatchEvent(new Event('input',{bubbles:true}));}
                    component.detectChanges();confirm.click();
                    await vi.waitFor(()=>{component.detectChanges();expect(droppedOwnership).toBe(true);expect(document.querySelector('channel-member-confirm-dialog p.text-destructive[role="alert"]')?.textContent).toContain('same transfer');},{timeout:10000});
                    expect(password.value).toBe('');if(code)expect(code.value).toBe('');
                    confirm.click();

                    await vi.waitFor(async()=>{expect((await other.conversation.state(managed.scopeId)).members.find(row=>row.role==='owner')?.identityId).toBe(connection.socialIdentity);},{timeout:10000});
                    await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('channel-member-confirm-dialog')).toBeNull();},{timeout:10000});
                    const state=await other.conversation.state(managed.scopeId);
                    expect(state.members.find(row=>row.role==='owner')?.identityId).toBe(connection.socialIdentity);
                    expect(state.revision).toBe(String(Number(beforeTransfer)+1));expect(ownershipAttempts).toHaveLength(2);expect(ownershipAttempts[1]).toBe(ownershipAttempts[0]);
                    expect(state.members.find(row=>row.identityId===own)?.role).toBe('member');
                    expect(TestBed.inject(ChannelService).getChannelByID(managed.scopeId as never)?.ownerUserID).toBe(connection.socialIdentity);
                    component.detectChanges();expect(component.nativeElement.querySelector('channel-users-tab button[aria-label="Member actions"]')).toBeNull();
                    await other.message.sync(managed.scopeId);
                    expect((await other.message.send({requestId:newRequestId(),scopeId:managed.scopeId,text:'New owner after transfer',attachments:[]})).status).toBe('accepted');
                  }else{
                  ([...document.querySelectorAll('channel-member-confirm-dialog button')].find(button=>button.textContent?.trim()==='Kick user') as HTMLButtonElement).click();component.detectChanges();
                  await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().conversation.state(managed.scopeId)).members.some(row=>row.identityId===connection.socialIdentity)).toBe(false);},{timeout:10000});
                  await expect(other.message.sync(managed.scopeId)).rejects.toMatchObject({status:403});
                  await centralHost().message.sync(managed.scopeId);
                  expect((await centralHost().message.send({requestId:newRequestId(),scopeId:managed.scopeId,text:'Owner after member removal',attachments:[]})).status).toBe('accepted');
                  }
                }else{
                const incoming=await other.conversation.create({requestId:newRequestId(),kind:connection.richDirect?'direct':'group',name:'Incoming central conversation'});
                await other.conversation.request({scopeId:incoming.scopeId,recipientIdentity:own});
                await vi.waitFor(async()=>{await other.conversation.refresh();component.detectChanges();expect(TestBed.inject(ChannelService).getChannelByID(incoming.scopeId as never)).toBeTruthy();},{timeout:15000});
                const incomingLabel=connection.richDirect?'Social target':'Incoming central conversation';
                await vi.waitFor(()=>{component.detectChanges();expect([...component.nativeElement.querySelectorAll('channel-list button')].some((button:any)=>button.textContent.includes(incomingLabel))).toBe(true);},{timeout:10000});
                const incomingButton=[...component.nativeElement.querySelectorAll('channel-list button')].find((button:any)=>button.textContent.includes(incomingLabel)) as HTMLButtonElement;
                expect(incomingButton).toBeTruthy();incomingButton.click();component.detectChanges();
                await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.direct-message-acceptance')).toBeTruthy();},{timeout:10000});
                const accept=[...component.nativeElement.querySelectorAll('.direct-message-acceptance button')].find((button:any)=>button.textContent.trim()==='Accept') as HTMLButtonElement;
                expect(accept).toBeTruthy();accept.click();
                await vi.waitFor(async()=>{component.detectChanges();expect((await other.conversation.state(incoming.scopeId)).members.find(row=>row.identityId===own)?.accepted).toBe(true);},{timeout:10000});
                await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.direct-message-acceptance')).toBeNull();expect(TestBed.inject(ChannelService).getChannelByID(incoming.scopeId as never)?.currentUserPermissions).toContain('message.create');},{timeout:10000});
                console.info('FE Messages automatic discovery and acceptance finished; sending incoming text');
                await other.message.sync(incoming.scopeId);
                await other.message.send({requestId:newRequestId(),scopeId:incoming.scopeId,text:'Live incoming central message',attachments:[]});
                console.info('FE Messages incoming receipt accepted; awaiting retained timeline');
                await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('channel-display')?.textContent).toContain('Live incoming central message');},{timeout:10000});

                console.info('FE Messages incoming timeline verified');
                if(connection.messagesRich){
                  expect(TestBed.inject(ChannelService).getChannelByID(incoming.scopeId as never)?.currentUserPermissions).toContain('media.attach');
                  const parent=Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]')).find(row=>row.textContent?.includes('Live incoming central message'))!;
                  expect(parent).toBeTruthy();const parentId=parent.getAttribute('data-message-id')!;
                  expect(parent.querySelector('button[aria-label="Reply"]')).toBeTruthy();
                  parent.querySelector<HTMLButtonElement>('button[aria-label="Reply"]')!.click();component.detectChanges();
                  parent.querySelector<HTMLButtonElement>('button[aria-label="Add reaction"]')!.click();component.detectChanges();
                  await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('emoji-panel button.grid-cell')).toBeTruthy();});
                  document.querySelector<HTMLButtonElement>('emoji-panel button.grid-cell')!.click();
                  await vi.waitFor(async()=>{component.detectChanges();expect(Object.values((await centralHost().message.reactions({scopeId:incoming.scopeId,operationId:parentId})).counts).reduce((a,b)=>a+b,0)).toBe(1);expect(parent.querySelector<HTMLButtonElement>('button[messageReaction]')?.disabled).toBe(false);},{timeout:10000});
                  parent.querySelector<HTMLButtonElement>('button[messageReaction]')!.click();
                  await vi.waitFor(async()=>{component.detectChanges();expect(Object.values((await centralHost().message.reactions({scopeId:incoming.scopeId,operationId:parentId})).counts).reduce((a,b)=>a+b,0)).toBe(0);expect(parent.querySelector('button[messageReaction]')).toBeNull();},{timeout:10000});
                  const click=HTMLInputElement.prototype.click;
                  const choose=vi.spyOn(HTMLInputElement.prototype,'click').mockImplementation(function(this:HTMLInputElement){
                    if(this.type!=='file')return click.call(this);
                    const files=new DataTransfer();files.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII='),character=>character.charCodeAt(0))],'reply.png',{type:'image/png'}));this.files=files.files;this.dispatchEvent(new Event('change'));
                  });
                  try{
                    await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')?.disabled).toBe(false);});
                    document.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')!.click();
                    await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.attachment:not(.attachment-processing)')?.textContent).toContain('reply.png');},{timeout:15000});
                  }finally{choose.mockRestore();}
                  const editor=document.querySelector<HTMLElement>('[aria-label="New message text"][contenteditable="true"]')!;
                  editor.textContent='Rich central reply';editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'Rich central reply'}));component.detectChanges();
                  const send=document.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!;
                  await vi.waitFor(()=>{component.detectChanges();expect(send.disabled).toBe(false);});send.click();
                  await vi.waitFor(async()=>{await other.message.sync(incoming.scopeId);expect((await other.message.history({scopeId:incoming.scopeId})).messages.some(message=>message.text==='Rich central reply')).toBe(true);},{timeout:15000});
                  const received=(await other.message.history({scopeId:incoming.scopeId})).messages.find(message=>message.text==='Rich central reply')!;
                  expect(received.replyTo).toBe(parentId);expect(received.attachments).toHaveLength(1);
                  await other.file.download(received.attachments[0]);
                  const recipientFile=await other.file.content(received.attachments[0]),senderFile=await centralHost().file.content(received.attachments[0]);
                  expect(recipientFile.mimeType).toBe('image/webp');expect(recipientFile.contentBase64).toBe(senderFile.contentBase64);
                  expect((await centralHost().message.get(incoming.scopeId,parentId)).message?.text).toBe('Live incoming central message');
                  const api=TestBed.inject(ApiService),messages=TestBed.inject(MessageService);
                  for(const historyAccess of [{mode:'from_now'},{mode:'days',days:7}]){
                    await expect(api.post(`/channels/${direct.scopeId}/members`,{userID:connection.socialIdentity!,historyAccess})).rejects.toMatchObject({status:400});
                  }
                  await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector(`[data-message-id="${received.operationId}"] .reply-row`)).toBeTruthy();},{timeout:15000});
                  document.querySelector<HTMLElement>(`[data-message-id="${received.operationId}"] .reply-row`)!.click();
                  await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector(`[data-message-id="${parentId}"] .jump-highlighted`)).toBeTruthy();});
                  const referenced=await api.post<{items:{messageID:string}[]}>('/messages/batch-get',{items:[{channelID:incoming.scopeId,messageID:parentId}]});expect(referenced.items[0].messageID).toBe(parentId);
                  const forwarded=await messages.forwardMessageInApi(incoming.scopeId,received.operationId,{destinationChannelID:incoming.scopeId});
                  expect(forwarded.forwardedMessage?.message).toBe('Rich central reply');expect(forwarded.forwardedMessage?.attachmentIDs).toEqual(received.attachments);
                  await vi.waitFor(()=>{component.detectChanges();const forwardedRow=document.querySelector(`[data-message-id="${forwarded.messageID}"]`);expect(forwardedRow?.textContent).toContain('Rich central reply');expect(forwardedRow?.querySelector('media-display img')?.getAttribute('src')).toMatch(/^blob:/);},{timeout:15000});
                  // Exercise the same retained service paths as edit and pin controls, on an owned scope.
                  const ownReceipt=await centralHost().message.send({requestId:newRequestId(),scopeId:direct.scopeId,text:'Owned actions',attachments:[]});
                  await centralHost().message.sync(direct.scopeId);
                  const ownRow=(await centralHost().message.history({scopeId:direct.scopeId})).messages.find(row=>row.sequence===ownReceipt.sequence)!;
                  const edited=await messages.updateMessageInApi(direct.scopeId,ownRow.operationId,{message:'Edited owned actions'});expect(edited.message).toBe('Edited owned actions');
                  await TestBed.inject(ChannelService).refreshDirectChannels();component.detectChanges();
                  const ownChannel=[...(component.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('channel-list button')].find(button=>button.textContent?.includes('Central private conversation'))!;expect(ownChannel).toBeTruthy();ownChannel.click();
                  await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector(`[data-message-id="${ownRow.operationId}"]`)).toBeTruthy();},{timeout:10000});
                  for(const [label,active] of [['Pin message',true],['Unpin message',false]] as const){
                    document.querySelector<HTMLButtonElement>(`[data-message-id="${ownRow.operationId}"] button[aria-label="More message actions"]`)!.click();component.detectChanges();
                    await vi.waitFor(()=>{component.detectChanges();expect([...document.querySelectorAll<HTMLButtonElement>('.message-more-menu button')].some(button=>button.textContent?.trim()===label)).toBe(true);});
                    [...document.querySelectorAll<HTMLButtonElement>('.message-more-menu button')].find(button=>button.textContent?.trim()===label)!.click();
                    await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().message.get(direct.scopeId,ownRow.operationId)).message?.pinState?.active).toBe(active);},{timeout:10000});
                    expect((await messages.listPinnedChannelMessagesFromApi(direct.scopeId)).items.some(row=>row.messageID===ownRow.operationId)).toBe(active);
                  }
                  expect((await messages.listPinnedChannelMessagesFromApi(direct.scopeId)).items).toEqual([]);
                  const catchup=await api.get<{items:{messageID:string}[];afterSequence:number}>('/channels/'+direct.scopeId+'/messages',{query:{afterSequence:0}});expect(catchup.afterSequence).toBeGreaterThan(0);
                  await messages.deleteMessageFromApi(direct.scopeId,ownRow.operationId);expect((await centralHost().message.get(direct.scopeId,ownRow.operationId)).message).toBeNull();
                  expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
                  console.info('FE retained conversation reply/file picker/send, reply-reference navigation, forwarded text/media and recipient ciphertext download/decryption PASS; indexed reference, edit/pin/unpin/list/delete/catch-up service paths PASS; retained reaction picker/toggle and pin/unpin menus PASS');return;
                }

                if(!connection.membershipOnly){
                const ignored=await other.conversation.create({requestId:newRequestId(),kind:'group',name:'Ignored central conversation'});
                await other.conversation.request({scopeId:ignored.scopeId,recipientIdentity:own});
                await vi.waitFor(async()=>{await other.conversation.refresh();component.detectChanges();expect(TestBed.inject(ChannelService).getChannelByID(ignored.scopeId as never)).toBeTruthy();},{timeout:15000});
                const ignoredButton=[...component.nativeElement.querySelectorAll('channel-list button')].find((button:any)=>button.textContent.includes('Ignored central conversation')) as HTMLButtonElement;
                expect(ignoredButton).toBeTruthy();ignoredButton.click();component.detectChanges();
                await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.direct-message-acceptance')).toBeTruthy();},{timeout:10000});
                const ignore=[...component.nativeElement.querySelectorAll('.direct-message-acceptance button')].find((button:any)=>button.textContent.trim()==='Ignore') as HTMLButtonElement;
                expect(ignore).toBeTruthy();ignore.click();
                await vi.waitFor(async()=>{component.detectChanges();expect((await other.conversation.state(ignored.scopeId)).members.find(row=>row.identityId===own)?.ignoredAt).not.toBeNull();expect(TestBed.inject(ChannelService).selectedChannel()).toBeUndefined();},{timeout:10000});
                }
                const returnToGroup=[...component.nativeElement.querySelectorAll('channel-list button')].find((button:any)=>button.textContent.includes('Incoming central conversation')) as HTMLButtonElement;
                expect(returnToGroup).toBeTruthy();returnToGroup.click();component.detectChanges();
                await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url).toContain(incoming.scopeId);},{timeout:5000});await component.whenStable();
                (component.nativeElement.querySelector('channel-display button[aria-label="Channel Settings"]') as HTMLButtonElement).click();component.detectChanges();
                await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('channel-settings-tab')).toBeTruthy();expect(TestBed.inject(Router).url).toContain('settings');},{timeout:10000});await component.whenStable();
                const conversationTab=[...component.nativeElement.querySelectorAll('channel-settings-tab button')].find((button:any)=>button.textContent.trim()==='Conversation') as HTMLButtonElement|undefined;
                conversationTab?.click();component.detectChanges();
                const leave=[...component.nativeElement.querySelectorAll('channel-settings-tab button')].find((button:any)=>button.textContent.trim()==='Leave group') as HTMLButtonElement;
                expect(leave).toBeTruthy();leave.click();component.detectChanges();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-confirmation')?.textContent,JSON.stringify({url:TestBed.inject(Router).url,selected:TestBed.inject(ChannelService).selectedChannel()?.channelID,disabled:leave.disabled,connected:leave.isConnected})).toContain('Leave conversation');},{timeout:3000});
                const confirmLeave=[...document.querySelectorAll('app-confirmation button')].find(button=>button.textContent?.trim()==='Leave conversation') as HTMLButtonElement;confirmLeave.click();component.detectChanges();
                await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(ChannelService).getChannelByID(incoming.scopeId as never)).toBeUndefined();},{timeout:10000});
                await expect(centralHost().conversation.messages(incoming.scopeId)).rejects.toMatchObject({status:403});
                await other.message.sync(incoming.scopeId);
                const afterLeave=await other.message.send({requestId:newRequestId(),scopeId:incoming.scopeId,text:'Remaining owner after departure',attachments:[]});
                expect(afterLeave.status).toBe('accepted');
                }


              } finally {other.disconnect();}



            }else{
            if(!connection.forwardOnly){
            const target=connection.socialIdentity,blocks=TestBed.inject(BlockService);
            await TestBed.inject(UserService).getUserProfile(target);
            expect((await blocks.getBlockStatus(target,{force:true})).isBlockedByMe).toBe(false);
            expect((await blocks.blockUser(target)).isBlockedByMe).toBe(true);
            expect((await centralHost().social.pair(target)).blockedByMe).toBe(true);
            expect((await blocks.listBlockedUsers()).items.some(item=>item.userID===target)).toBe(true);
            expect((await blocks.unblockUser(target)).isBlockedByMe).toBe(false);
            expect((await centralHost().social.pair(target)).blockedByMe).toBe(false);
            expect(missingStandardLibraryIntegration()).toBeNull();
            console.info('FE-P07 existing BlockService read/block/list/unblock through installed SDK verified');
            const follows=TestBed.inject(FollowService);
            expect((await follows.getFollowSummary(target,{force:true})).isFollowing).toBe(false);
            const followed=await follows.followUser(target);expect(followed.isFollowing).toBe(true);expect(followed.followerCount).toBe(1);
            const followerPage=await follows.listFollowers(target,{limit:1});expect(followerPage.items).toHaveLength(1);
            expect(followerPage.items[0].userID).toBe((await centralHost().server.session()).identityId);
            expect(followerPage.items[0].followedAt).toBeUndefined();
            const emptyPage=await follows.listFollowers(target,{limit:1,cursor:followerPage.cursor!});expect(emptyPage.items).toEqual([]);
            expect((await centralHost().social.edges({identityId:target,kind:'followers',after:followerPage.cursor!,limit:1})).totalCount).toBe('1');
            const unfollowed=await follows.unfollowUser(target);expect(unfollowed.isFollowing).toBe(false);expect(unfollowed.followerCount).toBe(0);
            console.info('FE-P07 follow/unfollow, exact counts and paged visible identity list verified');
            const updated=await TestBed.inject(UserService).updateOwnUserProfile({displayName:'Central profile',description:'Public biography'});
            expect(updated.displayName).toBe('Central profile');expect(updated.description).toBe('Public biography');
            expect((await centralHost().profile.getPublic()).bio).toBe('Public biography');
            console.info('FE-P07 explicit public profile publication through existing UserService verified');
            const api=TestBed.inject(ApiService),ownIdentity=(await centralHost().server.session()).identityId;
            expect((await api.get<{link:string}>('/users/me/link')).link).toBe('https://pulchra.mors/a/u/'+(await centralHost().profile.getPublic()).username);
            console.info('FE-P07 canonical central profile link and rejected peer/foreign links verified');
            const directory=await TestBed.inject(UserService).searchUserProfiles('social_target',{limit:50});
            expect(directory.items.map(profile=>profile.userID)).toEqual([target]);
            expect(directory.items[0].displayName).toBe('Social target');
            console.info('FE-P07 existing user search uses bounded verified central directory');

            const catalog=await TestBed.inject(ChannelService).listChannels({kind:'dm'});
            expect(catalog.items.map(item=>item.channelID)).toEqual([direct.scopeId]);
            expect(catalog.items[0].name).toBe('Central private conversation');expect(catalog.items[0].creationTimestamp).toBeNull();
            console.info('FE-P07 existing direct catalog reads verified host conversation metadata');
            const media=TestBed.inject(MediaService);
            const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ioAAAAASUVORK5CYII=';
            const prepared=await centralHost().post.prepare({requestId:newRequestId(),text:'Rendered media',followersOnly:false});
            const file=await centralHost().file.create({requestId:newRequestId(),scopeId:prepared.scopeId,filename:'pixel.png',mimeType:'image/png',contentBase64:png});
            for(let attempt=0;attempt<8;attempt++){
              if((await centralHost().file.upload(file.fileId)).availableRemotely)break;
              expect(attempt).toBeLessThan(7);
            }
            await centralHost().post.publish({requestId:prepared.requestId,attachments:[file.fileId]});
            await centralHost().file.evict(file.fileId);
            const [asset,concurrent]=await Promise.all([media.APILoadMediaAssetByID(file.fileId),media.APILoadMediaAssetByID(file.fileId)]);
            expect(concurrent.url).toBe(asset.url);
            expect(asset.mimeType).toBe('image/png');expect(asset.fileSizeBytes).toBe(atob(png).length);
            expect(asset.url.startsWith('blob:')).toBe(true);
            expect(btoa(String.fromCharCode(...new Uint8Array(await (await fetch(asset.url)).arrayBuffer())))).toBe(png);
            media.clearMediaAssets();
            expect(media.mediaAssets()).toEqual([]);
            await expect(fetch(asset.url)).rejects.toThrow();
            console.info('FE-P07 retained MediaService decrypts central file and revokes presentation on clear');
            const cancelled=media.APILoadMediaAssetByID(file.fileId);
            const rejected=expect(cancelled).rejects.toThrow();
            media.clearMediaAssets();await rejected;
            expect(media.mediaAssets()).toEqual([]);
            expect(failures).toEqual([]);
            await expect(media.APILoadMediaAssetByID('blob_'+'a'.repeat(52))).rejects.toMatchObject({status:403});
            expect(failures).toHaveLength(1);
            expect(failures[0]).toContain('media.service.ts:588');
            expect(failures[0]).toContain('Local host operation failed (rejected).');
            failures.splice(0,1); // Only the deliberately requested unknown-file denial is expected.

            expect(media.mediaAssets()).toEqual([]);
            console.info('FE-P07 media cancellation prevents stale presentation and unknown file remains denied');
            }
            const forwardTarget=await centralHost().conversation.create({requestId:newRequestId(),name:'Forward destination',kind:'group'});
            await centralHost().message.sync(direct.scopeId);
            await centralHost().message.send({requestId:newRequestId(),scopeId:direct.scopeId,text:'Source restricted forward text',attachments:[]});
            await centralHost().message.sync(direct.scopeId);
            const original=(await centralHost().conversation.messages(direct.scopeId)).messages[0];
            await TestBed.inject(ChannelService).loadChannelsFromApi({kind:'dm'});
            expect(TestBed.inject(ChannelService).dmChannels().some(channel=>channel.channelID===forwardTarget.scopeId)).toBe(true);
            const forwarder=TestBed.inject(MessageForwardingService),attempt={};
            const source={messageID:original.operationId,channelID:direct.scopeId,userID:original.authorIdentity,message:original.text,state:'ready' as const,validationState:'verified',attachmentIDs:original.attachments};
            await forwarder.forwardMessage(source,forwardTarget.scopeId,attempt);
            await forwarder.forwardMessage(source,forwardTarget.scopeId,attempt);
            await centralHost().message.sync(forwardTarget.scopeId);
            const forwarded=(await centralHost().conversation.messages(forwardTarget.scopeId)).messages;
            expect(forwarded).toHaveLength(1);expect(forwarded[0].text).toBe('Forwarded message');
            expect(forwarded[0].attachments).toEqual([]);expect(forwarded[0].forwardReference).toBeTruthy();
            expect(JSON.stringify(forwarded)).not.toContain(original.text);
            expect((await centralHost().forward.resolve(forwarded[0].forwardReference!)).operationId).toBe(original.operationId);
            console.info('FE-P07 retained forward service sends one opaque reference with exact retry and no copied text');
            const messageView=TestBed.createComponent(UserMessage);
            messageView.componentRef.setInput('message',source);messageView.detectChanges();await messageView.whenStable();
            try {
              const open=messageView.nativeElement.querySelector('[aria-label="Forward message"]') as HTMLButtonElement;
              expect(open).toBeTruthy();open.click();
              await vi.waitFor(()=>{messageView.detectChanges();expect(messageView.componentInstance.forwarding.loading()).toBe(false);expect(messageView.componentInstance.forwarding.loadError()).toBe('');expect(document.querySelector('hlm-dialog-content forward-destination-picker')).toBeTruthy();},{timeout:15000});
              const dialog=document.querySelector('hlm-dialog-content')!;
              (dialog.querySelector('forward-destination-picker .destination-trigger') as HTMLButtonElement).click();
              messageView.detectChanges();await messageView.whenStable();
              const search=document.querySelector('input[aria-label="Search destinations"]') as HTMLInputElement;
              expect(search).toBeTruthy();
              search.value='Forward destination';search.dispatchEvent(new Event('input',{bubbles:true}));messageView.detectChanges();await messageView.whenStable();
              const choice=Array.from(document.querySelectorAll<HTMLButtonElement>('.destination-option')).find(button=>button.textContent?.includes('Forward destination'));
              expect(choice).toBeTruthy();choice!.click();messageView.detectChanges();await messageView.whenStable();
              const submit=Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Forward');
              expect(submit?.disabled).toBe(false);submit!.click();
              await vi.waitFor(()=>{messageView.detectChanges();expect(messageView.componentInstance.forwardError()).toBe('');expect(messageView.componentInstance.forwardOpen()).toBe(false);},{timeout:15000});
              await centralHost().message.sync(forwardTarget.scopeId);
              const delivered=(await centralHost().conversation.messages(forwardTarget.scopeId)).messages;
              expect(delivered).toHaveLength(2);expect(delivered.every(row=>row.forwardReference&&row.text==='Forwarded message'&&row.attachments.length===0)).toBe(true);
              console.info('FE-P07 existing forward dialog chooses a real central group and publishes an opaque reference');
              const target=delivered[0];
              messageView.componentRef.setInput('message',{messageID:target.operationId,channelID:forwardTarget.scopeId,userID:target.authorIdentity,message:target.text,state:'ready',validationState:'verified',attachmentIDs:target.attachments,isForwarded:true,forwardReference:target.forwardReference});
              messageView.detectChanges();messageView.nativeElement.scrollIntoView();
              await vi.waitFor(()=>{messageView.detectChanges();expect(messageView.nativeElement.querySelector('.message-body')?.textContent).toContain(original.text);expect(messageView.componentInstance.presentation().forwardSource?.messageID).toBe(original.operationId);},{timeout:15000});
              console.info('FE-P07 retained forwarded-message view resolves authorized source content without copying it');
              const settings=await TestBed.inject(UserSettingsService).getOwnUserSettings(true);
              expect(['anyone','followers','nobody']).toContain(settings.dmPermission);
              expect(settings.profileChatPermission).toBe('nobody');
              const changed=await TestBed.inject(UserSettingsService).updateOwnUserSettings({dmPermission:'followers',profileChatPermission:'followers',postsPermission:'followers',postSharingEnabled:false,postViewCountsPublic:false,followApprovalRequired:true});
              expect(changed).toEqual({dmPermission:'followers',profileChatPermission:'followers',postsPermission:'followers',postSharingEnabled:false,postViewCountsPublic:false,followApprovalRequired:true});
              expect(await TestBed.inject(UserSettingsService).getOwnUserSettings(true)).toEqual(changed);
              console.info('FE-P07 retained settings service updates central policy and explicit profile-chat policy');
              await page.viewport(1280,900);
              const settingsView=TestBed.createComponent(UserSettingsComponent);
              try {
                settingsView.detectChanges();
                await vi.waitFor(()=>{settingsView.detectChanges();expect(settingsView.componentInstance.loading()).toBe(false);expect(settingsView.componentInstance.loadError()).toBeNull();},{timeout:15000});
                settingsView.componentInstance.form.controls.dmPermission.setValue('nobody');
                settingsView.componentInstance.form.controls.dmPermission.markAsDirty();settingsView.detectChanges();
                await vi.waitFor(()=>{settingsView.detectChanges();expect(settingsView.nativeElement.querySelector('[aria-label="Save changes"]')).toBeTruthy();});
                (settingsView.nativeElement.querySelector('[aria-label="Save changes"]') as HTMLButtonElement).click();
                await vi.waitFor(()=>{settingsView.detectChanges();expect(settingsView.componentInstance.saving()).toBe(false);expect(settingsView.componentInstance.saveError()).toBeNull();expect(settingsView.componentInstance.saveSuccess()).toBe(true);},{timeout:15000});
                expect((await centralHost().social.policy()).dmPermission).toBe(2);
                const ownIdentity=(await centralHost().server.session()).identityId;
                const chats=await TestBed.inject(ChannelService).loadChannelsFromApi({kind:'profile_chat',profileUserID:ownIdentity});
                expect(chats).toHaveLength(1);expect(chats[0].channelID).toBe((await centralHost().profileChat.get(ownIdentity))?.scopeId);
                await centralHost().message.sync(chats[0].channelID);
                await centralHost().message.send({requestId:newRequestId(),scopeId:chats[0].channelID,text:'Profile chat visible through retained timeline',attachments:[]});
                TestBed.inject(ChannelService).setSelectedChannel(chats[0]);
                const chatView=TestBed.createComponent(ChannelDisplay);
                try{
                  chatView.componentRef.setInput('channelID',chats[0].channelID);chatView.detectChanges();chatView.nativeElement.scrollIntoView();
                  await vi.waitFor(()=>{chatView.detectChanges();expect(chatView.nativeElement.textContent).toContain('Profile chat visible through retained timeline');},{timeout:15000});
                  const editor=chatView.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]') as HTMLElement;
                  expect(editor).toBeTruthy();const text='Profile chat sent from retained composer';
                  editor.textContent=text;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));chatView.detectChanges();await chatView.whenStable();
                  const send=chatView.nativeElement.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
                  await vi.waitFor(()=>{chatView.detectChanges();expect(send.disabled).toBe(false);});send.click();
                  await vi.waitFor(()=>{chatView.detectChanges();expect(TestBed.inject(MessageBoardService).messages().some(row=>row.message===text&&row.state==='ready')).toBe(true);},{timeout:15000});
                  expect(TestBed.inject(MessageBoardService).messages().find(row=>row.message===text)?.isOwnMessage).toBe(true);
                  chatView.componentRef.setInput('channelID',forwardTarget.scopeId);chatView.detectChanges();
                  await vi.waitFor(()=>{chatView.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()?.channelID).toBe(forwardTarget.scopeId);expect(TestBed.inject(MessageBoardService).messageLoadState()).toBe('ready');expect(chatView.nativeElement.textContent).not.toContain(text);},{timeout:15000});
                  const groupText='Group sent through the same central composer';
                  const groupEditor=chatView.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]') as HTMLElement;
                  groupEditor.textContent=groupText;groupEditor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:groupText}));chatView.detectChanges();await chatView.whenStable();
                  const groupSend=chatView.nativeElement.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
                  await vi.waitFor(()=>{chatView.detectChanges();expect(groupSend.disabled).toBe(false);});groupSend.click();
                  await vi.waitFor(()=>{chatView.detectChanges();expect(TestBed.inject(MessageBoardService).messages().some(row=>row.message===groupText&&row.state==='ready'&&row.isOwnMessage)).toBe(true);},{timeout:15000});
                  expect((await centralHost().conversation.messages(forwardTarget.scopeId)).messages.filter(row=>row.text===groupText)).toHaveLength(1);
                  const createInput={kind:'dm' as const,dmType:'group' as const,name:'Created through retained channel service',restricted:true};
                  await expect(TestBed.inject(ChannelService).createChannelInApi(createInput)).rejects.toMatchObject({code:'transport',uncertain:true});
                  const created=await TestBed.inject(ChannelService).createChannelInApi(createInput);
                  expect(creationAttempts).toHaveLength(2);expect(creationAttempts[1]).toBe(creationAttempts[0]);
                  expect(created.currentUserAccepted).toBe(true);expect((await centralHost().conversation.state(created.channelID)).kind).toBe('group');
                  expect(await TestBed.inject(ChannelService).addChannelMemberInApi(created.channelID,{userID:connection.socialIdentity!,historyAccess:{mode:'all'}})).toEqual({userID:connection.socialIdentity!,pending:true});
                  expect((await centralHost().conversation.state(created.channelID)).members).toHaveLength(1);
                  console.info('FE-P07 retained invitation submits a central request without fabricating membership');


                }finally{chatView.destroy();}

              }finally{settingsView.destroy();}

            } finally {messageView.destroy();}
            }









          }

        }
        expect(failures,'Rendered enrollment must not hide producer integration errors').toEqual([]);
        if(connection.invitationResume&&connection.invitationApprove){
          await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().invite.outgoing({limit:32})).items[0]?.keyStatus).toBe('ready');expect(component.nativeElement.querySelector('.pending-community-card')).toBeNull();expect(component.nativeElement.querySelector('.community-grid')?.textContent).toContain('Private rendered invitation');},{timeout:15000});
          expect(TestBed.inject(PrototypeCoordinator).communities().some(row=>row.community_name==='Private rendered invitation'&&row.admission_state==='active')).toBe(true);
          expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.invitationResume&&connection.invitationReject){
          await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().invite.outgoing({limit:32})).items[0]?.observedStatus).toBe('rejected');expect(component.nativeElement.querySelector('.pending-community-card')).toBeNull();},{timeout:12000});
          expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.invitationResume&&connection.invitationWithdraw){
          expect((await centralHost().invite.outgoing({limit:32})).items).toHaveLength(0);
          expect(component.nativeElement.querySelector('.pending-community-card')).toBeNull();
          expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.invitationResume&&!connection.invitationWithdraw&&!connection.invitationReject&&!connection.invitationApprove){
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.pending-community-card')?.textContent).toContain('Private rendered invitation');},{timeout:10000});
          expect(component.nativeElement.querySelector('.pending-community-card')?.textContent).toContain('Encrypted preview before admission');
          expect(component.nativeElement.querySelector('.pending-community-card')?.textContent).not.toContain('Jan 1970');
          expect((await centralHost().invite.outgoing({limit:32})).items).toHaveLength(1);
          expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.inviteUri){
          fill('#community-discovery-query',connection.inviteUri);
          const form=component.nativeElement.querySelector('form.discovery-search') as HTMLFormElement;
          expect(form).toBeTruthy();form.requestSubmit();
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('app-community-invite-preview community-card')?.textContent).toContain('Private rendered invitation');},{timeout:15000});
          expect(component.nativeElement.querySelector('app-community-invite-preview community-card')?.textContent).toContain('Encrypted preview before admission');
          expect((await centralHost().invite.outgoing({limit:1})).items).toHaveLength(0);
          if(connection.invitationSubmit){
            const submit=Array.from(component.nativeElement.querySelectorAll('.invite-actions button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Request to join');
            expect(submit).toBeTruthy();submit!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url).toBe('/community-hub');},{timeout:15000});
            await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.pending-community-card')?.textContent,JSON.stringify({requests:TestBed.inject(PrototypeCoordinator).pendingCommunities(),errors:failures})).toContain('Private rendered invitation');},{timeout:5000});
            if(connection.invitationApprove)await vi.waitFor(()=>expect(invitationRefreshes).toBeGreaterThan(0),{timeout:10000});
            if(connection.invitationWithdraw){
              const cancel=component.nativeElement.querySelector('.cancel-pending') as HTMLButtonElement;
              expect(cancel).toBeTruthy();cancel.click();
              await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.pending-community-card'),JSON.stringify({missing:missingStandardLibraryIntegration(),errors:failures})).toBeNull();},{timeout:5000});
              expect((await centralHost().invite.outgoing({limit:32})).items).toHaveLength(0);
            }
          }else{
          const cancel=Array.from(component.nativeElement.querySelectorAll('.invite-actions button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Cancel');
          expect(cancel).toBeTruthy();cancel!.click();
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url).toBe('/community-hub');},{timeout:10000});
          expect((await centralHost().invite.outgoing({limit:1})).items).toHaveLength(0);
          }
          expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.conversation){
          const create=Array.from(component.nativeElement.querySelectorAll('.community-list-controls button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.includes('Create community'));
          expect(create).toBeTruthy();create!.click();
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#prototype-display-name')).toBeTruthy();},{timeout:10000});
          await component.whenStable();
          fill('#prototype-display-name','Rendered conversation');
          fill('#prototype-description','Real central conversation acceptance');
          await component.whenStable();component.detectChanges();
          const submit=component.nativeElement.querySelector('.create-community-action') as HTMLButtonElement;
          await vi.waitFor(()=>{component.detectChanges();const p=TestBed.inject(PrototypeCoordinator),ui=TestBed.inject(UiCoordinator);
            expect(submit.disabled,JSON.stringify({profile:p.profile()?.state,node:p.connection.nodeState()?.phase,busy:p.busy(),canCreate:p.canCreateOffer(),retaining:ui.retainingCreationForm()})).toBe(false);
          },{timeout:10000});submit.click();
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url,JSON.stringify({errors:failures,requests:requestTimings.slice(-24)})).toBe('/message-boards');},{timeout:15000});
          await vi.waitFor(()=>{const boards=TestBed.inject(MessageBoardService);expect(boards.channelLoadState()).toBe('ready');expect(boards.boardChannels().map(row=>row.name)).toEqual(['general']);expect(boards.canCreateChannels()).toBe(true);},{timeout:10000});
          await vi.waitFor(()=>{const p=TestBed.inject(PrototypeCoordinator);expect(p.communityRealtimeReady()).toBe(true);expect(p.communityRealtime().map(row=>row.identity_id)).toEqual([p.profile()?.identity_id]);},{timeout:10000});
          expect(failures,'Rendered community creation must not hide integration errors').toEqual([]);
          console.log('FE rendered community startup verified with channels, members, pins and emoji catalog');
          const customBoard=connection.creationSettings||connection.anonymousCreation?'custom board':null;
          if(customBoard){
            await vi.waitFor(()=>{
              component.detectChanges();
              expect(document.querySelector('button[aria-label="Create uncategorized message board"]')
                ?? component.nativeElement.querySelector('.home-empty-sidebar-trigger,button[aria-label="Toggle channel sidebar"]')).toBeTruthy();
            },{timeout:5000});
            if (!document.querySelector('button[aria-label="Create uncategorized message board"]')) {
              (component.nativeElement.querySelector('.home-empty-sidebar-trigger,button[aria-label="Toggle channel sidebar"]') as HTMLButtonElement).click();
            }
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Create uncategorized message board"]')).toBeTruthy();},{timeout:10000});
            (document.querySelector('button[aria-label="Create uncategorized message board"]') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#create-channel-name')).toBeTruthy();},{timeout:10000});
            const boardName=document.querySelector('#create-channel-name') as HTMLInputElement;
            boardName.value=customBoard;boardName.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
            if(connection.creationSettings){
              const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#1256ab';ctx.fillRect(0,0,32,32);
              const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/png'));
              const click=HTMLInputElement.prototype.click;
              const choose=vi.spyOn(HTMLInputElement.prototype,'click').mockImplementation(function(this:HTMLInputElement){
                if(this.type!=='file')return click.call(this);
                const transfer=new DataTransfer();transfer.items.add(new File([connection.iconSource?Uint8Array.from(atob(connection.iconSource),char=>char.charCodeAt(0)):blob],'channel.png',{type:'image/png'}));this.files=transfer.files;this.dispatchEvent(new Event('change'));
              });
              const upload=Array.from(document.querySelectorAll<HTMLButtonElement>('.create-channel-icon button')).find(button=>button.textContent?.trim()==='Choose image')!;expect(upload.disabled).toBe(false);upload.click();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('community-image-crop')).toBeTruthy();},{timeout:5000});choose.mockRestore();
              (Array.from(document.querySelectorAll<HTMLButtonElement>('community-image-crop button')).find(button=>button.textContent?.trim()==='Use picture')!).click();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLImageElement>('.create-channel-icon-preview img')?.naturalWidth,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toBeGreaterThan(0);},{timeout:15000});
              const description=document.querySelector('#create-channel-description') as HTMLTextAreaElement;
              description.value='Encrypted creation description';description.dispatchEvent(new Event('input',{bubbles:true}));
              (document.querySelector('#create-channel-nsfw') as HTMLElement).click();component.detectChanges();await component.whenStable();
              expect(document.querySelector('#create-channel-calling')?.getAttribute('aria-checked')).toBe('true');(document.querySelector('#create-channel-calling') as HTMLElement).click();component.detectChanges();await component.whenStable();
            }
            if(connection.anonymousCreation){(document.querySelector('#create-channel-anonymous') as HTMLElement).click();component.detectChanges();await component.whenStable();}
            const createObserver=connection.creationSettings?vi.spyOn(TestBed.inject(MessageBoardService),'createChannel'):null;
            const createBoard=document.querySelector('.create-channel-form button[type="submit"]') as HTMLButtonElement;
            expect(createBoard.disabled).toBe(false);createBoard.click();
            if(connection.creationSettings){
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.create-channel-form')?.textContent).toContain('Retry to check the same request');expect(createBoard.disabled).toBe(false);},{timeout:10000});
              expect(droppedCreation).toBe(true);createBoard.click();
              await vi.waitFor(()=>expect(creationAttempts).toHaveLength(2),{timeout:10000});expect(creationAttempts[1]).toBe(creationAttempts[0]);
              await vi.waitFor(()=>{component.detectChanges();expect(droppedAsset).toBe(true);expect(document.querySelector('.create-channel-form')?.textContent).toContain('Retry to finish setting up the same board');expect(createBoard.disabled).toBe(false);},{timeout:20000});createBoard.click();
              await vi.waitFor(()=>{component.detectChanges();expect(droppedMetadata).toBe(true);expect(document.querySelector('.create-channel-form')?.textContent).toContain('Retry to finish setting up the same board');expect(createBoard.disabled).toBe(false);},{timeout:20000});createBoard.click();
              await vi.waitFor(()=>expect(metadataAttempts).toHaveLength(2),{timeout:10000});
              expect(assetAttempts).toHaveLength(2);expect(assetAttempts[1]).toBe(assetAttempts[0]);expect(metadataAttempts[1]).toBe(metadataAttempts[0]);expect(creationAttempts).toHaveLength(2);
              const expectedFailure=failures.filter(error=>(error.includes('message-board.central-create')||error.includes('message-board.central-channel-edit'))&&error.includes('transport'));expect(expectedFailure).toHaveLength(3);for(const failure of expectedFailure)failures.splice(failures.indexOf(failure),1);
              await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).boardChannels().find(row=>row.name===customBoard),document.querySelector('.create-channel-form')?.textContent??'No form').toMatchObject({description:'Encrypted creation description',nsfw:true,callingEnabled:false});},{timeout:10000});
              expect(TestBed.inject(MessageBoardService).boardChannels()).toHaveLength(2);
              await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).boardChannels().find(row=>row.name===customBoard)?.mediaID,JSON.stringify({calls:createObserver?.mock.calls.map(call=>({icon:!!call[3]?.icon,created:call[4]?.created,iconID:call[4]?.iconID,saved:call[4]?.settingsSaved})),requests:requestTimings,errors:failures,form:document.querySelector('.create-channel-form')?.textContent})).toBeTruthy();},{timeout:20000});
              const enter=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('hlm-alert-dialog-content button')).find(button=>button.textContent?.trim()==='Enter channel');
              if(!enter()){
                if(!document.querySelector('.channel-button'))(document.querySelector('.home-empty-sidebar-trigger,button[aria-label="Toggle channel sidebar"]') as HTMLButtonElement).click();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.channel-button')).toBeTruthy();});
                (Array.from(document.querySelectorAll<HTMLButtonElement>('.channel-button')).find(button=>button.textContent?.includes(customBoard))!).click();
              }
              await vi.waitFor(()=>{component.detectChanges();expect(enter()?.disabled).toBe(false);},{timeout:5000});enter()!.click();
            }

          }
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()?.name,
            document.querySelector('.create-channel-form')?.textContent ?? 'No creation dialog').toBe(customBoard??'general');},{timeout:15000});
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]'),
            component.nativeElement.querySelector('channel-display')?.textContent).toBeTruthy();},{timeout:10000});
          if(connection.channelGroups){
            const groups=()=>TestBed.inject(MessageBoardService).channelGroups();
            const menu=async(label:string)=>{
              if(!document.querySelector('button[aria-label="Community menu"]'))(document.querySelector('.home-empty-sidebar-trigger,button[aria-label="Toggle channel sidebar"]') as HTMLButtonElement).click();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Community menu"]')).toBeTruthy();},{timeout:5000});
              document.querySelector<HTMLButtonElement>('button[aria-label="Community menu"]')!.click();component.detectChanges();await component.whenStable();
              const action=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()===label);expect(action).toBeTruthy();action!.click();
            };
            const createGroup=async(label:string)=>{
              await menu('Create channel group');
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#create-channel-group-name')).toBeTruthy();},{timeout:5000});
              const name=document.querySelector<HTMLInputElement>('#create-channel-group-name')!;name.value=label;name.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
              const submit=name.closest('form')!.querySelector<HTMLButtonElement>('button[type="submit"]')!;expect(submit.disabled).toBe(false);submit.click();
              await vi.waitFor(()=>{component.detectChanges();expect(groups().map(group=>group.name),JSON.stringify({errors:failures,requests:requestTimings})).toContain(label);expect(document.querySelector('#create-channel-group-name')).toBeNull();},{timeout:10000});
            };
            const openEdit=async(label:string)=>{
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector(`button[aria-label="Edit ${label}"]`)).toBeTruthy();},{timeout:5000});
              document.querySelector<HTMLButtonElement>(`button[aria-label="Edit ${label}"]`)!.click();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#edit-channel-group-name')).toBeTruthy();},{timeout:5000});
            };
            const mouse=(type:string,x:number,y:number,target:EventTarget=document)=>target.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,detail:1,button:0,buttons:type==='mouseup'?0:1,clientX:x,clientY:y}));
            if(!connection.groupLifecycle){
            await createGroup('Community topics');await openEdit('Community topics');
            const edit=document.querySelector<HTMLInputElement>('#edit-channel-group-name')!;edit.value='Renamed topics';edit.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
            edit.closest('form')!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(groups().map(group=>group.name)).toEqual(['Renamed topics']);expect(document.querySelector('#edit-channel-group-name')).toBeNull();},{timeout:10000});
            await createGroup('Second group');await menu('Edit channel group order');
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelectorAll('.organization-list .organization-row')).toHaveLength(2);},{timeout:5000});
            const rows=Array.from(document.querySelectorAll<HTMLElement>('.organization-list .organization-row'));const from=rows[1].getBoundingClientRect(),to=rows[0].getBoundingClientRect();
            mouse('mousedown',from.x+20,from.y+from.height/2,rows[1]);mouse('mousemove',from.x+20,from.y+from.height/2-10);
            await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));mouse('mousemove',to.x+20,to.y+to.height/2);
            await vi.waitFor(()=>expect(document.querySelector('.cdk-drag-preview')).toBeTruthy(),{timeout:3000});mouse('mouseup',to.x+20,to.y+to.height/2);
            await vi.waitFor(()=>{component.detectChanges();expect(Array.from(document.querySelectorAll('.organization-list .organization-row span')).map(row=>row.textContent?.trim())).toEqual(['Second group','Renamed topics']);},{timeout:5000});
            const save=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Save order')!;expect(save.disabled).toBe(false);save.click();
            await vi.waitFor(()=>{expect(droppedGroupOrder).toBe(true);expect(save.disabled).toBe(false);expect(document.querySelector('.organization-list')).toBeTruthy();},{timeout:10000});
            expect(groupOrderAttempts).toHaveLength(1);save.click();
            await vi.waitFor(()=>{expect(groups().map(group=>group.name),JSON.stringify({errors:failures,requests:requestTimings})).toEqual(['Second group','Renamed topics']);expect(document.querySelector('.organization-list')).toBeNull();},{timeout:10000});
            expect(groupOrderAttempts).toHaveLength(2);expect(groupOrderAttempts[1]).toBe(groupOrderAttempts[0]);
            const expectedGroupError=failures.filter(error=>error.includes('message-board.central-group-change')&&error.includes('transport'));expect(expectedGroupError).toHaveLength(1);failures.splice(failures.indexOf(expectedGroupError[0]),1);
            await openEdit('Second group');
            const remove=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Delete group')!;remove.click();component.detectChanges();await component.whenStable();
            const confirm=Array.from(document.querySelectorAll<HTMLButtonElement>('.delete-group-choices button')).find(button=>button.textContent?.includes('move boards to Uncategorized'))!;expect(confirm.disabled).toBe(false);confirm.click();
            await vi.waitFor(()=>{component.detectChanges();expect(groups().map(group=>group.name)).toEqual(['Renamed topics']);expect(document.querySelector('.delete-group-choices')).toBeNull();},{timeout:10000});
            await openEdit('Renamed topics');
            const staleName=document.querySelector<HTMLInputElement>('#edit-channel-group-name')!,staleForm=staleName.closest('form')!;
            staleName.value='Stale overwrite';staleName.dispatchEvent(new Event('input',{bubbles:true}));await component.whenStable();
            const savedGroup=groups()[0],scopeId=TestBed.inject(PrototypeCoordinator).activeCommunity()!.community_id;
            await centralHost().groups.change({requestId:newRequestId(),scopeId,revision:Number(savedGroup.revision),change:{kind:'put',group:{id:savedGroup.channelGroupID,name:'Concurrent topics',description:'',position:savedGroup.position}}});
            const priorWrites=groupWriteStatuses.length;const staleSave=staleForm.querySelector<HTMLButtonElement>('button[type="submit"]')!;staleSave.click();
            await vi.waitFor(()=>{expect(groupWriteStatuses.length).toBe(priorWrites+1);expect(groupWriteStatuses.at(-1)).toBe(403);expect(staleSave.disabled).toBe(false);},{timeout:10000});
            expect(staleName.value).toBe('Stale overwrite');expect(document.querySelector('#edit-channel-group-name')).toBeTruthy();
            const staleError=failures.filter(error=>error.includes('message-board.central-group-change'));expect(staleError).toHaveLength(1);failures.splice(failures.indexOf(staleError[0]),1);
            Array.from(staleForm.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Cancel')!.click();
            await TestBed.inject(MessageBoardService).refreshChannels();
            await vi.waitFor(()=>expect(groups().map(group=>group.name)).toEqual(['Concurrent topics']),{timeout:10000});
            await openEdit('Concurrent topics');expect(document.querySelector<HTMLInputElement>('#edit-channel-group-name')!.value).toBe('Concurrent topics');
            Array.from(document.querySelector('#edit-channel-group-name')!.closest('form')!.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Cancel')!.click();
            console.log('FE channel groups: create/edit, DOM drag, exact order retry, empty removal and stale draft rejection verified');
            }
            if(connection.groupLifecycle){
              const createLifecycleBoard=async(label:string,groupLabel:string)=>{
                document.querySelector<HTMLButtonElement>(`button[aria-label="Create message board in ${groupLabel}"]`)!.click();
                await vi.waitFor(()=>expect(document.querySelector('#create-channel-name')).toBeTruthy(),{timeout:5000});
                const input=document.querySelector<HTMLInputElement>('#create-channel-name')!;input.value=label;input.dispatchEvent(new Event('input',{bubbles:true}));await component.whenStable();
                input.closest('form')!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
                await vi.waitFor(()=>{expect(document.querySelector('.create-channel-form')).toBeNull();expect(TestBed.inject(MessageBoardService).selectedChannel()?.name).toBe(label);},{timeout:15000});
              };
              const deleteChoice=async(label:string,children:boolean)=>{
                const id=groups().find(group=>group.name===label)!.channelGroupID;
                await openEdit(label);Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Delete group')!.click();await component.whenStable();
                const choice=Array.from(document.querySelectorAll<HTMLButtonElement>('.delete-group-choices button')).find(button=>button.textContent?.includes(children?'Delete group and its message boards':'move boards to Uncategorized'))!;expect(choice.disabled).toBe(false);choice.click();
                await vi.waitFor(()=>{expect(groupRemovalAttempts.get(id)).toHaveLength(1);expect(choice.disabled).toBe(false);expect(document.querySelector('.delete-group-choices')).toBeTruthy();},{timeout:10000});choice.click();
                await vi.waitFor(()=>{expect(groups().some(group=>group.channelGroupID===id)).toBe(false);expect(document.querySelector('.delete-group-choices')).toBeNull();expect(document.querySelector('#edit-channel-group-name')).toBeNull();},{timeout:10000});
                const attempts=groupRemovalAttempts.get(id)!;expect(attempts).toHaveLength(2);expect(attempts[1]).toBe(attempts[0]);
                const expected=failures.filter(error=>error.includes('message-board.central-group-change')&&error.includes('transport'));expect(expected).toHaveLength(1);failures.splice(failures.indexOf(expected[0]),1);
              };
              await createGroup('Keep children');await createLifecycleBoard('surviving-board','Keep children');await deleteChoice('Keep children',false);
              const survivor=TestBed.inject(MessageBoardService).boardChannels().find(channel=>channel.name==='surviving-board');expect(survivor).toBeTruthy();expect(survivor!.channelGroupID??null).toBeNull();
              await createGroup('Delete children');await createLifecycleBoard('deleted-board','Delete children');await deleteChoice('Delete children',true);
              expect(TestBed.inject(MessageBoardService).boardChannels().some(channel=>channel.name==='deleted-board')).toBe(false);
              const survivorButton=Array.from(document.querySelectorAll<HTMLButtonElement>('.channel-button')).find(button=>button.textContent?.includes('surviving-board'));expect(survivorButton).toBeTruthy();survivorButton!.click();
              await vi.waitFor(()=>{expect(TestBed.inject(MessageBoardService).selectedChannel()?.name).toBe('surviving-board');expect(component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]')).toBeTruthy();},{timeout:15000});
            }
            if(connection.groupPlacement){
              const createBoard=async(label:string)=>{
                await vi.waitFor(()=>expect(document.querySelector('button[aria-label="Create message board in Concurrent topics"]')).toBeTruthy(),{timeout:5000});
              document.querySelector<HTMLButtonElement>('button[aria-label="Create message board in Concurrent topics"]')!.click();
              await vi.waitFor(()=>expect(document.querySelector('#create-channel-name')).toBeTruthy(),{timeout:5000});
              const input=document.querySelector<HTMLInputElement>('#create-channel-name')!;input.value=label;input.dispatchEvent(new Event('input',{bubbles:true}));await component.whenStable();
              input.closest('form')!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
              await vi.waitFor(()=>expect(TestBed.inject(MessageBoardService).boardChannels().some(channel=>channel.name===label&&channel.channelGroupID===groups()[0].channelGroupID),document.querySelector('.create-channel-form')?.textContent).toBe(true),{timeout:5000});
              await vi.waitFor(()=>{expect(document.querySelector('.create-channel-form')).toBeNull();expect(TestBed.inject(MessageBoardService).selectedChannel()?.name).toBe(label);expect(component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]')).toBeTruthy();},{timeout:15000});
              };
              await createBoard('grouped-board');await createBoard('second-grouped-board');
              await openEdit('Concurrent topics');
              const channelRows=Array.from(document.querySelectorAll<HTMLElement>('.organization-list .organization-row'));expect(channelRows).toHaveLength(2);
              const bottom=channelRows[1].getBoundingClientRect(),top=channelRows[0].getBoundingClientRect();
              mouse('mousedown',bottom.x+20,bottom.y+bottom.height/2,channelRows[1]);mouse('mousemove',bottom.x+20,bottom.y+bottom.height/2-10);
              await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));mouse('mousemove',top.x+20,top.y+top.height/2);
              await vi.waitFor(()=>expect(document.querySelector('.cdk-drag-preview')).toBeTruthy(),{timeout:3000});mouse('mouseup',top.x+20,top.y+top.height/2);
              await vi.waitFor(()=>expect(document.querySelector('.organization-list .organization-row')?.textContent).toContain('second-grouped-board'),{timeout:5000});
              const orderSave=document.querySelector('#edit-channel-group-name')!.closest('form')!.querySelector<HTMLButtonElement>('button[type="submit"]')!;orderSave.click();
              await vi.waitFor(()=>{expect(droppedChannelOrder).toBe(true);expect(orderSave.disabled).toBe(false);expect(document.querySelector('#edit-channel-group-name')).toBeTruthy();},{timeout:10000});
              expect(channelOrderAttempts).toHaveLength(1);orderSave.click();
              await vi.waitFor(()=>{expect(document.querySelector('#edit-channel-group-name')).toBeNull();expect(TestBed.inject(MessageBoardService).boardChannels().filter(channel=>channel.channelGroupID===groups()[0].channelGroupID).sort((a,b)=>(a.position??0)-(b.position??0)).map(channel=>channel.name)).toEqual(['second-grouped-board','grouped-board']);},{timeout:10000});
              expect(channelOrderAttempts).toHaveLength(3);expect(channelOrderAttempts[1]).toBe(channelOrderAttempts[0]);
              const expectedOrderError=failures.filter(error=>error.includes('message-board.central-channel-order')&&error.includes('transport'));expect(expectedOrderError).toHaveLength(1);failures.splice(failures.indexOf(expectedOrderError[0]),1);
            }
          }
          expect(failures,'Rendered channel and composer must not hide integration errors').toEqual([]);
          if(!connection.offlineSetup){
          const text='Rendered central message '+crypto.randomUUID();
          const editor=component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]') as HTMLElement;
          editor.textContent=text;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));
          component.detectChanges();await component.whenStable();
          const send=component.nativeElement.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
          await vi.waitFor(()=>{component.detectChanges();expect(send.disabled,JSON.stringify({canSend:TestBed.inject(MessageBoardService).canSendMessages(),state:TestBed.inject(MessageBoardService).messageLoadState(),anonymous:TestBed.inject(AnonymousBoardService).state()})).toBe(false);},{timeout:5000});send.click();
          if(connection.anonymousCreation){
            await vi.waitFor(()=>{component.detectChanges();expect(droppedAnonymous).toBe(true);expect(send.disabled).toBe(false);expect(document.querySelector('anonymous-messages [role="alert"]')).toBeTruthy();},{timeout:10000});
            expect(editor.textContent).toBe(text);send.click();
            await vi.waitFor(()=>expect(anonymousAttempts).toHaveLength(2),{timeout:10000});expect(anonymousAttempts[1]).toBe(anonymousAttempts[0]);
            await vi.waitFor(()=>{component.detectChanges();expect(editor.textContent).toBe('');},{timeout:10000});
            const expected=failures.filter(error=>error.includes('anonymous-messages.ts:51')&&error.includes('transport'));expect(expected).toHaveLength(1);failures.splice(failures.indexOf(expected[0]),1);
          }
          await vi.waitFor(()=>{component.detectChanges();const rows=Array.from(component.nativeElement.querySelectorAll(connection.anonymousCreation?'anonymous-messages li[messageSurface]':'[data-message-id]') as NodeListOf<HTMLElement>).filter(row=>row.textContent?.includes(text));
            expect(rows).toHaveLength(1);expect(rows[0].getAttribute(connection.anonymousCreation?'id':'data-message-id')).toMatch(/^op_/);
            if(!connection.anonymousCreation)expect(rows[0].querySelector('time[datetime]')).toBeTruthy();
          },{timeout:15000});
          if(connection.linkPreview){
            const editor=document.querySelector<HTMLElement>('[aria-label="New message text"][contenteditable="true"]')!;
            const url='https://github.com/nodejs/node';
            editor.textContent=url;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:url}));
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('message-composer link-preview-card strong')?.textContent).toContain('nodejs/node');},{timeout:15000});
            const board=TestBed.inject(MessageBoardService);
            expect(board.canShareMedia(board.selectedChannel()!.channelID)).toBe(true);
            await vi.waitFor(()=>expect(document.querySelector<HTMLImageElement>('message-composer link-preview-card img')?.naturalWidth).toBeGreaterThan(0));
            document.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!.click();
            let operationId='';
            await vi.waitFor(async()=>{
              const sent=(await centralHost().message.read(board.selectedChannel()!.channelID)).messages.find(row=>row.text===url);
              expect(sent?.linkPreview?.title).toContain('nodejs/node');
              expect(sent?.linkPreview?.image_attachment_index).toBe(0);expect(sent?.attachments).toHaveLength(1);
              operationId=sent!.operationId;
            },{timeout:20000});
            await board.refreshMessages(false);
            await vi.waitFor(()=>{component.detectChanges();const card=document.querySelector(`[data-message-id="${operationId}"] link-preview-card`);expect(card?.textContent).toContain('nodejs/node');expect(card?.querySelector('img')?.naturalWidth).toBeGreaterThan(0);},{timeout:10000});
          }
          if(connection.voiceMemo){
            const board=TestBed.inject(MessageBoardService);
            const button=(name:string)=>document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
            button('Record audio message').click();
            await vi.waitFor(()=>{component.detectChanges();expect(button('Stop recording')?.disabled).toBe(false);},{timeout:10000});
            button('Cancel recording').click();
            await vi.waitFor(()=>{component.detectChanges();expect(button('Record audio message')).toBeTruthy();expect(document.querySelector('.attachment-list')).toBeNull();});
            button('Record audio message').click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.recording-time')?.textContent).toContain('0:01');},{timeout:10000});
            button('Stop recording').click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.attachment:not(.attachment-processing) .attachment-info p')?.textContent).toContain('Audio message.webm');},{timeout:10000});
            expect(document.querySelector('[aria-label="New message text"]')?.textContent).toBe('');
            button('Send message').click();
            let operationId='';
            await vi.waitFor(async()=>{
              const memo=(await centralHost().message.read(board.selectedChannel()!.channelID)).messages.find(row=>row.text===''&&row.attachments.length===1);
              expect(memo).toBeTruthy();operationId=memo!.operationId;
            },{timeout:10000});
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector(`[data-message-id="${operationId}"] .audio-player audio`)).toBeTruthy();},{timeout:15000});
            const audio=document.querySelector<HTMLAudioElement>(`[data-message-id="${operationId}"] .audio-player audio`)!;
            document.querySelector<HTMLButtonElement>(`[data-message-id="${operationId}"] button[aria-label="Play audio"]`)!.click();
            await vi.waitFor(()=>expect(audio.currentTime).toBeGreaterThan(0),{timeout:10000});audio.pause();
            expect(document.body.textContent).not.toContain('This feature is unavailable in this version');
          }
          if(connection.messageAttachments){
            if(connection.attachmentLarge)console.info('Large attachment checkpoint: picker');
            const board=TestBed.inject(MessageBoardService);
            const originalAttachmentChannel=board.selectedChannel()!;
            if(connection.attachmentOnly){
              expect(await board.sendMessage('  ')).toBe(false);
              await expect(centralHost().message.send({requestId:newRequestId(),scopeId:originalAttachmentChannel.channelID,text:'',attachments:[]})).rejects.toMatchObject({status:403});
            }
            let otherAttachmentChannel:string|undefined;
            if(connection.attachmentSwitch){
              const parentScopeId=TestBed.inject(PrototypeCoordinator).activeCommunity()!.community_id;
              otherAttachmentChannel=(await centralHost().channel.create({requestId:newRequestId(),parentScopeId,parentRevision:Number((await centralHost().roles.list(parentScopeId)).revision),name:'Upload isolation',private:false})).scopeId;
              await board.refreshChannels();
            }
            let attachmentBytes:string|Uint8Array<ArrayBuffer>='Actual encrypted attachment';
            if(connection.attachmentLarge)attachmentBytes=new Uint8Array(5*1024*1024).fill(0x61);
            if(connection.videoSource)attachmentBytes=Uint8Array.from(atob(connection.videoSource),char=>char.charCodeAt(0));
            const attachmentName=connection.videoSource?'sample.mp4':connection.attachmentImage?'sample.png':'message.txt';
            if(connection.imageSource)attachmentBytes=Uint8Array.from(atob(connection.imageSource),char=>char.charCodeAt(0));
            else if(connection.attachmentImage){
              const canvas=document.createElement('canvas');canvas.width=32;canvas.height=16;const context=canvas.getContext('2d')!;context.fillStyle='#5a24d8';context.fillRect(0,0,32,16);
              const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/png'));attachmentBytes=new Uint8Array(await blob.arrayBuffer());
            }

            const click=HTMLInputElement.prototype.click;
            const choose=vi.spyOn(HTMLInputElement.prototype,'click').mockImplementation(function(this:HTMLInputElement){
              if(this.type!=='file')return click.call(this);
              const transfer=new DataTransfer();transfer.items.add(new File([attachmentBytes],connection.videoFormat==='mov'?'sample.mov':attachmentName,{type:connection.videoFormat==='mov'?'video/quicktime':connection.videoSource?'video/mp4':connection.attachmentImage?'image/png':'text/plain'}));this.files=transfer.files;this.dispatchEvent(new Event('change'));
            });
            try{
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')?.disabled).toBe(false);},{timeout:10000});
              const add=document.querySelector<HTMLButtonElement>('button[aria-label="Add files"]');expect(add).toBeTruthy();
              if(connection.attachmentBounds){
                for(const bytes of [new Uint8Array(0),new Uint8Array(100*1024*1024+1)]){
                  attachmentBytes=bytes;add!.click();component.detectChanges();
                  await vi.waitFor(()=>{component.detectChanges();expect(failures.some(error=>error.includes('send-message:uploadAttachment')&&error.includes('File exceeds the permitted size'))).toBe(true);},{timeout:5000});
                  expect(createdAttachmentIds).toHaveLength(0);expect(document.querySelector('.attachment:not(.attachment-processing)')).toBeNull();
                  for(let i=failures.length-1;i>=0;i--)if(failures[i].includes('send-message:uploadAttachment')&&failures[i].includes('File exceeds the permitted size'))failures.splice(i,1);
                  await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.attachment-list')).toBeNull();expect(add!.disabled).toBe(false);},{timeout:5000});
                }
                attachmentBytes='Actual encrypted attachment';
              }
              add!.click();component.detectChanges();
              if(connection.attachmentLock){
                await vi.waitFor(()=>expect(heldAttachmentUpload).toBe(true),{timeout:10000});expect(createdAttachmentIds).toHaveLength(1);
                const interrupted=createdAttachmentIds[0];
                document.querySelector<HTMLButtonElement>('button[aria-label="Open account menu"]')!.click();component.detectChanges();
                await vi.waitFor(()=>expect(document.querySelector<HTMLButtonElement>('.switch-account')).toBeTruthy(),{timeout:5000});
                document.querySelector<HTMLButtonElement>('.switch-account')!.click();
                await vi.waitFor(async()=>{expect((await centralHost().account.session()).phase).toBe('locked');},{timeout:10000});releaseAttachmentUpload();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#login-passphrase')).toBeTruthy();},{timeout:10000});
                if(document.querySelector('#login-username'))fill('#login-username','frontend_browser');fill('#login-passphrase',connection.password);
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')?.disabled).toBe(false);},{timeout:10000});
                document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')!.click();
                await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().account.session()).phase,JSON.stringify({route:TestBed.inject(Router).url,form:document.querySelector('.account-form')?.textContent})).toBe('authenticated');},{timeout:10000});
                await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url,JSON.stringify({form:document.querySelector('.account-form')?.textContent,failures,requests:requestTimings})).toMatch(/^\/(?:community-hub|message-boards|a\/c\/)/);},{timeout:15000});
                if(TestBed.inject(Router).url==='/community-hub'){
                  await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Open Rendered conversation"]')).toBeTruthy();},{timeout:10000});document.querySelector<HTMLButtonElement>('button[aria-label="Open Rendered conversation"]')!.click();
                }
                await vi.waitFor(()=>{component.detectChanges();expect(board.ui.unlocked()).toBe(true);},{timeout:10000});
                await vi.waitFor(async()=>{expect((await centralHost().file.remote(interrupted)).state).toBe('deleted');},{timeout:10000,interval:500});
                expect(document.querySelector('.attachment-list')).toBeNull();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')?.disabled).toBe(false);},{timeout:10000});
                document.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')!.click();
              }
              if(connection.attachmentSwitch){
                await vi.waitFor(()=>expect(heldAttachmentUpload).toBe(true),{timeout:10000});
                const select=async(name:string)=>{
                  if(!document.querySelector('channel-list button.channel-button')){const trigger=Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-sidebar="trigger"]')).find(row=>row.textContent?.includes('Toggle channel sidebar'));expect(trigger).toBeTruthy();trigger!.click();component.detectChanges();await component.whenStable();}
                  const button=Array.from(document.querySelectorAll<HTMLButtonElement>('channel-list button.channel-button')).find(row=>row.textContent?.includes(name));expect(button).toBeTruthy();button!.click();component.detectChanges();
                };
                await select('Upload isolation');
                await vi.waitFor(()=>{component.detectChanges();expect(board.selectedChannel()!.channelID).toBe(otherAttachmentChannel);expect(document.querySelector('.attachment-list')).toBeNull();},{timeout:5000});
                releaseAttachmentUpload();await select(originalAttachmentChannel.name);
              }
              if(connection.attachmentFinishRetry){
                await vi.waitFor(()=>expect(droppedFinish).toBe(true),{timeout:20000});
                await vi.waitFor(()=>expect(finishAttempts).toHaveLength(2),{timeout:5000});
                expect(finishAttempts[1]).toBe(finishAttempts[0]);
              }
              if(connection.attachmentCancel){
                await vi.waitFor(()=>{component.detectChanges();expect(heldAttachmentUpload).toBe(true);},{timeout:10000});
                expect(createdAttachmentIds).toHaveLength(1);const cancelled=createdAttachmentIds[0];
                document.querySelector<HTMLButtonElement>('button[aria-label="Remove message.txt"]')!.click();component.detectChanges();
                await vi.waitFor(async()=>{expect((await centralHost().file.remote(cancelled)).state).toBe('deleted');},{timeout:5000,interval:500});
                expect(document.querySelector('.attachment-list')).toBeNull();
                add!.click();component.detectChanges();
              }

              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.attachment:not(.attachment-processing) .attachment-info p')?.textContent,JSON.stringify({failures,missing:missingStandardLibraryIntegration(),body:document.querySelector('send-message')?.textContent})).toContain(connection.attachmentImage?'sample.webp':attachmentName);},{timeout:(connection.attachmentLarge||connection.imageSource)?60000:10000});
              if(connection.attachmentCleanup){
                expect(createdAttachmentIds).toHaveLength(1);const discarded=createdAttachmentIds[0];
                document.querySelector<HTMLButtonElement>('button[aria-label="Remove message.txt"]')!.click();component.detectChanges();
                await vi.waitFor(async()=>{expect((await centralHost().file.remote(discarded)).state).toBe('deleted');},{timeout:5000,interval:500});
                if(connection.attachmentCleanupRetry){
                  await vi.waitFor(()=>expect(failures.some(error=>error.includes('message-board.attachment-cleanup'))).toBe(true),{timeout:5000});
                  expect(droppedCleanup).toBe(true);expect(document.querySelector('.attachment-list')).toBeTruthy();
                  document.querySelector<HTMLButtonElement>('button[aria-label="Remove message.txt"]')!.click();component.detectChanges();
                  await vi.waitFor(()=>expect(cleanupAttempts).toHaveLength(2),{timeout:5000});expect(cleanupAttempts[1]).toBe(cleanupAttempts[0]);
                  for(let i=failures.length-1;i>=0;i--)if(failures[i].includes('message-board.attachment-cleanup'))failures.splice(i,1);
                }

                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.attachment-list')).toBeNull();},{timeout:5000});
                await expect(centralHost().file.content(discarded)).rejects.toMatchObject({status:403});
                add!.click();component.detectChanges();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.attachment:not(.attachment-processing) .attachment-info p')?.textContent).toContain(connection.attachmentImage?'sample.webp':attachmentName);},{timeout:(connection.attachmentLarge||connection.imageSource)?60000:10000});
                expect(createdAttachmentIds).toHaveLength(2);
              }
              const attachmentEditor=document.querySelector<HTMLElement>('[aria-label="New message text"][contenteditable="true"]')!;
              const attachmentSend=document.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!;
              const attachmentText=connection.attachmentOnly?'':'Rendered attachment message '+crypto.randomUUID();attachmentEditor.textContent=attachmentText;attachmentEditor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:attachmentText}));component.detectChanges();
              await vi.waitFor(()=>{component.detectChanges();expect(attachmentSend.disabled).toBe(false);},{timeout:10000});attachmentSend.click();
              await vi.waitFor(async()=>{component.detectChanges();const message=(await centralHost().message.read(board.selectedChannel()!.channelID)).messages.find(row=>row.text===attachmentText);expect(message?.attachments).toHaveLength(1);},{timeout:10000,interval:500});
              if(connection.attachmentSwitch)expect((await centralHost().message.read(otherAttachmentChannel!)).messages).toHaveLength(0);
              if(connection.attachmentImage){
                const message=(await centralHost().message.read(board.selectedChannel()!.channelID)).messages.find(row=>row.text===attachmentText)!;
                const content=await centralHost().file.contentPiece(message.attachments[0],0);expect(content.mimeType,'Retained image upload must use native normalization').toBe('image/webp');
                expect(atob(content.contentBase64).slice(0,4)).toBe('RIFF');
                await vi.waitFor(()=>{component.detectChanges();const image=document.querySelector<HTMLImageElement>('.message-attachments img');expect(image?.naturalWidth,JSON.stringify({media:document.querySelector('.message-attachments')?.outerHTML,requests:requestTimings.slice(-20),failures})).toBe(connection.imageSource?1536:32);expect(image?.naturalHeight).toBe(connection.imageSource?1200:16);},{timeout:connection.imageSource?60000:10000});
              }else if(connection.videoSource){
                const committed=(await centralHost().message.read(board.selectedChannel()!.channelID)).messages.find(row=>row.text===attachmentText)!;
                const openVideo=()=>document.querySelector<HTMLButtonElement>('[data-message-id="'+committed.operationId+'"] .message-attachments button[aria-label^="View video:"]');
                await vi.waitFor(()=>{component.detectChanges();expect(openVideo()).toBeTruthy();},{timeout:10000});openVideo()!.click();
                await vi.waitFor(()=>{component.detectChanges();const video=document.querySelector<HTMLVideoElement>('video');expect(video?.videoWidth,JSON.stringify({viewer:document.querySelector('.full-size-viewer')?.textContent,dialogs:document.querySelectorAll('[role=dialog]').length,failures})).toBe(64);expect(video?.videoHeight).toBe(48);},{timeout:10000});
                const video=document.querySelector<HTMLVideoElement>('video')!;video.muted=true;await video.play();await vi.waitFor(()=>expect(video.currentTime).toBeGreaterThan(0),{timeout:5000});video.pause();
                const message=(await centralHost().message.read(board.selectedChannel()!.channelID)).messages.find(row=>row.text===attachmentText)!;
                const content=await centralHost().file.content(message.attachments[0]);expect(content.mimeType).toBe('video/mp4');
                if(connection.videoFormat==='mov'){expect(content.filename).toBe('sample.mp4');expect(atob(content.contentBase64).slice(4,8)).toBe('ftyp');}else expect(content.contentBase64).toBe(connection.videoSource);
              }else{
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.message-attachments')?.textContent).toContain(connection.attachmentImage?'sample.webp':attachmentName);},{timeout:(connection.attachmentLarge||connection.imageSource)?60000:10000});
              }
            }finally{choose.mockRestore();}
          }
          if(connection.messageReactions){
            const row=Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]')).find(row=>row.textContent?.includes(text))!;
            const operationId=row.getAttribute('data-message-id')!,scopeId=TestBed.inject(MessageBoardService).selectedChannel()!.channelID;
            row.querySelector<HTMLButtonElement>('button[aria-label="Add reaction"]')!.click();component.detectChanges();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('emoji-panel button.grid-cell')).toBeTruthy();},{timeout:5000});
            document.querySelector<HTMLButtonElement>('emoji-panel button.grid-cell')!.click();component.detectChanges();
            await vi.waitFor(async()=>{expect(Object.keys((await centralHost().preferences.emojiUsage()).entries)).toHaveLength(1);},{timeout:5000});
            console.log('FE protected emoji usage through retained picker verified');
            await vi.waitFor(async()=>{const page=await centralHost().message.reactions({scopeId,operationId});expect(Object.values(page.counts).reduce((total,n)=>total+n,0)).toBe(1);},{timeout:10000,interval:500});
            await vi.waitFor(()=>{component.detectChanges();expect(row.querySelector('.message-reactions button[messageReaction]')).toBeTruthy();},{timeout:5000});
            row.querySelector<HTMLButtonElement>('.message-reactions button[messageReaction]')!.click();component.detectChanges();
            await vi.waitFor(async()=>{component.detectChanges();expect(droppedReactionRemoval).toBe(true);expect(Object.values((await centralHost().message.reactions({scopeId,operationId})).counts).reduce((total,n)=>total+n,0)).toBe(0);expect(row.querySelector('.message-reactions button[messageReaction]')).toBeNull();expect(failures.filter(error=>error.includes('message-board.central-react')&&error.includes('transport'))).toHaveLength(1);},{timeout:10000});
            row.querySelector<HTMLButtonElement>('button[aria-label="Add reaction"]')!.click();component.detectChanges();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('emoji-panel button.grid-cell')).toBeTruthy();},{timeout:5000});document.querySelector<HTMLButtonElement>('emoji-panel button.grid-cell')!.click();component.detectChanges();
            await vi.waitFor(async()=>{component.detectChanges();expect(Object.values((await centralHost().message.reactions({scopeId,operationId})).counts).reduce((total,n)=>total+n,0)).toBe(1);expect(row.querySelector('.message-reactions button[messageReaction]')).toBeTruthy();},{timeout:10000});
            expect(reactionAttempts).toHaveLength(4);expect(reactionAttempts[2]).toBe(reactionAttempts[1]);
            const expected=failures.filter(error=>error.includes('message-board.central-react')&&error.includes('transport'));expect(expected).toHaveLength(1);failures.splice(failures.indexOf(expected[0]),1);

          }
          if(connection.messageReply){
            const parent=Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]')).find(row=>row.textContent?.includes(text))!;
            const parentId=parent.getAttribute('data-message-id')!;
            parent.querySelector<HTMLButtonElement>('button[aria-label="Reply"]')!.click();component.detectChanges();await component.whenStable();
            const replyEditor=document.querySelector<HTMLElement>('[aria-label="New message text"][contenteditable="true"]')!;
            const replyText='Rendered named reply '+crypto.randomUUID();
            replyEditor.textContent=replyText;replyEditor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:replyText}));component.detectChanges();await component.whenStable();
            const replySend=document.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!;expect(replySend.disabled).toBe(false);replySend.click();
            await vi.waitFor(()=>{component.detectChanges();const rows=Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]')).filter(row=>row.textContent?.includes(replyText));expect(rows).toHaveLength(1);expect(rows[0].getAttribute('data-message-id')).toMatch(/^op_/);},{timeout:15000});
            const scopeId=TestBed.inject(MessageBoardService).selectedChannel()!.channelID;
            const replies=(await centralHost().message.read(scopeId)).messages.filter(row=>row.text===replyText);expect(replies).toHaveLength(1);expect(replies[0].replyTo).toBe(parentId);expect(replies[0].replyPreview?.text).toBe(text);
          }
          if(connection.messageActions){
            const row=()=>Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]')).find(row=>row.textContent?.includes(text))!;
            expect(row().querySelector('button[aria-label="Edit message"]')).toBeTruthy();
            row().querySelector<HTMLButtonElement>('button[aria-label="Edit message"]')!.click();component.detectChanges();await component.whenStable();
            const edit=row().querySelector<HTMLElement>('[contenteditable="true"][aria-label="Edit message"]')!;expect(edit).toBeTruthy();
            edit.textContent=text+' edited';edit.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text+' edited'}));component.detectChanges();await component.whenStable();
            const save=row().querySelector<HTMLButtonElement>('button[aria-label="Save changes"]')!;expect(save.disabled).toBe(false);save.click();
            await vi.waitFor(()=>{component.detectChanges();expect(droppedMessageEdit).toBe(true);expect(save.disabled).toBe(false);},{timeout:10000});
            expect(row().querySelector('.message-edit-area')).toBeTruthy();save.click();
            await vi.waitFor(()=>expect(messageEditAttempts).toHaveLength(2),{timeout:10000});expect(messageEditAttempts[1]).toBe(messageEditAttempts[0]);
            await vi.waitFor(()=>{component.detectChanges();expect(row().querySelector('.message-edit-area')).toBeNull();expect(row().textContent).toContain(text+' edited');},{timeout:10000});
            const editErrors=failures.filter(error=>error.includes('message-board.central-edit')&&error.includes('transport'));expect(editErrors).toHaveLength(1);failures.splice(failures.indexOf(editErrors[0]),1);
            const confirmed=await centralHost().message.read(TestBed.inject(MessageBoardService).selectedChannel()!.channelID);
            const edited=confirmed.messages.filter(message=>message.text===text+' edited');expect(edited).toHaveLength(1);expect(String(edited[0].objectRevision)).toBe('2');
            row().querySelector<HTMLButtonElement>('button[aria-label="More message actions"]')!.click();component.detectChanges();await component.whenStable();
            const pin=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Pin message');expect(pin).toBeTruthy();pin!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).isPinned(row().getAttribute('data-message-id')!)).toBe(true);},{timeout:10000});
            row().querySelector<HTMLButtonElement>('button[aria-label="More message actions"]')!.click();component.detectChanges();await component.whenStable();
            const remove=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Delete message');expect(remove).toBeTruthy();remove!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(row()).toBeUndefined();},{timeout:10000});
          }
          if(connection.scopeSwitch){
            const board=TestBed.inject(MessageBoardService),original=board.selectedChannel()!;
            const parentScopeId=TestBed.inject(PrototypeCoordinator).activeCommunity()!.community_id;
            const created=await centralHost().channel.create({requestId:newRequestId(),parentScopeId,parentRevision:Number((await centralHost().roles.list(parentScopeId)).revision),name:'Empty switch target',private:false});
            await board.refreshChannels();
            const openSidebar=async()=>{if(!document.querySelector('channel-list button.channel-button')){
              const button=Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-sidebar="trigger"]')).find(row=>row.textContent?.includes('Toggle channel sidebar'));expect(button).toBeTruthy();button!.click();component.detectChanges();await component.whenStable();
            }};
            const select=async(name:string)=>{await openSidebar();const button=Array.from(document.querySelectorAll<HTMLButtonElement>('channel-list button.channel-button')).find(row=>row.textContent?.includes(name));expect(button).toBeTruthy();button!.click();component.detectChanges();};
            heldHistoryScope=created.scopeId;await select('Empty switch target');
            await vi.waitFor(()=>{component.detectChanges();expect(historyHeld).toBe(true);},{timeout:10000});
            expect(board.selectedChannel()!.channelID).toBe(created.scopeId);expect(board.messageLoadState()).toBe('loading');expect(document.querySelectorAll('[data-message-id]')).toHaveLength(0);
            expect(document.querySelector('.channel-empty-state')).toBeNull();releaseHistory();
            await vi.waitFor(()=>{component.detectChanges();expect(board.messageLoadState()).toBe('ready');expect(document.querySelector('.channel-empty-state')?.textContent).toContain('Start the conversation');},{timeout:10000});
            await select(original.name);
            await vi.waitFor(()=>{component.detectChanges();expect(Array.from(document.querySelectorAll('[data-message-id]')).filter(row=>row.textContent?.includes(text))).toHaveLength(1);},{timeout:10000});
          }
          if(connection.historyPages){
            const board=TestBed.inject(MessageBoardService),scopeId=board.selectedChannel()!.channelID;
            const original=(await centralHost().message.read(scopeId)).messages.find(message=>message.text===text)!;expect(original).toBeTruthy();
            await centralHost().message.pin({requestId:newRequestId(),scopeId,operationId:original.operationId,revision:0,active:true});
            // Arrange retained history with the installed SDK and real host crypto.
            // No direct database writes or substituted signing/encryption clients.
            for(let i=0;i<50;i++)await centralHost().message.send({requestId:newRequestId(),scopeId,text:'History page row '+String(i).padStart(2,'0'),attachments:[]});
            await board.refreshMessages(false);
            await vi.waitFor(()=>{component.detectChanges();expect(Array.from(document.querySelectorAll('button')).some(button=>button.textContent?.trim()==='Load older messages'),JSON.stringify({hasOlder:board.hasOlderMessages(),state:board.messageLoadState(),errors:failures})).toBe(true);},{timeout:5000});
            const pinsTab=document.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Pinned Messages"]')!;expect(pinsTab).toBeTruthy();pinsTab.click();component.detectChanges();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('channel-pins-tab')?.textContent).toContain(text);},{timeout:10000});
            const messagesTab=document.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Channel Messages"]')!;expect(messagesTab).toBeTruthy();messagesTab.click();component.detectChanges();
            const older=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Load older messages')!;older.click();
            await vi.waitFor(()=>{component.detectChanges();expect(Array.from(document.querySelectorAll('[data-message-id]')).filter(row=>row.textContent?.includes(text))).toHaveLength(1);expect(board.hasOlderMessages()).toBe(false);},{timeout:10000});
          }
          if(connection.anonymousCreation){
            const row=()=>document.querySelector('anonymous-messages li[messageSurface]') as HTMLElement;
            expect(TestBed.inject(MessageBoardService).communityMemberCount()).toBe(1);expect(document.querySelector('.anonymous-channel-warning')).toBeTruthy();
            const parent=row().id;
            (row().querySelector('[aria-label="Reply"]') as HTMLButtonElement).click();component.detectChanges();await component.whenStable();
            const replyEditor=document.querySelector('anonymous-messages [contenteditable="true"]') as HTMLElement;
            replyEditor.textContent='Rendered anonymous reply';replyEditor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'Rendered anonymous reply'}));component.detectChanges();await component.whenStable();
            const replySend=()=>document.querySelector('anonymous-messages button[aria-label="Send message"]') as HTMLButtonElement;
            await vi.waitFor(()=>{component.detectChanges();expect(replySend()?.disabled).toBe(false);},{timeout:5000});replySend().click();
            await vi.waitFor(()=>{component.detectChanges();const replies=Array.from(document.querySelectorAll('anonymous-messages li[messageSurface]')).filter(item=>item.textContent?.includes('Rendered anonymous reply'));expect(replies).toHaveLength(1);expect(replies[0].querySelector('a[href="#'+parent+'"]')).toBeTruthy();},{timeout:15000});
            (row().querySelector('[aria-label="Edit message"]') as HTMLButtonElement).click();component.detectChanges();await component.whenStable();
            const edit=document.querySelector('anonymous-messages [contenteditable="true"]') as HTMLElement;
            const revised=text+' edited';edit.textContent=revised;edit.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:revised}));component.detectChanges();await component.whenStable();
            const save=()=>document.querySelector('anonymous-messages button[aria-label="Save changes"]') as HTMLButtonElement;
            await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(row()?.querySelector('.post-text')?.textContent).toContain(revised);expect(document.querySelector('anonymous-messages button[aria-label="Save changes"]')).toBeNull();},{timeout:15000});
            (row().querySelector('[aria-label="More message actions"]') as HTMLButtonElement).click();
            const remove=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Delete message');
            await vi.waitFor(()=>{component.detectChanges();expect(remove()?.disabled).toBe(false);},{timeout:5000});remove()!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelectorAll('anonymous-messages li[messageSurface]')).toHaveLength(1);expect(document.querySelector('anonymous-messages li[messageSurface]')?.textContent).toContain('Rendered anonymous reply');},{timeout:15000});
          }
          expect(failures,'Rendered send and display must not hide integration errors').toEqual([]);
          console.log('FE normal rendered channel composer and committed message verified');
          }


        }
        if(connection.reviewScope){
          await TestBed.inject(Router).navigateByUrl('/a/c/'+connection.reviewScope+'/community-management/invites');
          const approve=()=>Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Approve join') as HTMLButtonElement|undefined;
          await vi.waitFor(()=>{component.detectChanges();expect(approve(),JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toBeTruthy();expect(approve()?.disabled).toBe(false);},{timeout:10000});
          approve()!.click();await component.whenStable();
          const confirm=Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Confirm decision') as HTMLButtonElement;
          expect(confirm).toBeTruthy();confirm.click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-community-current-join')?.textContent).toContain('No pending join requests.');},{timeout:15000});
          expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.administrationOffences){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity();expect(community).toBeTruthy();
          await TestBed.inject(Router).navigateByUrl('/a/c/'+community!.community_id+'/community-management/reports/types');
          const add=()=>document.querySelector<HTMLButtonElement>('button[aria-label="Add report type"]');
          await vi.waitFor(()=>{component.detectChanges();expect(add(),JSON.stringify(failures)).toBeTruthy();expect(add()?.disabled).toBe(false);},{timeout:10000});add()!.click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#definition-name')).toBeTruthy();});
          const set=(selector:string,value:string)=>{const input=document.querySelector<HTMLInputElement>(selector)!;expect(input).toBeTruthy();input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));};
          set('#definition-name','Rendered offence');set('#definition-description','Encrypted configurable report reason');component.detectChanges();await component.whenStable();
          const submit=()=>document.querySelector<HTMLButtonElement>('.definition-dialog button[type="submit"]')!;expect(submit().disabled).toBe(false);submit().click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.definition-dialog')).toBeNull();expect(document.querySelector('button[aria-label="Edit Rendered offence"]')).toBeTruthy();},{timeout:15000});
          const client=TestBed.inject((await import('../core/services/community-reports-client')).CommunityReportsClient);
          const options=await client.request(community!.community_id,{kind:'offences',target_kind:'post'});expect(options).toMatchObject({kind:'offences',rows:[{name:'Rendered offence',version:'1'}]});
          document.querySelector<HTMLButtonElement>('button[aria-label="Edit Rendered offence"]')!.click();await component.whenStable();component.detectChanges();
          set('#definition-name','Updated rendered offence');component.detectChanges();await component.whenStable();submit().click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Edit Updated rendered offence"]')).toBeTruthy();expect(document.querySelector('.definition-dialog')).toBeNull();},{timeout:15000});
          const saved=await centralHost().offences.read(community!.community_id);expect(saved.items).toMatchObject([{name:'Updated rendered offence',version:2,description:'Encrypted configurable report reason'}]);
          expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
        }else if(connection.administrationMembers){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity();expect(community).toBeTruthy();
          await TestBed.inject(Router).navigateByUrl('/a/c/'+community!.community_id+'/community-management/members');
          const view=()=>document.querySelector(connection.memberAssignment?'button[aria-label="View Frontend recipient"]':'table[aria-labelledby="members-heading"] button[aria-label^="View "]') as HTMLButtonElement;
          await vi.waitFor(()=>{component.detectChanges();expect(view(),JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration(),alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBeTruthy();expect(view().disabled).toBe(false);},{timeout:15000});
          if(connection.memberSearch){
            const reads=vi.spyOn(TestBed.inject(CommunityAdminClient),'members');
            try{
              const search=async(text:string,expected:number)=>{
                const before=reads.mock.calls.length;fill('#member-search',text);
                await vi.waitFor(()=>expect(reads.mock.calls.slice(before).some(([,operation])=>operation.kind==='list_members')).toBe(true),{timeout:5000});
                await Promise.all(reads.mock.results.slice(before).map(result=>result.value));
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelectorAll('table[aria-labelledby="members-heading"] button[aria-label^="View "]')).toHaveLength(expected);expect(document.querySelector('app-community-members [role="alert"]')).toBeNull();},{timeout:10000});
              };
              await search(TestBed.inject(PrototypeCoordinator).profile()!.identity_id!,1);
              await search('no-such-member',0);await search('frontend_browser',1);await search('',1);
            }finally{reads.mockRestore();}
          }
          const ownership=vi.spyOn(TestBed.inject(CommunityOwnershipService),'status');
          view().click();
          await vi.waitFor(()=>expect(ownership).toHaveBeenCalled(),{timeout:5000});
          try{expect(await ownership.mock.results[0].value).toMatchObject({owner_id:TestBed.inject(PrototypeCoordinator).profile()!.identity_id,can_transfer:true});}finally{ownership.mockRestore();}
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.member-detail-dialog [data-member-status="active"]')).toBeTruthy();},{timeout:10000});
          if(connection.memberOwnership){
            const transfer=Array.from(document.querySelectorAll<HTMLButtonElement>('.member-detail-dialog button')).find(row=>row.textContent?.trim()==='Transfer ownership');expect(transfer).toBeTruthy();transfer!.click();
            const password=()=>document.querySelector<HTMLInputElement>('input[placeholder="Enter your current password"]');
            await vi.waitFor(()=>{component.detectChanges();expect(password()).toBeTruthy();expect(password()!.disabled).toBe(false);},{timeout:10000});
            password()!.value=connection.password!;password()!.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();
            const verify=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(row=>row.textContent?.trim()==='Verify and continue');await vi.waitFor(()=>{component.detectChanges();expect(verify(),JSON.stringify({errors:failures,alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(row=>row.textContent)})).toBeTruthy();expect(verify()!.disabled).toBe(false);},{timeout:10000});verify()!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.body.textContent,JSON.stringify({missing:missingStandardLibraryIntegration(),errors:failures})).toContain('Confirm ownership transfer');},{timeout:10000});
            const confirmation=document.querySelector<HTMLInputElement>('input[placeholder="Type TRANSFER to confirm"]')!;expect(confirmation).toBeTruthy();confirmation.value='TRANSFER';confirmation.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();
            const commit=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(row=>row.textContent?.trim()==='Transfer ownership');expect(commit).toBeTruthy();expect(commit!.disabled).toBe(false);commit!.click();
            await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().community.ownership(community!.community_id)).owner).toBe(connection.memberAssignment!.identityId);expect(document.querySelector('input[placeholder="Type TRANSFER to confirm"]')).toBeNull();},{timeout:15000});
            if(connection.memberLeave){
              // Transfer completion starts the retained directory refresh. Its
              // existing pending-changes guard rejects navigation until it settles.
              await vi.waitFor(()=>{
                component.detectChanges();
                const members=component.debugElement.query(By.css('app-community-members'))?.componentInstance as {isPending():boolean}|undefined;
                expect(members?.isPending()??false).toBe(false);
              },{timeout:15000});
              const router=TestBed.inject(Router),navigationEvents:string[]=[];
              const navigationSubscription=router.events.subscribe(event=>navigationEvents.push(event.toString()));
              try{
                expect(await router.navigateByUrl('/a/c/'+community!.community_id),JSON.stringify({navigationEvents,errors:failures})).toBe(true);
              }finally{navigationSubscription.unsubscribe();}
              component.detectChanges();await component.whenStable();
              if(!document.querySelector('button[aria-label="Community menu"]')){
                const sidebar=Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-sidebar="trigger"]')).find(button=>button.textContent?.includes('Toggle channel sidebar'));
                expect(sidebar,JSON.stringify({url:router.url,viewport:window.innerWidth,errors:failures})).toBeTruthy();
                sidebar!.click();component.detectChanges();await component.whenStable();
              }
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Community menu"]')).toBeTruthy();},{timeout:10000});
              document.querySelector<HTMLButtonElement>('button[aria-label="Community menu"]')!.click();await component.whenStable();component.detectChanges();
              const leave=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(row=>row.textContent?.trim()==='Leave community');expect(leave).toBeTruthy();leave!.click();await component.whenStable();component.detectChanges();
              const confirmLeave=Array.from(document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')).find(row=>row.textContent?.trim()==='Leave community');expect(confirmLeave).toBeTruthy();confirmLeave!.click();
              await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(PrototypeCoordinator).communities().some(row=>row.community_id===community!.community_id),JSON.stringify({missing:missingStandardLibraryIntegration(),errors:failures})).toBe(false);expect(TestBed.inject(PrototypeCoordinator).busy()).toBe(false);},{timeout:15000});
            }


          }else if(connection.memberModeration){
            const moderation=document.querySelector('.member-detail-dialog [aria-label="Member moderation"]');
            expect(moderation,'A legitimate owner must be able to moderate the admitted member through the retained controls').toBeTruthy();
            expect(Array.from(moderation!.querySelectorAll('button')).map(button=>button.textContent?.trim())).toEqual(expect.arrayContaining(['Kick member','Ban member']));
            const clickModeration=(label:string)=>{const button=Array.from(document.querySelectorAll<HTMLButtonElement>('.member-detail-dialog button')).find(row=>row.textContent?.trim()===label);expect(button).toBeTruthy();expect(button!.disabled).toBe(false);button!.click();};
            for(const action of ['ban','unban']){
              clickModeration(action==='ban'?'Ban member':'Unban member');await component.whenStable();component.detectChanges();
              const reason=document.querySelector<HTMLInputElement>('#member-removal-reason')!;expect(reason).toBeTruthy();reason.value='Rendered moderation reason';reason.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();
              clickModeration('Confirm '+action);
              if(action==='ban'){
                await vi.waitFor(()=>{component.detectChanges();const retry=Array.from(document.querySelectorAll<HTMLButtonElement>('.member-detail-dialog button')).find(row=>row.textContent?.trim()==='Retry');expect(retry).toBeTruthy();expect(retry!.disabled).toBe(false);},{timeout:10000});
                expect(droppedModeration).toBe(true);expect(moderationAttempts).toHaveLength(1);clickModeration('Retry');
              }

              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.member-detail-dialog')).toBeNull();},{timeout:15000});
              if(action==='ban'){
                expect(moderationAttempts).toHaveLength(2);expect(moderationAttempts[1]).toBe(moderationAttempts[0]);
                document.querySelector<HTMLButtonElement>('button[aria-label="Filter Status"]')!.click();await component.whenStable();component.detectChanges();
                const removed=document.querySelector<HTMLElement>('[role="checkbox"][aria-label="Removed"]');expect(removed).toBeTruthy();removed!.click();await component.whenStable();
                removed!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));component.detectChanges();
              }

              await vi.waitFor(async()=>{component.detectChanges();const page=await centralHost().community.members({scopeId:community!.community_id,includeRemoved:true});expect(page.items.find(row=>row.identityId===connection.memberAssignment!.identityId)).toMatchObject({state:'removed',banned:action==='ban'});expect(view()).toBeTruthy();expect(view().disabled).toBe(false);},{timeout:10000});
              if(action==='ban'){view().click();await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.member-detail-dialog')?.textContent).toContain('Unban member');},{timeout:10000});}
            }

          }else if(connection.memberAssignmentVerify){
            expect(document.querySelector('.member-detail-dialog [aria-label="Remove Assignment helpers"]')).toBeNull();
            expect((await centralHost().roles.list(community!.community_id)).roles[connection.memberAssignment!.roleId].members).toEqual([]);
          }else if(connection.memberAssignment){
            const dialog=()=>document.querySelector('.member-detail-dialog')!;
            const trigger=dialog().querySelector<HTMLButtonElement>('#member-add-role')!;expect(trigger).toBeTruthy();expect(trigger.disabled).toBe(false);trigger.click();await component.whenStable();
            const option=Array.from(document.querySelectorAll<HTMLElement>('hlm-select-item')).find(item=>item.getAttribute('data-value')===connection.memberAssignment!.roleId);expect(option).toBeTruthy();option!.click();await component.whenStable();
            dialog().querySelector<HTMLButtonElement>('[aria-label="Add selected role"]')!.click();
            if(connection.memberResilience){
              const retry=()=>Array.from(dialog().querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Retry role change');
              await vi.waitFor(()=>{component.detectChanges();expect(retry()).toBeTruthy();expect(retry()!.disabled).toBe(false);},{timeout:10000});retry()!.click();
            }
            await vi.waitFor(()=>{component.detectChanges();expect(dialog().textContent,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toContain('Role added.');expect(dialog().querySelector('[aria-label="Remove Assignment helpers"]')).toBeTruthy();},{timeout:15000});
            if(connection.memberResilience){
              expect(roleAttempts).toHaveLength(2);expect(roleAttempts[1]).toBe(roleAttempts[0]);
              const current=await centralHost().roles.list(community!.community_id),role=current.roles[connection.memberAssignment.roleId];
              expect(role.members).toEqual([connection.memberAssignment.identityId]);
              await centralHost().roles.change({requestId:newRequestId(),scopeId:community!.community_id,revision:Number(current.revision),change:{kind:'put',roleId:connection.memberAssignment.roleId,roleRevision:role.revision,position:role.position,permissions:role.permissions,name:role.name,appearance:role.appearance}});
              dialog().querySelector<HTMLButtonElement>('[aria-label="Remove Assignment helpers"]')!.click();
              await vi.waitFor(()=>{component.detectChanges();expect(dialog().textContent).toContain('Roles changed. Review the refreshed roles');expect(dialog().querySelector<HTMLButtonElement>('[aria-label="Remove Assignment helpers"]')?.disabled).toBe(false);},{timeout:10000});
              expect((await centralHost().roles.list(community!.community_id)).roles[connection.memberAssignment.roleId].members).toEqual([connection.memberAssignment.identityId]);
            }
            dialog().querySelector<HTMLButtonElement>('[aria-label="Remove Assignment helpers"]')!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(dialog().textContent).toContain('Role removed.');expect(dialog().querySelector('[aria-label="Remove Assignment helpers"]')).toBeNull();},{timeout:15000});
          }
          await component.whenStable();expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.administrationRoles){
          const roleCheckpoint=(stage:string)=>console.info('Role acceptance checkpoint:',stage);
          roleCheckpoint('opening roles');
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity();expect(community).toBeTruthy();
          await TestBed.inject(Router).navigateByUrl('/a/c/'+community!.community_id+'/community-management/roles');
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Create role"]'),JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration(),alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBeTruthy();},{timeout:10000});
          const edit=()=>document.querySelector('button[aria-label="Edit Rendered helpers"]') as HTMLButtonElement;
          if(!connection.roleResume){
          (document.querySelector('button[aria-label="Create role"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#role-name')).toBeTruthy();},{timeout:10000});
          roleCheckpoint('creating role');
          fill('#role-name','Rendered helpers');fill('#role-description','Private role description');fill('#role-color','#123ABC');
          if(connection.roleIcon){
            const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#123abc';ctx.fillRect(0,0,32,32);
            const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/png'));
            const transfer=new DataTransfer();transfer.items.add(new File([blob],'role-icon.png',{type:'image/png'}));
            const input=document.querySelector('#role-icon') as HTMLInputElement;input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('community-image-crop')).toBeTruthy();},{timeout:10000});
            const use=Array.from(document.querySelectorAll('community-image-crop button')).find(button=>button.textContent?.trim()==='Use picture') as HTMLButtonElement;use.click();
            await vi.waitFor(()=>{component.detectChanges();const preview=document.querySelector('img.role-icon-preview') as HTMLImageElement;expect(preview,JSON.stringify({missing:missingStandardLibraryIntegration(),errors:failures,alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBeTruthy();expect(preview.naturalWidth).toBe(16);},{timeout:20000});
          }
          for(const id of ['role-display-separately','role-mentionable']){const toggle=document.getElementById(id);expect(toggle).toBeTruthy();toggle!.click();}
          await component.whenStable();
          const save=()=>document.querySelector('button[form="role-details-form"]') as HTMLButtonElement;
          await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save().click();
          if(connection.roleResilience){
            const retry=()=>Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Retry same operation') as HTMLButtonElement;
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('[role="alert"]')?.textContent).toContain('The save could not be confirmed');expect(retry()?.disabled).toBe(false);},{timeout:10000});
            retry().click();
          }

          await vi.waitFor(()=>{component.detectChanges();expect(edit(),JSON.stringify({errors:failures,alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBeTruthy();},{timeout:10000});
          roleCheckpoint('created; reopening');
          if(connection.roleResilience){expect(roleAttempts).toHaveLength(2);expect(roleAttempts[1]).toBe(roleAttempts[0]);}
          edit().click();
          await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('#role-description') as HTMLTextAreaElement)?.value).toBe('Private role description');},{timeout:10000});
          expect((document.querySelector('#role-color') as HTMLInputElement).value.toLowerCase()).toBe('#123abc');
          if(connection.roleIcon)await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('img.role-icon-preview') as HTMLImageElement)?.naturalWidth).toBe(16);},{timeout:5000});
          for(const id of ['role-display-separately','role-mentionable'])expect(document.getElementById(id)?.getAttribute('aria-checked')).toBe('true');
          if(connection.roleResilience){
            fill('#role-description','Unsaved stale draft');
            const catalog=await centralHost().roles.list(community!.community_id),entry=Object.entries(catalog.roles).find(([,row])=>row.name==='Rendered helpers')!;
            const [roleId,row]=entry;
            await centralHost().roles.change({requestId:crypto.randomUUID().replaceAll('-',''),scopeId:community!.community_id,revision:Number(catalog.revision),change:{kind:'put',roleId,roleRevision:row.revision,position:row.position,permissions:row.permissions,name:row.name,appearance:{...row.appearance,description:'Concurrent verified edit'}}});
            save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('[role="alert"]')?.textContent).toContain('Roles changed while you were editing');},{timeout:10000});
            expect((document.querySelector('#role-description') as HTMLTextAreaElement).value).toBe('Unsaved stale draft');
            (Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Retry loading') as HTMLButtonElement).click();await component.whenStable();
            (Array.from(document.querySelectorAll('app-confirmation button')).find(button=>button.textContent?.trim()==='Discard changes') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('#role-description') as HTMLTextAreaElement)?.value).toBe('Concurrent verified edit');},{timeout:10000});
          }
          roleCheckpoint('appearance verified; updating');
          fill('#role-description','Updated private role description');await component.whenStable();save().click();
          await vi.waitFor(()=>{component.detectChanges();expect(edit()).toBeTruthy();},{timeout:10000});edit().click();
          await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('#role-description') as HTMLTextAreaElement)?.value).toBe('Updated private role description');},{timeout:10000});
          roleCheckpoint('update verified; leaving role for actual restart');
          if(connection.roleReorder){
            await TestBed.inject(Router).navigateByUrl('/a/c/'+community!.community_id+'/community-management/roles');
            await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('button[aria-label="Create role"]') as HTMLButtonElement)?.disabled).toBe(false);},{timeout:10000});
            (document.querySelector('button[aria-label="Create role"]') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#role-name')).toBeTruthy();},{timeout:10000});
            fill('#role-name','Second helpers');await component.whenStable();save().click();
            const move=()=>document.querySelector('button[aria-label="Move Rendered helpers higher"]') as HTMLButtonElement;
            await vi.waitFor(()=>{component.detectChanges();expect(move()?.disabled).toBe(false);},{timeout:10000});
            move().click();
            // The actual control must complete, not just emit an operation against a mock.
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('table[aria-labelledby="role-list-heading"]')?.getAttribute('aria-busy')).toBe('false');expect(move()?.disabled,JSON.stringify({alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBe(true);
              expect(document.querySelector('[role="alert"]')).toBeNull();},{timeout:10000});
            roleCheckpoint('atomic reorder verified');
          }

          }else{
          await vi.waitFor(()=>{component.detectChanges();expect(edit()).toBeTruthy();},{timeout:10000});edit().click();
          await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('#role-description') as HTMLTextAreaElement)?.value).toBe('Updated private role description');},{timeout:10000});
          expect((document.querySelector('#role-color') as HTMLInputElement).value.toLowerCase()).toBe('#123abc');
          if(connection.roleIcon)await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('img.role-icon-preview') as HTMLImageElement)?.naturalWidth).toBe(16);},{timeout:5000});
          for(const id of ['role-display-separately','role-mentionable'])expect(document.getElementById(id)?.getAttribute('aria-checked')).toBe('true');
          roleCheckpoint('restart appearance verified; deleting');
          const remove=Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Delete role') as HTMLButtonElement;expect(remove.disabled).toBe(false);remove.click();await component.whenStable();
          const confirm=Array.from(document.querySelectorAll('app-confirmation button')).find(button=>button.textContent?.trim()==='Delete role') as HTMLButtonElement;expect(confirm).toBeTruthy();confirm.click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#role-list-heading')).toBeTruthy();expect(edit()).toBeNull();},{timeout:10000});
          roleCheckpoint('deletion verified');
          }
          expect(missingStandardLibraryIntegration()).toBeNull();expect(failures).toEqual([]);
        }
        if(connection.administrationAccess){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity();expect(community).toBeTruthy();
          expect(await TestBed.inject(Router).navigateByUrl('/a/c/'+community!.community_id+'/community-management/roles/channels')).toBe(true);
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-community-access tbody')?.textContent,
            JSON.stringify({route:TestBed.inject(Router).url,errors:failures,missing:missingStandardLibraryIntegration(),alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toContain('general');},{timeout:10000});
          expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
          (document.querySelector('a[aria-label="Edit access for general"]') as HTMLAnchorElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.saved-access'),
            JSON.stringify({route:TestBed.inject(Router).url,errors:failures,alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBeTruthy();},{timeout:10000});
          const accessButton=(label:string)=>Array.from(document.querySelectorAll<HTMLButtonElement>('app-community-access button')).find(button=>button.getAttribute('aria-label')===label||button.textContent?.trim()===label)!;
          const openEveryone=async()=>{
            await vi.waitFor(()=>{component.detectChanges();expect(accessButton('Add role or person')?.disabled).toBe(false);},{timeout:10000});
            if(accessButton('View permissions for Everyone'))accessButton('View permissions for Everyone').click();
            else {
              accessButton('Add role or person').click();await component.whenStable();
              (Array.from(document.querySelectorAll<HTMLButtonElement>('.access-rule-picker button')).find(button=>button.textContent?.trim()==='Role')!).click();await component.whenStable();
              (document.querySelector('#access-role') as HTMLElement).click();await component.whenStable();
              (document.querySelector('#access-role-picker [data-value="protected:1"]') as HTMLElement).click();
            }
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#override-1'),JSON.stringify({errors:failures,alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBeTruthy();},{timeout:10000});
          };
          await openEveryone();
          (document.querySelector('#override-1 button[aria-label="Block"]') as HTMLButtonElement).click();
          if(connection.accessResilience){
            const channelId=TestBed.inject(Router).url.split('/').at(-1)!;
            const before=await centralHost().channel.postingMode(channelId);
            await centralHost().channel.access({requestId:newRequestId(),scopeId:channelId,revision:Number(before.scopeRevision),subject:{kind:'everyone'},allow:0,deny:4});
            await vi.waitFor(()=>{component.detectChanges();expect(accessButton('Save changes').disabled).toBe(false);});accessButton('Save changes').click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-community-access')?.textContent).toContain('Access settings changed while you were editing');},{timeout:10000});
            expect(document.querySelector('#override-1 button[aria-label="Block"]')?.getAttribute('aria-pressed')).toBe('true');
            expect((await centralHost().channel.postingMode(channelId)).scopeRevision).toBe(String(Number(before.scopeRevision)+1));
            expect((await centralHost().channel.policy(channelId)).overwrites['0:'+btoa('\0'.repeat(32))]).toMatchObject({allow:0,deny:4});
            accessButton('Discard changes and use latest settings').click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#override-1 button[aria-label="Inherit"]')?.getAttribute('aria-pressed')).toBe('true');expect(document.querySelector('#override-2 button[aria-label="Block"]')?.getAttribute('aria-pressed')).toBe('true');},{timeout:10000});
          }else{
          await vi.waitFor(()=>{component.detectChanges();expect(accessButton('Save changes').disabled).toBe(false);});accessButton('Save changes').click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-community-access')?.textContent,JSON.stringify(failures)).toContain('Access settings saved.');},{timeout:10000});
          await openEveryone();
          expect(document.querySelector('#override-1 button[aria-label="Block"]')?.getAttribute('aria-pressed')).toBe('true');
          expect(accessButton('Reset to default').disabled).toBe(false);accessButton('Reset to default').click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-confirmation')).toBeTruthy();});
          (Array.from(document.querySelectorAll<HTMLButtonElement>('app-confirmation button')).find(button=>button.textContent?.trim()==='Reset permissions')!).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-community-access')?.textContent).toContain('Access settings saved.');expect(document.querySelector('#override-1')).toBeNull();},{timeout:10000});
          await openEveryone();expect(document.querySelector('#override-1 button[aria-label="Inherit"]')?.getAttribute('aria-pressed')).toBe('true');
          }
          expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
        }
        if(connection.administrationChannelEdit){
          (document.querySelector('channel-header button[aria-label="Channel Settings"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#channel-settings-name')).toBeTruthy();},{timeout:10000});
          if(connection.administrationChannelDelete){
            const boards=TestBed.inject(MessageBoardService),row=boards.selectedChannel()!,target=row.channelID;
            const remove=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('channel-settings-tab button')).find(button=>button.textContent?.trim()==='Delete message board')!;
            const confirm=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('hlm-alert-dialog-content button')).find(button=>button.textContent?.trim()==='Delete message board');
            const open=async()=>{await vi.waitFor(()=>{component.detectChanges();expect(remove()?.disabled).toBe(false);});remove().click();await vi.waitFor(()=>{component.detectChanges();expect(confirm()?.disabled).toBe(false);});};
            await open();
            await centralHost().channel.setMetadata({requestId:newRequestId(),scopeId:target,revision:Number(row.revision),details:{name:'Changed before confirmation',description:'',nsfw:false}});
            confirm()!.click();await vi.waitFor(()=>{component.detectChanges();expect(deleteAttempts).toHaveLength(1);expect(remove()?.disabled).toBe(false);},{timeout:5000});
            expect(deleteAttempts[0].status).toBe(403);expect(boards.boardChannels().some(channel=>channel.channelID===target)).toBe(true);
            await boards.refreshChannels();component.detectChanges();await component.whenStable();
            expect(boards.selectedChannel()?.name).toBe('Changed before confirmation');
            await open();confirm()!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(deleteAttempts).toHaveLength(2);expect(deleteAttempts[1].status,JSON.stringify(deleteAttempts)).toBe(200);expect(remove()?.disabled).toBe(false);},{timeout:5000});
            expect(droppedDelete).toBe(true);expect(deleteAttempts[1].body).not.toBe(deleteAttempts[0].body);
            await open();confirm()!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(boards.boardChannels().some(channel=>channel.channelID===target),JSON.stringify({attempts:deleteAttempts,errors:failures})).toBe(false);},{timeout:5000});
            expect(deleteAttempts).toHaveLength(3);expect(deleteAttempts[2].body).toBe(deleteAttempts[1].body);

          }else if(connection.administrationChannelCalling){
            await vi.waitFor(()=>expect(requestTimings.some(row=>row.route.endsWith('/usage') && row.state==='200'),JSON.stringify(requestTimings.slice(-12))).toBe(true),{timeout:12000});
            expect(document.querySelector('app-channel-storage')).toBeNull();
            const host=centralHost(), channel=TestBed.inject(MessageBoardService).selectedChannel()!.channelID;
            const before=(await host.insights.channelUsage(channel)).days;
            expect(before).toHaveLength(14);
            await host.message.send({requestId:newRequestId(),scopeId:channel,text:'Channel usage check'});
            const after=(await host.insights.channelUsage(channel)).days;
            expect(after.at(-1)?.messages).toBe((before.at(-1)?.messages??0)+1);
            expect(document.querySelectorAll('app-channel-usage figure')).toHaveLength(4);
            expect(missingStandardLibraryIntegration()).toBeNull();
            const toggle=()=>document.querySelector<HTMLElement>('#channel-settings-calling');
            expect(toggle()?.getAttribute('aria-checked')).toBe('true');toggle()!.click();component.detectChanges();await component.whenStable();
            const save=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('channel-settings-tab button')).find(button=>button.textContent?.trim()==='Save changes')!;
            expect(save().disabled).toBe(false);save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()?.callingEnabled).toBe(false);expect(save().disabled).toBe(true);},{timeout:10000});
            const description=document.querySelector<HTMLTextAreaElement>('#channel-settings-description')!;description.value='Keep calling disabled';description.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()).toMatchObject({description:'Keep calling disabled',callingEnabled:false});},{timeout:10000});
            (document.querySelector('channel-header button[aria-label="Channel Messages"]') as HTMLButtonElement).click();component.detectChanges();await component.whenStable();
            (document.querySelector('channel-header button[aria-label="Channel Settings"]') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect(toggle()?.getAttribute('aria-checked')).toBe('false');},{timeout:5000});toggle()!.click();component.detectChanges();save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()?.callingEnabled).toBe(true);expect(toggle()?.getAttribute('aria-checked')).toBe('true');},{timeout:10000});
          }else if(connection.administrationChannelSlowmode){
            const toggle=()=>document.querySelector<HTMLElement>('#channel-settings-slowmode');
            expect(toggle()?.getAttribute('aria-checked')).toBe('false');toggle()!.click();component.detectChanges();await component.whenStable();
            const save=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('channel-settings-tab button')).find(button=>button.textContent?.trim()==='Save changes')!;
            expect(save().disabled).toBe(false);save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()?.slowmodeSeconds).toBe(60);expect(save().disabled).toBe(true);},{timeout:10000});
            const description=document.querySelector<HTMLTextAreaElement>('#channel-settings-description')!;description.value='Keep slowmode';description.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()).toMatchObject({description:'Keep slowmode',slowmodeSeconds:60});},{timeout:10000});
            (document.querySelector('channel-header button[aria-label="Channel Messages"]') as HTMLButtonElement).click();component.detectChanges();await component.whenStable();
            (document.querySelector('channel-header button[aria-label="Channel Settings"]') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect(toggle()?.getAttribute('aria-checked')).toBe('true');},{timeout:5000});toggle()!.click();component.detectChanges();save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()?.slowmodeSeconds).toBe(0);expect(toggle()?.getAttribute('aria-checked')).toBe('false');},{timeout:10000});
          }else if(connection.administrationChannelPresentation){
            const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#1256ab';ctx.fillRect(0,0,32,32);
            const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/png'));
            const click=HTMLInputElement.prototype.click;
            const choose=vi.spyOn(HTMLInputElement.prototype,'click').mockImplementation(function(this:HTMLInputElement){
              if(this.type!=='file')return click.call(this);
              const transfer=new DataTransfer();transfer.items.add(new File([connection.iconSource?Uint8Array.from(atob(connection.iconSource),char=>char.charCodeAt(0)):blob],'channel.png',{type:'image/png'}));this.files=transfer.files;this.dispatchEvent(new Event('change'));
            });
            const upload=document.querySelector<HTMLButtonElement>('channel-settings-tab button[aria-label="Upload image"]')!;expect(upload.disabled).toBe(false);upload.click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('community-image-crop')).toBeTruthy();},{timeout:5000});choose.mockRestore();
            (Array.from(document.querySelectorAll<HTMLButtonElement>('community-image-crop button')).find(button=>button.textContent?.trim()==='Use picture')!).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLImageElement>('.channel-icon-preview img')?.naturalWidth,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration(),requests:requestTimings,settings:!!document.querySelector('channel-settings-tab'),uploading:document.querySelector('channel-settings-tab button[aria-label="Upload image"]')?.textContent})).toBe(32);},{timeout:connection.iconSource?30000:15000});
            (document.querySelector('#channel-settings-nsfw') as HTMLElement).click();component.detectChanges();await component.whenStable();
            const warning=()=>document.querySelector<HTMLTextAreaElement>('#channel-settings-nsfw-message');
            await vi.waitFor(()=>{component.detectChanges();expect(warning()?.disabled).toBe(false);});
            const color=document.querySelector<HTMLInputElement>('#channel-settings-mention-color')!;expect(color.disabled).toBe(false);
            warning()!.value='A custom encrypted warning';warning()!.dispatchEvent(new Event('input',{bubbles:true}));
            color.value='#1256ab';color.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
            const save=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('channel-settings-tab button')).find(button=>button.textContent?.trim()==='Save changes')!;
            expect(save().disabled).toBe(false);save().click();
            const expected={nsfw:true,nsfwMessage:'A custom encrypted warning',mentionColor:'#1256ab'};
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).boardChannels().find(row=>row.name==='general')).toMatchObject(expected);},{timeout:10000});
            const savedIcon=TestBed.inject(MessageBoardService).boardChannels().find(row=>row.name==='general')?.mediaID;expect(savedIcon).toBeTruthy();
            if(!document.querySelector('.channel-button'))(document.querySelector('.home-empty-sidebar-trigger,button[aria-label="Toggle channel sidebar"]') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.channel-button')).toBeTruthy();});
            (Array.from(document.querySelectorAll<HTMLButtonElement>('.channel-button')).find(button=>button.textContent?.includes('general'))!).click();
            const enter=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('hlm-alert-dialog-content button')).find(button=>button.textContent?.trim()==='Enter channel');
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('hlm-alert-dialog-content')?.textContent).toContain('A custom encrypted warning');expect(enter()?.disabled).toBe(false);},{timeout:5000});enter()!.click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()).toMatchObject(expected);},{timeout:5000});
            (document.querySelector('channel-header button[aria-label="Channel Settings"]') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#channel-settings-description')).toBeTruthy();},{timeout:5000});
            const description=document.querySelector<HTMLTextAreaElement>('#channel-settings-description')!;description.value='Keep the channel icon';description.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();save().click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).boardChannels().find(row=>row.name==='general')).toMatchObject({description:'Keep the channel icon',mediaID:savedIcon});},{timeout:10000});
            if(connection.iconSource){
              const row=TestBed.inject(MessageBoardService).boardChannels().find(row=>row.name==='general')!;
              expect(row.stillMediaID).toBeTruthy();expect(row.stillMediaID).not.toBe(row.mediaID);
              const main=await TestBed.inject(MessageBoardService).loadMedia(row.channelID,row.mediaID!);const still=await TestBed.inject(MessageBoardService).loadMedia(row.channelID,row.stillMediaID!);
              expect(main?.presentation.media_type).toBe('image/apng');expect(still?.presentation.media_type).toBe('image/webp');expect(main?.bytes.length).toBeGreaterThan(0);expect(still?.bytes.length).toBeGreaterThan(0);
              expect(document.querySelector<HTMLImageElement>('.channel-icon-preview img')?.naturalWidth).toBe(32);
            }
            const remove=document.querySelector<HTMLButtonElement>('channel-settings-tab button[aria-label="Remove image"]')!;expect(remove.disabled).toBe(false);remove.click();component.detectChanges();save().click();
            await vi.waitFor(()=>{component.detectChanges();const row=TestBed.inject(MessageBoardService).boardChannels().find(row=>row.name==='general')!;expect(row.mediaID).toBeUndefined();expect(row.stillMediaID).toBeUndefined();expect(document.querySelector('.channel-icon-preview img')).toBeNull();},{timeout:10000});


          }else{
          let name=document.querySelector('#channel-settings-name') as HTMLInputElement;expect(name.disabled).toBe(false);name.value='renamed';name.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
          const save=Array.from(document.querySelectorAll<HTMLButtonElement>('channel-settings-tab button')).find(button=>button.textContent?.trim()==='Save changes')!;
          expect(save.disabled).toBe(false);save.click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('channel-settings-tab')?.textContent).toContain('Your edits are still here');expect(save.disabled).toBe(false);},{timeout:10000});
          expect(name.value).toBe('renamed');save.click();
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).selectedChannel()?.name,JSON.stringify({alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(row=>row.textContent),errors:failures,missing:missingStandardLibraryIntegration()})).toBe('renamed');},{timeout:5000});
          expect(metadataAttempts).toHaveLength(2);expect(metadataAttempts[1]).toBe(metadataAttempts[0]);
          await vi.waitFor(()=>{component.detectChanges();expect(save.disabled).toBe(true);});
          const boards=TestBed.inject(MessageBoardService),row=boards.selectedChannel()!;
          name=document.querySelector('#channel-settings-name') as HTMLInputElement;expect(name).toBeTruthy();
          name.value='stale local draft';name.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
          await centralHost().channel.setMetadata({requestId:newRequestId(),scopeId:row.channelID,revision:Number(row.revision),details:{name:'newer remote edit',description:'Verified concurrent edit',nsfw:false}});
          // The real background read updates the catalog while the user's form remains dirty.
          for(let page=0;page<16;page++){const result=await centralHost().message.sync(row.channelID);if('hasMore' in result&&!result.hasMore)break;if(page===15)throw Error('Metadata sync exceeded fixture bound');}
          await boards.refreshChannels();component.detectChanges();await component.whenStable();
          name=document.querySelector('#channel-settings-name') as HTMLInputElement;expect(name).toBeTruthy();
          expect(name.value).toBe('stale local draft');expect(save.disabled).toBe(false);save.click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('channel-settings-tab')?.textContent).toContain('Your edits are still here');expect(save.disabled).toBe(false);},{timeout:10000});
          expect(boards.selectedChannel()?.name).toBe('newer remote edit');expect(name.value).toBe('stale local draft');
          const discard=Array.from(document.querySelectorAll<HTMLButtonElement>('channel-settings-tab button')).find(button=>button.textContent?.trim()==='Discard changes')!;discard.click();component.detectChanges();await component.whenStable();
          expect(name.value).toBe('newer remote edit');
          expect((document.querySelector('#channel-settings-description') as HTMLTextAreaElement).value).toBe('Verified concurrent edit');
          }
        }
        if(connection.administrationBranding){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity()!;
          if(!connection.brandingImage){
          await centralHost().message.sync(community.community_id);
          const initialPolicy=await centralHost().invite.policy(community.community_id);
          await centralHost().invite.change({requestId:newRequestId(),scopeId:community.community_id,revision:Number(initialPolicy.revision),change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
          }
          expect(await TestBed.inject(Router).navigateByUrl('/a/c/'+community.community_id+'/community-management/display')).toBe(true);
          const name=()=>document.querySelector<HTMLInputElement>('#management-name');
          await vi.waitFor(()=>{component.detectChanges();expect(name(),JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toBeTruthy();expect(name()!.matches(':disabled'),JSON.stringify({errors:failures,community:TestBed.inject(PrototypeCoordinator).activeCommunity(),missing:missingStandardLibraryIntegration()})).toBe(false);},{timeout:10000});
          if(connection.brandingImage){
            const brandingSave=vi.spyOn(TestBed.inject(PrototypeCoordinator),'saveCommunityBranding');
            for(const kind of ['avatar','banner'] as const){
            const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#1256ab';ctx.fillRect(0,0,32,32);
            const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/png'));
            const click=HTMLInputElement.prototype.click;
            const choose=vi.spyOn(HTMLInputElement.prototype,'click').mockImplementation(function(this:HTMLInputElement){
              if(this.type!=='file')return click.call(this);
              const transfer=new DataTransfer();transfer.items.add(new File([blob],'community.png',{type:'image/png'}));this.files=transfer.files;this.dispatchEvent(new Event('change'));
            });
            try{
              document.querySelector<HTMLButtonElement>('app-community-display [aria-label="Choose '+(kind==='avatar'?'profile picture':'banner')+'"]')!.click();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('community-image-crop')).toBeTruthy();},{timeout:5000});
            }finally{choose.mockRestore();}
            (Array.from(document.querySelectorAll<HTMLButtonElement>('community-image-crop button')).find(button=>button.textContent?.trim()==='Use picture')!).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLImageElement>('.image-placeholder--'+kind+' img')?.naturalWidth).toBeGreaterThan(0);},{timeout:10000});
            const save=()=>document.querySelector<HTMLButtonElement>('app-community-display button[type="submit"]');
            await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save()!.click();
            if((connection.brandingRetry||connection.brandingAssetRetry)&&kind==='avatar'){
              const attempts=connection.brandingAssetRetry?assetAttempts:appearanceAttempts;
              await vi.waitFor(()=>{component.detectChanges();expect(connection.brandingAssetRetry?droppedAsset:droppedAppearance).toBe(true);expect(save()?.disabled).toBe(false);expect(document.querySelector('app-community-display [role="alert"]')?.textContent).toContain('could not be confirmed');},{timeout:30000});
              expect(attempts).toHaveLength(1);save()!.click();
              await vi.waitFor(()=>expect(attempts).toHaveLength(2),{timeout:30000});expect(attempts[1]).toBe(attempts[0]);
              const expected=failures.filter(error=>(error.includes('community-branding:save')||error.includes('prototype-workflow'))&&error.includes('transport'));
              expect(expected).toHaveLength(1);for(const failure of expected)failures.splice(failures.indexOf(failure),1);
            }
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(PrototypeCoordinator).activeCommunity()?.[kind==='avatar'?'has_avatar':'has_banner'],JSON.stringify({kind,errors:failures,saveCalls:brandingSave.mock.calls.length,connected:save()?.isConnected,form:save()?.form?.className,invalid:save()?.form?.querySelector(':invalid')?.outerHTML,busy:save()?.getAttribute('aria-busy'),unlocked:TestBed.inject(UiCoordinator).unlocked(),brandingError:TestBed.inject(PrototypeCoordinator).branding.errorState(),alert:document.querySelector('app-community-display [role="alert"]')?.textContent})).toBe(true);},{timeout:30000});
            }
            if(connection.brandingRetry){
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('app-community-display button[type="submit"]')?.disabled).toBe(true);},{timeout:10000});
              const before=appearanceAttempts.length;
              document.querySelector<HTMLButtonElement>('app-community-display [aria-label="Remove profile picture"]')!.click();component.detectChanges();
              const discard=Array.from(document.querySelectorAll<HTMLButtonElement>('app-community-display button')).find(button=>button.textContent?.trim()==='Discard changes')!;
              expect(discard.disabled).toBe(false);discard.click();component.detectChanges();
              await vi.waitFor(()=>expect(document.querySelector<HTMLImageElement>('.image-placeholder--avatar img')?.naturalWidth).toBeGreaterThan(0));
              expect(appearanceAttempts).toHaveLength(before);
            }
            document.querySelector<HTMLButtonElement>('app-community-display [aria-label="Remove profile picture"]')!.click();
            document.querySelector<HTMLButtonElement>('app-community-display [aria-label="Remove banner"]')!.click();component.detectChanges();await component.whenStable();
            const saveImages=document.querySelector<HTMLButtonElement>('app-community-display button[type="submit"]')!;await vi.waitFor(()=>{component.detectChanges();expect(saveImages.disabled).toBe(false);},{timeout:10000});saveImages.click();
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(PrototypeCoordinator).activeCommunity()).toMatchObject({has_avatar:false,has_banner:false});expect(document.querySelector('.image-placeholder img')).toBeNull();},{timeout:15000});
          }else{
          name()!.value='Verified central appearance';name()!.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
          const save=()=>document.querySelector<HTMLButtonElement>('app-community-display button[type="submit"]');
          await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save()!.click();
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(PrototypeCoordinator).activeCommunity()?.community_name,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration(),alert:document.querySelector('app-community-display [role="alert"]')?.textContent})).toBe('Verified central appearance');},{timeout:10000});
          const visibility=async(kind:'public'|'private')=>{
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLButtonElement>('[data-visibility="'+kind+'"]')?.disabled).toBe(false);},{timeout:5000});
            document.querySelector<HTMLButtonElement>('[data-visibility="'+kind+'"]')!.click();component.detectChanges();await component.whenStable();
            await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save()!.click();
            const confirm=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('app-confirmation button')).find(button=>button.textContent?.trim()==='Change visibility');
            await vi.waitFor(()=>{component.detectChanges();expect(confirm()).toBeTruthy();},{timeout:5000});confirm()!.click();
            await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().invite.policy(community.community_id)).listed).toBe(kind==='public');expect(save()?.disabled).toBe(true);},{timeout:10000});
          };
          await visibility('public');
          expect((await centralHost().community.preview(community.community_id)).name).toBe('Verified central appearance');
          await visibility('private');
          await expect(centralHost().community.preview(community.community_id)).rejects.toBeDefined();
          }
          expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
        }
        if(connection.administrationRules){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity()!;
          const published='Rules published outside the editor';
          const policy=await centralHost().rules.read(community.community_id);
          await centralHost().rules.change({requestId:newRequestId(),scopeId:community.community_id,revision:Number(policy.communityRevision),change:{kind:'publish',enabled:false,markdown:published}});
          expect(await TestBed.inject(Router).navigateByUrl('/a/c/'+community.community_id+'/community-management/rules')).toBe(true);
          const editor=()=>document.querySelector('[aria-label="Community rules Markdown"][contenteditable="true"]') as HTMLElement;
          await vi.waitFor(()=>{component.detectChanges();expect(editor(),JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toBeTruthy();},{timeout:10000});
          const text='Be considerate. Rendered central rules.';
          await vi.waitFor(()=>{component.detectChanges();expect(editor()?.textContent).toBe(published);},{timeout:10000});
          const livePolicy=await centralHost().rules.read(community.community_id);
          const revised='Rules updated while the editor is open';
          await centralHost().rules.change({requestId:newRequestId(),scopeId:community.community_id,revision:Number(livePolicy.communityRevision),change:{kind:'publish',enabled:false,markdown:revised}});
          await vi.waitFor(()=>{component.detectChanges();expect(editor()?.textContent).toBe(revised);},{timeout:10000});
          editor().textContent=text;editor().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));component.detectChanges();await component.whenStable();
          const save=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('app-community-rules button')).find(button=>button.textContent?.trim()==='Save changes')!;
          await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save().click();
          await vi.waitFor(async()=>{component.detectChanges();const rules=await centralHost().rules.read(community.community_id);expect(rules.markdown).toBe(text);expect(rules.enabled).toBe(false);expect(save()?.disabled).toBe(true);},{timeout:15000});
          expect(await TestBed.inject(Router).navigateByUrl('/a/c/'+community.community_id)).toBe(true);
          expect(await TestBed.inject(Router).navigateByUrl('/a/c/'+community.community_id+'/community-management/rules')).toBe(true);
          await vi.waitFor(()=>{component.detectChanges();expect(editor()?.textContent).toBe(text);},{timeout:10000});
          editor().textContent='Unsaved changes';editor().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'Unsaved changes'}));component.detectChanges();await component.whenStable();
          const discard=Array.from(document.querySelectorAll<HTMLButtonElement>('app-community-rules button')).find(button=>button.textContent?.trim()==='Discard changes')!;expect(discard.disabled).toBe(false);discard.click();await component.whenStable();expect(editor().textContent).toBe(text);
          expect(failures).toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
        }
        if(connection.administrationRetention){
          const scope=TestBed.inject(MessageBoardService).selectedChannel()!.channelID.replace(/^channel05_/, '');
          const open=async()=>{
            (document.querySelector('channel-header button[aria-label="Channel Settings"]') as HTMLButtonElement).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-channel-retention [role="switch"]'),JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toBeTruthy();},{timeout:10000});
          };
          await open();
          const toggle=()=>document.querySelector('app-channel-retention [role="switch"]') as HTMLElement;
          expect(toggle().getAttribute('aria-checked')).toBe('false');toggle().click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#channel-retention-days')).toBeTruthy();},{timeout:5000});
          const age=document.querySelector('#channel-retention-days') as HTMLInputElement;age.value='7';age.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
          const save=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('channel-settings-tab button')).find(button=>button.textContent?.trim()==='Save changes')!;
          await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save().click();
          await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().channel.retention(scope)).days).toBe(7);expect(document.querySelector('app-channel-retention [role="status"]')?.textContent).toBe('Retention policy saved.');},{timeout:15000});
          (document.querySelector('channel-header button[aria-label="Channel Messages"]') as HTMLButtonElement).click();await component.whenStable();await open();
          expect(toggle().getAttribute('aria-checked')).toBe('true');expect((document.querySelector('#channel-retention-days') as HTMLInputElement).value).toBe('7');toggle().click();component.detectChanges();await component.whenStable();
          await vi.waitFor(()=>{component.detectChanges();expect(save()?.disabled).toBe(false);},{timeout:5000});save().click();
          await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().channel.retention(scope)).days).toBeNull();expect(toggle().getAttribute('aria-checked')).toBe('false');},{timeout:15000});
          expect(failures,'Channel settings must not hide missing producer contracts').toEqual([]);expect(missingStandardLibraryIntegration()).toBeNull();
        }
        if(connection.administrationCleanup){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity();expect(community).toBeTruthy();
          const text='Rendered cleanup '+crypto.randomUUID();
          const board=TestBed.inject(MessageBoardService).selectedChannel()!;
          const editor=component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]') as HTMLElement;
          expect(editor).toBeTruthy();editor.textContent=text;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));component.detectChanges();await component.whenStable();
          const send=component.nativeElement.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
          await vi.waitFor(()=>{component.detectChanges();expect(send.disabled).toBe(false);},{timeout:5000});send.click();
          await vi.waitFor(()=>{component.detectChanges();expect(Array.from(document.querySelectorAll('[data-message-id]')).filter(row=>row.textContent?.includes(text))).toHaveLength(1);},{timeout:15000});
          expect(await TestBed.inject(Router).navigateByUrl('/a/c/'+community!.community_id+'/community-management/storage')).toBe(true);
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-community-cleanup #cleanup-heading'),JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toBeTruthy();},{timeout:10000});
          expect(document.querySelector('#community-storage-unavailable')).toBeNull();
          expect(document.querySelector('#community-storage-heading')).toBeNull();
          expect(document.querySelector('app-community-replication-policy')).toBeNull();
          expect(document.querySelector('#community-network-heading')).toBeNull();
          expect(document.querySelector('#committed-capacity')).toBeNull();
          const section=document.querySelector('app-community-cleanup')!;
          section.closest('details')!.open=true;
          (section.querySelector('hlm-checkbox[formControlName="messages"]') as HTMLElement).click();
          const age=section.querySelector('#cleanup-days') as HTMLInputElement;age.value='';age.dispatchEvent(new Event('input',{bubbles:true}));component.detectChanges();await component.whenStable();
          (section.querySelector('button[type="submit"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Request deletion')).toBeTruthy();},{timeout:10000});
          (Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Request deletion') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(section.querySelector('[role="status"]')?.textContent,section.textContent??'').toContain('Deletion requested.');},{timeout:15000});
          await vi.waitFor(async()=>{await centralHost().message.sync(board.channelID.replace(/^channel05_/,''));expect((await centralHost().message.read(board.channelID.replace(/^channel05_/,''))).messages.some(message=>message.text===text)).toBe(false);},{timeout:15000});
          expect(failures,'Storage screen must not hide missing producer contracts').toEqual([]);
          expect(missingStandardLibraryIntegration()).toBeNull();
        }
        if(connection.administrationDevices){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity();expect(community).toBeTruthy();
          expect(await TestBed.inject(Router).navigateByUrl('/administration')).toBe(true);
          await component.whenStable();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-administration select')).toBeTruthy();},{timeout:10000});
          expect(document.querySelector('#device-pairing-invitation')).toBeNull();
          expect(Array.from(document.querySelectorAll('button')).some(button=>button.textContent?.trim()==='Confirm device enrollment')).toBe(false);
          expect(document.querySelector('app-administration')?.textContent).toContain('One account is supported on one device.');
          const deviceView=document.querySelector<HTMLSelectElement>('app-administration select')!;deviceView.value='devices';deviceView.dispatchEvent(new Event('change',{bubbles:true}));await component.whenStable();
          (Array.from(document.querySelectorAll<HTMLButtonElement>('app-administration button')).find(button=>button.textContent?.trim()==='Refresh view')!).click();
          const ownDevice=(await centralHost().server.session()).deviceId;
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-administration .result-grid')?.textContent,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toContain(ownDevice);},{timeout:10000});
          if(connection.devicePairing){
            const label=Array.from(document.querySelectorAll('app-administration label')).find(row=>row.textContent?.includes('New device label'))!.querySelector('input')!;
            label.value='Verified second device';label.dispatchEvent(new Event('input',{bubbles:true}));await component.whenStable();
            (Array.from(document.querySelectorAll<HTMLButtonElement>('app-administration button')).find(button=>button.textContent?.trim()==='Confirm device enrollment')!).click();
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector<HTMLTextAreaElement>('#device-pairing-invitation')?.value,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toBeTruthy();},{timeout:10000});
            if(connection.pairingRole==='owner'){
              await commands.pairingExchange('invitation',document.querySelector<HTMLTextAreaElement>('#device-pairing-invitation')!.value);
              const button=(label:string)=>Array.from(document.querySelectorAll<HTMLButtonElement>('app-administration button')).find(button=>button.textContent?.trim()===label)!;
              const advance=async(phase:number)=>{button('Refresh pairing').click();await vi.waitFor(()=>{component.detectChanges();expect(button('Refresh pairing').disabled).toBe(false);expect(document.querySelector('#owner-device-pairing-status')?.textContent).toContain('step '+phase);},{timeout:10000});};
              await commands.pairingExchange('joined');await advance(2);await commands.pairingExchange('phase2','ready');
              await commands.pairingExchange('phase3');await advance(4);await commands.pairingExchange('phase4','ready');
              await commands.pairingExchange('phase5');await advance(5);expect((await centralHost().device.list()).devices).toHaveLength(1);
              expect(button('Approve device').disabled).toBe(false);button('Approve device').click();
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#owner-device-pairing-status')?.textContent).toContain('Device approved.');},{timeout:10000});
              await commands.pairingExchange('approved','ready');
              if(connection.deviceRevoke){
                await commands.pairingExchange('destinationReady');
                const own=(await centralHost().server.session()).deviceId;
                const target=(await centralHost().device.list()).devices.find(row=>row.deviceId!==own&&row.active)!;expect(target).toBeTruthy();
                const field=Array.from(document.querySelectorAll('app-administration label')).find(row=>row.textContent?.includes('Device identifier'))!.querySelector('input')!;
                field.value=target.deviceId;field.dispatchEvent(new Event('input',{bubbles:true}));await component.whenStable();button('Confirm device revocation').click();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-confirmation')?.textContent,JSON.stringify({errors:failures,missing:missingStandardLibraryIntegration()})).toContain(target.deviceId);},{timeout:10000});
                document.querySelector<HTMLButtonElement>('app-confirmation [data-confirm-cancel]')!.click();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-confirmation')).toBeNull();expect(button('Confirm device revocation').disabled).toBe(false);},{timeout:5000});
                expect((await centralHost().device.list()).devices.find(row=>row.deviceId===target.deviceId)?.active).toBe(true);
                button('Confirm device revocation').click();
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-confirmation')?.textContent).toContain(target.deviceId);},{timeout:10000});
                (Array.from(document.querySelectorAll<HTMLButtonElement>('app-confirmation button')).find(row=>row.textContent?.trim()==='Revoke device')!).click();
                if(connection.deviceRevokeRetry){
                  await vi.waitFor(()=>{component.detectChanges();expect(droppedRevocation).toBe(true);expect(button('Confirm device revocation').disabled).toBe(false);expect(document.querySelector('app-administration [role="alert"]')?.textContent).toContain('could not be confirmed');},{timeout:10000});
                  expect(revocationAttempts).toHaveLength(1);expect((await centralHost().device.list()).devices.find(row=>row.deviceId===target.deviceId)?.active).toBe(false);
                  button('Confirm device revocation').click();
                  await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-confirmation')?.textContent).toContain(target.deviceId);},{timeout:10000});
                  (Array.from(document.querySelectorAll<HTMLButtonElement>('app-confirmation button')).find(row=>row.textContent?.trim()==='Revoke device')!).click();
                  await vi.waitFor(()=>expect(revocationAttempts).toHaveLength(2),{timeout:10000});expect(revocationAttempts[1]).toBe(revocationAttempts[0]);
                }
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('#device-revocation-status')?.textContent,JSON.stringify({errors:failures})).toContain('Device revoked');},{timeout:10000});
                expect((await centralHost().device.list()).devices.find(row=>row.deviceId===target.deviceId)?.active).toBe(false);
                await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('app-administration .result-grid')?.textContent).toContain('Verified second device');expect(document.querySelector('app-administration .result-grid')?.textContent).toContain('Revoked');},{timeout:10000});
              }
            }
          }
          expect(missingStandardLibraryIntegration(),JSON.stringify(failures)).toBeNull();
          expect(failures).toEqual([]);
        }
        if(connection.administration&&!connection.administrationBranding&&!connection.administrationRoles&&!connection.administrationMembers&&!connection.administrationAccess&&!connection.administrationDevices&&!connection.administrationCleanup&&!connection.administrationRetention&&!connection.administrationRules&&!connection.administrationChannelEdit){
          const community=TestBed.inject(PrototypeCoordinator).activeCommunity();
          expect(community).toBeTruthy();
          const insightMessage='Count this dashboard interaction';
          const insightEditor=document.querySelector<HTMLElement>('[aria-label="New message text"][contenteditable="true"]');
          expect(insightEditor).toBeTruthy();insightEditor!.textContent=insightMessage;
          insightEditor!.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:insightMessage}));
          const submitInsight=()=>document.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
          await vi.waitFor(()=>{component.detectChanges();expect(submitInsight()?.disabled).toBe(false);});
          submitInsight()!.click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('[data-message-id^="op_"]')?.textContent).toContain(insightMessage);},{timeout:10000});
          await TestBed.inject(Router).navigateByUrl('/a/c/'+community!.community_id+'/community-management/invites');
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('app-community-invite-policy'),JSON.stringify({route:TestBed.inject(Router).url,errors:failures})).toBeTruthy();},{timeout:10000});
            if(connection.managementUnlock){
              await page.viewport(1400,900);
              const host=centralHost(),router=TestBed.inject(Router),root=community!.community_id;
              const button=(selector:string)=>document.querySelector<HTMLElement>(selector);
              const waitFor=(check:()=>void)=>vi.waitFor(()=>{component.detectChanges();check();},{timeout:15000});
              await waitFor(()=>expect(button('#invite-links-heading')).toBeTruthy());
              for(let cycle=1;cycle<=33;cycle++){
                const focus=vi.spyOn(document,'hasFocus').mockReturnValue(false);
                try{window.dispatchEvent(new Event('blur'));}finally{focus.mockRestore();}
                await waitFor(()=>expect(button('#focus-lock-title')).toBeTruthy());
                window.dispatchEvent(new Event('focus'));
                await waitFor(()=>expect(button('#focus-lock-title')).toBeNull());
                expect((await host.server.session()).authenticated,'focus cycle '+cycle).toBe(true);
              }
              await router.navigateByUrl('/a/c/'+root);
              await waitFor(()=>{
                const boards=TestBed.inject(MessageBoardService);
                expect(boards.channelLoadState()).toBe('ready');
                expect(boards.boardChannels().map(channel=>channel.name)).toContain('general');
                expect(document.querySelector('[data-message-id^="op_"]')?.textContent).toContain(insightMessage);
              });
              const owner=(await host.server.session()).identityId;
              await router.navigateByUrl('/profile');
              await waitFor(()=>{
                expect(TestBed.inject(FollowService).getCachedFollowSummary(owner)?.followerCount).toBe(0);
                expect(button('[aria-label="View followers"] .stat-value')?.textContent?.trim()).toBe('0');
              });
              await router.navigateByUrl('/a/u/'+(await host.profile.getPublic()).username+'/settings');
              await waitFor(()=>expect(button('#display-name')).toBeTruthy());
              await router.navigateByUrl('/notifications');
              await waitFor(()=>expect(document.querySelector('app-notifications .empty,app-notifications li')).toBeTruthy());
              expect(document.querySelector('app-notifications [role="alert"]')).toBeNull();
              return;
            }
          await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('button[aria-label="Create invite link"]') as HTMLButtonElement)?.disabled).toBe(false);},{timeout:5000});
          (document.querySelector('button[aria-label="Create invite link"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('button[form="community-invite-form"][type="submit"]') as HTMLButtonElement)?.disabled,document.querySelector('community-invite-dialog')?.textContent ?? document.querySelector('[role="dialog"]')?.textContent ?? 'Invite dialog did not open').toBe(false);},{timeout:5000});
          (document.querySelector('button[form="community-invite-form"][type="submit"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('community-invite-dialog')).toBeNull();expect(document.querySelectorAll('button[aria-label^="Delete invite "]')).toHaveLength(1);},{timeout:10000});
          (document.querySelector('button[aria-label^="Delete invite "]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelectorAll('button[aria-label^="Delete invite "]')).toHaveLength(0);},{timeout:10000});
          const settings=Array.from(component.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Invite settings');
          expect(settings).toBeTruthy();settings!.click();await component.whenStable();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('hlm-dialog-content.policy-dialog form'),JSON.stringify({missingIntegration:missingStandardLibraryIntegration(),errors:failures,alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toBeTruthy();},{timeout:5000});
          const enabled=document.querySelector('hlm-dialog-content.policy-dialog [formcontrolname="enabled"]') as HTMLElement;expect(enabled).toBeTruthy();enabled.click();
          const policySave=()=>Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Save invite settings') as HTMLButtonElement;
          await vi.waitFor(()=>{component.detectChanges();expect(policySave()?.disabled).toBe(false);},{timeout:5000});policySave().click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('hlm-dialog-content.policy-dialog [role="status"]')?.textContent).toContain('Invite settings saved.');},{timeout:10000});
          (Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Close') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect((document.querySelector('button[aria-label="Create invite link"]') as HTMLButtonElement)?.disabled).toBe(true);},{timeout:5000});
          await page.viewport(1400,900);
          const historyLink=()=>[...document.querySelectorAll<HTMLAnchorElement>('#management-navigation a')].find(link=>link.textContent?.trim()==='Community History');
          await vi.waitFor(()=>{component.detectChanges();expect(historyLink(),JSON.stringify({route:TestBed.inject(Router).url,nav:document.querySelector('#management-navigation')?.textContent,errors:failures})).toBeTruthy();},{timeout:5000});
          expect(document.querySelector('#management-navigation')?.textContent).not.toContain('Records (debug)');
          historyLink()!.click();
          await vi.waitFor(()=>{component.detectChanges();const history=document.querySelector('app-community-audit tbody')?.textContent;
            expect(history).toContain('Created');expect(history).toContain('Invitation');
          },{timeout:10000});
          const insightsLink=[...document.querySelectorAll<HTMLAnchorElement>('#management-navigation a')].find(link=>link.textContent?.trim()==='Community Insights');
          expect(insightsLink).toBeTruthy();insightsLink!.click();
          await vi.waitFor(()=>{component.detectChanges();expect(Number(document.querySelector('app-community-insights [data-testid="total-members"]')?.textContent)).toBeGreaterThan(0);},{timeout:10000});
          expect(document.querySelector('app-community-insights [data-testid="messages"]')?.textContent?.trim()).toBe('1');
          expect(document.querySelector('app-community-insights [role="alert"]')).toBeNull();
          expect(failures,'Rendered invitation policy/list/create/delete must not hide integration errors').toEqual([]);
          expect(missingStandardLibraryIntegration(),'Rendered administration must identify any remaining unsupported startup command').toBeNull();
        }
        if(connection.conversationSend || connection.conversationRead){
          if(TestBed.inject(Router).url==='/community-hub'){
            await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Open Rendered conversation"]')).toBeTruthy();},{timeout:10000});
            (document.querySelector('button[aria-label="Open Rendered conversation"]') as HTMLButtonElement).click();
          }
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url.split('?')[0]).toMatch(/^\/(?:message-boards|a\/c\/scope_[a-z2-7]+)$/);expect(TestBed.inject(MessageBoardService).channelLoadState(),JSON.stringify({errors:failures,requests:requestTimings.slice(-24),changing:TestBed.inject(UiCoordinator).changingCommunity(),unlocked:TestBed.inject(UiCoordinator).unlocked(),community:TestBed.inject(PrototypeCoordinator).activeCommunity()?.community_id})).toBe('ready');},{timeout:15000});
          if(TestBed.inject(MessageBoardService).selectedChannel()?.name!=='general'){
            if(!document.querySelector('.channel-button')){
              const sidebar=component.nativeElement.querySelector('.home-empty-sidebar-trigger,button[aria-label="Toggle channel sidebar"]') as HTMLButtonElement;
              expect(sidebar).toBeTruthy();sidebar.click();
            }
            await vi.waitFor(()=>{component.detectChanges();expect(Array.from(document.querySelectorAll('.channel-button')).find(row=>row.textContent?.includes('general'))).toBeTruthy();},{timeout:10000});
            (Array.from(document.querySelectorAll('.channel-button')).find(row=>row.textContent?.includes('general')) as HTMLButtonElement).click();
          }
          const text=connection.conversationSend??connection.conversationRead!;
          if(connection.conversationSend){
            await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).messageLoadState()).toBe('ready');expect(TestBed.inject(MessageBoardService).canSendMessages()).toBe(true);expect(component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]')).toBeTruthy();},{timeout:10000});
            const editor=component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]') as HTMLElement;
            editor.textContent=text;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));component.detectChanges();await component.whenStable();
            const send=component.nativeElement.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;await vi.waitFor(()=>{component.detectChanges();expect(send.disabled,JSON.stringify({canSend:TestBed.inject(MessageBoardService).canSendMessages(),state:TestBed.inject(MessageBoardService).messageLoadState()})).toBe(false);},{timeout:5000});send.click();
          }
          if(connection.uncertainSend){
            await vi.waitFor(()=>{component.detectChanges();expect(Array.from(component.nativeElement.querySelectorAll('[data-message-id] button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Retry')).toBeTruthy();},{timeout:5000});
            expect(droppedSend).toBe(true);expect(sendAttempts).toHaveLength(1);
            const expected=failures.filter(error=>error.includes('message-board.central-send')&&error.includes('transport'));
            expect(expected).toHaveLength(1);failures.splice(failures.indexOf(expected[0]),1);
            (Array.from(component.nativeElement.querySelectorAll('[data-message-id] button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.trim()==='Retry')!).click();
          }
          await vi.waitFor(()=>{component.detectChanges();const rows=Array.from(component.nativeElement.querySelectorAll('[data-message-id]') as NodeListOf<HTMLElement>).filter(row=>row.textContent?.includes(text));
            expect(rows).toHaveLength(1);expect(rows[0].getAttribute('data-message-id')).toMatch(/^op_/);
          },{timeout:15000});
          if(connection.uncertainSend){expect(sendAttempts).toHaveLength(2);expect(sendAttempts[1]).toBe(sendAttempts[0]);console.log('FE rendered exact retry verified',JSON.parse(sendAttempts[0]).requestId);}
          if(connection.slowmodeDenial){
            expect(TestBed.inject(MessageBoardService).selectedChannel()?.slowmodeSeconds).toBe(300);
            const denied='Rendered cooldown denied draft';const editor=component.nativeElement.querySelector('[aria-label="New message text"][contenteditable="true"]') as HTMLElement;
            editor.textContent=denied;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:denied}));component.detectChanges();await component.whenStable();
            const send=component.nativeElement.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;expect(send.disabled).toBe(false);send.click();
            const failed=()=>Array.from(component.nativeElement.querySelectorAll('[data-message-id]') as NodeListOf<HTMLElement>).find(row=>row.textContent?.includes(denied));
            await vi.waitFor(()=>{component.detectChanges();expect(failed()?.textContent).toContain('Slowmode is on in this channel. Wait before sending another message.');expect(failed()?.textContent).toContain('Retry');},{timeout:10000});
            expect(failed()!.getAttribute('data-message-id')).not.toMatch(/^op_/);
            const retry=Array.from(failed()!.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Retry')!;retry.click();
            await vi.waitFor(()=>{component.detectChanges();expect(failures.filter(error=>error.includes('message-board.central-send')&&error.includes('429'))).toHaveLength(2);expect(failed()?.textContent).toContain('Slowmode is on');},{timeout:10000});
            const expected=failures.filter(error=>error.includes('message-board.central-send')&&error.includes('429'));for(const failure of expected)failures.splice(failures.indexOf(failure),1);
            const channel=TestBed.inject(MessageBoardService).selectedChannel()!.channelID;
            expect((await centralHost().message.read(channel)).messages.filter(row=>row.text===denied)).toHaveLength(0);
            expect((await centralHost().message.read(channel)).messages.filter(row=>row.text===text)).toHaveLength(1);
          }
          if(connection.readState){
            const board=TestBed.inject(MessageBoardService),scopeId=board.selectedChannel()!.channelID;
            const incoming=(await centralHost().message.read(scopeId)).messages.find(row=>row.text===text)!;expect(incoming).toBeTruthy();
            if(connection.readAll&&!connection.openSelected){
              await new Promise(resolve=>setTimeout(resolve,2200));
              expect((await centralHost().readState.get({scopeId})).read,'Hidden view must not automatically mark read').toBe('0');
              await vi.waitFor(()=>expect(board.unreadCountForChannel(scopeId)).toBeGreaterThan(0),{timeout:5000});
              if(!document.querySelector('channel-list button.channel-button')){
                const sidebar=Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-sidebar="trigger"]')).find(button=>button.textContent?.includes('Toggle channel sidebar'));
                expect(sidebar).toBeTruthy();sidebar!.click();component.detectChanges();await component.whenStable();
              }
              const selected=Array.from(document.querySelectorAll<HTMLButtonElement>('channel-list button.channel-button')).find(button=>button.textContent?.includes(board.selectedChannel()!.name));
              expect(selected).toBeTruthy();selected!.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:100,clientY:100}));component.detectChanges();
              const readAll=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Read all');
              await vi.waitFor(()=>{component.detectChanges();expect(readAll()?.disabled).toBe(false);},{timeout:5000});readAll()!.click();
            }
            if(connection.readStateRetry&&!connection.openSelected){
              await vi.waitFor(()=>expect(failures.some(error=>error.includes('message-board.central-read'))).toBe(true),{timeout:7000});
              expect(droppedRead).toBe(true);
              document.querySelector('.channel-message-area')!.dispatchEvent(new Event('scroll'));
              await vi.waitFor(()=>{component.detectChanges();expect(readAttempts.length).toBe(2);expect(board.isChannelRead(scopeId)).toBe(true);},{timeout:7000});
              expect(readAttempts[1]).toBe(readAttempts[0]);
              for(let i=failures.length-1;i>=0;i--)if(failures[i].includes('message-board.central-read'))failures.splice(i,1);
            }
            await vi.waitFor(async()=>{component.detectChanges();expect((await centralHost().readState.get({scopeId})).read).toBe(incoming.sequence);expect((await centralHost().readState.get({scopeId})).unreadCount).toBe(0);expect(board.isChannelRead(scopeId)).toBe(true);},{timeout:7000,interval:500});
          }
          if(connection.attachmentRead){
            if(connection.attachmentRejected){
              await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.message-attachments')?.textContent).toContain('Media unavailable');},{timeout:10000});
              const attachment=document.querySelector('.message-attachments')!;
              expect(attachment.querySelector('a[href],img,video,audio')).toBeNull();expect(attachment.textContent).not.toContain(connection.attachmentRead);
              const expected=failures.filter(error=>error.includes('message-board.central-attachment')&&error.includes('rejected')&&error.includes('403'));expect(expected.length).toBeGreaterThan(0);
              for(const error of expected)failures.splice(failures.indexOf(error),1);
            }else await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.message-attachments')?.textContent).toContain(connection.attachmentRead);},{timeout:10000});
          }
          if(connection.reactionRestored){
            await vi.waitFor(()=>{component.detectChanges();const row=Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]')).find(row=>row.textContent?.includes(text));const reaction=row?.querySelector('button[messageReaction]');expect(reaction).toBeTruthy();expect(reaction?.getAttribute('aria-pressed')).toBe('true');expect(reaction?.querySelector('.reaction-count')?.textContent?.trim()).toBe('1');},{timeout:10000});
          }
          expect(failures,'Restored conversation must not hide integration errors').toEqual([]);
        }
        if(connection.cancellation){
          networkHold.next=true;
          await vi.waitFor(()=>expect(networkHold.held).toBeDefined(),{timeout:5000});
          (component.nativeElement.querySelector('button[aria-label="Open communities"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.community-hub-link')).toBeTruthy();});
          (document.querySelector('.community-hub-link') as HTMLElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url).toBe('/community-hub');expect(networkHold.held?.aborted,'Leaving the board must cancel its in-flight message read').toBe(true);},{timeout:5000});
          networkHold.held=undefined;
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('button[aria-label="Open Rendered conversation"]')).toBeTruthy();});
          (document.querySelector('button[aria-label="Open Rendered conversation"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(MessageBoardService).messageLoadState()).toBe('ready');expect(component.nativeElement.querySelector('[data-message-id]')).toBeTruthy();},{timeout:10000});
          networkHold.next=true;
          await vi.waitFor(()=>expect(networkHold.held).toBeDefined(),{timeout:5000});
          (component.nativeElement.querySelector('button[aria-label="Open account menu"]') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(document.querySelector('.switch-account')).toBeTruthy();});
          (document.querySelector('.switch-account') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#account-title')?.textContent?.trim()).toBe('Sign in');expect(networkHold.held?.aborted,'Lock must cancel its in-flight message read').toBe(true);},{timeout:10000});
          expect((await centralHost().account.session()).phase).toBe('locked');
          expect(component.nativeElement.querySelector('[data-message-id]')).toBeNull();
          expect(failures,'Navigation and lock must not hide integration errors').toEqual([]);
        }
        if(connection.pin){
          expect((await centralHost().account.security()).pin).toBe(true);
          const focus=vi.spyOn(document,'hasFocus').mockReturnValue(false);
          try {window.dispatchEvent(new Event('blur'));} finally {focus.mockRestore();}
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#focus-lock-title')).toBeTruthy();},{timeout:10000});
          window.dispatchEvent(new Event('focus'));
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#focus-unlock-pin')).toBeTruthy();},{timeout:10000});
          expect((await centralHost().account.session()).phase).toBe('focus_required');
          fill('#focus-unlock-pin','0000');
          (component.nativeElement.querySelector('.focus-pin-form button') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('.focus-lock-error')?.textContent).toContain('That PIN was not accepted');},{timeout:10000});
          expect((await centralHost().account.session()).phase).toBe('focus_required');
          fill('#focus-unlock-pin','2468');
          (component.nativeElement.querySelector('.focus-pin-form button') as HTMLButtonElement).click();
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#focus-lock-title')).toBeNull();},{timeout:10000});
          expect((await centralHost().account.session()).phase).toBe('authenticated');
          expect(TestBed.inject(Router).url).toBe('/community-hub');
          expect(failures,'Rendered PIN flow must not hide integration errors').toEqual([]);
        }
        if(connection.accountFlow){
          const menu=component.nativeElement.querySelector('button[aria-label="Open account menu"]') as HTMLButtonElement;
          expect(menu).toBeTruthy();menu.click();component.detectChanges();await component.whenStable();
          await vi.waitFor(()=>expect(document.querySelector<HTMLButtonElement>('.switch-account')?.getBoundingClientRect().height).toBeGreaterThan(0));
          document.querySelector<HTMLButtonElement>('.switch-account')!.click();
          await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#account-title')?.textContent?.trim()).toBe('Sign in');},{timeout:10000});
          expect((await centralHost().account.session()).phase).toBe('locked');
          expect(TestBed.inject(UserService).myUser()).toBeNull();
          fill('#login-username',connection.username??'frontend_browser');fill('#login-passphrase',connection.password);
          await component.whenStable();component.detectChanges();
          const submit=component.nativeElement.querySelector('.account-form button[type="submit"]') as HTMLButtonElement;
          expect(submit.disabled).toBe(false);submit.click();
          if(connection.mfa){
            await vi.waitFor(()=>{component.detectChanges();expect(component.nativeElement.querySelector('#login-mfa-code')).toBeTruthy();},{timeout:10000});
            expect(component.nativeElement.querySelector('#login-passphrase')).toBeNull();
            expect((await centralHost().account.session()).phase).toBe('locked');
            fill('#login-mfa-code',await authenticatorCode(mfaSecret));
            await component.whenStable();component.detectChanges();
            (component.nativeElement.querySelector('.account-form button[type="submit"]') as HTMLButtonElement).click();
          }
          await vi.waitFor(()=>{component.detectChanges();expect(TestBed.inject(Router).url).toBe('/community-hub');},{timeout:15000});
          await vi.waitFor(()=>expect(TestBed.inject(UserService).myUser()?.username).toBe(connection.username??'frontend_browser'),{timeout:10000});
          expect((await centralHost().account.session()).phase).toBe('authenticated');
          expect(failures,'Rendered logout and sign-in must not hide integration errors').toEqual([]);
        }

      }
    } finally {if(connection.attachmentLarge)console.info('Large attachment final requests',JSON.stringify(requestTimings));networkHold.held?.release();component.destroy();fetchObserver.mockRestore();observer.mockRestore();delete window.pulchraDesktop;}
  },fixtureValue('centralFrontend')?.managementUnlock?180000:(fixtureValue('centralFrontend')?.profileAppearance||fixtureValue('centralFrontend')?.profileGallery)?120000:fixtureValue('centralFrontend')?.messagesRoute?90000:(fixtureValue('centralFrontend')?.attachmentLarge||fixtureValue('centralFrontend')?.imageSource||fixtureValue('centralFrontend')?.attachmentLock)?120000:fixtureValue('centralFrontend')?.pairingRole?150000:(fixtureValue('centralFrontend')?.historyPages||fixtureValue('centralFrontend')?.scopeSwitch)?90000:fixtureValue('centralFrontend')?.messageReactions?60000:(fixtureValue('centralFrontend')?.brandingRetry||fixtureValue('centralFrontend')?.brandingAssetRetry)?120000:(fixtureValue('centralFrontend')?.channelGroups||fixtureValue('centralFrontend')?.creationSettings||fixtureValue('centralFrontend')?.anonymousCreation||fixtureValue('centralFrontend')?.administrationOffences||fixtureValue('centralFrontend')?.administrationRoles||fixtureValue('centralFrontend')?.administrationMembers||fixtureValue('centralFrontend')?.administrationAccess||fixtureValue('centralFrontend')?.administrationDevices||fixtureValue('centralFrontend')?.administrationCleanup||fixtureValue('centralFrontend')?.administrationRetention||fixtureValue('centralFrontend')?.administrationBranding||fixtureValue('centralFrontend')?.administrationRules||fixtureValue('centralFrontend')?.administrationChannelEdit||fixtureValue('centralFrontend')?.ownerStartup)?90000:40000);
});

// Test-owned authenticator: consumes only the secret displayed by legitimate enrollment.
async function authenticatorCode(secret:string):Promise<string>{
  let bits='';for(const c of secret)bits+='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0');
  const bytes=Uint8Array.from(bits.match(/.{8}/g)!,b=>parseInt(b,2));
  const key=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const counter=new ArrayBuffer(8);new DataView(counter).setBigUint64(0,BigInt(Math.floor(Date.now()/30000)));
  const digest=new Uint8Array(await crypto.subtle.sign('HMAC',key,counter));const offset=digest[digest.length-1]&15;
  return String((new DataView(digest.buffer).getUint32(offset)&0x7fffffff)%1000000).padStart(6,'0');
}

