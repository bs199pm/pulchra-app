import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {centralServer} from './central-server-fixture.mjs';
import {onCleanup,testDirectory} from './test-workspace.mjs';

test('signup reserves one case-insensitive name and retries a lost enrollment receipt',async t=>{
  async function artifact(file){
    return {path:file,sha256:createHash('sha256').update(await readFile(file)).digest('hex')};
  }
  const directory=await testDirectory(t,'signup-name-');
  const host=await artifact(process.env.PULCHRA_V2_BINARY);
  let drop=false,rename=false,tamperedStatus;
  const server=await centralServer(t,await artifact(process.env.PULCHRA_SERVER_BINARY),{fault:async event=>{
    if(event.path==='/v1/accounts' && event.direction==='request'){
      const fields=Object.keys(JSON.parse(event.body)).sort();
      assert.deepEqual(fields,['certificate','challengeId','deviceProof','rootEd','rootMl','rootProof','username','version']);
      if(rename){
        rename=false;
        return Buffer.from(JSON.stringify({...JSON.parse(event.body),username:'changed_in_transit'}));
      }
    }
    if(event.path==='/v1/accounts' && event.direction==='response' && event.status===401)tamperedStatus=401;
    if(drop && event.path==='/v1/accounts' && event.direction==='response' && event.status===201){drop=false;return null;}
  }});
  const clients=[];
  const passphrase='Aa1!'+randomBytes(24).toString('hex');
  for(const name of ['first','second','interrupted']){
    const config=path.join(directory,name+'.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,name),local_token_stdin:true,default_server_url:server.origin,allow_loopback_server_http:true}));
    const {client,stop}=await startCentralHost({binary:host.path,sha256:host.sha256,config});
    clients.push(client);
    onCleanup(t,async attempt=>{
      await attempt(async()=>{if((await client.account.status()).kind==='ready')await client.account.remove();});
      await attempt(stop);
    });
  }
  const race=await Promise.allSettled(['PulchraMors','pulchramors'].map((username,i)=>clients[i].account.create({username,passphrase})));
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(race));
  const loser=race.findIndex(r=>r.status==='rejected');
  assert.equal(race[loser].reason.status,409);
  assert.equal((await clients[loser].account.status()).kind,'enrollment_required');
  const enrollment=await clients[loser].account.create({username:'PULCHRAMORS',passphrase,mfa:true});
  const bits=Array.from(enrollment.secret,c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
  const key=Buffer.from(bits.match(/.{8}/g).map(byte=>parseInt(byte,2)));
  const step=Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const digest=createHmac('sha256',key).update(step).digest();
  const code=String((digest.readUInt32BE(digest.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0');
  await assert.rejects(clients[loser].account.confirmMfa({code}),error=>error.status===409);
  assert.equal((await clients[loser].account.status()).kind,'enrollment_required');
  await clients[loser].account.create({username:'second_name',passphrase});
  const a=await clients[1-loser].server.enroll();
  const b=await clients[loser].server.enroll();
  assert.notEqual(a.identityId,b.identityId);
  await assert.rejects(clients[loser].identity.publish({username:'pulchramors',displayName:'Other',listed:true}));
  await clients[1-loser].identity.publish({username:'pulchramors',displayName:'Owner',listed:true});
  const credentials={username:'retry_name',passphrase};
  rename=true;
  await assert.rejects(clients[2].account.create(credentials));
  assert.equal(tamperedStatus,401);
  drop=true;
  await assert.rejects(clients[2].account.create(credentials));
  assert.equal(drop,false);
  await clients[2].account.create(credentials);
  assert.ok((await clients[2].server.session()).authenticated);
});
