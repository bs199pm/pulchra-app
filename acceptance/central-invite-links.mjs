import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {centralInviteUri,newRequestId,resolveCentralInvite,startCentralHost} from '@pulchra/standard-library';
import {centralServer} from './central-server-fixture.mjs';
import {onCleanup,testDirectory} from './test-workspace.mjs';

test('private community short invitations and editable permanent slug',async t=>{
  const pins=JSON.parse(await readFile(new URL('../node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json',import.meta.url)));
  const remote=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:pins.serverSha256});
  const directory=await testDirectory(t,'invite-links-');
  async function account(username){
    const config=path.join(directory,username+'.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(directory,username),default_server_url:remote.origin,allow_loopback_server_http:true,local_token_stdin:true}));
    const host=await startCentralHost({binary:process.env.PULCHRA_V2_BINARY,sha256:pins.hostSha256,config});
    onCleanup(t,attempt=>attempt(()=>host.stop()));
    await host.client.server.verify();
    await host.client.account.create({username,passphrase:'Secret!01'+randomUUID()});
    onCleanup(t,attempt=>attempt(()=>host.client.account.remove()));
    await host.client.server.enroll();
    return host.client;
  }
  const owner=await account('issuer'),recipient=await account('recipient');
  const create=async name=>(await owner.community.create({requestId:newRequestId(),name})).scopeId;
  const scope=await create('Hidden name');
  async function change(scopeId,change){
    await owner.message.sync(scopeId);
    const revision=Number((await owner.invite.policy(scopeId)).revision);
    return owner.invite.change({scopeId,requestId:newRequestId(),revision,change});
  }
  const policy={kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true};
  await change(scope,policy);
  const permanent={kind:'create',slug:'our-place',automatic:false,maxUses:null,duration:null};
  const issued=await change(scope,{kind:'create',automatic:false,maxUses:2,duration:3600});
  const compact=centralInviteUri(issued.invite);
  assert.match(compact,/\/join\/#[-A-Za-z0-9_]{22}$/);
  const material=await resolveCentralInvite(recipient,compact);
  assert.equal((await recipient.invite.inspect(material)).preview.name,'Hidden name');
  await change(scope,{kind:'revoke',inviteId:issued.invite.inviteId});
  await assert.rejects(resolveCentralInvite(recipient,compact));
  const first=await change(scope,permanent);
  const slug=centralInviteUri(first.invite);
  assert.equal(slug,'https://pulchra.mors/join/our-place');
  const resolved=await resolveCentralInvite(recipient,slug);
  const preview=await recipient.invite.inspect(resolved);
  assert.equal(preview.preview.name,'our-place');assert.equal(preview.preview.description,'');
  assert.equal(preview.approvalRequired,true);assert.equal(preview.expiresAtUnixMs,null);
  const redeem=(client,invite,extra={})=>client.invite.change({requestId:newRequestId(),scopeId:scope,revision:0,change:{kind:'redeem',serverUrl:invite.serverUrl,networkId:invite.networkId,token:invite.token,previewCapability:invite.previewCapability,...extra}});
  assert.equal((await redeem(recipient,resolved)).status,'pending_approval');
  const second=await create('Different community');await change(second,policy);
  await assert.rejects(change(second,permanent));
  const auto=await change(scope,{...permanent,automatic:true});
  assert.equal(centralInviteUri(auto.invite),slug);
  assert.equal(auto.invite.inviteId,first.invite.inviteId);
  const newcomer=await account('newcomer'),current=await resolveCentralInvite(newcomer,slug);
  assert.equal((await newcomer.invite.inspect(current)).approvalRequired,false);
  assert.equal((await redeem(newcomer,current)).status,'admitted');
  const bot=await account('bot');
  assert.equal((await redeem(bot,await resolveCentralInvite(bot,slug),{botPermissions:1})).status,'pending_approval');
  await change(scope,permanent);
  const late=await account('late');
  assert.equal((await redeem(late,current)).status,'pending_approval');
  await change(scope,{kind:'revoke',inviteId:auto.invite.inviteId});
  await assert.rejects(resolveCentralInvite(bot,slug));
});
