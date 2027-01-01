import {serverControls} from './server-controls.mjs';
import {centralHost,reconnectDesktopHost} from './central-host.mjs';

// One account watcher is shared by all UI consumers. A failed lifecycle
// observation invalidates protected UI immediately.
const listeners = new Set();
let observation, latest, refresh;
let revision = 0;
let sessionWork = new AbortController();
const conversationPages = new Map();
// A command reply has its own timeline watcher. It can never be a new
// conversation, channel or post that needs notification discovery.
const botReplyScopes = new Set();
// Give interactive command traffic a turn between pages of bulk catch-up.
// Snapshot the deadline so continuous submissions cannot starve a page.
let commandPriorityUntil = 0;
export function prioritizeCommand() {
  commandPriorityUntil = performance.now() + 1000;
}
export function yieldBulkRead() {
  const remaining = commandPriorityUntil - performance.now();
  if (remaining > 0) return new Promise(resolve => setTimeout(resolve, remaining));
}
export function rememberBotReplyScope(scopeId) {
  botReplyScopes.add(scopeId);
  if(botReplyScopes.size>256)botReplyScopes.delete(botReplyScopes.values().next().value);
}
const targets = new Map();
let observedState, notificationView, notificationWatch;
let presenceAudience, viewingLease;
function invalidate() {
  commandPriorityUntil=0;
  botReplyScopes.clear();
  conversationPages.clear();
  observedState=undefined;
  presenceAudience=undefined; viewingLease=undefined;
  sessionWork.abort(); sessionWork = new AbortController(); notificationView=undefined; notificationWatch=undefined;
  window.pulchraDesktop?.notifications?.reset?.();
  targets.clear();
}
function publish(frame) {
  if(frame.event==='session-unavailable')invalidate();
  if(frame.event==='account-state'){
    const state=frame.state;
    if(observedState?.generation!==state.generation || observedState.phase!==state.phase){
      invalidate();
      if(state.phase==='authenticated') {
        void observeInbox(state.generation,sessionWork.signal);
        void observeInvitations(state.generation,sessionWork.signal);
      }
    }
    observedState=state;
  }
  for (const receive of listeners) receive(frame);
}
// The first invitation scan competes with the landing page for the Host.
let loginFinished;
export function deferInvitationsForLogin() {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  loginFinished = pending;
  return () => {
    if (loginFinished === pending) loginFinished = undefined;
    finish();
  };
}
async function observeInvitations(generation,signal){
  if(loginFinished) await loginFinished;
  if(signal.aborted)return;
  try{
    for await(const result of centralHost().conversation.watchRequests({signal})){
      if(signal.aborted)return;
      if(result.processed>0)publish({event:'conversation-changed',generation});
    }
  }catch{if(!signal.aborted)console.error("Conversation invitation observation ended unexpectedly");}
}
async function observeInbox(generation,signal){
  try{
    for await(const _ of centralHost().inbox.changes({signal})){
      if(signal.aborted)return;
      publish({event:'inbox-changed',generation});
    }
  }catch{if(!signal.aborted)console.error("Follow inbox observation ended unexpectedly");}
}
function observe() {
  if (observation || refresh || !listeners.size) return;
  const controller = new AbortController(); observation = controller;
  const unavailable = () => {
    if (!controller.signal.aborted) {latest = undefined; publish({event: 'session-unavailable'});}
  };
  void (async () => {
    try {
      for await (const state of centralHost().account.watch({signal: controller.signal, onError: unavailable})) {
        if (controller.signal.aborted) break;
        if (latest?.state.generation === state.generation && latest.state.phase === state.phase) continue;
        latest = {event: 'account-state', state}; publish(latest);
      }
    } catch (error) {
      unavailable();
    } finally {if (observation === controller) observation = undefined;}
  })();
}
export function runtime() {return {host: centralHost()};}
export function subscribeFrames(receive) {
  listeners.add(receive);
  if (latest) receive(latest);
  observe();
  return () => {
    listeners.delete(receive);
    if (!listeners.size) {invalidate(); revision++; refresh = undefined; observation?.abort(); observation = undefined; latest = undefined;}
  };
}
async function observedTransition(operation) {
  const current = ++revision;
  observation?.abort(); observation = undefined; refresh = current;
  let value, failure, failed = false;
  try {
    try {value = await operation();} catch (error) {failure = error; failed = true;}
    const state = await centralHost().account.session();
    if (current === revision) {latest = {event: 'account-state', state}; publish(latest);}
    return {value, state, failure, failed};
  } catch (error) {
    if (current === revision) {latest = undefined; publish({event: 'session-unavailable'});}
    throw error;
  } finally {
    if (current === revision) {refresh = undefined; observe();}
  }
}
export async function switchServer(url) {
  if(!window.pulchraDesktop)return serverControls().serverChange('use',url);
  await observeAccountTransition(async()=>{
    await window.pulchraDesktop.serverChange('use',url);
    reconnectDesktopHost();
    latest=undefined;
    invalidate();
  });
}
export async function refreshSession() {
  return (await observedTransition(async () => undefined)).state;
}
export async function observeAccountTransition(operation) {
  const result = await observedTransition(operation);
  if (result.failed) throw result.failure;
  return result.value;
}

