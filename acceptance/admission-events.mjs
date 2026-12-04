import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';

import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';

for(const restart of [false,true])test(`native approval installs membership without frontend status polling${restart?' after restart':''}`,{timeout:180000},async t=>{
  const root=await testDirectory(t, 'admission-history-');const service=`pulchra-account-acceptance-${randomUUID()}`;
  const hosts=[];const warnings=[];const secrets=new Map();
  const open=async(name,port)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+(name==='HistoryPeer'?'-peer':''),
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:line=>{if(line.includes('finalization failed'))warnings.push(line);}});
    hosts.push(host);const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;secrets.set(name,passphrase);await host.request('account.enroll',{username:name,passphrase,
      enable_mfa:false,enable_windows_hello:false,focus_pin:null});return host;
  };
  onCleanup(t, async attempt => {
    for(const host of hosts.reverse())await attempt(() => host.stop());
    for(const suffix of ['','-peer'])await attempt(() => cleanupCredentials(service+suffix));
  });
  const owner=await open('HistoryOwner',58892);await owner.request('community.create',{display_name:'History acceptance'});
  const session=await owner.connectCommunity();
  const query=async query=>(await session.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  await owner.request('network.start');
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  let peer=await open('HistoryPeer',58893);await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  if(restart){
    await peer.stop();hosts.pop();
    peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',
      listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
    hosts.push(peer);
    await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
  }
  const community=(await owner.request('community.list')).find(row=>row.active);
  let pending;
  for(let i=0;i<40&&!pending;i++){
    pending=(await session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='HistoryPeer');if(!pending)await delay(250);
  }
  assert(pending,'Owner receives admission request');
  const watcher=new AbortController();
  const changes=peer.changes({signal:watcher.signal});
  await changes.next(); // Initial resync is not an approval notification.
  onCleanup(t, async attempt => { await attempt(() => watcher.abort()); });
  const approved=(async()=>{for await(const event of changes){if(event.topics&16)return;}})();
  approved.catch(()=>{});
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await Promise.race([approved,delay(15000,undefined,{signal:t.signal}).then(()=>{throw new Error('No native approval event');})]);
  const communities=await peer.request('community.list');
  assert(communities.some(value=>value.community_name===community.community_name && value.admission_state==='active'),'Native waiter must install membership before announcing completion');
  const state=await peer.request('setup.poll');
  assert.equal(state.phase,'complete');
  watcher.abort();
  t.diagnostic('Approval installed membership and emitted completion without a setup status polling loop.');
});
