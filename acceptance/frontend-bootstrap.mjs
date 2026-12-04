import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {connectCentralHost,newRequestId,centralInviteUri} from '@pulchra/standard-library';
import {centralServer} from './central-server-fixture.mjs';
const exec=promisify(execFile);
async function port(){const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const value=server.address().port;await new Promise(r=>server.close(r));return value;}
test('FE-P02 normal rendered app through Angular test wrapper',{timeout:480000},async t=>{
 const dir=await testDirectory(t,'fe-rendered-bootstrap-');
 const {artifacts:{host,server}}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/ownership-authorization/artifacts.json','utf8'));
 const sdkPackage=JSON.parse(await readFile('package.json','utf8'));
 const installedSdk=JSON.parse(await readFile('node_modules/@pulchra/standard-library/package.json','utf8'));
 const sdkArchive=sdkPackage.dependencies['@pulchra/standard-library'].replace(/^file:/,'');
 const report={status:'FAIL',sdkVersion:installedSdk.version,sdkSha256:createHash('sha256').update(await readFile(sdkArchive)).digest('hex'),hostSha256:host.sha256,limits:'Normal AppShell/router/production providers in a real browser; fresh-account startup only, not FE-P04 delivery.'};
 let child,client,recipientChild,recipientClient,recipientConfig,recipientToken,recipientPassword;
 const deviceRevokeRetry=process.env.PULCHRA_FE_DEVICE_REVOKE_RETRY==='1';
 const deviceRevoke=process.env.PULCHRA_FE_DEVICE_REVOKE==='1'||deviceRevokeRetry;
 const deviceHistory=process.env.PULCHRA_FE_DEVICE_HISTORY==='1';
 const deviceFull=process.env.PULCHRA_FE_DEVICE_FULL==='1'||deviceRevoke||deviceHistory;
 let pairedDevice;
 const deviceDestination=process.env.PULCHRA_FE_DEVICE_DESTINATION==='1';
 let pairingInvitation;
 const selectionOnly=process.env.PULCHRA_FE_SELECTION==='1';
 const summaryGap=process.env.PULCHRA_FE_SUMMARY_GAP==='1';
 const reviewer=process.env.PULCHRA_FE_REVIEWER==='1';
 const invitationApprove=process.env.PULCHRA_FE_INVITATION_APPROVE==='1'||reviewer;
 const invitationReject=process.env.PULCHRA_FE_INVITATION_REJECT==='1';
 const invitationWithdraw=process.env.PULCHRA_FE_INVITATION_WITHDRAW==='1';
 const invitationSubmit=process.env.PULCHRA_FE_INVITATION_SUBMIT==='1'||invitationWithdraw||invitationReject||invitationApprove;
 const invitation=process.env.PULCHRA_FE_INVITATION==='1'||invitationSubmit;
 const memberLeave=process.env.PULCHRA_FE_MEMBER_LEAVE==='1';
 const memberOwnership=process.env.PULCHRA_FE_MEMBER_OWNERSHIP==='1'||memberLeave;
 const memberModeration=process.env.PULCHRA_FE_MEMBER_MODERATION==='1';
 const memberResilience=process.env.PULCHRA_FE_MEMBER_RESILIENCE==='1';
 const memberAssignment=process.env.PULCHRA_FE_MEMBER_ASSIGNMENT==='1'||memberResilience||memberModeration||memberOwnership;
 const memberSearch=process.env.PULCHRA_FE_MEMBER_SEARCH==='1';
 const administrationMembers=process.env.PULCHRA_FE_MEMBERS==='1'||memberSearch||memberAssignment;
 const roleResilience=process.env.PULCHRA_FE_ROLE_RESILIENCE==='1';
 const roleIcon=process.env.PULCHRA_FE_ROLE_ICON==='1';
 const roleReorder=process.env.PULCHRA_FE_ROLE_REORDER==='1';
 const administrationRoles=process.env.PULCHRA_FE_ADMINISTRATION_ROLES==='1'||roleReorder||roleIcon||roleResilience;
 const administrationChannelCalling=process.env.PULCHRA_FE_CHANNEL_CALLING==='1';
 const administrationChannelSlowmode=process.env.PULCHRA_FE_CHANNEL_SLOWMODE==='1';
 const administrationChannelDelete=process.env.PULCHRA_FE_CHANNEL_DELETE==='1';
 const iconAnimation=process.env.PULCHRA_FE_ICON_ANIMATION==='1';
 const administrationChannelPresentation=process.env.PULCHRA_FE_CHANNEL_PRESENTATION==='1'||iconAnimation;
 const administrationChannelEdit=process.env.PULCHRA_FE_CHANNEL_EDIT==='1'||administrationChannelDelete||administrationChannelPresentation||administrationChannelSlowmode||administrationChannelCalling;
 const brandingAssetRetry=process.env.PULCHRA_FE_BRANDING_ASSET_RETRY==='1';
 const brandingRetry=process.env.PULCHRA_FE_BRANDING_RETRY==='1';
 const brandingImage=process.env.PULCHRA_FE_BRANDING_IMAGE==='1'||brandingRetry||brandingAssetRetry;
 const administrationBranding=process.env.PULCHRA_FE_BRANDING==='1'||brandingImage;
 const administrationOffences=process.env.PULCHRA_FE_OFFENCES==='1';
 const administrationRules=process.env.PULCHRA_FE_RULES==='1';
 const administrationRetention=process.env.PULCHRA_FE_RETENTION==='1';
 const administrationCleanup=process.env.PULCHRA_FE_CLEANUP==='1';
 const devicePairing=process.env.PULCHRA_FE_DEVICE_PAIRING==='1'||deviceFull;
 const administrationDevices=process.env.PULCHRA_FE_DEVICES==='1'||devicePairing;
 const accessResilience=process.env.PULCHRA_FE_ACCESS_RESILIENCE==='1';
 const administrationAccess=process.env.PULCHRA_FE_CHANNEL_ACCESS==='1'||accessResilience;
 const managementUnlock=process.env.PULCHRA_FE_MANAGEMENT_UNLOCK==='1';
 const administration=managementUnlock||administrationOffences||process.env.PULCHRA_FE_ADMINISTRATION==='1'||administrationRoles||administrationMembers||administrationAccess||administrationDevices||administrationCleanup||administrationRetention||administrationRules||administrationChannelEdit||administrationBranding;
 const startupProbe=process.env.PULCHRA_FE_STARTUP_PROBE==='1';
 const slowmodeRecipient=process.env.PULCHRA_FE_SLOWMODE_RECIPIENT==='1'||startupProbe;
 const partialAttachment=process.env.PULCHRA_FE_PARTIAL_ATTACHMENT==='1';
 const corruptAttachmentRequested=process.env.PULCHRA_FE_CORRUPT_ATTACHMENT==='1'||partialAttachment;let corruptAttachment=corruptAttachmentRequested;
 const readState=process.env.PULCHRA_FE_READ_STATE==='1'||process.env.PULCHRA_FE_READ_ALL==='1'||corruptAttachmentRequested;
 const offline=process.env.PULCHRA_FE_OFFLINE==='1'||slowmodeRecipient||readState;
 const uncertainSend=process.env.PULCHRA_FE_RETRY==='1';
 const cancellation=process.env.PULCHRA_FE_CANCEL==='1';
 const anonymousCreation=process.env.PULCHRA_FE_ANONYMOUS==='1';
 const groupLifecycle=process.env.PULCHRA_FE_GROUP_LIFECYCLE==='1';
 const groupPlacement=process.env.PULCHRA_FE_GROUP_PLACEMENT==='1';
 const channelGroups=process.env.PULCHRA_FE_CHANNEL_GROUPS==='1'||groupPlacement||groupLifecycle;
 const creationSettings=process.env.PULCHRA_FE_CREATION_SETTINGS==='1';
 const scopeSwitch=process.env.PULCHRA_FE_SCOPE_SWITCH==='1';
 const historyPages=process.env.PULCHRA_FE_HISTORY_PAGES==='1';
 const attachmentFinishRetry=process.env.PULCHRA_FE_ATTACHMENT_FINISH_RETRY==='1';
 const attachmentLarge=process.env.PULCHRA_FE_ATTACHMENT_LARGE==='1'||attachmentFinishRetry;
 const attachmentMov=process.env.PULCHRA_FE_ATTACHMENT_MOV==='1';
 const attachmentVideo=process.env.PULCHRA_FE_ATTACHMENT_VIDEO==='1'||attachmentMov;
 const attachmentImage=process.env.PULCHRA_FE_ATTACHMENT_IMAGE==='1'||process.env.PULCHRA_FE_LARGE_IMAGE==='1';
 const attachmentBounds=process.env.PULCHRA_FE_ATTACHMENT_BOUNDS==='1';
 const attachmentLock=process.env.PULCHRA_FE_ATTACHMENT_LOCK==='1';
 const attachmentSwitch=process.env.PULCHRA_FE_ATTACHMENT_SWITCH==='1';
 const attachmentCancel=process.env.PULCHRA_FE_ATTACHMENT_CANCEL==='1';
 const attachmentCleanup=process.env.PULCHRA_FE_ATTACHMENT_CLEANUP==='1';
 const linkPreview=process.env.PULCHRA_FE_LINK_PREVIEW==='1';
 const voiceMemo=process.env.PULCHRA_FE_VOICE_MEMO==='1';
 const attachmentOnly=process.env.PULCHRA_FE_ATTACHMENT_ONLY==='1';
 const messageAttachments=attachmentOnly||process.env.PULCHRA_FE_MESSAGE_ATTACHMENTS==='1'||attachmentCleanup||attachmentLock||attachmentSwitch||attachmentCancel||attachmentBounds||attachmentImage||attachmentVideo||attachmentLarge;
 const messageReactions=process.env.PULCHRA_FE_MESSAGE_REACTIONS==='1';
 const messageReply=process.env.PULCHRA_FE_MESSAGE_REPLY==='1';
 const messageActions=process.env.PULCHRA_FE_MESSAGE_ACTIONS==='1';
 const conversation=linkPreview||voiceMemo||scopeSwitch||messageAttachments||messageReactions||messageReply||messageActions||historyPages||process.env.PULCHRA_FE_CONVERSATION==='1'||offline||administration||creationSettings||anonymousCreation||channelGroups;
 const postsOnly=process.env.PULCHRA_FE_POSTS==='1';
 const messagesRich=process.env.PULCHRA_FE_MESSAGES_RICH==='1';
 const messagesRoute=process.env.PULCHRA_FE_MESSAGES_ROUTE==='1'||messagesRich;
 const forwardOnly=messagesRoute||process.env.PULCHRA_FE_FORWARD==='1';
 const profileGallery=process.env.PULCHRA_FE_PROFILE_GALLERY==='1';
 const profileAppearance=process.env.PULCHRA_FE_PROFILE_APPEARANCE==='1';
 const profileControls=process.env.PULCHRA_FE_PROFILE_CONTROLS==='1';
 const profileVisitor=process.env.PULCHRA_FE_PROFILE_VISITOR==='1';
 const social=profileGallery||profileAppearance||profileVisitor||postsOnly||forwardOnly||profileControls||process.env.PULCHRA_FE_SOCIAL==='1';
 const callRoster=process.env.PULCHRA_FE_CALL_ROSTER==='1';
 const pin=callRoster||process.env.PULCHRA_FE_PIN==='1';
 const mfa=process.env.PULCHRA_FE_MFA==='1';
 const accountFlow=process.env.PULCHRA_FE_ACCOUNT_FLOW==='1'||mfa;
 const contributions=process.env.PULCHRA_FE_CONTRIBUTIONS==='1';
 const multipleAccounts=process.env.PULCHRA_FE_MULTIPLE_ACCOUNTS==='1';
 const idleCatalog=process.env.PULCHRA_FE_IDLE_CATALOG==='1';
 const ownerStartup=idleCatalog||callRoster||process.env.PULCHRA_FE_OWNER_STARTUP==='1';
 const callSignalCheck=process.env.PULCHRA_FE_CALL_SIGNAL_CHECK==='1';
 const hub=callSignalCheck||multipleAccounts||ownerStartup||contributions||social||deviceDestination||process.env.PULCHRA_FE_HUB==='1'||accountFlow||pin||conversation||invitation;
 const enroll=process.env.PULCHRA_FE_ENROLL==='1'||hub,sessionOnly=process.env.PULCHRA_FE_SESSION==='1',connectionOnly=process.env.PULCHRA_FE_CONNECTION==='1'||summaryGap||selectionOnly,password='Browser-Account!9-'+randomBytes(16).toString('hex');
 const reportName=linkPreview?'fe-link-preview':voiceMemo?'fe-voice-memo':attachmentOnly?(attachmentImage?'fe-attachment-only-image':'fe-attachment-only-file'):idleCatalog?'fe-idle-catalog':managementUnlock?'fe-management-unlock':callRoster?'fe-call-sidebar':callSignalCheck?'fe-call-media-signals':multipleAccounts?'local-accounts':ownerStartup?'fe-owner-startup':contributions?'fe-profile-contributions':postsOnly?'fe-rendered-posts':messagesRoute?'fe-rendered-messages-route':forwardOnly?'fe-rendered-forward':readState?'fe-rendered-read-state':deviceRevoke?'fe-device-revoke':deviceFull?'fe-device-full':deviceDestination?'fe-device-destination':startupProbe?'fe-startup-api-probe':slowmodeRecipient?'fe-rendered-slowmode-recipient':reviewer?'fe-rendered-invitation-reviewer':invitationApprove?'fe-rendered-invitation-approve':invitationReject?'fe-rendered-invitation-reject':invitationWithdraw?'fe-rendered-invitation-withdraw':invitationSubmit?'fe-rendered-invitation-submit':invitation?'fe-rendered-invitation-preview':administrationRoles?'fe-rendered-roles':administrationMembers?'fe-rendered-members':administration?'fe-rendered-administration':offline?'fe-rendered-offline':conversation?'fe-rendered-conversation':pin?'fe-rendered-pin':mfa?'fe-rendered-mfa':accountFlow?'fe-rendered-account-flow':hub?'fe-rendered-hub':selectionOnly?'fe-browser-selection':summaryGap?'fe-community-summary-gap':connectionOnly?'fe-browser-connection':sessionOnly?'fe-browser-session':enroll?'fe-rendered-enrollment':'fe-rendered-bootstrap';
 const remote=connectionOnly||hub||sessionOnly?await centralServer(t,server,corruptAttachmentRequested?{fault:({direction,method,path,status,body})=>{
  if(corruptAttachment&&direction==='response'&&method==='GET'&&status===200&&/^\/v1\/blobs\/blob_[^/]+\/chunks\/\d+$/.test(path)){
   const changed=Buffer.from(body);assert.ok(changed.length>1);report.corruptedChunks=(report.corruptedChunks??0)+1;report.attachmentFault=partialAttachment?'truncated_chunk':'modified_ciphertext';if(partialAttachment)return changed.subarray(0,changed.length-1);changed[0]^=1;return changed;
  }
 }}:{enableMedia:ownerStartup && pin}):undefined;
 if(remote)report.serverSha256=server.sha256;
 onCleanup(t,async attempt=>{
  await attempt(async()=>{if(client&&child?.exitCode!==null)await startHost();if(client&&(await client.account.status()).kind==='ready'){if((await client.account.session()).phase!=='authenticated')await client.account.unlock({passphrase:password});await client.account.remove();}client?.disconnect();});
  await attempt(async()=>{if(child&&child.exitCode===null)await exec('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000});});
  await attempt(async()=>{if(recipientClient){if(recipientChild?.exitCode!==null)recipientChild=await launchHost(recipientConfig,recipientToken);if((await recipientClient.account.status()).kind==='ready'){if((await recipientClient.account.session()).phase!=='authenticated')await recipientClient.account.unlock({passphrase:recipientPassword});await recipientClient.account.remove();}recipientClient.disconnect();}});
  await attempt(()=>stopHost(recipientChild));
  await attempt(()=>writeFile('test-results/'+reportName+'.json',JSON.stringify({...report,cleanup:'SDK account removal if created, owned host/test runner/browser and disposable storage'},null,2)+'\n'));
 });
 assert.equal(createHash('sha256').update(await readFile(host.path)).digest('hex'),host.sha256);
 const hostPort=await port(),browserPort=await port(),token=randomBytes(32).toString('hex');
 const hostOrigin='http://127.0.0.1:'+hostPort,config=path.join(dir,'host.json');
 await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+hostPort,data_dir:path.join(dir,'vault'),local_token_stdin:true,...((roleIcon||administrationChannelPresentation||creationSettings||brandingImage||attachmentImage||attachmentVideo||linkPreview||postsOnly||messagesRich||profileAppearance||profileGallery)?{media_tools_dir:path.resolve('../pulchra-host-v2/media-tools')}:{}),browser_origins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],...(remote?{allow_loopback_server_http:true,default_server_url:remote.origin}:{})}));
 async function stopHost(proc){
  if(proc&&proc.exitCode===null){await exec('taskkill.exe',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,timeout:10000});if(proc.exitCode===null)await once(proc,'exit');}
 }
 async function launchHost(file,credential){
  const proc=spawn(host.path,['--config',file],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:proc.stdout});
  const ready=new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Host startup timeout')),15000);
   proc.once('error',e=>{clearTimeout(timer);reject(e);});
   proc.once('exit',()=>{clearTimeout(timer);reject(Error('Host exited before startup'));});
   lines.on('line',line=>{if(line.startsWith('listening ')){clearTimeout(timer);resolve();}});
  });
  proc.stdin.end(credential);await ready;return proc;
 }
 async function startHost(){child=await launchHost(config,token);}
 await startHost();
 client=connectCentralHost({endpoint:hostOrigin,token});
 if(callSignalCheck){
  report.limits='Real SDK publication, authorized read and live observation of encrypted call media status on a disposable host and server.';
  await client.account.create({username:'call_observer',passphrase:'Example-Test-Password43!'});await client.server.enroll();
  const community=await client.community.create({requestId:newRequestId(),name:'Call status',description:'',visibility:'private'});
  const {scopeId}=await client.channel.create({requestId:newRequestId(),parentScopeId:community.scopeId,parentRevision:1,name:'general',private:false});
  const observerPort=await port();
  recipientToken=randomBytes(32).toString('hex');recipientPassword='Observer!9-'+randomBytes(16).toString('hex');
  recipientConfig=path.join(dir,'observer.json');
  await writeFile(recipientConfig,JSON.stringify({bind:'127.0.0.1:'+observerPort,data_dir:path.join(dir,'observer-vault'),local_token_stdin:true,browser_origins:[],allow_loopback_server_http:true,default_server_url:remote.origin}));
  recipientChild=await launchHost(recipientConfig,recipientToken);
  recipientClient=connectCentralHost({endpoint:'http://127.0.0.1:'+observerPort,token:recipientToken});
  await recipientClient.account.create({username:'call_viewer',passphrase:recipientPassword});
  const viewer=await recipientClient.server.enroll(),sender=await client.server.session();
  const list={scopeId,kind:'call',after:''};
  await assert.rejects(recipientClient.signals.list(list),error=>error.status===403);
  await client.identity.publish({username:'call_observer',displayName:'Caller',listed:true});
  await recipientClient.identity.publish({username:'call_viewer',displayName:'Viewer',listed:true});
  await client.identity.get(viewer.identityId);await recipientClient.identity.get(sender.identityId);
  for(const scope of [community.scopeId,scopeId]){
   const request={requestId:newRequestId(),scopeId:scope,senderIdentity:sender.identityId,senderDevice:sender.deviceId};
   const offer=await recipientClient.prekey.publish(request);
   const grant={requestId:newRequestId(),scopeId:scope,recipientIdentity:viewer.identityId,recipientDevice:viewer.deviceId,prekeyId:offer.prekeyId};
   const join={scopeId:scope,prekeyRequestId:request.requestId};
   if(scope===community.scopeId){await client.community.admit(grant);await recipientClient.community.join(join);}
   else {await client.channel.grant(grant);await recipientClient.channel.join(join);}
  }
  const controller=new AbortController();
  const watch=recipientClient.signals.watch(list,{signal:controller.signal});
  await watch.next();
  try {
   for(const flags of [[true,false,false],[false,true,false],[false,true,true]]){
    const [microphoneEnabled,cameraEnabled,screenSharing]=flags,callMedia={microphoneEnabled,cameraEnabled,screenSharing};
    await client.signals.publish({scopeId,kind:'call',active:true,callMedia});
    const snapshot=await recipientClient.signals.list(list);
    assert.deepEqual(snapshot.items[0]?.callMedia,callMedia);
    const deadline=setTimeout(()=>controller.abort(),5000);
    try{
     let update;
     do {update=await watch.next();} while(!update.done && JSON.stringify(update.value.items[0]?.callMedia)!==JSON.stringify(snapshot.items[0].callMedia));
     assert.equal(update.done,false);
    }finally{clearTimeout(deadline);}
   }
  } finally {controller.abort();await watch.return();}
  report.status='PASS';return;
 }
 let socialIdentity,socialConnection;
 if(social){
  const socialPort=await port();recipientToken=randomBytes(32).toString('hex');recipientPassword='Social!9-'+randomBytes(16).toString('hex');recipientConfig=path.join(dir,'social-peer.json');
  await writeFile(recipientConfig,JSON.stringify({bind:'127.0.0.1:'+socialPort,data_dir:path.join(dir,'social-vault'),media_tools_dir:path.resolve('../pulchra-host-v2/media-tools'),local_token_stdin:true,browser_origins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],allow_loopback_server_http:true,default_server_url:remote.origin}));
  socialConnection={endpoint:'http://127.0.0.1:'+socialPort,token:recipientToken};recipientChild=await launchHost(recipientConfig,recipientToken);recipientClient=connectCentralHost(socialConnection);
  await recipientClient.account.create({username:'social_target',passphrase:recipientPassword});socialIdentity=(await recipientClient.server.enroll()).identityId;
  await recipientClient.identity.publish({username:'social_target',displayName:'Social target',listed:true});
 }
 let inviteUri,issuerOrigin;
 if(invitation){
  const issuerPort=await port();issuerOrigin='http://127.0.0.1:'+issuerPort;recipientToken=randomBytes(32).toString('hex');recipientPassword='Issuer!9-'+randomBytes(16).toString('hex');recipientConfig=path.join(dir,'issuer.json');
  await writeFile(recipientConfig,JSON.stringify({bind:'127.0.0.1:'+issuerPort,data_dir:path.join(dir,'issuer-vault'),local_token_stdin:true,browser_origins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],allow_loopback_server_http:true,default_server_url:remote.origin}));
  recipientChild=await launchHost(recipientConfig,recipientToken);recipientClient=connectCentralHost({endpoint:'http://127.0.0.1:'+issuerPort,token:recipientToken});
  await recipientClient.account.create({username:'invite_issuer',passphrase:recipientPassword});await recipientClient.server.enroll();
  const {scopeId}=await recipientClient.community.create({requestId:newRequestId(),name:'Private rendered invitation',description:'Encrypted preview before admission',visibility:'private'});
  await recipientClient.invite.change({requestId:newRequestId(),scopeId,revision:1,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
  const issued=await recipientClient.invite.change({requestId:newRequestId(),scopeId,revision:2,change:{kind:'create',duration:null,maxUses:null,automatic:false}});
  inviteUri=centralInviteUri(issued.invite);report.scopeId=scopeId;
 }
 if(deviceDestination){
  recipientPassword='Device-owner!9-'+randomBytes(16).toString('hex');recipientToken=randomBytes(32).toString('hex');const ownerPort=await port();recipientConfig=path.join(dir,'pairing-owner.json');
  await writeFile(recipientConfig,JSON.stringify({bind:'127.0.0.1:'+ownerPort,data_dir:path.join(dir,'pairing-owner-vault'),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  recipientChild=await launchHost(recipientConfig,recipientToken);recipientClient=connectCentralHost({endpoint:'http://127.0.0.1:'+ownerPort,token:recipientToken});
  await recipientClient.account.create({username:'pairing_owner',passphrase:recipientPassword});await recipientClient.server.enroll();
  pairingInvitation=(await recipientClient.device.start({requestId:newRequestId(),label:'Rendered destination'})).invitation;
 }
 if(deviceFull){
  recipientPassword='Device-destination!9-'+randomBytes(16).toString('hex');recipientToken=randomBytes(32).toString('hex');const destinationPort=await port();recipientConfig=path.join(dir,'pairing-destination.json');
  await writeFile(recipientConfig,JSON.stringify({bind:'127.0.0.1:'+destinationPort,data_dir:path.join(dir,'pairing-destination-vault'),local_token_stdin:true,browser_origins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],allow_loopback_server_http:true,default_server_url:remote.origin}));
  recipientChild=await launchHost(recipientConfig,recipientToken);recipientClient=connectCentralHost({endpoint:'http://127.0.0.1:'+destinationPort,token:recipientToken});
  pairedDevice={hostOrigin:'http://127.0.0.1:'+destinationPort,token:recipientToken,password:recipientPassword,hub:true,deviceHistory,deviceRevoke,deviceRevokeRetry};
 }
 const fixture=path.join(dir,'browser.json');await writeFile(fixture,JSON.stringify({hostOrigin,token,browserPort,multipleAccounts,ownerStartup,idleCatalog,managementUnlock,callRoster,contributions,socialIdentity,socialConnection,profileGallery,profileAppearance,profileVisitor,profileControls,forwardOnly,messagesRoute,messagesRich,richDirect:process.env.PULCHRA_FE_RICH_DIRECT==='1',postsOnly,postPublished:process.env.PULCHRA_FE_POST_PUBLISHED==='1',...(process.env.PULCHRA_FE_POST_VIDEO==='1'?{postVideoSource:(await readFile('acceptance/fixtures/central-attachment.mp4')).toString('base64')}:{}),draftOnly:process.env.PULCHRA_FE_POST_DRAFT==='1',membershipOnly:process.env.PULCHRA_FE_MESSAGES_MEMBERSHIP==='1'||messagesRich,removeMember:process.env.PULCHRA_FE_MESSAGES_REMOVE==='1'||process.env.PULCHRA_FE_MESSAGES_TRANSFER==='1',transferMember:process.env.PULCHRA_FE_MESSAGES_TRANSFER==='1',pairingInvitation,pairedDevice,...(iconAnimation?{iconSource:(await readFile('acceptance/fixtures/transparent-opening.png')).toString('base64')}:{}),...(enroll||sessionOnly||connectionOnly?{password}:{}),sessionOnly,connectionOnly,summaryGap,selectionOnly,hub,accountFlow,mfa,pin,conversation,historyPages,scopeSwitch,messageActions,messageReply,messageReactions,messageAttachments,linkPreview,voiceMemo,attachmentOnly,attachmentImage,...(process.env.PULCHRA_FE_LARGE_IMAGE==='1'?{imageSource:(await readFile('acceptance/fixtures/large-attachment.png')).toString('base64')}:{}),...(attachmentVideo?{videoSource:(await readFile(attachmentMov?'acceptance/fixtures/central-attachment.mov':'acceptance/fixtures/central-attachment.mp4')).toString('base64'),videoFormat:attachmentMov?'mov':'mp4'}:{}),attachmentLarge,attachmentFinishRetry,attachmentBounds,attachmentCancel,attachmentSwitch,attachmentLock,attachmentCleanup,attachmentCleanupRetry:process.env.PULCHRA_FE_ATTACHMENT_CLEANUP_RETRY==='1',creationSettings,channelGroups,groupPlacement,groupLifecycle,anonymousCreation,cancellation:cancellation&&!offline,offlineSetup:offline||administration,administration,administrationAccess,accessResilience,administrationDevices,devicePairing,deviceHistory,deviceRevoke,deviceRevokeRetry,administrationCleanup,administrationRetention,administrationBranding,brandingImage,brandingRetry,brandingAssetRetry,administrationRules,administrationOffences,administrationChannelEdit,administrationChannelDelete,administrationChannelPresentation,administrationChannelSlowmode,administrationChannelCalling,administrationRoles,administrationMembers,memberSearch,roleReorder,roleIcon,roleResilience,inviteUri,invitationSubmit,invitationWithdraw,invitationApprove}));
 if(enroll)report.limits='Rendered account enrollment through normal UI; not FE-P04 delivery or physical OS-lock proof.';
 if(messagesRoute)report.limits=process.env.PULCHRA_FE_MESSAGES_REMOVE==='1'?'Scenario: retained group Users/Kick confirmation, removed actor denial, remaining owner send; no full membership lifecycle or restart claim.':process.env.PULCHRA_FE_MESSAGES_TRANSFER==='1'?'Scenario: retained group ownership confirmation with password/MFA, wrong-password denial, exact retry after lost response, former owner membership, new owner send and logout/sign-in.':'Scenario: retained Messages invitation, Accept, live text and Leave with remaining owner send; extra own-send/Ignore only when membership subset is disabled.';
 if(profileAppearance||profileGallery){report.scenario={profileAppearance,profileGallery};report.limits='Retained appearance editor and/or foreign gallery/viewer/reactions/share/embed/feed-service scenario as selected. New-reader keys serviced through normal owner/recipient post reads; no owner-offline first-access or rendered feed-screen claim.';}
 if(postsOnly)report.limits='Scenario: retained own profile-post view and protected draft bootstrap against actual installed SDK/host/server; editor/publication acceptance remains separate.';
 if(sessionOnly)report.limits='Production SessionService and installed SDK in real browser against actual host; no rendered unlock, hub, FE-P04 or physical OS-event claim.';
 if(connectionOnly)report.limits='Production frontend connection service and installed SDK in Chromium against real host/server/disposable PostgreSQL/blob storage; not rendered hub or FE-P04.';
 if(summaryGap)report.limits='Producer contract gap reproduction: real enrolled SDK create/get/list lacks retained community-card counts/branding fields. PASS means gap confirmed, not working frontend catalog.';
 if(invitationWithdraw)report.limits='Rendered submitted-request withdrawal and absence after actual host/server restart; reviewer/provisioning integration remains pending.';
 else if(invitationSubmit)report.limits='Rendered invitation submission and pending card across actual host/server restart; withdrawal and provisioning remain pending.';
 else if(invitation)report.limits='Rendered private invitation preview and pre-submission Cancel only; submitted-request persistence, withdrawal and provisioning remain pending.';
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 let stage='';
 try {
  if(slowmodeRecipient||readState){
   await client.account.create({username:'frontend_browser',passphrase:password});await client.server.enroll();
   const community=await client.community.create({requestId:newRequestId(),name:'Rendered conversation',description:'Real recipient slowmode acceptance',visibility:'private'});
   await client.channel.create({requestId:newRequestId(),parentScopeId:community.scopeId,parentRevision:1,name:'general',private:true});
  }else{
  const result=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts',...(administrationOffences?['--include=src/core/services/community-moderation-client.spec.ts']:[]),'--runner-config=acceptance/frontend-browser.config.mjs'],
    {cwd:process.cwd(),windowsHide:true,timeout:managementUnlock?260000:(profileGallery||profileAppearance||postsOnly&&profileControls||messagesRoute||historyPages||attachmentLarge||process.env.PULCHRA_FE_LARGE_IMAGE==='1')?210000:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
  await writeFile('test-results/'+reportName+'.log',result.stdout+result.stderr);
  if(multipleAccounts){
   await stopHost(child);await startHost();
   await assert.rejects(client.account.authenticate({username:'second_local',passphrase:password,mfa_code:null}));
   await client.account.authenticate({username:'second_local',passphrase:password+'B',mfa_code:null});
   assert.equal((await client.account.info()).username,'second_local');
   await client.account.remove();
   await client.account.authenticate({username:'frontend_browser',passphrase:password,mfa_code:null});
   assert.equal((await client.account.info()).username,'frontend_browser');
   report.status='PASS';report.limits='Rendered second-account creation and sign-in, isolated accounts after host restart and removal';return;
  }
  if(managementUnlock){
   await stopHost(child);await startHost();
   await client.account.authenticate({username:'frontend_browser',passphrase:password,mfa_code:null});
   assert.equal((await client.server.session()).authenticated,true);
   const {scopeId}=await client.community.selection();
   assert.ok((await client.channel.list({parentScopeId:scopeId})).channels.some(channel=>channel.name==='general'));
   report.status='PASS';report.limits='33 management-screen focus locks; channels, own profile, settings and notifications render after unlock; same account signs in and lists its channel after host restart.';return;
  }
  if(ownerStartup){
   report.status='PASS';
   if(callRoster)report.limits='Rendered channel sidebar, local microphone/camera/screen-share changes, encrypted status observation and leave. Browser uses test capture devices.';
   return;
  }
  if(contributions){report.status='PASS';report.limits='Rendered own-profile total and community breakdown after an accepted message';return;}
  if(messagesRoute&&process.env.PULCHRA_FE_MESSAGES_TRANSFER==='1'){
   const managed=(await recipientClient.conversation.list({})).items.find(row=>row.name==='Managed central group');
   assert.ok(managed,'New owner must retain the transferred conversation');
   const before=await recipientClient.conversation.state(managed.scopeId);
   assert.equal(before.members.find(row=>row.role==='owner').identityId,socialIdentity);
   await stopHost(recipientChild);await remote.restart();recipientChild=await launchHost(recipientConfig,recipientToken);
   await assert.rejects(recipientClient.conversation.state(managed.scopeId),error=>error.status===403);
   await recipientClient.account.unlock({passphrase:recipientPassword});
   await recipientClient.message.sync(managed.scopeId);
   const restored=await recipientClient.conversation.state(managed.scopeId);
   assert.deepEqual(restored.members,before.members);assert.equal(restored.revision,before.revision);
   assert.equal((await recipientClient.message.send({requestId:newRequestId(),scopeId:managed.scopeId,text:'New owner after restart',attachments:[]})).status,'accepted');
   report.ownershipRestart='PASS: new owner host and server restarted; locked denial, unchanged ownership/membership/revision and new owner send';
  }
  if(postsOnly&&process.env.PULCHRA_FE_POST_DRAFT==='1'){
   const before=(await client.preferences.postDraft()).draft;
   assert.equal(before.description,'Saved private post draft');
   await stopHost(child);await startHost();
   await assert.rejects(client.preferences.postDraft(),error=>error.status===403);
   await client.account.unlock({passphrase:password});
   assert.deepEqual((await client.preferences.postDraft()).draft,before);
   await client.preferences.setPostDraft({draft:null});assert.equal((await client.preferences.postDraft()).draft,null);
   report.status='PASS';report.limits='Production frontend PostDraftService text/flags save/read through installed SDK; real host restart, locked denial, protected persistence, invalid-size rejection and clear. Retained full post view/editor and media draft upload remain pending.';return;
  }

  }
  if(messageReactions){
   const community=(await client.community.list()).communities[0];const channel=(await client.channel.list({parentScopeId:community.scopeId})).channels[0];
   const message=(await client.message.read(channel.scopeId)).messages[0];assert.ok(message);
   stage='-reaction-restart';await stopHost(child);await remote.restart();await startHost();
   await writeFile(fixture,JSON.stringify({hostOrigin,token,browserPort,password,hub:true,restored:true,openSelected:true,conversationRead:message.text,reactionRestored:true}));
   const restarted=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
   await writeFile('test-results/'+reportName+'-reaction-restart.log',restarted.stdout+restarted.stderr);
   report.limits='Rendered named reaction add/remove with lost accepted acknowledgement/exact retry/re-add, and selected count1 after actual host/server restart; remaining reaction scope/cancellation and FE-P06 work tracked separately.';
  }
  if(deviceRevoke){
   const list=await client.device.list(),revoked=list.devices.filter(row=>!row.active);assert.equal(revoked.length,1);assert.equal(revoked[0].label,'Verified second device');
   await assert.rejects(recipientClient.server.session(),error=>error.status===403);
   await stopHost(recipientChild);await remote.restart();recipientChild=await launchHost(recipientConfig,recipientToken);await recipientClient.account.unlock({passphrase:recipientPassword});
   await assert.rejects(recipientClient.server.session(),error=>error.status===403);
   report.status='PASS';report.limits='Rendered central pairing and confirmed owner revocation; real destination server access denied before and after server/host restart. Other device edge cases remain separate.';return;
  }
  if(administrationDevices&&!deviceFull&&!devicePairing){
   assert.equal((await client.device.list()).devices.filter(row=>row.active).length,1);
   await assert.rejects(client.device.start({requestId:newRequestId(),label:'Not supported'}));
   const approval=await fetch(remote.origin+'/v1/devices',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   assert.equal(approval.status,405);
   const mailbox=await fetch(remote.origin+'/v1/device-enrollments',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   assert.equal(mailbox.status,404);
   const capabilities=await (await fetch(remote.origin+'/v1/capabilities')).json();
   assert.equal(capabilities.operations.includes('device.authorize'),false);
   assert.equal(capabilities.operations.includes('device-enrollments.exchange'),false);
   report.singleDevice='PASS: real registration/device list; pairing UI absent; installed SDK enrollment rejected; server approval/mailbox routes unavailable';
  }
  if(deviceFull){
   const owner=await client.server.session(),destination=await recipientClient.server.session();assert.equal(owner.identityId,destination.identityId);assert.notEqual(owner.deviceId,destination.deviceId);
   assert.equal((await client.device.list()).devices.find(row=>row.deviceId===destination.deviceId)?.label,'Verified second device');
   if(deviceHistory){
    const known=(await client.community.list()).communities;
    assert.ok(known.length>0,'Owner UI must create a real community before device pairing');
    const discovered=(await recipientClient.community.list()).communities;
    report.deviceHistory={ownerCommunityCount:known.length,destinationCommunityCount:discovered.length};
    assert.ok(discovered.some(row=>row.scopeId===known[0].scopeId),'Approved destination must discover its existing community as pending keys rather than an empty account');
   }
   report.status='PASS';report.limits='Actual owner/destination renderers create the invitation, new device account and central contributions, then require explicit owner approval before destination opens its hub. Restart/revocation/cancellation remain separate.';return;
  }
  if(deviceDestination){
   assert.equal((await recipientClient.device.list()).devices.length,1);
   assert.equal((await recipientClient.device.refresh({enrollmentId:pairingInvitation.enrollmentId})).phase,2);
   report.status='PASS';report.limits='Rendered new-device form creates the root-bound local account, joins through the central server and stays pending. Legitimate SDK owner setup only; full two-renderer approval remains pending.';return;
  }
  if(anonymousCreation){report.anonymous='PASS: retained anonymous channel creation, composer lost-ack exact retry without duplication, warning, reply and own edit/delete';report.limits='Anonymous creation/send/reply/edit/delete only; edit/delete uncertain retries, restart-rendered and recipient-rendered flows remain separate.';}
  if(groupLifecycle){report.serverSha256=server.sha256;report.limits='Rendered group lifecycle only; broader administration and later FE packages remain pending.';report.groupLifecycle='PASS: retained keep-children and delete-children buttons, real lost acknowledgements/exact retries, surviving board navigation and messaging';}
  if(groupPlacement)report.groupPlacement='PASS: retained grouped-board creation, navigation, two-board DOM drag/save, lost-ack exact retry and normal messaging';
  if(channelGroups&&!groupLifecycle){report.serverSha256=server.sha256;report.channelGroups='PASS: retained group creation/edit, DOM drag order, lost-ack exact retry, empty removal and stale edit rejection/reopen; normal messaging remains available';report.limits='Placement and nonempty deletion remain pending.';}
  if(creationSettings){
   report.serverSha256=server.sha256;
   report.channelCreation='PASS: retained icon/description/NSFW/calling-disabled form; accepted creation, asset and metadata reply loss each retries identical request, leaving one configured channel; warning admission and composer send/display succeed';
   report.limits='Static icon creation/retry and description/NSFW only; animated/still/removal/restart, category options remain separate requirements.';
  }
  if(administrationChannelPresentation){
   report.serverSha256=server.sha256;
   report.channelPresentation='PASS: retained icon picker/crop/upload displays decrypted 32px preview, saves encrypted icon/warning/color metadata, admits through custom NSFW warning, and preserves icon during description edit';
   report.limits='Icon settings and removal, custom warning/color workflow only; restart, calling, slowmode and full-screen analytics remain separate requirements.';
   if(iconAnimation)report.channelAnimation='PASS: distinct main APNG/still WebP references and decrypted content through production media service; main32px preview renders; removal clears both';
  }
  if(administrationChannelCalling){report.serverSha256=server.sha256;report.calling='PASS: retained calling toggle disables, unrelated edit preserves policy, reopen stays disabled, re-enable saves';report.channelUsage='PASS: four usage charts, central read, accepted message increment, storage panel removed and no integration banner';report.limits='Rendered channel settings and central API acceptance with disposable data.';}
  if(administrationChannelSlowmode){report.serverSha256=server.sha256;report.slowmode='PASS: retained slowmode toggle saves60, unrelated description edit preserves it, reopen remains enabled, disable saves0';report.limits='Owner settings workflow only; recipient rendered denial and full-screen analytics remain separate requirements.';}
  if(administrationChannelDelete){
   report.serverSha256=server.sha256;
   report.channelDeletion='PASS: retained rendered confirmation deletes selected channel through installed SDK and actual host/server';
   report.limits='Rendered single-channel deletion only; API denial, sibling preservation and restart evidence is recorded separately.';
  }
  if(administrationChannelEdit&&!administrationChannelDelete&&!administrationChannelPresentation&&!administrationChannelSlowmode&&!administrationChannelCalling){
   report.serverSha256=server.sha256;
   report.channelMetadata='PASS: rendered rename, lost accepted acknowledgement with identical retry, stale draft rejection and explicit discard to verified concurrent metadata';
   report.limits='Basic channel metadata workflow only; no full settings-screen analytics, extended settings, rendered restart or deletion claim.';
  }
  if(administrationRoles&&!roleReorder&&!roleResilience){
   stage='-restart';await stopHost(child);await remote.restart();await startHost();
   await writeFile(fixture,JSON.stringify({hostOrigin,token,browserPort,password,hub:true,restored:true,administrationRoles:true,roleResume:true,roleIcon}));
   const resumed=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
   await writeFile('test-results/'+reportName+'-restart.log',resumed.stdout+resumed.stderr);
   report.roles='PASS: rendered create/appearance/edit, actual host/server restart, rendered password login/reopen/appearance/delete';
   report.limits='Role CRUD and appearance persistence only; ordering, placement, icon rendering, member/access/lifecycle/device administration remain pending.';
  }
  if(memberAssignment){
   stage='-assignment';
   const recipientPort=await port();recipientToken=randomBytes(32).toString('hex');recipientPassword='Recipient!9-'+randomBytes(16).toString('hex');recipientConfig=path.join(dir,'recipient.json');
   await writeFile(recipientConfig,JSON.stringify({bind:'127.0.0.1:'+recipientPort,data_dir:path.join(dir,'recipient-vault'),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
   recipientChild=await launchHost(recipientConfig,recipientToken);recipientClient=connectCentralHost({endpoint:'http://127.0.0.1:'+recipientPort,token:recipientToken});
   await recipientClient.account.create({username:'frontend_recipient',passphrase:recipientPassword});
   const b=await recipientClient.server.enroll(),a=await client.server.session();
   await client.identity.publish({username:'frontend_browser',displayName:'Frontend sender',listed:true});
   await recipientClient.identity.publish({username:'frontend_recipient',displayName:'Frontend recipient',listed:true});
   await client.identity.get(b.identityId);await recipientClient.identity.get(a.identityId);
   const communities=(await client.community.list()).communities;assert.equal(communities.length,1);const scopeId=communities[0].scopeId;
   const request={requestId:newRequestId(),scopeId,senderIdentity:a.identityId,senderDevice:a.deviceId},offer=await recipientClient.prekey.publish(request);
   await client.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:b.identityId,recipientDevice:b.deviceId,prekeyId:offer.prekeyId});
   await recipientClient.community.join({scopeId,prekeyRequestId:request.requestId});await client.message.sync(scopeId);
   const roleId='role_'+'b'.repeat(51)+'a';
   await client.roles.change({requestId:newRequestId(),scopeId,revision:Number((await client.roles.list(scopeId)).revision),change:{kind:'put',roleId,roleRevision:0,position:1,permissions:0,name:'Assignment helpers'}});
   await client.account.lock();
   await writeFile(fixture,JSON.stringify({hostOrigin,token,browserPort,password,hub:true,restored:true,roleResume:true,administrationMembers:true,memberAssignment:{identityId:b.identityId,roleId},memberResilience,memberModeration,memberOwnership,memberLeave}));
   const assigned=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
   await writeFile('test-results/'+reportName+stage+'.log',assigned.stdout+assigned.stderr);
   if(memberOwnership){
    for(let i=0;i<8;i++){if(!(await recipientClient.message.sync(scopeId)).hasMore)break;assert.ok(i<7);}
    assert.equal((await recipientClient.community.ownership(scopeId)).owner,b.identityId);
    if(memberLeave){await assert.rejects(client.community.members({scopeId}),error=>error.status===403);assert.ok(!(await client.community.list()).communities.some(row=>row.scopeId===scopeId));report.memberDeparture='PASS: rendered Leave community confirmation removes catalog entry; independent SDK read verifies server denial';}
    report.limits='Rendered password verification, typed confirmation and signed ownership transfer to a legitimately admitted recipient. Producer MFA/binding/retry/restart proof recorded separately; rendered MFA/stale/restart pending.';
   }else if(memberModeration){
    await assert.rejects(recipientClient.community.members({scopeId}),error=>error.status===403);
    const row=(await client.community.members({scopeId,includeRemoved:true})).items.find(row=>row.identityId===b.identityId);assert.equal(row.state,'removed');assert.equal(row.banned,false);
    report.limits='Rendered ban/unban and independent recipient access denial; API re-admission proof remains separately recorded. Rendered retry/stale/restart remain pending.';
   }else{
   report.recipientSyncPages=[];
   for(let i=0;i<8;i++){const page=await recipientClient.message.sync(scopeId);report.recipientSyncPages.push(page);assert.equal(typeof page.hasMore,'boolean');if(!page.hasMore)break;assert.ok(i<7,'Recipient role history still pending');}
   assert.deepEqual((await recipientClient.roles.list(scopeId)).roles[roleId].members,[]);
   report.limits='Rendered member add/remove and independent recipient final projection only; restart/retry/denial and other administration remain separate requirements.';
   }
   if(memberResilience){
    stage='-assignment-restart';await stopHost(child);await stopHost(recipientChild);await remote.restart();await startHost();recipientChild=await launchHost(recipientConfig,recipientToken);
    await recipientClient.account.unlock({passphrase:recipientPassword});assert.deepEqual((await recipientClient.roles.list(scopeId)).roles[roleId].members,[]);
    await writeFile(fixture,JSON.stringify({hostOrigin,token,browserPort,password,hub:true,restored:true,roleResume:true,administrationMembers:true,memberAssignment:{identityId:b.identityId,roleId},memberAssignmentVerify:true}));
    const restarted=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
    await writeFile('test-results/'+reportName+stage+'.log',restarted.stdout+restarted.stderr);
    report.memberResilience='PASS: rendered exact retry after accepted-response loss, stale removal conflict/refresh/retry, actual host/server restart and retained member details';
    report.limits='Rendered assignment/removal, lost response and stale-revision handling plus restart persistence; rendered denied-member and moderation remain separate requirements.';
   }
   report.memberAssignment='PASS: rendered add/remove on legitimately admitted independent recipient; recipient verified final role projection';
  }
  if(invitationSubmit){
   const before=await client.invite.outgoing({limit:32});assert.equal(before.items.length,invitationWithdraw?0:1);if(!invitationWithdraw)assert.equal(before.items[0].preview.preview.name,'Private rendered invitation');
   assert.equal((await recipientClient.invite.pending({scopeId:report.scopeId,after:0})).requests.length,invitationWithdraw?0:1);
   if(invitationReject){const request=(await recipientClient.invite.pending({scopeId:report.scopeId,after:0})).requests[0];const policy=await recipientClient.invite.policy(report.scopeId);await recipientClient.invite.change({requestId:newRequestId(),scopeId:report.scopeId,revision:Number(policy.revision),change:{kind:'decide',identityId:request.identityId,deviceId:request.deviceId,operationId:request.operationId,approve:false}});}
   if(reviewer){
    stage='-reviewer';await recipientClient.community.select({scopeId:report.scopeId});await recipientClient.account.lock();
    await writeFile(fixture,JSON.stringify({hostOrigin:issuerOrigin,token:recipientToken,browserPort,password:recipientPassword,username:'invite_issuer',hub:true,restored:true,reviewScope:report.scopeId}));
    const reviewed=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
    await writeFile('test-results/'+reportName+'-reviewer.log',reviewed.stdout+reviewed.stderr);
   }
   if(invitationApprove&&!reviewer){const request=(await recipientClient.invite.pending({scopeId:report.scopeId,after:0})).requests[0];const policy=await recipientClient.invite.policy(report.scopeId);await recipientClient.invite.change({requestId:newRequestId(),scopeId:report.scopeId,revision:Number(policy.revision),change:{kind:'decide',identityId:request.identityId,deviceId:request.deviceId,operationId:request.operationId,approve:true}});assert.equal((await recipientClient.history.refresh({scopeId:report.scopeId,produce:true})).status,'initial_key_granted');}
   stage='-restart';await stopHost(child);await remote.restart();await startHost();
   await writeFile(fixture,JSON.stringify({hostOrigin,token,browserPort,password,hub:true,restored:true,invitationResume:true,invitationWithdraw,invitationReject,invitationApprove}));
   const resumed=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
   await writeFile('test-results/'+reportName+'-restart.log',resumed.stdout+resumed.stderr);
   if(invitationApprove){assert.equal((await client.invite.outgoing({limit:32})).items[0].keyStatus,'ready');}else if(invitationReject){assert.equal((await client.invite.outgoing({limit:32})).items[0].observedStatus,'rejected');}else assert.deepEqual(await client.invite.outgoing({limit:32}),before);
   assert.equal((await recipientClient.invite.pending({scopeId:report.scopeId,after:0})).requests.length,invitationWithdraw||invitationReject||invitationApprove?0:1);
   if(invitationReject)report.limits='Rendered applicant observes legitimate SDK reviewer rejection after actual host/server restart; reviewer UI and provisioning remain pending.';
   if(invitationApprove)report.limits=reviewer?'Rendered applicant submission, owner review/producer and restored recipient acceptance. Remaining administration/attachment UI and issuer scheduling are pending.':'Rendered applicant submits, prepares and accepts host-owned initial keys after legitimate SDK approval/producer job and actual restart; reviewer UI remains pending.';
   report.pendingRestart=invitationApprove?'PASS: admitted key-ready community replaces pending request after restart':invitationReject?'PASS: rejected request is no longer pending after restart':invitationWithdraw?'PASS: cancelled card and server pending request remain absent after actual host/server restart':'PASS: rendered private pending card and exactly one request after actual host/server restart';
  }
  if(cancellation&&!offline){report.cancellation='PASS: actual UI navigation and account lock abort held real message-page response';report.limits='Rendered navigation/lock cancellation and return-to-board, not a full offline scenario in this run.';}
  if(offline){
   async function renderedPhase(suffix,options){
    stage=suffix;report.stage=suffix;console.info('FE offline phase '+suffix);
    await writeFile(fixture,JSON.stringify({browserPort,hub:true,restored:true,...options}));
    const result=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],
     {cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
    await writeFile('test-results/'+reportName+suffix+'.log',result.stdout+result.stderr);
   }
   stage='-admission';report.stage='legitimate SDK recipient enrollment and admission';
   const recipientPort=await port(),recipientOrigin='http://127.0.0.1:'+recipientPort;
   recipientToken=randomBytes(32).toString('hex');recipientPassword='Recipient!9-'+randomBytes(16).toString('hex');recipientConfig=path.join(dir,'recipient.json');
   await writeFile(recipientConfig,JSON.stringify({bind:'127.0.0.1:'+recipientPort,data_dir:path.join(dir,'recipient-vault'),local_token_stdin:true,browser_origins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],allow_loopback_server_http:true,default_server_url:remote.origin}));
   recipientChild=await launchHost(recipientConfig,recipientToken);recipientClient=connectCentralHost({endpoint:recipientOrigin,token:recipientToken});
   await recipientClient.account.create({username:'frontend_recipient',passphrase:recipientPassword});
   const b=await recipientClient.server.enroll(),a=await client.server.session();
   // Explicit test-user publication for verified discovery, not a silent production bootstrap.
   await client.identity.publish({username:'frontend_browser',displayName:'Frontend sender',listed:true});
   await recipientClient.identity.publish({username:'frontend_recipient',displayName:'Frontend recipient',listed:true});
   await client.identity.get(b.identityId);await recipientClient.identity.get(a.identityId);
   const communities=(await client.community.list()).communities;assert.equal(communities.length,1);const scopeId=communities[0].scopeId;
   const channels=(await client.channel.list({parentScopeId:scopeId,after:0})).channels;assert.equal(channels.length,1);const channelId=channels[0].scopeId;
   await assert.rejects(recipientClient.message.sync(channelId),error=>error.status===403);
   await assert.rejects(recipientClient.message.read(channelId),error=>error.status===403);
   report.outsiderDenial='PASS: legitimate enrolled SDK actor denied before admission/grant';
   const request={requestId:newRequestId(),scopeId,senderIdentity:a.identityId,senderDevice:a.deviceId},offer=await recipientClient.prekey.publish(request);
   await client.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:b.identityId,recipientDevice:b.deviceId,prekeyId:offer.prekeyId});
   await recipientClient.community.join({scopeId,prekeyRequestId:request.requestId});
   const grant={requestId:newRequestId(),scopeId:channelId,senderIdentity:a.identityId,senderDevice:a.deviceId},bundle=await recipientClient.prekey.publish(grant);
   await client.channel.grant({requestId:newRequestId(),scopeId:channelId,recipientIdentity:b.identityId,recipientDevice:b.deviceId,prekeyId:bundle.prekeyId});
   await recipientClient.channel.join({scopeId:channelId,prekeyRequestId:grant.requestId});
   if(readState){
    const text='Viewed incoming '+randomBytes(12).toString('hex');
     const attachments=[];
     if(process.env.PULCHRA_FE_INCOMING_ATTACHMENT==='1'||corruptAttachmentRequested){
      const file=await client.file.create({requestId:newRequestId(),scopeId:channelId,filename:'received.txt',mimeType:'text/plain',contentBase64:Buffer.from('Recipient encrypted attachment').toString('base64')});
      for(let i=0;i<35;i++){if((await client.file.upload(file.fileId)).availableRemotely)break;assert.ok(i<34);}
      attachments.push(file.fileId);
     }
     await client.message.send({requestId:newRequestId(),scopeId:channelId,text,attachments});
    for(let i=0;i<16;i++){const page=await recipientClient.message.sync(channelId);if(!page.hasMore)break;assert.ok(i<15);}
    const incoming=(await recipientClient.message.read(channelId)).messages.find(row=>row.text===text);assert.ok(incoming);
    assert.equal((await recipientClient.readState.get({scopeId:channelId})).read,'0');await recipientClient.account.lock();
    const options={hostOrigin:recipientOrigin,token:recipientToken,password:recipientPassword,username:'frontend_recipient',conversationRead:text,attachmentRead:attachments.length?'received.txt':undefined,attachmentRejected:corruptAttachment,readState:true,readAll:process.env.PULCHRA_FE_READ_ALL==='1',readStateRetry:process.env.PULCHRA_FE_READ_RETRY==='1'};
    await renderedPhase('-viewed',options);
    if(corruptAttachmentRequested){assert.ok(report.corruptedChunks>0);await assert.rejects(recipientClient.file.content(attachments[0]),e=>e.status===403);corruptAttachment=false;report.corruptAttachment='PASS: corrupted ciphertext rejected without readable plaintext';}
    const viewed=await recipientClient.readState.get({scopeId:channelId});assert.equal(viewed.read,incoming.sequence);
    await stopHost(recipientChild);await remote.restart();recipientChild=await launchHost(recipientConfig,recipientToken);
    await renderedPhase('-restart',{...options,attachmentRejected:false,openSelected:true});assert.deepEqual(await recipientClient.readState.get({scopeId:channelId}),viewed);
    report.limits='Legitimate installed-SDK account/admission and incoming message; actual rendered viewing advances durable read state and remains read after host/server restart.';report.readState='PASS';if(attachments.length){assert.equal((await recipientClient.file.content(attachments[0])).contentBase64,Buffer.from('Recipient encrypted attachment').toString('base64'));report.attachmentRecipient='PASS';}
   }else if(slowmodeRecipient){
    for(let i=0;i<16;i++){const page=await client.message.sync(channelId);if(!page.hasMore)break;assert.ok(i<15);}
    const current=(await client.channel.list({parentScopeId:scopeId})).channels.find(row=>row.scopeId===channelId);
    await client.channel.setMetadata({requestId:newRequestId(),scopeId:channelId,revision:Number(current.revision),details:{name:current.name,description:current.description,nsfw:current.nsfw,slowmodeSeconds:300}});
    if(startupProbe){
     report.timings=[];
     const operations=[['account.session',()=>recipientClient.account.session()],['server.session',()=>recipientClient.server.session()],['community.summary',()=>recipientClient.community.summary(scopeId)],['community.appearance',()=>recipientClient.community.appearance(scopeId)],['channel.capabilities',()=>recipientClient.channel.capabilities(scopeId)],['groups.read',()=>recipientClient.groups.read(scopeId,'')],['channel.list',()=>recipientClient.channel.list({parentScopeId:scopeId})],['channel.sync',()=>recipientClient.message.sync(channelId)]];
     const timed=async(mode,name,operation)=>{const started=performance.now();await operation();report.timings.push({mode,name,elapsedMs:Math.round(performance.now()-started)});};
     for(let pass=0;pass<2;pass++)for(const [name,operation] of operations)await timed('serial-'+pass,name,operation);
     await Promise.all(operations.map(([name,operation])=>timed('concurrent',name,operation)));
     report.status='PASS';report.limits='Diagnostic timings only: legitimate installed SDK with real executables and disposable storage; no rendered acceptance or performance-budget pass.';
     return;
    }
    await recipientClient.account.lock();
    await renderedPhase('-denial',{hostOrigin:recipientOrigin,token:recipientToken,password:recipientPassword,username:'frontend_recipient',conversationSend:'Rendered cooldown accepted',slowmodeDenial:true});
    report.limits='Legitimate installed-SDK owner setup and member admission; retained recipient composer sends once, preserves denied content and shows slowmode/retry without duplicate acceptance. Not an offline delivery or physical topology rerun.';
    report.slowmodeDenial='PASS';
   }else{
   await stopHost(recipientChild);assert.notEqual(recipientChild.exitCode,null);
   await stopHost(child);await startHost();
   const text='Offline rendered '+randomBytes(12).toString('hex');
   await renderedPhase('-sender-offline-recipient',{hostOrigin,token,password,conversationSend:text,uncertainSend});
   if(uncertainSend)report.uncertainRetry='PASS: real accepted host reply lost, existing UI Retry submits identical request';
   const sent=(await client.message.read(channelId)).messages.filter(row=>row.text===text);assert.equal(sent.length,1);
   report.scopeId=scopeId;report.channelId=channelId;report.operationId=sent[0].operationId;
   await stopHost(child);assert.notEqual(child.exitCode,null);await remote.restart();
   recipientChild=await launchHost(recipientConfig,recipientToken);
   const recipientOptions={hostOrigin:recipientOrigin,token:recipientToken,password:recipientPassword,username:'frontend_recipient',conversationRead:text};
   await renderedPhase('-recipient-after-server-restart',recipientOptions);
   await stopHost(recipientChild);recipientChild=await launchHost(recipientConfig,recipientToken);
   await renderedPhase('-recipient-repeat-restart',{...recipientOptions,openSelected:true,cancellation});
   if(cancellation)report.cancellation='PASS: real UI navigation/return and account lock abort held message-page responses';
   report.limits='Rendered two-host offline/send-exit/server-restart/exactly-one and recipient restart; '+(uncertainSend?'rendered lost-ack exact retry; ':'uncertain retry pending; ')+'SDK outsider denial; '+(cancellation?'rendered navigation/lock cancellation; ':'navigation/lock cancellation pending; ')+'fixed resource budgets await FE-P11 measurement. No physical peer-denial claim.';
   report.offlineDelivery='PASS';
   }
  }
  if(accountFlow&&!mfa){
   stage='-restart';
   await exec('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000});
   await startHost();
   await writeFile(fixture,JSON.stringify({hostOrigin,token,browserPort,password,hub:true,restored:true}));
   const restored=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/frontend-bootstrap.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],
    {cwd:process.cwd(),windowsHide:true,timeout:150000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
   await writeFile('test-results/'+reportName+'-restart.log',restored.stdout+restored.stderr);
   report.restoredHost='PASS: same protected storage, actual host process restarted, normal rendered password sign-in';
  }
  report.status='PASS';
 }catch(e){
  if(e.stdout!==undefined||e.stderr!==undefined)await writeFile('test-results/'+reportName+stage+'.log',(e.stdout??'')+(e.stderr??''));
  report.failure=(e?.message??'Acceptance failed').slice(0,500);throw e;
 }
});
