import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {startCentralHost} from '@pulchra/standard-library';
import {onCleanup,testDirectory} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

function totp(secret){
  const bits=[...secret].map(c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
  const key=Buffer.from(bits.match(/.{8}/g).map(byte=>parseInt(byte,2)));
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const digest=createHmac('sha256',key).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0');
}

test('changing lock on blur requires the current MFA and survives host restart',async t=>{
  const directory=await testDirectory(t,'blur-preference-');
  const config=path.join(directory,'host.json');
  const {hostSha256,serverSha256}=JSON.parse(await readFile(new URL('../node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json',import.meta.url)));
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:serverSha256});
  await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,'vault'),local_token_stdin:true,
    default_server_url:server.origin,allow_loopback_server_http:true}));
  const start=()=>startCentralHost({config,binary:process.env.PULCHRA_V2_BINARY,sha256:hostSha256});
  let host=await start();
  onCleanup(t,attempt=>attempt(()=>host.stop()));
  const passphrase='Blur-Test!4'+randomBytes(16).toString('hex');
  const {secret}=await host.client.account.create({username:'blur_test',passphrase,mfa:true});
  await host.client.account.confirmMfa({code:totp(secret)});
  onCleanup(t,attempt=>attempt(()=>host.client.account.remove()));
  const change={passphrase,enabled:false};
  await assert.rejects(host.client.account.setLockOnBlur(change),{status:403});
  assert.equal((await host.client.account.security()).lock_on_blur,true);
  assert.equal((await host.client.account.setLockOnBlur({...change,code:totp(secret)})).lock_on_blur,false);
  await host.stop();
  host=await start();
  await assert.rejects(host.client.account.setLockOnBlur({...change,enabled:true,code:totp(secret)}),{status:403});
  await host.client.account.unlock({passphrase,code:totp(secret)});
  assert.equal((await host.client.account.security()).lock_on_blur,false);
});
