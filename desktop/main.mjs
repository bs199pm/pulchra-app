import {installation} from './installation.mjs';
import {loadGif} from '../src/core/runtime/gif-media.mjs';
import {resolveLinkPreview} from './link-preview.mjs';
import {confirmServer,confirmTrustReset,resetTrust,trustFiles,trustedFingerprint,warnIfChanged} from './server-trust.mjs';
import {channelSelections} from './channel-selection.mjs';
import {createDesktopNotifications} from './notifications.mjs';
import {mirrorOrigins,validateNewMirrors,checkRoute,checkRoutes,syncMirrors,syncMonitor,serverHistory,serverList,serverDirectory,localServer,serverOrigin,storeServers,checkServer,trustedRoute,privateHttpsOrigin} from './servers.mjs';
import {randomUUID} from 'node:crypto';
import {uiOrigin} from './origin.mjs';
import {installDesktopPermissions} from './permissions.mjs';
import {installScreenSharing} from './screen-share.mjs';
import {installDesktopFocus} from './focus.mjs';
import {installCaptureProtection} from './capture-protection.mjs';
import {app,BrowserWindow,ipcMain,shell,nativeImage,desktopCapturer,screen,protocol,net,Tray,Menu,powerMonitor,dialog,safeStorage} from 'electron';
// The local server installer advertises loopback media. Include that interface
// in ICE instead of trying to reach it from a LAN-bound UDP socket on Windows.
app.commandLine.appendSwitch('allow-loopback-in-peer-connection');
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdirSync} from 'node:fs';
import {createDebugLog,debugAction,debugRoute,hostFailure,recordRendererConsole} from './debug-log.mjs';
import {authenticateUpdate} from './update-release.mjs';
import {ensureHost,superviseHost} from './host-lifecycle.mjs';
import {installUiProtocol} from './ui-protocol.mjs';
import {createUpdateMonitor} from './update-monitor.mjs';
import {errorReports} from './error-reports.mjs';
import {loadLatestRelease} from './update-release.mjs';
import {installMacFullscreen} from './mac-fullscreen.mjs';
import {downloadInstaller,launchInstaller} from './update-installer.mjs';
import {readFile,writeFile,rename,mkdir,unlink} from 'node:fs/promises';
protocol.registerSchemesAsPrivileged([{scheme:'pulchra-ui',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true,allowServiceWorkers:true}}]);

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const uiRoot=app.isPackaged?path.join(process.resourcesPath,'host','ui'):path.join(root,'ui');
const dataRoot=path.resolve(process.env.PULCHRA_DESKTOP_DATA_ROOT ?? path.join(app.getPath('userData'),'central-v2'));
// Browser development has its own per-user profile. Never import or move it here.
mkdirSync(path.dirname(dataRoot),{recursive:true});
app.setPath('userData',path.dirname(dataRoot));
const validLink=value=>typeof value==='string' && (value.length<=12288 && /^https:\/\/pulchra\.mors\/join\/(?:central-v1\.[A-Za-z0-9_-]+|#[A-Za-z0-9_-]{21}[AQgw]|[a-z0-9-]{3,32})$/.test(value)
  || value.length<=8192 && /^https:\/\/pulchra\.mors\/a\/u\/[a-z0-9_]{3,32}(?:\?tab=(?:posts|chat))?$/.test(value)
  || /^pulchra:\/\/notification\/[0-9a-f-]{36}$/.test(value));
const pending=[];
const backgroundHost=process.argv.includes('--background-host');
async function stopHost(pid){
  process.kill(pid);
  for(let attempt=0;attempt<100;attempt++){
    try{process.kill(pid,0);}catch(error){if(error.code==='ESRCH')return;throw error;}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Host did not stop.');
}

let window,origin,updates,tray,notifications,linksReady=false,quitting=false;
let hostOrigin=process.env.PULCHRA_HOST_ORIGIN??'http://127.0.0.1:4318';
function acceptLinks(args) {
  for(const value of args) if(validLink(value)) {
    if(linksReady && window && !window.isDestroyed()) window.webContents.send('desktop:open-link',value);
    else if(pending.length<16) pending.push(value);
  }
  if(window) {if(window.isMinimized()) window.restore();window.show();window.focus();}
}
const requestId=process.argv.find(arg=>/^--server-request=[a-f0-9]{32}$/.test(arg))?.slice('--server-request='.length);
let handleServerRequest;
const waitingRequests=[];
if(!app.requestSingleInstanceLock({dataRoot,requestId:requestId??null})) app.quit();
else {
  let reports;
  const log=createDebugLog(path.join(app.getPath('userData'),'debug.log'),()=>reports);
  process.on('uncaughtExceptionMonitor',error=>log.fatal('desktop_uncaught_exception',error));
  process.on('unhandledRejection',error=>log.error('desktop_unhandled_rejection',error));
  log.event('application_start',{version:app.getVersion()});
  acceptLinks(process.argv);
  app.on('second-instance',(_event,args,_cwd,data)=>{
    if(data?.dataRoot===dataRoot && /^[a-f0-9]{32}$/.test(data.requestId)){
      if(handleServerRequest)void handleServerRequest(data.requestId);
      else waitingRequests.push(data.requestId);
    }else if(!args.includes('--background-host'))acceptLinks(args);
  });
  app.on('open-url',(event,url)=>{event.preventDefault();acceptLinks([url]);});
  void app.whenReady().then(async()=>{
  if(process.platform==='win32')app.setAppUserModelId('org.pulchra.desktop');

  installation.step('Reading desktop and host configuration');
  if(backgroundHost || process.argv.includes('--apply-setup'))installation.preflight(dataRoot,{area:'desktop data'});
  const hostCompatibility=JSON.parse(await readFile(path.join(app.isPackaged?process.resourcesPath:root,'node_modules','@pulchra','standard-library','SDK_COMPATIBILITY.json'),'utf8'));
  const binary=process.env.PULCHRA_V2_BINARY??path.join(app.isPackaged?process.resourcesPath:root,'host',process.platform==='win32'?'pulchra-host-v2.exe':'pulchra-host-v2');
  const sha256=process.env.PULCHRA_V2_SHA256??hostCompatibility.hostFiles[process.platform+'-'+process.arch]?.[process.platform==='win32'?'pulchra-host-v2.exe':'pulchra-host-v2'];
  if(app.isPackaged && !process.env.PULCHRA_V2_BINARY){
    const files=hostCompatibility.hostFiles[process.platform+'-'+process.arch];
    const {verifyRuntime}=await import('./installation-log.mjs');
    await verifyRuntime(path.dirname(binary),files);
  }
  const managed=!process.env.PULCHRA_V2_CONFIG && !process.env.PULCHRA_SERVER_URL;
  let list=managed ? await serverList(dataRoot) : {active:process.env.PULCHRA_SERVER_URL,servers:[]};
  if(managed && !await readFile(path.join(dataRoot,'servers.json')).then(()=>true,error=>{
    if(error.code!=='ENOENT')throw error;
    return false;
  }))await storeServers(dataRoot,list);
  const autoPort=!process.env.PULCHRA_HOST_ORIGIN && !process.env.PULCHRA_V2_CONFIG;
  const browserPort=process.env.PULCHRA_V2_BROWSER_TLS_PORT===undefined
    ? (process.platform==='win32'?443:8443) : undefined;
  async function prepareHost(selection){
    const activeRoot=managed ? (selection.active ? serverDirectory(dataRoot,selection,selection.active) : path.join(dataRoot,'unconfigured')) : dataRoot;
    let route=null;
    if(managed && selection.active){
      route=await trustedRoute(dataRoot,selection,selection.active);
      if(!route && privateHttpsOrigin(selection.active)){
        await checkServer(dataRoot,selection,selection.active,net.fetch);
        route=await trustedRoute(dataRoot,selection,selection.active);
      }
    }
    const identityRoot=route ? serverDirectory(dataRoot,selection,route.origin) : activeRoot;
    const identityOrigin=route?.origin ?? selection.active;
    let hostConfig=path.resolve(process.env.PULCHRA_V2_CONFIG??path.join(identityRoot,'host.json'));
    try{await readFile(hostConfig);}catch(error){
      if(error.code!=='ENOENT'||process.env.PULCHRA_V2_CONFIG)throw error;
      await mkdir(identityRoot,{recursive:true});
      const local=new URL(hostOrigin);
      if(local.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(local.hostname)||local.username||local.password||local.pathname!=='/'||local.search||local.hash)throw Error('Invalid local host origin.');
      const settings={bind:local.host,data_dir:path.join(identityRoot,'vault'),local_token_stdin:true,
        browser_origins:['pulchra-ui://app'],default_server_url:identityOrigin,allow_loopback_server_http:!!identityOrigin && localServer(new URL(identityOrigin))};
      await writeFile(hostConfig,JSON.stringify(settings),{flag:'wx'});
    }
    if(route){
      const settings=JSON.parse(await readFile(hostConfig,'utf8'));
      hostConfig=path.join(activeRoot,'route-host.json');
      // Route configs are regenerated. Preserve a previously recovered local
      // port without inheriting any server settings from the old route.
      if(autoPort){
        const previous=await readFile(hostConfig,'utf8').catch(error=>{if(error.code!=='ENOENT')throw error;});
        if(previous)settings.bind=JSON.parse(previous).bind;
      }
      await writeFile(hostConfig+'.tmp',JSON.stringify({...settings,default_server_url:route.origin,
        server_transport_url:selection.active,server_ca_certificate:route.certificate ?? settings.server_ca_certificate}),{mode:0o600});
      await rename(hostConfig+'.tmp',hostConfig);
    }
    if(managed && selection.active)await syncMirrors(dataRoot,selection,selection.active);
    const hostOptions={
      binary,sha256,autoPort,browserPort,
      onPortBusy:(listener,port,replacement,reason)=>installation.step('Retrying unavailable local port',{listener,port,reason,replacement:replacement??'automatic'}),
      monitorRoot:managed ? dataRoot : undefined,
      launcher:managed ? process.execPath : undefined,
      launcherApp:managed && !app.isPackaged ? fileURLToPath(import.meta.url) : undefined,
      config:hostConfig,stateFile:path.join(activeRoot,route?'route-host-session.json':'host-session.json'),safeStorage,
      onStarted:pid=>log.event('host_started',{pid})};
    const selectionRoot=managed && identityRoot!==dataRoot ? identityRoot : app.getPath('userData');
    const reporting={directory:activeRoot,server:selection.active,certificate:route?.certificate,
      version:app.getVersion(),hostVersion:hostCompatibility.hostReleaseVersion};
    return {hostOptions,selectedChannels:channelSelections(path.join(selectionRoot,'channel-selections.json')),reporting};
  }
  installation.step('Preparing the local host',{hostVersion:hostCompatibility.hostReleaseVersion});
  let {hostOptions,selectedChannels,reporting}=await prepareHost(list);
  const updateMonitor = async()=>{
    try { await syncMonitor(dataRoot,list); }
    catch(error){installation.failure(error,'Starting server monitor');log.error('server_monitor',error);}
  };
  if(managed)await updateMonitor();
  reports=errorReports(reporting);
  installation.step('Starting the local host');
  let hostConnection=await ensureHost(hostOptions);
  if(process.platform!=='win32' && process.argv.includes('--apply-setup') && hostConnection.reused){
    installation.step('Restarting the host after setup');
    await stopHost(hostConnection.pid);
    hostConnection=await ensureHost(hostOptions);
  }
  installation.step('Local host ready',{reused:hostConnection.reused,port:Number(new URL(hostConnection.endpoint).port)||80});
  hostOrigin=hostConnection.endpoint;
  if(process.platform!=='win32' && process.argv.includes('--open-browser')){
    const {installedBrowserAddress}=await import('./setup/browser.mjs');
    installation.step('Opening browser access');
    await shell.openExternal(await installedBrowserAddress(process.env.PULCHRA_V2_BROWSER_DIRECTORY));
  }
  const supervise=()=>superviseHost(hostOptions,{onError:error=>log.error('host_restart',error),
    onRestart:connection=>{
      const changed=hostOrigin!==connection.endpoint || hostConnection.token!==connection.token;
      hostConnection=connection;
      hostOrigin=connection.endpoint;
      reports.error('host_restart');
      // The preload and document CSP both pin the local endpoint.
      if(changed && window && !window.isDestroyed())window.webContents.reload();
    }});
  let stopSupervision=()=>{};
  let switching=false;
  const warned=new Set();
  let trustReady=false,desktopReview,browserReview;
  const showTrust=prompt=>new Promise(resolve=>{
    if(!trustReady || !window?.isVisible() || window.isMinimized() || desktopReview)return resolve('cancel');
    const id=randomUUID();
    desktopReview={id,resolve};
    window.webContents.send('desktop:trust',{name:list.nicknames?.[list.active],...prompt,id});
  });
  const filesFor=async url=>{
    const canonical=(await trustedRoute(dataRoot,list,url))?.origin ?? url;
    return trustFiles(path.join(serverDirectory(dataRoot,list,canonical),'host.json'),canonical);
  };
  let activeTrust=managed && list.active ? await filesFor(list.active) : null;
  const entries=()=>list.servers.map(url=>({url,nickname:list.nicknames?.[url] ?? '',mirrors:list.mirrors?.[url] ?? []}));
  const serverFingerprint=async url=>{
    if(!managed || !list.servers.includes(url))throw Error('Unknown server.');
    return (await trustedFingerprint(await filesFor(url))) ?? null;
  };
  const checkStatus=async url=>{
    const snapshot=list;
    const host=url===snapshot.active ? {config:hostOptions.config,pid:hostConnection.pid} : null;
    const status=await checkRoutes(dataRoot,snapshot,url,net.fetch,host);
    if(snapshot===list && snapshot.mirrors?.[url]?.length && await syncMirrors(dataRoot,snapshot,url))await updateMonitor();
    return status;
  };
  const changeServer=async(action,input,nickname,mirrors,browserRequest)=>{
    if(!managed || switching)throw Error('Server configuration is busy.');
    const selected=serverOrigin(input.trim());
    switching=true;
    const present=(connection)=>prompt=>{
      const details={...prompt,name:list.nicknames?.[selected]};
      return browserRequest ? browserRequest.show(details,connection.pid) : showTrust(details);
    };
    try{
      let updated={...list,nicknames:{...list.nicknames},mirrors:{...list.mirrors}};
      let reset;
      if(action==='identity' && list.servers.includes(selected)){
        const files=await filesFor(selected);
        if(!files)return entries();
        if(files.pin===activeTrust?.pin && !await trustedFingerprint(files)){
          await confirmServer(files,hostConnection,present(hostConnection),warned);
          return entries();
        }
        if(browserRequest?.startup){
          if(files.pin===activeTrust?.pin)await warnIfChanged(files,hostConnection,present(hostConnection),warned);
          return entries();
        }
        const pin=await confirmTrustReset(files,present(hostConnection));
        if(!pin)return entries();
        if(files.pin!==activeTrust?.pin){
          await resetTrust(files,pin);
          return entries();
        }
        reset={files,pin};
        updated.active=null;
      }else if(action==='save'){
        if(typeof nickname!=='string' || !nickname.trim() || nickname.trim().length>80)throw Error('Invalid nickname.');
        if(mirrors!==undefined){
          updated.mirrors[selected]=mirrorOrigins(selected,mirrors);
          await validateNewMirrors(dataRoot,list,selected,updated.mirrors[selected],net.fetch);
        }
        updated.nicknames[selected]=nickname.trim();
        updated.servers=[...new Set([...list.servers,selected])];
      }else if(action==='delete' && list.servers.includes(selected)){
        updated.servers=list.servers.filter(url=>url!==selected);
        delete updated.nicknames[selected];
        delete updated.mirrors[selected];
        if(selected===list.active)updated.active=null;
      }else if(action==='use' && list.servers.includes(selected)){
        if((await checkStatus(selected)).status!=='Reachable')throw Error('Server unavailable.');
        updated.active=selected;
      }else throw Error('Unknown server action.');
      if(action!=='use' && (list.mirrors?.[selected]?.length || updated.mirrors[selected]?.length)){
        await syncMirrors(dataRoot,updated,selected);
      }
      if(updated.active===list.active){
        list=await storeServers(dataRoot,updated);
        await updateMonitor();
        if(selected===list.active && !list.mirrors[selected]?.length)window?.webContents.send('desktop:server-disconnected',false);
        return entries();
      }
      const previousEndpoint=hostOrigin;
      const next=await prepareHost(updated);
      const nextTrust=updated.active ? await filesFor(updated.active) : null;
      stopSupervision();
      let nextConnection;
      try{
        const current=await ensureHost(hostOptions);
        await stopHost(current.pid);
        nextConnection=await ensureHost(next.hostOptions);
        if(reset)await resetTrust(reset.files,reset.pin);
        if(nextTrust && !await confirmServer(nextTrust,nextConnection,present(nextConnection),warned))
          throw Error('Server trust cancelled.');
        list=await storeServers(dataRoot,updated);
        await updateMonitor();
      }catch(error){
        if(nextConnection)await stopHost(nextConnection.pid);
        hostConnection=await ensureHost(hostOptions);
        hostOrigin=hostConnection.endpoint;
        if((nextConnection || previousEndpoint!==hostOrigin) && window)await window.loadURL(origin+'/login');
        throw error;
      }finally{
        if(nextConnection && list.active===updated.active){
          hostOptions=next.hostOptions;
          hostConnection=nextConnection;
          activeTrust=nextTrust;
          hostOrigin=nextConnection.endpoint;
          selectedChannels=next.selectedChannels;
          reports.stop();
          reports=errorReports(next.reporting);
        }
        if(window)stopSupervision=supervise();
      }
      if(window)clearPresentation();
      // A different loopback port needs a new document CSP. Ordinary switches reuse the port.
      if(window && (browserRequest || action!=='use' || previousEndpoint!==hostOrigin))await window.loadURL(origin+'/login');
      return entries();
    }finally{switching=false;}
  };

  // Only the authenticated Host writes these requests. The command line carries
  // a random identifier, never a URL, password or local credential.
  const processRequest=async id=>{
    const base=path.join(dataRoot,'server-'+id);
    const request=await readFile(base+'.request','utf8').catch(()=>null);
    if(!request)return;
    await unlink(base+'.request');
    const publish=async value=>{
      await writeFile(base+'.tmp',JSON.stringify(value),{mode:0o600});
      await rename(base+'.tmp',base+'.result');
    };
    let result={ok:false};
    try{
      const {pid,input}=JSON.parse(request);
      if(input.ticket!==id || !managed)throw Error('Stale server request.');
      // Browser replies arrive through the authenticated Host's identity
      // command. While switching, only the replacement Host can answer.
      if(input.action==='identity' && input.route?.startsWith('trust-reply/')){
        const [,challenge,choice]=input.route.split('/');
        if(browserReview && challenge===browserReview.id && pid===browserReview.pid && input.url===browserReview.url)
          browserReview.resolve(choice);
        return;
      }
      if(pid!==hostConnection.pid)throw Error('Stale server request.');
      if(input.action==='identity' && input.route==='fingerprint'){
        await publish({ok:true,fingerprint:await serverFingerprint(input.url)});
        return;
      }
      await changeServer(input.action,input.url,input.nickname,input.mirrors,{
        startup:input.action==='identity' && input.route==='startup',
        async show(prompt,pid){
          const challenge=randomUUID();
          let finish;
          const answer=new Promise(resolve=>{finish=resolve;});
          browserReview={id:challenge,pid,url:input.url,resolve:finish};
          const timer=setTimeout(()=>finish('cancel'),120000);
          try{
            await publish({prompt:{...prompt,id:challenge}});
            return await answer;
          }finally{clearTimeout(timer);browserReview=undefined;}
        }
      });
      result={ok:true};
    }catch(error){
      result.error=error.message?.match(/Mirror [0-9]+ failed server identity verification[.]/)?.[0];
    }
    await publish(result);
  };
  handleServerRequest=id=>processRequest(id).catch(error=>log.error('browser_server_request',error));
  if(requestId)await handleServerRequest(requestId);
  for(const id of waitingRequests.splice(0))await handleServerRequest(id);
  if(backgroundHost){installation.complete('Background host ready');log.event('background_host_ready',{pid:hostConnection.pid});await log.close();app.quit();return;}
  window=new BrowserWindow({width:1100,height:760,minWidth:600,minHeight:500,title:'Pulchra Desktop',
    ...(process.platform==='darwin' ? {titleBarStyle:'hidden',trafficLightPosition:{x:12,y:12}} : {frame:false}),
    show:false,icon:path.join(uiRoot,'favicon.ico'),webPreferences:{preload:path.join(root,'desktop','preload.cjs'),
      devTools:!app.isPackaged,contextIsolation:true,nodeIntegration:false,sandbox:true}});
  stopSupervision=supervise();
  origin='pulchra-ui://app';
  installUiProtocol({protocol,root:uiRoot,getHostOrigin:()=>hostOrigin});
  // The session can finish requests after Electron destroys the window.
  const rendererId=window.webContents.id;
  window.webContents.session.webRequest.onCompleted({urls:['http://*/*']},details=>{
    if(!quitting && details.webContentsId===rendererId && details.url.startsWith(hostOrigin+'/v1/')){
      const failure=hostFailure(details);
      if(failure)log.event('request_failed',failure);
      reports.hostResponse(details.url,details.statusCode,failure?.diagnosticCode);
    }
  });
  const cache=path.join(path.dirname(dataRoot),'frontend-update.json');
  let installerLaunched=false;
  updates=createUpdateMonitor({currentVersion:app.getVersion(),validate:authenticateUpdate,
    loadLatest:options=>loadLatestRelease(options,net.fetch),onError:(operation,error)=>log.error(operation,error),
    readRemembered:async()=>JSON.parse(await readFile(cache,'utf8')),
    remember:async value=>{await writeFile(cache+'.tmp',JSON.stringify(value));await rename(cache+'.tmp',cache);},
    download:(release,options)=>downloadInstaller(release,{...options,currentVersion:app.getVersion(),directory:path.join(app.getPath('userData'),'updates'),fetcher:net.fetch}),
    install:async(file,release,options)=>{
      stopSupervision();
      try {
        // Resolve the current authenticated host record, not the startup PID:
        // supervision may have restarted it since this UI opened.
        const current=await ensureHost(hostOptions);
        // The Unix host drains open requests on SIGTERM, including the
        // renderer's event stream. End that stream before waiting for exit.
        if(process.platform!=='win32')await window.loadURL('about:blank');
        await stopHost(current.pid);
        const installedBundle=await launchInstaller(file,release,options);
        if(process.platform==='darwin' && options?.relaunch!==false){
          const {relaunchMacBundle}=await import('./update-mac.mjs');
          relaunchMacBundle(app,installedBundle);
        }
        if(process.platform==='linux' && options?.relaunch!==false)app.relaunch({execPath:process.env.APPIMAGE,args:process.argv.includes('--portable')?['--portable']:[]});
        installerLaunched=true;
        app.quit();
      } catch(error){
        const previousEndpoint=hostOrigin;
        try {hostConnection=await ensureHost(hostOptions);hostOrigin=hostConnection.endpoint;}
        finally {
          stopSupervision=supervise();
          if(process.platform!=='win32' || previousEndpoint!==hostOrigin)await window.loadURL(origin);
        }
        throw error;
      }
    },
    onChange:state=>{if(!window.isDestroyed())window.webContents.send('desktop:update-state',state);}});
  void updates.start().catch(error=>log.error('update_check',error));
  powerMonitor.on('resume',()=>void updates.check());
  const unreadIcon=nativeImage.createFromPath(path.join(root,'desktop','taskbar-unread.png'));
  let unread=false;
  const applyBadge=()=>{if(process.platform==='win32'&&!window.isDestroyed())window.setOverlayIcon(unread?unreadIcon:null,unread?'Unread notifications':'');};
  const updateBadge=value=>{const next=value===true;if(next!==unread){unread=next;applyBadge();}};

  window.on('show',applyBadge);
  const trusted=event=>event.sender===window.webContents && event.senderFrame===window.webContents.mainFrame
    && uiOrigin(event.senderFrame.url)===origin;
  ipcMain.on('desktop:debug-action',(event,value)=>{
    if(!trusted(event))return;
    const action=debugAction(value);if(action)log.event('action',{...action,route:debugRoute(event.senderFrame.url)});
  });
  const invoke=(name,handler)=>ipcMain.handle(name,async(event,...args)=>{
    if(!trusted(event)) throw new Error('Unavailable desktop operation');
    if(!['desktop:state','desktop:update-state','desktop:region-bounds'].includes(name))log.event('desktop_action',{action:name});
    try{return await handler(...args);}catch(error){log.error(name,error);throw error;}
  });
  invoke('desktop:error-reporting',enabled=>enabled===undefined ? reports.state() : reports.set(enabled));
  invoke('desktop:open-installation-folder',async()=>{
    if(!app.isPackaged)throw Error('Opening the installation folder requires an installed desktop build.');
    const {installationFolder}=await import('./setup/install.mjs');
    const folder=installationFolder(process.platform,process.execPath,process.env.APPIMAGE);
    if(await shell.openPath(folder))throw Error('Could not open the installation folder.');
  });
  invoke('desktop:manage-installation',async()=>{
    if(!app.isPackaged)throw Error('Installation management is available in an installed desktop build.');
    if(process.platform==='win32'){
      const manager=path.join(process.env.LOCALAPPDATA,'Pulchra','Setup','Pulchra Setup.exe');
      const error=await shell.openPath(manager);
      if(error)throw Error('Could not open the installed setup program. Run the current Pulchra installer once to restore it.');
      return;
    }
    const {openSetup}=await import('./setup/window.mjs');
    await openSetup({parent:window,beforeChange:async()=>{
      if(updates.state().phase==='installing')throw Error('An update is being installed.');
      stopSupervision();
      await window.loadURL('about:blank');
      const current=await ensureHost(hostOptions);
      await stopHost(current.pid);
    },recover:async()=>{
      hostConnection=await ensureHost(hostOptions);
      hostOrigin=hostConnection.endpoint;
      stopSupervision=supervise();
      await window.loadURL(origin);
    },finish:()=>{installerLaunched=true;app.quit();}}).catch(error=>{installation.report('Could not open Pulchra setup',error);throw error;});
  });
  ipcMain.on('desktop:server',event=>{event.returnValue=trusted(event)&&managed ? list.active : null;});
  ipcMain.on('desktop:saved-servers',event=>{event.returnValue=trusted(event)&&managed ? list.servers : null;});
  const clearReview=()=>{
    trustReady=false;
    desktopReview?.resolve('cancel');
    desktopReview=undefined;
  };
  window.webContents.on('did-start-navigation',({isMainFrame,isSameDocument})=>{
    if(isMainFrame && !isSameDocument)clearReview();
  });
  window.webContents.on('render-process-gone',clearReview);
  window.on('closed',clearReview);
  ipcMain.on('desktop:trust-reply',(event,id,choice)=>{
    if(!trusted(event) || !desktopReview || desktopReview.id!==id)return;
    desktopReview.resolve(window.isVisible() && !window.isMinimized() ? choice : 'cancel');
    desktopReview=undefined;
  });
  let startupChecked=false;
  const checkStartup=async()=>{
    if(startupChecked || !trustReady || !window.isVisible() || window.isMinimized() || switching || !activeTrust)return;
    startupChecked=true;
    switching=true;
    try{
      if(!await trustedFingerprint(activeTrust))await confirmServer(activeTrust,hostConnection,showTrust,warned);
    }catch(error){log.error('first_server_verification',error);}
    finally{switching=false;}
  };
  ipcMain.on('desktop:trust-ready',event=>{
    if(!trusted(event))return;
    trustReady=true;
    void checkStartup();
  });
  window.on('show',checkStartup);
  window.on('restore',checkStartup);
  // Host can detect a change during any operation, even after login.
  setInterval(()=>{
    if(activeTrust && trustReady && !switching && !desktopReview && !window.isDestroyed() && window.isVisible() && !window.isMinimized())
      void warnIfChanged(activeTrust,hostConnection,showTrust,warned).catch(error=>log.error('server_identity',error));
  },3000).unref();
  invoke('desktop:server-list',()=>managed ? entries() : []);
  invoke('desktop:server-history',()=>managed ? serverHistory(dataRoot,list) : {});
  invoke('desktop:route-status',(primary,url)=>{
    if(!managed)throw Error('Unknown server.');
    return checkRoute(dataRoot,list,primary,url,net.fetch);
  });
  invoke('desktop:server-status',url=>{
    if(!managed || !list.servers.includes(url))throw Error('Unknown server.');
    return checkStatus(url);
  });
  // Retry outstanding mirror verification and report total outages while the
  // native host independently reconnects its authenticated change stream.
  let checkingRoutes=false;
  setInterval(async()=>{
    if(!managed || checkingRoutes || switching || !list.active || !list.mirrors?.[list.active]?.length)return;
    const snapshot=list;
    checkingRoutes=true;
    try {
      const result=await checkStatus(snapshot.active).catch(()=>({status:'Disconnected'}));
      if(list===snapshot && !window.isDestroyed()){
        window.webContents.send('desktop:server-disconnected',result.status==='Disconnected');
        window.webContents.send('desktop:active-route',{url:snapshot.active,result});
      }
    }finally{checkingRoutes=false;}
  },15000).unref();
  invoke('desktop:server-fingerprint',serverFingerprint);
  invoke('desktop:server-change',changeServer);
  ipcMain.on('desktop:sandbox-origin',event=>{event.returnValue=trusted(event)?origin:null;});
  ipcMain.on('desktop:host-origin',event=>{event.returnValue=trusted(event)?hostOrigin:null;});
  ipcMain.on('desktop:host-token',event=>{event.returnValue=trusted(event)?hostConnection.token:null;});
  ipcMain.on('desktop:channel-selection-read',(event,key)=>{event.returnValue=trusted(event)?selectedChannels.read(key):null;});
  ipcMain.on('desktop:channel-selection-save',(event,key,value)=>{
    try{event.returnValue=trusted(event)&&selectedChannels.save(key,value);}
    catch(error){log.error('channel_selection_save',error);event.returnValue=false;}
  });
  ipcMain.on('desktop:parent-window-handle',event=>{
    if(!trusted(event)||process.platform!=='win32'){event.returnValue=null;return;}
    const bytes=window.getNativeWindowHandle();
    const handle=bytes.length===8?Number(bytes.readBigUInt64LE()):bytes.readUInt32LE();
    event.returnValue=Number.isSafeInteger(handle)&&handle>0?handle:null;
  });
  ipcMain.on('desktop:unread', (event,value)=>{if(trusted(event))updateBadge(value===true);});
  invoke('desktop:gif',url=>loadGif(url,{signal:AbortSignal.timeout(12000)}));
  let previewRequests=0;
  invoke('desktop:link-preview',async url=>{
    if(typeof url!=='string'||url.length>2048||previewRequests>=4)return null;
    previewRequests++;
    try{return await resolveLinkPreview(url);}catch{return null;}finally{previewRequests--;}
  });
  invoke('desktop:state',()=>({decorated:false,maximized:window.isMaximized()}));
  const openProtectedRegion = installCaptureProtection(window, invoke);
  invoke('desktop:minimize',()=>window.minimize());
  invoke('desktop:maximize',()=>window.isMaximized()?window.unmaximize():window.maximize());
  invoke('desktop:close',()=>window.close());
  invoke('desktop:update-state',()=>updates.state());
  invoke('desktop:update-check',()=>updates.check());
  invoke('desktop:update-download',()=>updates.download());
  invoke('desktop:update-on-close',enabled=>updates.setInstallOnClose(enabled));
  invoke('desktop:update-restart',()=>updates.restart());
  const pendingPresentation=new Map(),closing=new Map();
  const askRenderer=(method,request)=>new Promise((resolve,reject)=>{
    const id=randomUUID();
    const timer=setTimeout(()=>{pendingPresentation.delete(id);reject(new Error('Notification presentation timed out'));},15000);
    pendingPresentation.set(id,value=>{clearTimeout(timer);resolve(value);});
    window.webContents.send('desktop:notification-request',{id,method,request});
  });
  ipcMain.on('desktop:notification-reply',(event,id,value)=>{
    if(!trusted(event))return;const resolve=pendingPresentation.get(id);pendingPresentation.delete(id);resolve?.(value);
  });
  notifications=createDesktopNotifications({openDesktop:uri=>acceptLinks([uri]),log,url:()=>origin+'/__notifications',
    installProtocol:protocol=>installUiProtocol({protocol,root:uiRoot,getHostOrigin:()=>hostOrigin}),
    mute:request=>askRenderer('mute',request)});
  function clearPresentation(){
    notifications.clear();closing.clear();unread=false;applyBadge();
    for(const resolve of pendingPresentation.values())resolve(null);
    pendingPresentation.clear();
  };
  ipcMain.on('desktop:notification-reset',event=>{if(trusted(event))clearPresentation();});
  window.webContents.on('render-process-gone',clearPresentation);
  window.webContents.on('did-start-navigation',details=>{if(details.isMainFrame&&!details.isSameDocument)clearPresentation();});
  ipcMain.on('desktop:notification-show',(event,value)=>{
    if(!trusted(event)||typeof value?.id!=='string')return;
    closing.get(value.id)?.();
    closing.set(value.id,notifications.show(value,async function*(signal){
      const images=await askRenderer('artwork',{id:value.id});if(!signal.aborted&&images)yield images;
    }));
    if(closing.size>128){const id=closing.keys().next().value;closing.get(id)?.();closing.delete(id);}
  });
  ipcMain.on('desktop:notification-close',(event,id)=>{if(trusted(event)){closing.get(id)?.();closing.delete(id);}});
  let trayIcon=path.join(uiRoot,'favicon.ico');
  if(process.platform==='darwin'){
    trayIcon=nativeImage.createFromPath(path.join(uiRoot,'logo-colorized.png')).resize({width:22});
    trayIcon.setTemplateImage(true);
  }else if(process.platform==='linux'){
    trayIcon=nativeImage.createFromPath(path.join(uiRoot,'logo-colorized.png')).resize({width:22});
  }
  tray=new Tray(trayIcon);
  tray.setToolTip('Pulchra');
  tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Pulchra',click:()=>{window.show();window.focus();}},
    {label:'Quit Pulchra',click:()=>app.quit()}]));
  tray.on('double-click',()=>{window.show();window.focus();});
  // Both the title-bar close (normally hide to tray) and Quit honor the user's choice.
  const handleUpdateOnClose=()=>{
    if(installerLaunched)return false;
    const state=updates.state();
    if(state.phase==='installing')return true;
    if(!state.installOnClose)return false;
    void updates.restart({relaunch:false}).catch(()=>{window.show();window.focus();});
    return true;
  };
  window.on('close',event=>{
    if(!quitting){event.preventDefault();if(!handleUpdateOnClose())window.hide();}
  });
  ipcMain.on('desktop:links-ready',event=>{
    if(!trusted(event)) return;linksReady=true;
    for(const uri of pending.splice(0)) window.webContents.send('desktop:open-link',uri);
  });
  if(process.platform==='darwin')installMacFullscreen(window);
  window.on('resize',()=>window.webContents.send('desktop:resized'));
  window.webContents.on('did-start-navigation',(_event,_url,inPlace,main)=>{if(main&&!inPlace)linksReady=false;});
  window.webContents.on('did-navigate',(_event,url)=>log.event('navigation',{route:debugRoute(url)}));
  window.webContents.on('did-navigate-in-page',(_event,url,main)=>{if(main)log.event('navigation',{route:debugRoute(url)});});
  window.webContents.on('console-message',details=>recordRendererConsole(log,details));
  window.webContents.on('preload-error',(_event,_path,error)=>{
    installation.report('Pulchra could not load the desktop interface',error,{operation:'Loading desktop preload'});
    log.error('preload',error);
  });
  window.webContents.on('did-fail-load',(_event,code,description,_url,mainFrame)=>{
    const error=Object.assign(new Error(description),{code});
    if(mainFrame && code!==-3)installation.failure(error,'Loading desktop interface');
    log.error('renderer_load',error);
  });
  window.webContents.on('render-process-gone',(_event,details)=>{
    installation.failure(Object.assign(Error(details.reason),{exitCode:details.exitCode}),'Desktop renderer stopped');
    log.event('renderer_stopped',{reason:details.reason,exitCode:details.exitCode});
  });
  window.webContents.on('will-navigate',(event,url)=>{if(uiOrigin(url)!==origin) event.preventDefault();});
  window.webContents.setWindowOpenHandler(({url,frameName})=>{
    if (url === 'about:blank') return openProtectedRegion(frameName);
    if(/^https?:\/\//.test(url)) void shell.openExternal(url).catch(error=>log.error('open_external',error));
    return {action:'deny'};
  });
  installDesktopPermissions(window, origin);
  installScreenSharing(window, origin, {desktopCapturer, ipcMain, log, BrowserWindow, screen});
  installDesktopFocus(window);
  installation.step('Loading the desktop interface');
  window.once('ready-to-show',()=>{window.show();window.maximize();});
  await window.loadURL(origin);
  installation.complete('Desktop loaded');
  app.on('before-quit',event=>{
    if(quitting)return;event.preventDefault();
    if(handleUpdateOnClose())return;
    quitting=true;
    reports.stop();stopSupervision();updates?.stop();tray?.destroy();notifications?.dispose();
    log.event('application_stop');void log.close().finally(()=>app.quit());
  });

  }).catch(async error=>{
    installation.report('Pulchra could not start',error,{silent:backgroundHost});
    log.error('startup_failed',error);await log.close();
    app.exit(1);
  });
}
