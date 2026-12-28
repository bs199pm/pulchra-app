import {createReadStream} from 'node:fs';
import {lstat} from 'node:fs/promises';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {assetName} from './update-metadata.mjs';
import {compareVersions} from './update-monitor.mjs';
import {repository} from './update-release.mjs';

// A block map is only a hint. Neither paths nor URLs come from it, and
// the updater must check the signed whole-file digest before promotion.
async function blocks(url,bytes,fetcher,signal){
  const response=await fetcher(url+'.blockmap',{signal,cache:'no-store'});
  if(!response.ok||!response.body)throw Error('Missing update block map');
  const chunks=[];
  let length=0;
  for await(const chunk of response.body){
    length+=chunk.length;
    if(length>6*1024**2)throw Error('Oversized block map');
    chunks.push(chunk);
  }
  const map=JSON.parse(gunzipSync(Buffer.concat(chunks),{maxOutputLength:10*1024**2}));
  const file=map.files?.[0];
  if(map.version!=='2'||map.files?.length!==1||file?.offset!==0||
     !Array.isArray(file.sizes)||!Array.isArray(file.checksums)||
     file.sizes.length!==file.checksums.length||file.sizes.length>262144)throw Error('Invalid block map');
  let offset=0;
  const rows=file.sizes.map((size,index)=>{
    const hash=file.checksums[index];
    if(!Number.isSafeInteger(size)||size<1||size>32768||typeof hash!=='string'||
       !/^[a-zA-Z0-9+/]{24}$/.test(hash))throw Error('Invalid update block');
    const row={offset,size,id:hash+':'+size};
    offset+=size;
    return row;
  });
  if(offset!==bytes)throw Error('Block map length mismatch');
  return rows;
}

export async function planUpdate(directory,currentVersion,release,fetcher,signal,target){
  if(!currentVersion||compareVersions(currentVersion,release.version)>=0)return;
  const name=assetName(currentVersion,target),file=path.join(directory,name);
  const info=await lstat(file);
  if(!info.isFile()||info.isSymbolicLink()||info.size>=2**31)return;
  const oldUrl=`https://github.com/${repository}/releases/download/v${currentVersion}/${name}`;
  const existing=await blocks(oldUrl,info.size,fetcher,signal);
  const source=new Map(existing.map(row=>[row.id,row.offset]));
  const next=await blocks(release.downloadUrl,release.size,fetcher,signal);
  const runs=[];
  for(const {offset,size,id} of next){
    const from=source.get(id),last=runs.at(-1);
    if(last && (from===undefined?last.from===undefined:last.from+last.size===from))last.size+=size;
    else runs.push({offset,size,from});
  }
  // Prefer a few larger ranges over hundreds of tiny HTTP requests.
  const copies=runs.filter(run=>run.from!==undefined && run.size>=256*1024)
    .sort((a,b)=>b.size-a.size).slice(0,31).sort((a,b)=>a.offset-b.offset);
  if(copies.reduce((sum,r)=>sum+r.size,0)<release.size*0.2)return;
  const parts=[];
  let offset=0;
  for(const copy of copies){
    if(copy.offset>offset)parts.push({offset,size:copy.offset-offset});
    parts.push(copy);
    offset=copy.offset+copy.size;
  }
  if(offset<release.size)parts.push({offset,size:release.size-offset});
  return {file,parts};
}

export async function* updateBytes({file,parts},release,fetcher,signal){
  for(const range of parts){
    signal?.throwIfAborted();
    if(range.from!==undefined){
      yield* createReadStream(file,{start:range.from,end:range.from+range.size-1,signal});
      continue;
    }
    const end=range.offset+range.size-1;
    const response=await fetcher(release.downloadUrl,{signal,cache:'no-store',
      headers:{Range:`bytes=${range.offset}-${end}`}});
    if(response.status!==206||!response.body||
       response.headers.get('content-range')!==`bytes ${range.offset}-${end}/${release.size}`){
      await response.body?.cancel();
      throw Error('Server did not return the requested update range');
    }
    let remaining=range.size;
    for await(const chunk of response.body){
      remaining-=chunk.length;
      if(remaining<0)throw Error('Oversized update range');
      yield chunk;
    }
    if(remaining)throw Error('Incomplete update range');
  }
}
