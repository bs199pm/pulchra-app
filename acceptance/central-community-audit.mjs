import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {centralServer} from './central-server-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('community audit enforces channel visibility before and after deletion',async t=>{
  const pins=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'))));
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:pins.serverSha256},{
    observeRequest:(method,url)=>status=>{if(status>=400)t.diagnostic(method+' '+url.split('?')[0].replace(/(?:scope_|pid_|op_)[a-z2-7]+/g,'[id]')+' '+status);}
  });
  const dir=await testDirectory(t,'community-audit-');
  async function account(username){
    const config=path.join(dir,username+'.json'),passphrase='Fixture!7'+randomUUID();
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,username),
      media_tools_dir:path.resolve('../pulchra-host-v2/media-tools'),default_server_url:server.origin,allow_loopback_server_http:true}));
    const host=await startCentralHost({binary:process.env.PULCHRA_V2_BINARY,sha256:pins.hostSha256,config});
    onCleanup(t,attempt=>attempt(()=>host.stop()));
    const client=host.client;
    await client.account.create({username,passphrase});
    onCleanup(t,attempt=>attempt(async()=>{await client.account.unlock({passphrase});await client.account.remove();}));
    const {identityId,deviceId}=await client.server.enroll();
    await client.identity.publish({username,displayName:username,listed:true});
    return {client,identityId,deviceId};
  }
  const owner=await account('audit_owner'),member=await account('audit_member');
  const a=owner.client,b=member.client;
  await a.identity.get(member.identityId);await b.identity.get(owner.identityId);
  const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Audit test',visibility:'private'});
  const offer={requestId:newRequestId(),scopeId,senderIdentity:owner.identityId,senderDevice:owner.deviceId};
  const key=await b.prekey.publish(offer);
  await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:member.identityId,recipientDevice:member.deviceId,prekeyId:key.prekeyId});
  await b.community.join({scopeId,prekeyRequestId:offer.requestId});
  await a.message.sync(scopeId,{catchUp:true});
  await assert.rejects(b.audit.read(scopeId),e=>e.status===403);
  const revision=Number((await a.roles.list(scopeId)).revision),roleId='role_'+'a'.repeat(52);
  await a.roles.change({requestId:newRequestId(),scopeId,revision,change:{kind:'put',roleId,roleRevision:0,position:1,permissions:2**35+1,name:'Auditor'}});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:revision+1,change:{kind:'assign',roleId,roleRevision:1,identityId:member.identityId}});
  const parentRevision=Number((await a.roles.list(scopeId)).revision);
  const create=async(name,privateChannel)=>a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision,name,private:privateChannel});
  const hidden=(await create('Staff',true)).scopeId,visible=(await create('News',false)).scopeId;
  const audit=async client=>(await client.audit.read(scopeId)).items;
  assert.ok((await audit(a)).some(row=>row.target===hidden && row.actor===owner.identityId && Number(row.acceptedMs)>0));
  const entries=await audit(b);
  assert.ok(entries.some(row=>row.target===visible));assert.ok(entries.every(row=>row.target!==hidden));
  const privateOffer={requestId:newRequestId(),scopeId:hidden,senderIdentity:owner.identityId,senderDevice:owner.deviceId};
  const bundle=await b.prekey.publish(privateOffer);
  await a.channel.grant({requestId:newRequestId(),scopeId:hidden,recipientIdentity:member.identityId,recipientDevice:member.deviceId,prekeyId:bundle.prekeyId});
  await b.channel.join({scopeId:hidden,prekeyRequestId:privateOffer.requestId});
  assert.ok((await audit(b)).some(row=>row.target===hidden && row.action==='channel.create'));
  const retention=await a.channel.retention(hidden);
  const remove={requestId:newRequestId(),scopeId:hidden,revision:Number(retention.scopeRevision)};
  await a.channel.delete(remove);await a.channel.delete(remove);
  await server.restart();
  assert.equal((await audit(a)).filter(row=>row.action==='channel.delete'&&row.target===hidden).length,1);
  assert.ok((await audit(b)).every(row=>row.target!==hidden));
  const group={id:'cg_'+'ab'.repeat(16),name:'Planning',description:'',position:0};
  async function changeGroup(change){
    const page=await a.groups.read(scopeId);
    await a.groups.change({requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change});
  }
  await changeGroup({kind:'put',group});
  await changeGroup({kind:'put',group:{...group,name:'Projects'}});
  await changeGroup({kind:'remove',groupId:group.id});
  assert.deepEqual((await audit(a)).filter(row=>row.target===group.id).map(row=>row.action),
    ['category.delete','category.update','category.create']);
  await a.message.sync(scopeId,{catchUp:true});
  const roles=await a.roles.list(scopeId);
  const current=roles.roles[roleId],base=Number(roles.revision);
  await a.roles.change({requestId:newRequestId(),scopeId,revision:base,change:{kind:'put',roleId,
    roleRevision:Number(current.revision),position:1,permissions:2**35+1,name:'Reviewers'}});
  const roleRevision=Number(current.revision)+1;
  await assert.rejects(a.roles.change({requestId:newRequestId(),scopeId,revision:base+1,change:{kind:'delete',roleId,roleRevision}}));
  await a.roles.change({requestId:newRequestId(),scopeId,revision:base+1,change:{kind:'unassign',roleId,roleRevision,identityId:member.identityId}});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:base+2,change:{kind:'delete',roleId,roleRevision}});
  assert.deepEqual((await audit(a)).filter(row=>row.target===roleId).map(row=>row.action),
    ['role.delete','role.update','role.create']);
  await assert.rejects(b.audit.read(scopeId),e=>e.status===403);
});
