import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('channel roster includes offline members of public channels and respects private audiences and overrides',{timeout:180000},async t=>{
  const dir=await testDirectory(t,'channel-members-');
  const artifact=async filename=>({path:path.resolve(filename),sha256:createHash('sha256').update(await readFile(filename)).digest('hex')});
  const server=await artifact(process.env.PULCHRA_ROSTER_SERVER),host=await artifact(process.env.PULCHRA_ROSTER_HOST);
  const remote=await centralServer(t,server),actors=[];
  onCleanup(t,async attempt=>{for(const actor of actors){await attempt(()=>actor.client.account.remove());await attempt(()=>actor.stop());}});
  for(let i=0;i<2;i++){
    const config=path.join(dir,`host-${i}.json`);
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,`vault-${i}`),allow_loopback_server_http:true,default_server_url:remote.origin}));
    const session=await startCentralHost({binary:host.path,sha256:host.sha256,config});actors.push(session);
    await session.client.account.create({username:`roster_${i}`,passphrase:`Roster!9-${randomUUID()}`});
    session.identity=await session.client.server.enroll();
    await session.client.identity.publish({username:`roster_${i}`,displayName:`Roster ${i}`,listed:true});
  }
  const [owner,member]=actors,[a,b]=actors.map(actor=>actor.client);
  await a.identity.get(member.identity.identityId);await b.identity.get(owner.identity.identityId);
  const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Channel roster',visibility:'private'});
  const offer={requestId:newRequestId(),scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId};
  const prekey=await b.prekey.publish(offer);
  await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:member.identity.identityId,recipientDevice:member.identity.deviceId,prekeyId:prekey.prekeyId});
  await b.community.join({scopeId,prekeyRequestId:offer.requestId});
  const sync=async id=>{while((await a.message.sync(id)).hasMore){}};
  await sync(scopeId);
  const create=async(name,privateChannel)=>{
    await sync(scopeId);
    return (await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await a.roles.list(scopeId)).revision),name,private:privateChannel})).scopeId;
  };
  const channel=await create('General',false),privateChannel=await create('Private',true);
  const members=async id=>(await a.community.members({scopeId:id})).items.map(row=>row.identityId).sort();
  const expected=[owner.identity.identityId,member.identity.identityId].sort();
  assert.deepEqual(await members(channel),expected);
  assert.deepEqual(await members(privateChannel),[owner.identity.identityId]);
  const change=async deny=>{
    await sync(channel);
    const row=(await a.channel.list({parentScopeId:scopeId})).channels.find(row=>row.scopeId===channel);
    await a.channel.access({requestId:newRequestId(),scopeId:channel,revision:Number(row.revision),subject:{kind:'member',identityId:member.identity.identityId},allow:0,deny});
  };
  await change(1);assert.deepEqual(await members(channel),[owner.identity.identityId]);
  await change(0);assert.deepEqual(await members(channel),expected);
  await assert.rejects(b.community.members({scopeId:privateChannel}),error=>error.status===403);
  assert.deepEqual(await members(scopeId),expected);
  t.diagnostic('Public, private, denied and restored channel membership verified through the real host and server; no presence broadcasts required.');
});
