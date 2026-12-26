import {mkdirSync, openSync, closeSync, appendFileSync, createWriteStream} from 'node:fs';
import path from 'node:path';

const token = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(value) ? value : undefined;
const actions = new Set(['Continue','Back','Cancel','Close','Save','Apply','Delete','Remove','Edit','Add','Create',
  'Approve','Reject','Accept','Decline','Confirm','Retry','Reload','Refresh','Sign in','Sign out','Unlock','Lock',
  'Create Account','Create community','Community menu','Share community','Create invite link','Copy invite link',
  'Use invite link','Request to join','Send message','Close window','Minimize window','Maximize window',
  'Invites','Rules','Display','Emojis','Roles','Members','Reports','Storage','Integrations','Settings']);
const routes = new Set('notifications my-feed a dm profile u settings status message-boards community-management community-notices administration network prototype community-invite invites rules display emojis audit roles channels categories new members reports definitions types punishments appeals storage integrations'.split(' '));
export function debugRoute(url) {
  try {return new URL(url).pathname.split('/').map(part => !part || routes.has(part) ? part : ':id').join('/');}
  catch {return '/unknown';}
}
export function debugAction(value) {
  if (!value || !['click','change','submit'].includes(value.event)) return null;
  return {event:value.event, component:token(value.component), target:token(value.target),
    role:token(value.role), type:token(value.type), action:actions.has(value.action) ? value.action : undefined};
}
const diagnosticPattern=/^(?:(?:HOST|SERVER|ROUTE)_HTTP_[45]\d{2}|ROUTE_(?:TIMEOUT|CERTIFICATE|UNREACHABLE|INTERRUPTED|UNTRUSTED|FINGERPRINT|DEPLOYMENT)|HOST_TRANSPORT)$/;
export function hostFailure(details) {
  if (details.statusCode < 400) return;
  const headers=details.responseHeaders ?? {};
  const field=name=>headers[Object.keys(headers).find(key=>key.toLowerCase()===name)]?.[0];
  const diagnosticCode=field('x-pulchra-diagnostic');
  const id=field('x-pulchra-request-id');
  const area=new URL(details.url).pathname.split('/')[2];
  return {
    area:['account','accounts','server','signals','messages','conversations','communities','channels','social','profiles','files','notifications','control'].includes(area)?area:'other',
    status:details.statusCode,
    diagnosticCode:diagnosticPattern.test(diagnosticCode)?diagnosticCode:'HOST_HTTP_'+details.statusCode,
    ...(/^[a-f0-9]{32}$/.test(id)?{correlation_id:id}:{})
  };
}
export function recordRendererConsole(log, details) {
  if (details.level === 'error' || details.level === 'warning') {
    // Only the application's bounded error envelope is diagnostic input. Never
    // persist arbitrary console text, source URLs, messages or stack payloads.
    const match = /^Pulchra UI error ([a-zA-Z0-9_.:-]{1,96}) (\{.*\})$/.exec(details.message ?? '');
    if (match) {
      try {
        const source = JSON.parse(match[2]), error = {};
        for (const key of ['name', 'code', 'correlation_id', 'display_code']) {
          const value = token(source?.[key]);
          if (value) error[key] = value;
        }
        if (Number.isInteger(source?.status)) error.status = source.status;
        if (typeof source?.diagnosticCode==='string' && diagnosticPattern.test(source.diagnosticCode)) error.diagnosticCode=source.diagnosticCode;
        if (typeof source?.uncertain==='boolean') error.uncertain=source.uncertain;
        log.event('renderer_error', {operation:match[1], error});
        return;
      } catch { /* Unstructured console output retains only severity and line. */ }
    }
    log.event('renderer_console', {level:details.level, line:Number.isSafeInteger(details.lineNumber) ? details.lineNumber : undefined});
  }
}
export function debugRequest(command, request) {
  const value = {command:token(command) ?? 'unknown'};
  // Deliberately omit request bodies, names, message text, credentials and links.
  for (const key of ['kind','community_id','channel_id','request_id']) {
    const safe=token(request?.[key]); if (safe) value[key]=safe;
  }
  const operation=token(request?.operation?.kind ?? request?.message?.value?.operation?.kind ?? request?.kind); if(operation) value.operation=operation;
  const payload=request?.message?.args?.value;
  const action=token(payload?.command?.kind ?? payload?.query?.kind ?? request?.command?.kind ?? request?.query?.kind);
  if(action)value.operation=action;
  if(typeof request?.approve === 'boolean') value.approve=request.approve;
  return value;
}
export function debugResult(value) {
  if(value?.contract && value?.value) value=value.value;
  else if(value?.message?.args?.value)value=value.message.args.value;
  else if(value?.message?.value)value=value.message.value;
  const result={};
  for(const key of ['phase','state','kind','code']) {
    const safe=token(value?.[key]); if(safe) result[key]=safe;
  }
  for(const key of ['reviewed','accepted'])if(typeof value?.[key]==='boolean')result[key]=value[key];
  return result;
}
function clean(message) {
  return String(message).replace(/\x1b\[[0-9;]*m/g,'')
    .replace(/https:\/\/pulchra\.mors(?::\d+)?\/(?:join|connect)\/[^\s"']+/gi,'[redacted-link]')
    .replace(/pulchra:\/\/[^\s"']+/gi,'[redacted-link]')
    .replace(/Bearer\s+[^\s"']+/gi,'Bearer [redacted]')
    .replace(/((?:["']?)(?:password|passphrase|token|secret|authorization|focus_pin|content_base64)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,}]+)/gi,'$1[redacted]')
    .replace(/[A-Za-z0-9+/_=-]{128,}/g,'[redacted-data]')
    .replace(/[\r\n\x00-\x1f\x7f]/g,' ').slice(0,8192);
}

/** Keep error diagnostics and cause chains, never arbitrary request/config properties. */
export function debugError(error, seen=new Set(), depth=0) {
  if(depth>=8)return {message:'[cause depth limit]'};
  if(error===null || typeof error!=='object')return {message:clean(error)};
  if(seen.has(error))return {message:'[circular error cause]'};
  seen.add(error);const value={};
  for(const key of ['name','message','stack','code','status','correlation_id','operationId','errno','syscall','retry','display_code','field_path',
    'category','reason','operation','channel_id','failed_check','authorization_cause','required_permission']){
    if(typeof error[key]==='string')value[key]=clean(error[key]);
    else if(typeof error[key]==='number')value[key]=error[key];
  }
  if(error.cause!==undefined)value.cause=debugError(error.cause,seen,depth+1);
  if(error.error!==undefined)value.error=debugError(error.error,seen,depth+1);
  if(Array.isArray(error.errors))value.errors=error.errors.slice(0,16).map(item=>debugError(item,seen,depth+1));
  return value;
}

/** Retain transitions and failures; summarize repetitive successful reads. */
export function createRequestTrace(log){
  const groups=new Map();
  const write=(event,details)=>log(`${event} ${JSON.stringify(details)}`,{label:'FRONTEND'});
  const read=details=>/^(?:(?:core|message)\.(?:query|events)|account\.events|network\.(?:status|diagnostics)|community\.(?:realtimeSnapshot|list)|setup\.poll|media\.read)$/.test(details.command??'') ||
    ['community.invites','community.joins'].includes(details.command) && details.operation==='list';
  // Result kinds describe the response, and may differ from request kinds.
  // Keep both halves of a read in the same aggregation group.
  const key=details=>`${details.command}:${details.operation??''}`;
  function flush(){for(const [operation,group] of groups){
    if(group.count){const values=group.times.sort((a,b)=>a-b);write('read_summary',{operation,count:group.count,samples:values.length,p99_ms:values[Math.ceil(values.length*.99)-1],max_ms:group.max});}
    group.count=0;group.times=[];group.max=0;
  }}
  const timer=setInterval(flush,30000);timer.unref?.();
  const trace=(event,details)=>{
    if(!read(details)||event==='request_failed'){write(event,details);return;}
    const id=key(details);let group=groups.get(id);
    if(!group){if(groups.size>=128){write(event,details);return;}group={count:0,times:[],max:0,state:undefined};groups.set(id,group);}
    if(event==='request'){if(group.state===undefined)write(event,details);return;}
    const state=JSON.stringify([details.status,details.phase,details.state,details.kind]);
    if(state!==group.state){write(event,details);group.state=state;return;}
    group.count++;group.max=Math.max(group.max,details.duration_ms);
    // Bounded samples; the full-window maximum is retained even after overflow.
    if(group.times.length<4096)group.times.push(details.duration_ms);
  };
  trace.close=()=>{clearInterval(timer);flush();};return trace;
}

// One owner per application launch. Opening truncates the previous session;
// bridge reconnects and renderer reloads reuse this same writer.
export function createDebugLog(filename,reporter=()=>null) {
  mkdirSync(path.dirname(filename),{recursive:true});
  closeSync(openSync(filename,'w',0o600));
  const stream=createWriteStream(filename,{fd:openSync(filename,'a',0o600),highWaterMark:65536});
  let closed=false,dropped=0,closing;
  stream.on('error',error=>{closed=true;console.error('Unable to write Pulchra debug.log.',debugError(error));});
  const log=(message,metadata={})=>{
    if(closed)return;
    const {level='info',source,fields}=metadata;
    const label=metadata.label ?? [token(source)?.toUpperCase(),token(level)?.toUpperCase() ?? 'INFO'].filter(Boolean).join(' ');
    // SDK/native messages carry attribution and diagnostics separately from text.
    // Retain known diagnostic fields, never arbitrary request/config payloads.
    if(source || fields){
      const details={};
      for(const key of ['source','communityId','module','command','invocationId']){
        const value=token(metadata[key]);if(value)details[key]=value;
      }
      const diagnostic={};
      for(const key of ['event','operation','route','stage','status','correlationId','correlation_id','reason',
        'channel_id','failed_check','authorization_cause','required_permission','retry','retry_after_ms']){
        const value=fields?.[key];
        if(typeof value==='string'||typeof value==='number'||typeof value==='boolean')diagnostic[key]=value;
      }
      if(fields?.error!==undefined)diagnostic.error=debugError(fields.error);
      if(Object.keys(diagnostic).length)details.fields=diagnostic;
      message=`${message} ${JSON.stringify(details)}`;
    }
    // Slow disks must not block the UI or grow an unbounded logging queue.
    if(stream.writableLength>=1048576){
      if(level==='error'||/ERROR|FATAL/.test(label)||/^(?:error |request_failed )/.test(message)){
        try{appendFileSync(filename,`${new Date().toISOString()} [${clean(label).slice(0,32)}] ${clean(message)}\n`);}
        catch(error){console.error('Unable to persist error diagnostic',debugError(error),clean(message));}
      }else dropped++;
      return;
    }
    if(dropped){stream.write(`${new Date().toISOString()} [FRONTEND] log_overflow {"dropped":${dropped}}\n`);dropped=0;}
    stream.write(`${new Date().toISOString()} [${clean(label).slice(0,32)}] ${clean(message)}\n`);
  };
  function close(){return closing??=(async()=>{closed=true;if(stream.destroyed)return;await new Promise(resolve=>{stream.once('error',resolve);stream.end(resolve);});})();}
  log.event=(name,details={})=>{
    if(name==='renderer_error'||name==='renderer_stopped')reporter()?.event(name,details);
    log(`${name} ${JSON.stringify(details)}`,{label:'FRONTEND'});
  };
  log.error=(operation,error,details={})=>{
    reporter()?.error(operation,error);
    log(`error ${JSON.stringify({operation,...details,error:debugError(error)})}`,{label:'ERROR'});
  };
  // Fatal exceptions may terminate before an asynchronous write callback runs.
  // Crash and error-overflow paths synchronously preserve failure evidence.
  log.fatal=(operation,error)=>{try{appendFileSync(filename,`${new Date().toISOString()} [FATAL] ${clean(JSON.stringify({operation,error:debugError(error)}))}\n`,{mode:0o600});}catch(writeError){console.error('Unable to persist fatal diagnostic',writeError);}};
  log.flush=()=>new Promise(resolve=>{if(stream.destroyed)resolve();else stream.write('',resolve);});
  log.close=close;
  return log;
}
