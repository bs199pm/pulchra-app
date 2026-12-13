import {subscribeFrames} from '../runtime/client.mjs';
import {reportError} from '@core/services/report-error';
interface Event<T> {event:string;id:number;payload:T;}
type Receive=(event:Event<unknown>)=>void;
const listeners=new Map<string,Set<Receive>>();
let controller:AbortController|undefined;
let generation:string|undefined,authenticated=false;
let phase:string|undefined;
const clientID=crypto.randomUUID();
let notificationSession: {clientID: string; generation: string; authenticated: boolean; unread: boolean} | undefined;
function emit(name:string,payload:unknown):void{
  for(const receive of listeners.get(name)??[])receive({event:name,id:0,payload});
}
function stream(owner:AbortController):void {
  const unsubscribe=subscribeFrames(frame=>{
    try {
          if(frame.event==='account-state'){
            const state=frame.state;
            if(typeof state?.generation!=='string'||!['locked','focus_required','authenticated'].includes(state.phase))throw new Error('Invalid account state');
            const next=state.phase==='authenticated';
            if(state.phase==='focus_required'&&phase!=='focus_required')emit('pulchra://session-invalidated','focus_required');
            else if((state.phase==='locked'&&(authenticated||phase==='focus_required'))||
              (next&&authenticated&&generation!==state.generation))emit('pulchra://session-invalidated',null);
            generation=state.generation;authenticated=next;phase=state.phase;
            notificationSession={clientID,generation:state.generation,authenticated:next,unread:false};
            emit('pulchra-notification-session',notificationSession);
          }else if(frame.event==='session-unavailable'){
            authenticated=false;generation=undefined;phase=undefined;notificationSession=undefined;
            emit('pulchra-native-disconnected',null);
            emit('pulchra://session-invalidated',null);
          }else if(frame.event==='account'){
            const page=frame.page;
            if(typeof page?.generation!=='string'||typeof page.authenticated!=='boolean'||!Array.isArray(page.events))throw new Error('Invalid account event');
            if(authenticated&&(!page.authenticated||generation!==page.generation))emit('pulchra://session-invalidated',null);
            generation=page.generation;authenticated=page.authenticated;
            notificationSession = {clientID:frame.notificationClientID,generation:page.generation,authenticated,
              unread:authenticated && frame.notificationUnread===true};
            emit('pulchra-notification-session',notificationSession);
            if(authenticated){for(const payload of page.events)emit('pulchra-social-changed',payload);
              if(page.resync_required){emit('pulchra-social-resync',null);emit('pulchra-message-board-changed',null);emit('pulchra-native-changed',{topics:32});}}
          }else if(frame.event==='conversation-changed'){
            if(authenticated && frame.generation===generation)emit('pulchra-social-changed',{
              session:'control-'+generation, events:[{type:'direct.channel.changed',occurredAt:Math.floor(Date.now()/1000),payload:{}}],
            });
          }else if(frame.event==='inbox-changed'){
            if(authenticated&&frame.generation===generation)emit('pulchra-inbox-changed',null);
          }else if(frame.event==='notification'){
            if(authenticated && frame.notification?.generation===generation)emit('pulchra-app-notification',frame.notification);
          }else if(frame.event==='notification-reset'){
            emit('pulchra-notification-reset',null);
          }else if(frame.event==='notification-muted' && Array.isArray(frame.ids) && frame.ids.every((id: unknown) => typeof id === 'string')){
            if(authenticated && frame.generation===generation)emit('pulchra-notification-muted',frame.ids);
          }else if(frame.event==='setup' && frame.state && typeof frame.state==='object'){
            if(authenticated)emit('pulchra-setup-changed',frame.state);
          }else if(frame.event==='changed'&&Number.isInteger(frame.topics)&&frame.topics>0&&frame.topics<=255){
            emit('pulchra-native-changed',{topics:frame.topics});
            if(frame.topics&2)emit('pulchra-message-board-changed',null);
          }else throw new Error('Invalid event frame');
    } catch(error) {reportError(error,'host_event');}
  });
  owner.signal.addEventListener('abort',unsubscribe,{once:true});
}
export async function listenStandardLibrary<T>(name:string,receive:(event:Event<T>)=>void):Promise<()=>void>{
  const group=listeners.get(name)??new Set<Receive>();group.add(receive as Receive);listeners.set(name,group);
  if(name==='pulchra-notification-session' && notificationSession)receive({event:name,id:0,payload:notificationSession as T});
  if(!controller){controller=new AbortController();void stream(controller);}
  return ()=>{group.delete(receive as Receive);if(!group.size)listeners.delete(name);
    if(!listeners.size){controller?.abort();controller=undefined;authenticated=false;generation=undefined;phase=undefined;notificationSession=undefined;}};
}
