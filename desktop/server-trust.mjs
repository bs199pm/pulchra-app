import {createHash} from 'node:crypto';
import {mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {connectCentralHost} from '@pulchra/standard-library/central';

async function read(file) {
  try { return JSON.parse(await readFile(file,'utf8')); }
  catch(error) { if(error.code==='ENOENT')return undefined; throw error; }
}

const valid = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const display = value => value.toUpperCase().match(/.{4}/g).join(' ');

// The public pin belongs to the canonical deployment, including when the
// selected desktop entry uses a different transport URL.
export async function trustFiles(config, origin) {
  const settings=await read(config);
  if(!settings)return null;
  const id=createHash('sha256').update('pulchra:host-v2:server-origin:v1').update(origin).digest('hex');
  const directory=path.join(settings.data_dir,'endpoints',id);
  return {origin,pin:path.join(directory,'server-identity.json'),review:path.join(directory,'server-identity-review.json')};
}

export async function trustedFingerprint(files) {
  const pin=files && await read(files.pin);
  if(files && pin!==undefined && !valid(pin))throw Error('Invalid saved server fingerprint.');
  return pin;
}

async function review(files, connection) {
  const value=await read(files.review);
  if(value?.pid===connection.pid && value.origin===files.origin &&
     valid(value.fingerprint) && typeof value.route==='string')return value;
}

export async function warnIfChanged(files, connection, show, warned) {
  const value=await review(files,connection);
  if(!value || !valid(value.expected) || value.expected!==await trustedFingerprint(files))return;
  const key=[value.pid,value.route,value.fingerprint].join(' ');
  if(warned.has(key))return;
  warned.add(key);
  await show({type:'warning',title:'Server identity changed',message:'Pulchra blocked this connection.',
    detail:[value.route,'This address presented a different server identity. No account credentials were sent to it.',
      'Trusted fingerprint',display(value.expected),'Presented fingerprint',display(value.fingerprint),
      'Check with the server operator through another channel. Only reset trust in Server settings after verifying the change.'].join('\n\n'),
    buttons:['Close'],defaultId:0,cancelId:0});
}

export async function confirmServer(files, connection, show, warned) {
  const client=connectCentralHost({endpoint:connection.endpoint,token:connection.token});
  const verify=()=>client.server.verify({signal:AbortSignal.timeout(20000)});
  try {
    const pin=await trustedFingerprint(files);
    if(!pin) {
      // Only a fresh, anonymous rejection from this Host may prompt the user.
      await unlink(files.review).catch(error=>{if(error.code!=='ENOENT')throw error;});
      try { await verify(); throw Error('Host requires an update to confirm server identity.'); }
      catch(error) { if(error.status!==403)throw error; }
      const candidate=await review(files,connection);
      if(!candidate || candidate.route!==files.origin || candidate.expected!==null)
        throw Error('Primary identity unavailable.');
      const answer=await show({type:'question',title:'First connection',message:'Trust this server?',
        detail:[files.origin,'SHA-256 fingerprint',display(candidate.fingerprint),
          'Compare this fingerprint with the server operator through another channel. Trusting it allows Pulchra to sign in through this server and matching mirrors.'].join('\n\n'),
        buttons:['Cancel','Trust server'],defaultId:0,cancelId:0,noLink:true});
      if(answer.response!==1)return false;
      // Never overwrite an existing pin. A second proof closes the interval
      // between displaying the fingerprint and the user's approval.
      await mkdir(path.dirname(files.pin),{recursive:true});
      await writeFile(files.pin,JSON.stringify(candidate.fingerprint),{flag:'wx',mode:0o600});
    }
    await verify();
    return true;
  } finally {
    client.disconnect();
    await warnIfChanged(files,connection,show,warned);
  }
}

export async function inspectTrust(files,show,copy) {
  const pin=await trustedFingerprint(files);
  if(!pin) {
    await show({type:'info',message:'No trusted fingerprint yet',detail:'Select this server to verify its primary address before signing in.'});
    return;
  }
  const detail=[files.origin,'Trusted SHA-256 fingerprint',display(pin)].join('\n\n');
  const choice=await show({type:'info',title:'Server identity',message:'Server identity',detail,
    buttons:['Close','Copy fingerprint','Reset trust…'],defaultId:0,cancelId:0,noLink:true});
  if(choice.response===1)copy(pin);
  if(choice.response!==2)return;
  const confirm=await show({type:'warning',title:'Reset server trust',message:'Forget this trusted fingerprint?',
    detail:detail+'\n\nThis disconnects the server if active. Your account stays on this device. The next connection requires a fresh decision. Verify the replacement fingerprint independently before trusting it.',
    buttons:['Cancel','Reset trust'],defaultId:0,cancelId:0,noLink:true});
  if(confirm.response===1)return pin;
}

export async function resetTrust(files, expected) {
  if(!valid(expected) || expected!==await trustedFingerprint(files))throw Error('Server trust changed during review.');
  await unlink(files.pin);
}
