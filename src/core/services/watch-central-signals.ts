import {centralHost} from '@core/runtime/central-host.mjs';

/** The selected conversation owns this subscription and cancels it on exit. */
type Presence='online'|'offline'|'away'|'busy'|'unknown';
export async function watchCentralSignals(scopeId:string,kind:'typing'|'presence'|'viewing',signal:AbortSignal,show:(users:Map<string,Presence>,complete:boolean)=>void,api=centralHost().signals):Promise<void>{
  const options={signal};
  let expiry:ReturnType<typeof setTimeout>|undefined;
  const unavailable=()=>{clearTimeout(expiry);if(!signal.aborted)show(new Map(),false);};
   try{
    for await(const first of api.watch({scopeId,kind,after:''},{...options,onError:unavailable})){
     try{
      const until=new Map<string,number>(),values=new Map<string,Presence>();
      let page=first;
      for(;;){
        for(const item of page.items){
          const end=Date.now()+item.remainingSeconds*1000;
          if(end>=(until.get(item.identityId)??0)){until.set(item.identityId,end);values.set(item.identityId,item.presence??'unknown');}
        }
        if(!page.next)break;
        signal.throwIfAborted();
        const after=page.next;page=await api.list({scopeId,kind,after},options);
        if(page.next===after)throw Error('Repeated signal cursor');
      }
      signal.throwIfAborted();clearTimeout(expiry);
      const render=()=>{
        if(signal.aborted)return;
        const now=Date.now(),active=[...until].filter(([,end])=>end>now);
        show(new Map(active.map(([id])=>[id,values.get(id)!])),true);
        if(active.length)expiry=setTimeout(render,Math.min(...active.map(([,end])=>end))-now);
      };
      render();
     }catch{if(signal.aborted)return;unavailable();}
    }
   }catch(error){
     if(signal.aborted)return;
     unavailable();throw error;
   }finally{clearTimeout(expiry);if(!signal.aborted)show(new Map(),false);}
}
