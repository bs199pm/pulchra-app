import {readFileSync,renameSync,writeFileSync} from 'node:fs';
import {request as http} from 'node:http';
import {request as https} from 'node:https';
import path from 'node:path';
import {serverOrigin} from './servers.mjs';

function area(operation) {
  const key=String(operation).toLowerCase();
  if (/^update/.test(key)) return 'updates';
  if (/^(startup|preload|renderer_load)/.test(key)) return 'startup';
  if (/^(desktop|renderer|runtime)/.test(key)) return 'runtime';
  if (/^(account|authentication|login)/.test(key)) return 'account';
  if (/^(communit|channel|scope|member|invite)/.test(key)) return 'communities';
  if (/^(message|conversation|direct)/.test(key)) return 'messages';
  if (/^(media|file|asset|attachment)/.test(key)) return 'media';
  if (/^notification/.test(key)) return 'notifications';
  if (/^(profile|user|post)/.test(key)) return 'profiles';
  return 'other';
}

function failure(error) {
  switch(error?.diagnosticCode){
    case 'ROUTE_TIMEOUT': case 'SERVER_HTTP_504': case 'ROUTE_HTTP_504': return 'timeout';
    case 'ROUTE_UNREACHABLE': case 'ROUTE_INTERRUPTED': case 'ROUTE_CERTIFICATE':
    case 'HOST_TRANSPORT': case 'ROUTE_HTTP_502': return 'network';
  }
  if (error?.status===503 || error?.code==='unavailable') return 'unavailable';
  if (error?.status===504 || error?.name==='TimeoutError') return 'timeout';
  if (error?.status>=500) return 'internal';
  if (error?.name==='TypeError') return 'type';
  if (error?.name==='RangeError') return 'range';
  if (error?.name==='ReferenceError') return 'reference';
  if (error?.code==='ECONNREFUSED' || error?.code==='ENOTFOUND') return 'network';
  return 'unexpected';
}

// A separate, cookie-free request. Do not follow redirects or read a response body.
function post(origin,certificate,body,signal) {
  const request=origin.startsWith('https:') ? https : http;
  const req=request(origin+'/v1/error-reports',{agent:false,method:'POST',signal,
    ca:certificate ? readFileSync(certificate) : undefined,
    headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},
    response=>response.destroy());
  req.on('error',()=>{}); // Best effort. Never report a reporting failure.
  req.end(body);
}

export function errorReports({directory,server,certificate,version,hostVersion,send=post}) {
  const origin=server ? serverOrigin(server) : null;
  const file=path.join(directory,'error-reports.json');
  let enabled=false,controller=new AbortController();
  try { enabled=!!origin && JSON.parse(readFileSync(file,'utf8')).enabledFor===origin; }
  catch { /* Missing or unreadable consent is off. */ }
  const valid=v=>typeof v==='string' && /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(v);
  const recent=new Map();
  function report(component,feature,kind) {
    if (!enabled || !valid(version) || !valid(hostVersion)) return;
    const now=Date.now(),key=[component,feature,kind].join('/');
    for (const [id,time] of recent) if (now-time>=60000) recent.delete(id);
    if (recent.has(key) || recent.size>=10) return;
    recent.set(key,now);
    const body=JSON.stringify({version,hostVersion,os:process.platform,component,area:feature,failure:kind});
    try { send(origin,certificate,body,AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])); }
    catch { /* Diagnostics must never interrupt the app. */ }
  }
  return {
    state:()=>({enabled,available:!!origin}),
    set(value) {
      if (!origin || typeof value!=='boolean') throw Error('Invalid reporting preference.');
      writeFileSync(file+'.tmp',JSON.stringify({enabledFor:value ? origin : null}),{mode:0o600});
      renameSync(file+'.tmp',file);
      enabled=value;
      if (!enabled) {controller.abort();controller=new AbortController();recent.clear();}
      return enabled;
    },
    stop(){enabled=false;controller.abort();},
    error(operation,error) {
      if (!enabled || error?.name==='AbortError' || (error?.status>=400 && error.status<500)
          || ['rejected','unauthorized','invalid_input','cancelled'].includes(error?.code)) return;
      if (operation==='host_restart') report('host','runtime','restart');
      else report('app',area(operation),failure(error));
    },
    event(name,details) {
      if (name==='renderer_error') this.error(details.operation,details.error);
      if (name==='renderer_stopped' && ['crashed','oom','abnormal-exit'].includes(details.reason)) report('app','runtime','crash');
    },
    hostResponse(url,status,diagnosticCode) {
      if (!enabled || status<500 || status>599) return;
      report('host',area(new URL(url).pathname.split('/')[2]),failure({status,diagnosticCode}));
    },
  };
}