// These remaining consumers still require their FE package adaptation. Fail
// explicitly rather than recreating the removed generic protocol, fabricating
// successful results, or forwarding a local credential to the public server.
function pending(operation) {
  throw Object.assign(new Error('Frontend SDK integration is pending: ' + operation), {code:'integration_missing'});
}
export async function invoke(command) {return pending(command);}
export async function communityConnection() {return pending('community view');}
export async function updateCommunityPresence({generation,channelID,presence}) {
  if(latest?.state.generation!==generation || latest.state.phase!=='authenticated')return;
  const host=centralHost(), options={signal:sessionWork.signal};
  if(presenceAudience?.presence!==presence || Date.now()>=presenceAudience.until){
    const {identityId}=presenceAudience??await host.server.session(options);
    options.signal.throwIfAborted();
    const receipt=await host.signals.publish({scopeId:identityId,kind:'presence',active:presence!=='offline',...(presence==='offline'?{}:{presence})},options);
    options.signal.throwIfAborted();
    presenceAudience={identityId,presence,until:presence==='offline'?Infinity:Number(receipt.expiresAt)*1000-8000};
  }
  const scopeId=presence==='offline'?null:channelID;
  if(viewingLease && viewingLease.scopeId!==scopeId){
    const previous=viewingLease;
    viewingLease=undefined;
    if(Date.now()<previous.expiresAt){
      try {await host.signals.publish({scopeId:previous.scopeId,kind:'viewing',active:false},options);}
      catch {options.signal.throwIfAborted();} // Revoked channel access leaves the old lease to expire.
    }
  }
  if(scopeId && (!viewingLease || Date.now()>=viewingLease.renewAt)){
    let receipt;
    try {receipt=await host.signals.publish({scopeId,kind:'viewing',active:true},options);}
    catch(error){
      options.signal.throwIfAborted();
      // A pending channel key must not postpone the account's next renewal.
      if(error?.status!==403 && error?.status!==503)throw error;
      console.warn('Channel viewing unavailable',error.status);
      return Math.min(presenceAudience.until,Date.now()+10000);
    }
    options.signal.throwIfAborted();
    const expiresAt=Number(receipt.expiresAt)*1000;
    viewingLease={scopeId,expiresAt,renewAt:expiresAt-8000};
  }
  return Math.min(presenceAudience.until,viewingLease?.renewAt??Infinity);
}

// Notification discovery and the inbox often request the same page during
// login. Share only pending reads in this account, never a completed catalog.
export async function conversationPage(host,identityId,after,signal) {
  signal?.throwIfAborted();
  const key=JSON.stringify([identityId,after]);
  let entry=conversationPages.get(key);
  if(entry?.host!==host){
    const pending=host.conversation.list({after,includeRequestedPeer:true},{signal:sessionWork.signal});
    entry={host,pending};
    conversationPages.set(key,entry);
  }
  try{
    const page=await entry.pending;
    signal?.throwIfAborted();
    return page;
  }finally{
    if(conversationPages.get(key)===entry)conversationPages.delete(key);
  }
}

