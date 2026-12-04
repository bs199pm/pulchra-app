window.addEventListener('message',function open(event){
  if(event.source!==parent||event.data?.type!=='open-activity'||!event.ports[0])return;
  window.removeEventListener('message',open);
  const port=event.ports[0],pending=new Map(),events=new Set(),levels=new Set(),urls=new Set();let closed=false;
  const request=(kind,method,args)=>new Promise((resolve,reject)=>{
    if(closed||pending.size>=32){reject(Error('Activity unavailable'));return;}
    const id=crypto.randomUUID(),timer=setTimeout(()=>{pending.delete(id);reject(Error('Activity timed out'));},kind==='resource'?120000:30000);
    pending.set(id,{resolve,reject,timer});port.postMessage({id,kind,method,args});
  });
  const pointerEvents=['pointerdown','click','auxclick','contextmenu'];
  const notifyPointer=event=>{if(event.isTrusted&&!closed)port.postMessage({type:'activity-pointer',event:event.type});};
  const close=()=>{closed=true;for(const type of pointerEvents)document.removeEventListener(type,notifyPointer,true);for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('Activity closed'));}pending.clear();for(const url of urls)URL.revokeObjectURL(url);urls.clear();events.clear();levels.clear();port.close();};
  const fetchResource=async path=>{
    const resource=await request('resource',null,{path});
    return new Response(Uint8Array.from(atob(resource.body),c=>c.charCodeAt(0)),{headers:{'content-type':resource.type}});
  };
  window.callActivity={request:(method,args={})=>request('request',method,args),fetchResource,
    resource:async path=>{const url=URL.createObjectURL(await(await fetchResource(path)).blob());urls.add(url);return url;},
    releaseResource:url=>{if(urls.delete(url))URL.revokeObjectURL(url);},
    onEvent:fn=>{events.add(fn);return()=>events.delete(fn);},onAudioLevels:fn=>{levels.add(fn);return()=>levels.delete(fn);}};
  port.onmessage=({data})=>{
    if(data.type==='close'){close();return;}
    if(data.type==='event'){for(const fn of events)fn(data.name,data.value);return;}
    if(data.type==='audio-levels'){for(const fn of levels)fn(data.levels);return;}
    const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);
    if(data.error)p.reject(Error(data.error));else p.resolve(data.value);
  };
  document.open();document.write(event.data.html);document.close();
  for(const type of pointerEvents)document.addEventListener(type,notifyPointer,true);
  window.addEventListener('pagehide',close,{once:true});
});
