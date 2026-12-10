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
      resolve({ok:response.statusCode===200,body:response});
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

async function probe(url,fetcher,route) {
  try {
    const signal=AbortSignal.timeout(5000);
    const endpoint=url+'/v1/capabilities';
    const response=route?.certificate ?
      await httpsResponse(endpoint,{ca:await readFile(route.certificate),signal}) :
      await anonymousGet(fetcher,endpoint,signal);
    if(!response.ok){await response.body?.cancel?.();return {status:'Unavailable'};}
    let caps;
    try{caps=JSON.parse(await readBody(response,65536));}
    catch{return {status:'Incompatible'};}
    if(!compatible(caps,caps?.origin))return {status:'Incompatible'};
    const origin=serverOrigin(caps.origin);
    return {origin,status:origin===(route?.origin ?? url)?'Reachable':'Incompatible'};
  }catch(error){return {status:error.name==='TimeoutError'?'Timed out':'Unreachable'};}
}

export async function checkServer(root,list,url,fetcher) {
  const cached=await trustedRoute(root,list,url);
  const {status,origin:reported}=await probe(url,fetcher,cached);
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
    const verified=await httpsResponse(url+'/v1/capabilities',{ca:pem,signal});
    if(!compatible(JSON.parse(await readBody(verified,65536)),origin))return 'Incompatible';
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
