import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {centralServer} from './central-server-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('central Insights counts encrypted observations once and excludes inaccessible channels',async t=>{
  const pins=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'))));
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:pins.serverSha256},{
    observeRequest:(method,url)=>status=>{if(status>=400)t.diagnostic(method+' '+url.split('?')[0].replace(/(?:scope_|pid_|op_)[a-z2-7]+/g,'[id]')+' '+status);}
  });
  const dir=await testDirectory(t,'community-insights-');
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
  const owner=await account('insights_owner'),member=await account('insights_member');
  const a=owner.client,b=member.client;
  await a.identity.get(member.identityId);await b.identity.get(owner.identityId);
  const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Audit test',visibility:'private'});
  const offer={requestId:newRequestId(),scopeId,senderIdentity:owner.identityId,senderDevice:owner.deviceId};
  const key=await b.prekey.publish(offer);
  await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:member.identityId,recipientDevice:member.deviceId,prekeyId:key.prekeyId});
  await b.community.join({scopeId,prekeyRequestId:offer.requestId});
  await a.message.sync(scopeId,{catchUp:true});
  await assert.rejects(b.insights.read(scopeId),e=>e.status===403);
  const revision=Number((await a.roles.list(scopeId)).revision),roleId='role_'+'a'.repeat(52);
  await a.roles.change({requestId:newRequestId(),scopeId,revision,change:{kind:'put',roleId,roleRevision:0,position:1,permissions:2**36+1,name:'Analyst'}});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:revision+1,change:{kind:'assign',roleId,roleRevision:1,identityId:member.identityId}});
  const parentRevision=Number((await a.roles.list(scopeId)).revision);
  const create=async(name,privateChannel)=>a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision,name,private:privateChannel});
  const hidden=(await create('Staff',true)).scopeId,visible=(await create('News',false)).scopeId;

  const end=Math.floor(Date.now()/1000)*1000;
  const observation={scopeId:visible,startMs:end-5000,endMs:end,voice:false};
  await a.insights.observe(observation);
  await a.insights.observe(observation);
  await a.insights.observe({...observation,startMs:end-3000,voice:true});
  await a.insights.observe({...observation,scopeId:hidden,startMs:end-8000});
  const send={scopeId:visible,requestId:newRequestId(),text:'Insights delivery'};
  await a.message.send(send);await a.message.send(send);
  await a.message.sync(visible,{catchUp:true});
  const message=(await a.message.read(visible)).messages.find(row=>row.text===send.text);
  assert.ok(message);
  const reaction={requestId:newRequestId(),scopeId:visible,operationId:message.operationId,revision:0,active:true,reaction:'grinning'};
  await a.message.react(reaction);await a.message.react(reaction);
  await a.message.send({...send,scopeId:hidden,requestId:newRequestId()});
  await server.restart();
  const view=await a.insights.read(scopeId,14);
  assert.equal(view.total_members,2);assert.equal(view.joins,2);
  assert.equal(view.incomplete_intervals,false);assert.equal(view.membership_complete,true);
  assert.equal(view.total_ms,8000);assert.equal(view.voice_ms,3000);
  assert.equal(view.messages,2);assert.equal(view.active_members,1);
  assert.equal(view.reactions,1);assert.equal(view.participating_members,1);
  assert.equal(view.heatmap_ms.reduce((a,b)=>a+b,0),8000);
  assert.equal(view.days[0].active_members,null);
  // The analyst needs the public channel key to read observations.
  const offer2={requestId:newRequestId(),scopeId:visible,senderIdentity:owner.identityId,senderDevice:owner.deviceId};
  const bundle=await b.prekey.publish(offer2);
  await a.channel.grant({requestId:newRequestId(),scopeId:visible,recipientIdentity:member.identityId,recipientDevice:member.deviceId,prekeyId:bundle.prekeyId});
  await b.channel.join({scopeId:visible,prekeyRequestId:offer2.requestId});
  const permitted=await b.insights.read(scopeId,7);
  assert.equal(permitted.messages,1);assert.equal(permitted.total_ms,5000);
  assert.deepEqual(permitted.channels.map(row=>row.channel_id),[visible]);
  for(const days of [30,90]){
    const summary=await a.insights.read(scopeId,days);
    assert.equal(summary.days.length,days);assert.equal(summary.heatmap_ms.length,168);
    assert.equal(summary.activation.percent,null);assert.equal(summary.retention.eligible,0);
  }
  await b.message.sync(scopeId,{catchUp:true});
  await b.community.leave({scopeId,requestId:newRequestId(),revision:Number((await b.community.ownership(scopeId)).revision),successorIdentity:null});
  const afterLeave=await a.insights.read(scopeId,14);
  assert.equal(afterLeave.departures,1);assert.equal(afterLeave.total_members,1);assert.equal(afterLeave.net_growth,1);
  await assert.rejects(b.insights.read(scopeId),e=>e.status===403);
  await server.ageInsightsCohorts();
  const mature=await a.insights.read(scopeId,30);
  assert.deepEqual(mature.activation,{eligible:2,converted:1,percent:50});
  assert.deepEqual(mature.retention,{eligible:2,converted:1,percent:50});
});
