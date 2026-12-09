import {createHash} from 'node:crypto';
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

export async function serverStatus(origin, fetcher) {
  try {
    const response = await fetcher(origin+'/v1/capabilities', {cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(5000)});
    if (!response.ok) { await response.body?.cancel(); return 'Unavailable'; }
    const chunks=[]; let size=0;
    for await (const chunk of response.body) {
      size+=chunk.byteLength;
      if(size>65536)return 'Incompatible';
      chunks.push(chunk);
    }
    let capabilities;
    try { capabilities=JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return 'Incompatible'; }
    return capabilities?.origin===origin && capabilities?.version===1 &&
      Array.isArray(capabilities.operations) && capabilities.operations.includes('session.create') ? 'Reachable' : 'Incompatible';
  } catch(error) { return error.name==='TimeoutError' ? 'Timed out' : 'Unreachable'; }
}