async function* notificationScopes(host,options,catchUp) {
  const catalog=await host.community.list(options);
  for(const community of catalog.communities){
    if(community.kind!=='community'||community.status!=='accepted'||community.name==null)continue;
    yield {id:community.scopeId,name:community.name,community:community.scopeId,direct:false};
    let after=0;
    for(;;){
      if(catchUp)await yieldBulkRead();
      const page=await host.channel.list({parentScopeId:community.scopeId,after},options);
      for(const channel of page.channels){
        if(channel.keyStatus==='available')yield {id:channel.scopeId,name:channel.name??community.name,icon:channel.iconStillFileId??channel.iconFileId,community:community.scopeId,direct:false};
      }
      if(!page.hasMore)break;
      if(page.next<=after)throw Error('Invalid channel cursor');
      after=page.next;
    }
  }
  const {identityId}=await host.server.session(options);
  let postCursor='';
  do{
    if(catchUp)await yieldBulkRead();
    const page=await host.post.list({identityId,after:postCursor},options);
    for(const post of page.items)yield {id:post.scopeId,post:true};
    if(!page.next)break;
    if(page.next===postCursor)throw Error('Repeated post cursor');
    postCursor=page.next;
  }while(true);
  let after='';
  do{
    const page=await conversationPage(host,identityId,after,options.signal);
    for(const item of page.items)if(item.state.members.some(m=>m.identityId===identityId&&m.accepted))yield {id:item.scopeId,name:item.name??'Direct message',direct:true};
    if(!page.next)break;
    if(page.next===after)throw Error('Repeated conversation cursor');
    after=page.next;
  }while(true);
}
// A notification cursor tracks delivery, not when the message was sent.
// Expire delayed popups without changing channel read positions.
const LIVE_NOTIFICATION_MS = 30_000;
function liveNotification(scope, acceptedAtMs) {
  const now=Date.now();
  return Number.isSafeInteger(acceptedAtMs) && acceptedAtMs>=scope.liveSince
    && Math.abs(now-acceptedAtMs)<=LIVE_NOTIFICATION_MS;
}
// The SDK supplies an initial catch-up and coalesces changes during delivery.
export async function observeNotifications(host,signal){
  const options={signal};
  const started=Date.now();
  let scopes=new Map();
  try{
    for await(const changed of host.notification.scopeChanges(options)){
      const observed=Date.now();
      // Subscribe immediately and retain the event time. Discovery enumerates
      // every channel, post and DM, so let the landing page read first.
      if(loginFinished) await loginFinished;
      if(signal.aborted)return;
      const requested=new Set(changed?.filter(id=>!botReplyScopes.has(id)));
      let needsCatalog=changed===null || [...requested].some(id=>!scopes.has(id));
      let recoveryDelay=500;
      while(!signal.aborted){
        try{
          if(needsCatalog){
            const catalog=new Map();
            for await(const scope of notificationScopes(host,options,changed===null)){
              // Newly joined communities can expose years of unread history.
              // A new DM may be discovered by its first incoming message.
              scope.liveSince=scopes.get(scope.id)?.liveSince ?? (scope.direct ? started : observed);
              catalog.set(scope.id,scope);
              if(changed===null || !scopes.has(scope.id))requested.add(scope.id);
            }
            scopes=catalog;
            needsCatalog=false;
          }
          for(const id of requested){
            if(changed===null && requested.size>1){
              await yieldBulkRead();
              signal.throwIfAborted();
            }
            const scope=scopes.get(id);
            if(!scope)continue;
            try{
              if(scope.post){
                // Syncing the author's post services authorized first-read key requests.
                while((await host.message.sync(id,{...options,catchUp:true})).hasMore)signal.throwIfAborted();
              }else{
                while(await deliverScopeNotifications(host,scope,notificationView,options))signal.throwIfAborted();
              }
            }catch(error){
              if(error?.status!==403 && !['scope_deleted','history_unavailable'].includes(error?.code))throw error;
            }
            requested.delete(id);
          }
          break;
        }catch(error){
          if(signal.aborted)return;
          console.warn('Notification delivery interrupted',error?.code??error?.name);
          if(!['transport','unavailable'].includes(error?.code) && ![429,502,503,504].includes(error?.status))break;
          await new Promise(resolve=>{
            const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
            const timer=setTimeout(done,recoveryDelay);signal.addEventListener('abort',done,{once:true});
            if(signal.aborted)done();
          });
          recoveryDelay=Math.min(recoveryDelay*2,30000);
        }
      }
    }
  }catch(error){if(!signal.aborted)console.warn('Notification event stream ended',error?.code??error?.name);}
}
export async function updateNotificationPresence(view) {
  if(latest?.state.generation!==view.generation || latest.state.phase!=='authenticated')return;
  notificationView=view;
  const signal=sessionWork.signal;
  if(notificationWatch===signal)return;
  notificationWatch=signal;
  void observeNotifications(centralHost(),signal);
}
// The notification catalog outlives individual channel edits. Read the current
// policy after syncing new messages and before acknowledging the batch.
async function notificationProtection(host,scope,options){
  if(scope.direct || scope.id===scope.community || !scope.community)return false;
  let after=0;
  for(;;){
    const page=await host.channel.list({parentScopeId:scope.community,after},options);
    const row=page.channels.find(item=>item.scopeId===scope.id);
    if(row)return row.keyStatus!=='available' || row.captureProtection===true;
    if(!page.hasMore || page.next<=after)return true;
    after=page.next;
  }
}
async function deliverScopeNotifications(host,scope,view,options){
  const scopeId=scope.id;
  // Match the live message iterator so the host shares an in-flight
  // verified page when both listeners wake for the same scope.
  const result=await host.message.sync(scopeId,{...options,catchUp:true});
  options.signal.throwIfAborted();
  const page=await host.notification.list({scopeId,after:0},options);
  options.signal.throwIfAborted();
  const more=result.hasMore || page.hasMoreCached;
  if(!page.requiresAcknowledgment || Number(page.nextAfter)===0)return result.hasMore;
  const {mutes}=await host.preferences.notifications(options);
  const muted=id=>mutes[id]===0 || mutes[id]>Date.now();
  const messages=[];
  if(!muted(scopeId) && !muted(scope.community) && !(view.focused && view.channelID===scopeId)){
    for(const item of page.items){
      // Recheck the current visible object before presenting a cached notification preview.
      const {message}=await host.message.get(scopeId,item.id,options);
      if(!message || !liveNotification(scope,message.acceptedAtMs))continue;
      let profile;
      if(!message.anonymous && message.authorIdentity){
        try{
          const identity=await host.identity.get(message.authorIdentity,options);
          if(identity.keyBindingVerified && identity.identityId===message.authorIdentity)profile=identity;
        }catch{options.signal.throwIfAborted();}
      }
      const embed=!message.anonymous && message.text.startsWith('{"format":"pulchra.bot-form.v1",');
      const preview=embed?'Embed message':item.body==null?'New message':Array.from(message.text).slice(0,160).join('');
      messages.push({item,profile,anonymous:message.anonymous,preview,acceptedAtMs:message.acceptedAtMs});
    }
  }
  const protect=messages.length && (view.focused || !window.pulchraDesktop?.notifications)
    && await notificationProtection(host,scope,options);
  const session=await host.account.session(options);
  if(session.phase!=='authenticated'||session.generation!==view.generation)return;
  if(!view.isCurrent() || view!==notificationView)return view!==notificationView;
  await host.notification.ack({scopeId,through:Number(page.nextAfter)},options);
  options.signal.throwIfAborted();
  if(!view.isCurrent())return;
  for(const {item,preview,anonymous,profile,acceptedAtMs} of messages){
    if(!liveNotification(scope,acceptedAtMs))continue;
    const id=crypto.randomUUID(),data={displayName:anonymous?'Anonymous':profile?.displayName||profile?.username||item.title,channelName:scope.name,direct:scope.direct,anonymous,preview};
    targets.set(id,{direct:scope.direct,channelID:scopeId,messageID:item.id,community:scope.community,icon:scope.icon,avatar:profile?.appearance?.profilePicture?.imageMediaID});
    if(targets.size>128)targets.delete(targets.keys().next().value);
    if(!view.focused && window.pulchraDesktop?.notifications)window.pulchraDesktop.notifications.show({id,data});
    else publish({event:'notification',notification:{id,data:protect?{...data,captureProtection:true}:data,generation:view.generation}});
  }
  return more;
}
export async function activateNotification(id) {
  const target=targets.get(id);
  if(!target||latest?.state.phase!=='authenticated')return null;
  const options={signal:sessionWork.signal},session=await centralHost().account.session(options);
  if(session.phase!=='authenticated'||session.generation!==latest?.state.generation)return null;
  const {message}=await centralHost().message.get(target.channelID,target.messageID,options);
  return message?target:null;
}
export function notificationDestination(id){return latest?.state.phase==='authenticated'?targets.get(id):undefined;}
export async function notificationArtwork(id,signal=sessionWork.signal){
  const target=notificationDestination(id);
  if(!target)return {};
  const load=async fileId=>{
    if(!fileId)return;
    try{return await notificationView.loadNotificationImage(fileId);}catch{return;}
  };
  const [artwork,avatarArtwork]=await Promise.all([load(target.icon),load(target.avatar)]);
  return !signal.aborted && notificationDestination(id)===target?{artwork,avatarArtwork}:{};
}
export function mediaUrl() {return pending('media presentation');}
export async function* readMedia() {pending('media read');}
export async function linkPreview(url,signal) {signal?.throwIfAborted();const value=await window.pulchraDesktop?.linkPreview?.(url);signal?.throwIfAborted();return value??null;}
export async function gifBytes(url,signal) {
  signal.throwIfAborted();
  const bytes=window.pulchraDesktop?.gif ? await window.pulchraDesktop.gif(url)
    : await (await import('./gif-media.mjs')).loadGif(url,{signal});
  signal.throwIfAborted();
  return bytes;
}
