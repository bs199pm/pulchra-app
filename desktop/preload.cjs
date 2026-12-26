const {contextBridge,ipcRenderer}=require('electron');
if(process.platform==='darwin'){
  let fullscreen=false;
  const updateTitlebar=()=>{
    if(!document.documentElement)return;
    document.documentElement.classList.add('mac-desktop');
    document.documentElement.classList.toggle('mac-fullscreen',fullscreen);
  };
  ipcRenderer.on('desktop:mac-fullscreen',(_event,value)=>{fullscreen=value;updateTitlebar();});
  document.addEventListener('DOMContentLoaded',updateTitlebar,{once:true});
}
// Capture controls, never input values, key presses, message contents or links.
for(const eventName of ['click','change','submit'])document.addEventListener(eventName,event=>{
  const target=event.target instanceof Element ? event.target.closest('button,a,input,select,textarea,form,[role="button"],[role="tab"],[role="menuitem"]') : null;
  if(!target)return;
  let component=target;
  while(component && !component.localName.includes('-'))component=component.parentElement;
  const label=target.getAttribute('aria-label') ?? (target.matches('button,[role="tab"],[role="menuitem"]') ? target.textContent : '');
  ipcRenderer.send('desktop:debug-action',{event:eventName,target:target.localName,component:component?.localName,
    role:target.getAttribute('role'),type:target.getAttribute('type'),action:label?.trim().slice(0,96)});
},true);
const subscribe=(name,receive)=>{
  const listener=(_event,payload)=>receive(payload);
  ipcRenderer.on(name,listener);return ()=>ipcRenderer.removeListener(name,listener);
};
contextBridge.exposeInMainWorld('pulchraDesktop',{
  platform:process.platform,
  manageInstallation:()=>ipcRenderer.invoke('desktop:manage-installation'),
  openInstallationFolder:()=>ipcRenderer.invoke('desktop:open-installation-folder'),
  errorReporting:{
    state:()=>ipcRenderer.invoke('desktop:error-reporting'),
    set:enabled=>ipcRenderer.invoke('desktop:error-reporting',enabled),
  },
  server:ipcRenderer.sendSync('desktop:server'),
  currentServer:()=>ipcRenderer.sendSync('desktop:server'),
  currentHost:()=>({endpoint:ipcRenderer.sendSync('desktop:host-origin'),token:ipcRenderer.sendSync('desktop:host-token')}),
  savedServers:ipcRenderer.sendSync('desktop:saved-servers'),
  onServerTrust:receive=>{
    const stop=subscribe('desktop:trust',async prompt=>{
      let choice='cancel';
      try { choice=await receive(prompt); }
      finally { ipcRenderer.send('desktop:trust-reply',prompt.id,choice); }
    });
    ipcRenderer.send('desktop:trust-ready');
    return stop;
  },
  serverFingerprint:url=>ipcRenderer.invoke('desktop:server-fingerprint',url),
  serverList:()=>ipcRenderer.invoke('desktop:server-list'),
  serverHistory:()=>ipcRenderer.invoke('desktop:server-history'),
  onServerDisconnected:receive=>subscribe('desktop:server-disconnected',receive),
  onActiveRoute:receive=>subscribe('desktop:active-route',receive),
  serverStatus:url=>ipcRenderer.invoke('desktop:server-status',url),
  routeStatus:(primary,url)=>ipcRenderer.invoke('desktop:route-status',primary,url),
  serverChange:(action,url,nickname,mirrors)=>ipcRenderer.invoke('desktop:server-change',action,url,nickname,mirrors),
  channelSelection:{read:key=>ipcRenderer.sendSync('desktop:channel-selection-read',key),
    save:(key,value)=>ipcRenderer.sendSync('desktop:channel-selection-save',key,value)},
  sandboxOrigin:ipcRenderer.sendSync('desktop:sandbox-origin'),
  hostOrigin:ipcRenderer.sendSync('desktop:host-origin'),
  gif:url=>ipcRenderer.invoke('desktop:gif',url),
  linkPreview:url=>ipcRenderer.invoke('desktop:link-preview',url),
  hostToken:ipcRenderer.sendSync('desktop:host-token'),
  parentWindowHandle:ipcRenderer.sendSync('desktop:parent-window-handle'),
  setUnread:value=>ipcRenderer.send('desktop:unread',value===true),
  notifications:{
    reset:()=>ipcRenderer.send('desktop:notification-reset'),
    show:value=>ipcRenderer.send('desktop:notification-show',value),
    close:id=>ipcRenderer.send('desktop:notification-close',id),
    onRequest:receive=>subscribe('desktop:notification-request',async({id,method,request})=>{
      let value=null;try{value=await receive(method,request);}catch{}
      ipcRenderer.send('desktop:notification-reply',id,value);
    }),
  },
  screenShare:{
    indicator:(requestId,active)=>ipcRenderer.invoke("desktop:screen-share-indicator",requestId,active),
    onSources:receive=>subscribe('desktop:screen-share-sources',receive),
    select:(requestId,sourceId)=>ipcRenderer.invoke('desktop:screen-share-select',requestId,sourceId),
  },
  updates:{
    state:()=>ipcRenderer.invoke('desktop:update-state'),
    check:()=>ipcRenderer.invoke('desktop:update-check'),
    onChange:receive=>subscribe('desktop:update-state',receive),
    download:()=>ipcRenderer.invoke('desktop:update-download'),
    restart:()=>ipcRenderer.invoke('desktop:update-restart'),
    setInstallOnClose:enabled=>ipcRenderer.invoke('desktop:update-on-close',enabled),
  },
  window:{
    captureRegion:{
      create:()=>ipcRenderer.invoke('desktop:region-create'),
      createLayer:()=>ipcRenderer.invoke('desktop:region-create',true),
      bounds:(name,rect)=>ipcRenderer.invoke('desktop:region-bounds',name,rect),
      close:name=>ipcRenderer.invoke('desktop:region-close',name),
    },
    setCaptureProtection:enabled=>ipcRenderer.invoke('desktop:capture-protection',enabled),
    onFocusChanged:receive=>subscribe('desktop:focus',receive),
    isDecorated:async()=>(await ipcRenderer.invoke('desktop:state')).decorated,
    isMaximized:async()=>(await ipcRenderer.invoke('desktop:state')).maximized,
    onResized:async receive=>subscribe('desktop:resized',receive),
    minimize:()=>ipcRenderer.invoke('desktop:minimize'),
    toggleMaximize:()=>ipcRenderer.invoke('desktop:maximize'),
    close:()=>ipcRenderer.invoke('desktop:close'),
  },
  onOpenLink:receive=>{
    const stop=subscribe('desktop:open-link',receive);
    ipcRenderer.send('desktop:links-ready');return stop;
  },
});
