import {createHash, randomBytes, randomUUID, X509Certificate} from 'node:crypto';
import {get as httpsGet} from 'node:https';
import path from 'node:path';
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';

export function localServer(url) {
  return url.protocol === 'http:' && ['127.0.0.1','[::1]'].includes(url.hostname);
}

export function serverOrigin(input) {
  const url = new URL(input);
  if ((url.protocol !== 'https:' && !localServer(url)) || url.username || url.password || url.pathname !== '/' ||
      url.search || url.hash) throw Error('Enter an HTTPS server address without a path.');
  return url.origin;
}

async function readOptional(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

export async function serverList(root) {
  const saved = await readOptional(path.join(root, 'servers.json'));
  if (saved) {
    const nicknames = {...saved.nicknames};
    const used = new Set(Object.values(nicknames));
    let number = 1;
    for (const url of saved.servers) {
      if (nicknames[url]?.trim()) continue;
      while (used.has('Server '+number)) number++;
      nicknames[url] = 'Server '+number++;
      used.add(nicknames[url]);
    }
    return {...saved,nicknames};
  }
  const legacy = await readOptional(path.join(root, 'host.json'));
  const override = legacy && await readOptional(path.join(legacy.data_dir, 'server.json'));
  const active = override?.serverUrl ?? legacy?.default_server_url ?? null;
  return {active, legacy:active, servers:active ? [active] : [],nicknames:active ? {[active]:'Server 1'} : {}};
}

export function serverDirectory(root, list, origin) {
  if (list.legacy === origin) return root;
  return path.join(root, 'servers', createHash('sha256').update(origin).digest('hex'));
}

export async function storeServers(root, updated) {
  await mkdir(root, {recursive:true});
  const file = path.join(root, 'servers.json');
  await writeFile(file+'.tmp', JSON.stringify(updated), {mode:0o600});
  await rename(file+'.tmp', file);
  return updated;
}

// Only cache bindings endorsed by the canonical HTTPS endpoint.
export async function trustedRoute(root,list,url) {
  const directory=serverDirectory(root,list,url);
  const binding=await readOptional(path.join(directory,'verified-route.json'));
  if(!binding)return null;
  if(binding.trust==='https')return {origin:serverOrigin(binding.origin)};
  if(!/^[a-f0-9]{64}$/.test(binding.caHash))throw Error('Invalid cached certificate.');
  return {origin:serverOrigin(binding.origin),certificate:path.join(directory,binding.caHash+'.pem')};
}

function httpsResponse(url,options) {
  return new Promise((resolve,reject)=>{
    httpsGet(url,{...options,agent:false},response=>{
      resolve({ok:response.statusCode===200,body:response,headers:response.headers});
      if(response.statusCode!==200)response.destroy();
    }).on('error',reject);
  });
}

async function readBody(response,limit) {
  if(!response.ok){await response.body?.cancel?.();throw Error('Request failed.');}
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.byteLength;
    if(size>limit)throw Error('Response too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const hash=value=>createHash('sha256').update(value).digest('hex');
const privateAddress=/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|127\.)/;

export function privateHttpsOrigin(url) {
  const address=new URL(url);
  return address.protocol==='https:' && /^\d+\.\d+\.\d+\.\d+$/.test(address.hostname) &&
    privateAddress.test(address.hostname);
}

async function persist(directory,name,content) {
  await mkdir(directory,{recursive:true});
  const file=path.join(directory,name),temp=file+'.'+randomUUID()+'.tmp';
  await writeFile(temp,content,{mode:0o600});
  await rename(temp,file);
}

function anonymousGet(fetcher,url,signal) {
  return fetcher(url,{credentials:'omit',redirect:'error',cache:'no-store',signal});
}

function releaseVersion(response) {
  const header = 'pulchra-server-version';
  const value = response.headers?.get?.(header) ?? response.headers?.[header];
  return typeof value === 'string' && /^\d{1,10}\.\d{1,10}\.\d{1,10}$/.test(value) ? value : undefined;
}

async function probe(url,fetcher,route) {
  try {
    const signal=AbortSignal.timeout(5000);
    const endpoint=url+'/v1/capabilities';
    const ca=route?.certificate ? await readFile(route.certificate) : null;
    const started=performance.now();
    const response=ca ?
      await httpsResponse(endpoint,{ca,signal}) :
      await anonymousGet(fetcher,endpoint,signal);
    if(!response.ok){await response.body?.cancel?.();return {status:'Unavailable'};}
    let caps;
    try{caps=JSON.parse(await readBody(response,65536));}
    catch{return {status:'Incompatible'};}
    if(!compatible(caps,caps?.origin))return {status:'Incompatible'};
    const origin=serverOrigin(caps.origin);
    return {origin,latencyMs:Math.round(performance.now()-started),serverVersion:releaseVersion(response),
      status:origin===(route?.origin ?? url)?'Reachable':'Incompatible'};
  }catch(error){return {status:error.name==='TimeoutError'?'Timed out':'Unreachable'};}
}

export async function checkServer(root,list,url,fetcher) {
  return (await measureServer(root,list,url,fetcher)).status;
}

async function measureServer(root,list,url,fetcher) {
  const cached=await trustedRoute(root,list,url);
  const result=await probe(url,fetcher,cached);
  const status=await verifyRoute(root,list,url,fetcher,cached,result);
  if(status!=='Reachable')return {status};
  const check={status,latencyMs:result.latencyMs};
  if(result.serverVersion)check.serverVersion=result.serverVersion;
  return check;
}

async function verifyRoute(root,list,url,fetcher,cached,result) {
  const {status,origin:reported}=result;
  if(status==='Reachable' || !url.startsWith('https://'))return status;
  const directory=serverDirectory(root,list,url);
  try{
    const signal=AbortSignal.timeout(5000);
    if(reported){
      if(!reported.startsWith('https://') || (cached && cached.origin!==reported))return status;
      const path='/v1/route-proof/'+randomBytes(32).toString('hex');
      const proof=async address=>readBody(await anonymousGet(fetcher,address+path,signal),128);
      const [expected,actual]=await Promise.all([proof(reported),proof(url)]);
      if(!/^[A-Za-z0-9+/]{43}=$/.test(expected) || actual!==expected)return 'Incompatible';
      await persist(directory,'verified-route.json',JSON.stringify({origin:reported,trust:'https'}));
      return 'Reachable';
    }
    if(!privateHttpsOrigin(url))return status;
    // A private CA still needs independent endorsement before using the route.
    const hint=await httpsResponse(url+'/v1/capabilities',{rejectUnauthorized:false,signal});
    const origin=serverOrigin(JSON.parse(await readBody(hint,65536)).origin);
    if(!origin.startsWith('https://') || origin===url || (cached && cached.origin!==origin))return status;
    const proof=await anonymousGet(fetcher,origin+'/.well-known/pulchra/routes/'+hash(url),signal);
    const ca=new X509Certificate(Buffer.from(await readBody(proof,16384),'base64'));
    if(!ca.ca)return status;
    const pem=ca.toString();
    const started=performance.now();
    const verified=await httpsResponse(url+'/v1/capabilities',{ca:pem,signal});
    if(!compatible(JSON.parse(await readBody(verified,65536)),origin))return 'Incompatible';
    result.latencyMs=Math.round(performance.now()-started);
    result.serverVersion=releaseVersion(verified);
    const caHash=hash(pem);
    await persist(directory,caHash+'.pem',pem);
    await persist(directory,'verified-route.json',JSON.stringify({origin,caHash}));
    return 'Reachable';
  }catch{return status;}
}

function compatible(capabilities,origin) {
  return capabilities?.origin===origin && capabilities?.version===1 &&
    Array.isArray(capabilities.operations) && capabilities.operations.includes('session.create');
}

export async function serverStatus(origin, fetcher,route=null) {
  return (await probe(origin,fetcher,route)).status;
}

export function mirrorOrigins(primary, values) {
  if (!Array.isArray(values)) throw Error('Expected a mirror list.');
  const mirrors = values.map(value => serverOrigin(value.trim()));
  if (mirrors.length && (![primary,...mirrors].every(url => url.startsWith('https://')) ||
      new Set([primary,...mirrors]).size !== mirrors.length + 1)) {
    throw Error('Mirrors require distinct HTTPS addresses.');
  }
  return mirrors;
}

// This anonymous check catches mistakes at save time. Only Host can
// authorize an exchange. Offline addresses remain candidates for later checks.
export async function validateNewMirrors(root,list,primary,mirrors,fetcher) {
  const previous = list.mirrors?.[primary] ?? [];
  await Promise.all(mirrors.map(async (url,index)=>{
    if(previous.includes(url))return;
    const signal=AbortSignal.timeout(5000);
    const path='/v1/route-proof/'+randomBytes(32).toString('hex');
    const proof=async address=>{
      const route=await trustedRoute(root,list,address);
      const response=route?.certificate
        ? await httpsResponse(address+path,{ca:await readFile(route.certificate),signal})
        : await anonymousGet(fetcher,address+path,signal);
      return response.ok ? readBody(response,128) : null;
    };
    const [expected,actual]=await Promise.all([proof(primary),proof(url)]).catch(()=>[]);
    if(expected && (actual===null || actual!==expected || !/^[A-Za-z0-9+/]{43}=$/.test(expected))){
      throw Error(`Mirror ${index+1} failed server identity verification.`);
    }
  }));
}

// Keep the host configuration hash stable so editing an active entry never
// replaces its process. Only publish routes bound to the same HTTPS origin.
async function verifiedRoutes(root,list,primary) {
  const binding = await trustedRoute(root,list,primary);
  const origin = binding?.origin ?? primary;
  const mirrors = [];
  for (const url of list.mirrors?.[primary] ?? []) {
    if (url === origin) mirrors.push({url});
    else {
      const route = await trustedRoute(root,list,url);
      if (route?.origin === origin) mirrors.push({url,certificate:route.certificate});
    }
  }
  return {origin,binding,mirrors};
}

export async function syncMirrors(root,list,primary) {
  const {origin,binding,mirrors} = await verifiedRoutes(root,list,primary);
  const directory = serverDirectory(root,list,primary);
  const name = binding ? 'route-host.mirrors.json' : 'host.mirrors.json';
  const previous = await readOptional(path.join(directory,name));
  if (!previous && !mirrors.length) return;
  const content = JSON.stringify({origin,primary,mirrors});
  if (JSON.stringify(previous) === content) return false;
  await persist(directory,name,content);
  return true;
}

// Keep monitoring independent of the selected account and its credential vault.
export async function syncMonitor(root,list) {
  const targets = {};
  for (const primary of list.servers) {
    const {origin,binding,mirrors} = await verifiedRoutes(root,list,primary);
    const routes = [{url:primary,certificate:binding?.certificate},...mirrors];
    for (const route of mirrors) route.id = hash(route.url);
    targets[hash(primary)] = {origin,routes};
  }
  await persist(root,'monitor.json',JSON.stringify(targets));
}

import {dailyHistory} from '../src/core/runtime/server-history.mjs';
export {dailyHistory};

export async function serverHistory(root,list) {
  const history = await readOptional(path.join(root,'server-history.json'));
  const days = {};
  for (const url of list.servers) {
    const server = hash(url);
    const samples = history?.[server];
    if (!samples?.length) continue;
    const routes = {};
    if (list.mirrors?.[url]?.length) {
      // Every check tries the primary first, including samples from older hosts.
      routes[url] = dailyHistory(samples.map(([at,outcome])=>[at,outcome==='primary'?'primary':'failed']));
      for (const mirror of list.mirrors[url]) {
        routes[mirror] = dailyHistory(history[server+':'+hash(mirror)] ?? []);
      }
    }
    days[url] = {overall:dailyHistory(samples),routes};
  }
  return days;
}

export async function checkRoute(root,list,primary,url,fetcher) {
  if (!list.servers.includes(primary) || (url !== primary && !list.mirrors?.[primary]?.includes(url))) {
    throw Error('Unknown server route.');
  }
  const result = await measureServer(root,list,url,fetcher);
  if (url === primary || result.status !== 'Reachable') return result;
  const origin = (await trustedRoute(root,list,primary))?.origin ?? primary;
  return url === origin || (await trustedRoute(root,list,url))?.origin === origin
    ? {...result,mirror:list.mirrors[primary].indexOf(url)+1} : {status:'Incompatible'};
}

export async function checkRoutes(root,list,primary,fetcher,host) {
  const mirrors = list.mirrors?.[primary] ?? [];
  // A live session stays on its mirror even after an earlier route recovers.
  if (host && mirrors.length) {
    const marker = host.config.replace(/\.json$/,'.mirrors.active');
    const [pid,url] = (await readFile(marker,'utf8').catch(()=>'')).split('\n');
    if (pid === String(host.pid) && mirrors.includes(url)) {
      const active = await checkRoute(root,list,primary,url,fetcher);
      if (active.status === 'Reachable') return active;
    }
  }
  let result = await measureServer(root,list,primary,fetcher);
  if (!mirrors.length) return result;
  const origin = (await trustedRoute(root,list,primary))?.origin ?? primary;
  for (const [index,url] of mirrors.entries()) {
    const known = url === origin || (await trustedRoute(root,list,url))?.origin === origin;
    if (known && result.status === 'Reachable') continue;
    const mirror = await measureServer(root,list,url,fetcher);
    if (result.status === 'Reachable' || mirror.status !== 'Reachable') continue;
    if (url === origin || (await trustedRoute(root,list,url))?.origin === origin) result = {...mirror,mirror:index+1};
  }
  return result.status === 'Reachable' ? result : {status:'Disconnected'};
}
