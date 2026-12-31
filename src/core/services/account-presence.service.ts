import {DestroyRef,Injectable,InjectionToken,inject,signal} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {listenStandardLibrary} from './standard-library-events';
import type {PresenceStatus} from '../interfaces/message-board';
export const ACCOUNT_PRESENCE_HOST=new InjectionToken<()=>Pick<ReturnType<typeof centralHost>,'signals'>>('ACCOUNT_PRESENCE_HOST',{providedIn:'root',factory:()=>centralHost});
export const ACCOUNT_PRESENCE_EVENTS=new InjectionToken<typeof listenStandardLibrary>('ACCOUNT_PRESENCE_EVENTS',{providedIn:'root',factory:()=>listenStandardLibrary});

/** Only displayed accounts are observed; duplicate views share one reader. */
@Injectable({providedIn:'root'})
export class AccountPresenceService {
 private readonly host=inject(ACCOUNT_PRESENCE_HOST);
 private readonly listen=inject(ACCOUNT_PRESENCE_EVENTS);
 private readonly values=signal<ReadonlyMap<string,PresenceStatus>>(new Map());
 private readonly readers=new Map<string,{count:number;abort:AbortController;release?:ReturnType<typeof setTimeout>}>();
 private generation:string|undefined;
 private authenticated=false;
 private disposed=false;
 constructor(){
  const destroy=inject(DestroyRef);
  void this.listen<{generation:string;authenticated:boolean}>('pulchra-notification-session',({payload})=>{
   this.session(payload.generation,payload.authenticated);
  }).then(stop=>{if(this.disposed)stop();else destroy.onDestroy(stop);});
  void this.listen('pulchra-native-disconnected',()=>this.session(undefined,false))
   .then(stop=>{if(this.disposed)stop();else destroy.onDestroy(stop);});
  destroy.onDestroy(()=>{
   this.disposed=true;
   for(const reader of this.readers.values()){clearTimeout(reader.release);reader.abort.abort();}
   this.readers.clear();
  });
 }
 private session(generation:string|undefined,authenticated:boolean):void{
  if(this.generation===generation&&this.authenticated===authenticated)return;
  this.generation=generation;this.authenticated=authenticated;this.values.set(new Map());
  for(const [id,reader] of this.readers){
   reader.abort.abort();reader.abort=new AbortController();
   if(!reader.count){clearTimeout(reader.release);this.readers.delete(id);}
   else if(authenticated)void this.read(id,reader.abort.signal);
  }
 }
 status(id:string):PresenceStatus{return this.values().get(id)??'unknown';}
 retain(id:string):()=>void{
  if(!/^pid_[a-z2-7]{52}$/.test(id))return ()=>{};
  let reader=this.readers.get(id);
  if(reader){clearTimeout(reader.release);reader.count++;}
  else{reader={count:1,abort:new AbortController()};this.readers.set(id,reader);if(this.authenticated)void this.read(id,reader.abort.signal);}
  return ()=>{
   const current=this.readers.get(id);
   if(!current||--current.count)return;
   // Route changes destroy the old view before the new header subscribes.
   current.release=setTimeout(()=>{
    current.abort.abort();this.readers.delete(id);
    this.values.update(values=>{const next=new Map(values);next.delete(id);return next;});
   },250);
  };
 }
 private async read(id:string,signal:AbortSignal):Promise<void>{
  let expiry:ReturnType<typeof setTimeout>|undefined;
  const unavailable=()=>{clearTimeout(expiry);if(!signal.aborted)this.values.update(values=>new Map(values).set(id,'unknown'));};
   try{
    const api=this.host().signals;
    for await(const first of api.watch({scopeId:id,kind:'presence'},{signal,onError:unavailable})){
     try{
     let page=first,status:PresenceStatus='offline',remaining=-1;
     for(let count=0;;count++){
      for(const item of page.items)if(item.identityId===id&&item.presence&&item.remainingSeconds>remaining){status=item.presence;remaining=item.remainingSeconds;}
      if(!page.next)break;
      if(count>=32)throw Error('Presence page limit');
      page=await api.list({scopeId:id,kind:'presence',after:page.next},{signal});
     }
     signal.throwIfAborted();clearTimeout(expiry);
     this.values.update(values=>new Map(values).set(id,status));
     if(remaining>0)expiry=setTimeout(()=>{
      if(!signal.aborted)this.values.update(values=>new Map(values).set(id,'offline'));
     },remaining*1000);
     }catch{if(signal.aborted)return;unavailable();}
    }
   }catch{unavailable();}
   finally{clearTimeout(expiry);}
 }
}
