import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {readdirSync, statSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('offline member reconnects after another admission and receives live messages', {timeout:240000}, async t => {
  const root=await testDirectory(t,'offline-delivery-');
  const hosts=new Set(), accounts=new Map();
  onCleanup(t,async attempt=>{
    for(const host of hosts)await attempt(()=>host.stop());
    for(const account of accounts.values())await attempt(()=>cleanupCredentials(account.service));
  });
  const until=async(read,accept,label,timeout=30000)=>{
    const end=Date.now()+timeout;
    for(;;){const value=await read();if(accept(value))return value;
      assert(Date.now()<end,`Timed out: ${label}${value?.phase ? ` (phase ${value.phase})` : ''}`);await delay(100,undefined,{signal:t.signal});}
  };
  const open=async(name,port)=>{
    const existing=accounts.get(name);
    const account=existing??{service:`pulchra-account-acceptance-${randomUUID()}`,passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`};
    accounts.set(name,account);
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:account.service,
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,
      log:line=>{if(process.env.PULCHRA_JOIN_DIAGNOSTICS || /responder|recovery failed|2530|initial-history/.test(line))console.error(`[${name}] ${line}`);}});
    hosts.add(host);
    if(existing){
      await host.request('account.authenticate',{username:name,passphrase:account.passphrase,mfa_code:null});
      await host.request('core.handshake',SDK_BINDING);
      await host.request('core.command',{correlation_id:'correlation_reconnect-unlock',idempotency_key:'idempotency_reconnect-unlock',command:{kind:'begin_unlock',args:{method:'operating_system'}}});
    }else await host.request('account.enroll',{username:name,passphrase:account.passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  const owner=await open('ReconnectOwner',58981);
  await owner.request('community.create',{display_name:'Reconnect acceptance'});
  const source=await owner.connectCommunity();
  await owner.request('network.start');
  const invite=(await source.client.community.invites({kind:'create',use_limit:4,approval_mode:'approval_required'})).items.at(-1);
  const join=async(name,port)=>{
    console.log(`Joining ${name}`);
    const peer=await open(name,port);
    await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
    const pending=await until(async()=>(await source.client.community.joins({kind:'list'})).rows.find(row=>row.username===name),Boolean,'join request');
    await source.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
    await until(()=>peer.request('setup.poll'),s=>s.phase==='complete','admitted');
    await peer.request('network.start');
    await until(()=>peer.request('community.list'),rows=>rows.some(r=>r.active&&r.admission_state==='active'),'initial history');
    console.log(`${name} initial history complete`);
    await source.renewCredential();return peer;
  };
  // Prior moderation requires the full signed permission witness on future
  // admissions, as in the existing community that exposed this regression.
  const removed=await join('RemovedPeer',58984);
  if(process.env.PULCHRA_JOIN_ONLY)return;
  const removedIdentity=(await removed.request('profile.state')).identity_id;
  const moderation=await source.client.permission.admin({kind:'moderate_member',operation_id:randomBytes(32).toString('hex'),
    expected_policy_revision:(await source.client.permission.admin({kind:'list_roles'})).policy_revision,
    member_id:removedIdentity,action:'kick',reason:'Disposable reconnect fixture',block_ip:false});
  assert.equal(moderation.kind,'saved');
  await removed.stop();hosts.delete(removed);
  let peer=await join('ReconnectPeer',58982);
  await peer.stop();hosts.delete(peer);
  const edits=Number(process.env.PULCHRA_RECONNECT_POLICY_EDITS??40);
  const sharedIcon='123456ff'.repeat(1024);
  for(let i=0;i<edits;i++){
    const roles=await source.client.permission.admin({kind:'list_roles'});
    const roleId=randomBytes(32).toString('hex');
    const result=await source.client.permission.admin({kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision,
      role:{id:roleId,kind:'custom',name:`Offline role ${i}`,description:'',color:null,icon_image:sharedIcon,permissions:'1',mentionable:false,display_separately:false,revision:'1'}});
    assert.equal(result.kind,'saved');
    const saved=(await source.client.permission.admin({kind:'list_roles'})).rows.find(r=>r.id===roleId);
    const updated=await source.client.permission.admin({kind:'update_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:result.policy_revision,
      expected_role_revision:saved.revision,role:{...saved,name:`Updated ${i}`,revision:String(BigInt(saved.revision)+1n)}});
    assert.equal(updated.kind,'saved');
    if(i===edits-1)continue; // Retain one edited icon-bearing role for join/reconnect checks.
    const deleted=await source.client.permission.admin({kind:'delete_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:updated.policy_revision,
      role_id:roleId,expected_role_revision:String(BigInt(saved.revision)+1n)});
    assert.equal(deleted.kind,'saved');
    if((i+1)%25===0)console.log(`Seeded ${(i+1)*3} offline policy changes`);
  }
  const later=await join('LaterPeer',58983);
  const expectedCustom=(await source.client.permission.admin({kind:'list_roles'})).rows.filter(r=>r.kind==='custom').map(r=>[r.id,r.name,r.icon_image]);
  assert.equal(expectedCustom.length,1);
  assert.equal(expectedCustom[0][1],`Updated ${edits-1}`);
  assert.equal(expectedCustom[0][2],sharedIcon);
  const laterConnection=await later.connectCommunity();
  assert.deepEqual((await laterConnection.client.permission.admin({kind:'list_roles'})).rows.filter(r=>r.kind==='custom').map(r=>[r.id,r.name,r.icon_image]),expectedCustom);

  const communityRoot=path.join(root,'ReconnectOwner','native','Pulchra','communities',source.communityId);
  const pools=readdirSync(communityRoot).filter(name=>name==='evidence.sqlite3');
  assert.equal(pools.length,1,'Policy and admissions must share one evidence file');
  const db=new DatabaseSync(path.join(communityRoot,'directory-v1.sqlite3'),{readOnly:true});
  try {
    db.prepare('ATTACH DATABASE ? AS evidence').run(path.join(communityRoot,pools[0]));
    db.prepare('ATTACH DATABASE ? AS administration').run(path.join(communityRoot,'community-administration.sqlite3'));
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,8);
    assert.equal(db.prepare('PRAGMA administration.user_version').get().user_version,30);
    const recordBytes=db.prepare('SELECT MAX(byte_length) AS bytes FROM community_directory_updates').get().bytes;
    assert(recordBytes<64*1024,'Admissions must reference policy history instead of embedding it');
    const policyObjects=db.prepare('SELECT count(*) AS n FROM admission_policy_objects').get().n;
    assert(policyObjects>100,'Exercise separately retained policy evidence');
    const admissions=db.prepare('SELECT SUM(byte_length) AS bytes FROM community_directory_updates').get().bytes;
    // Material and endorsement roots are shared across durable journals and
    // history. Count current proofs and all physical signature objects.
    const policy=db.prepare("SELECT COALESCE(SUM(o.byte_length),0) AS bytes,count(*) AS records FROM evidence.policy_materials p JOIN evidence.objects o ON o.id=p.material").get();
    const blockSignatures=db.prepare('SELECT count(DISTINCT proof) AS n FROM evidence.policy_materials').get().n;
    const allSignatureBlobs=db.prepare('SELECT count(*) AS n FROM evidence.objects WHERE byte_length=3309').get().n;
    assert(blockSignatures<policy.records/4,'Separate policy edits must compact into shared block endorsements');
    assert(allSignatureBlobs<policy.records,'Shared storage must not retain one obsolete signature per policy edit');
    t.diagnostic(`Policy records: ${policy.records}; current block signatures: ${blockSignatures}; all retained ML-DSA signature blobs: ${allSignatureBlobs}`);
    const shared=db.prepare('SELECT (SELECT SUM(length(recipe)+32) FROM evidence.objects)+(SELECT SUM(length(evidence_root)) FROM community_directory_updates) AS bytes').get().bytes+32*(4*policy.records+policyObjects);
    assert.equal(db.prepare('SELECT count(*) AS n FROM evidence.objects WHERE id=?').get(createHash('sha256').update(Buffer.from(sharedIcon,'hex')).digest()).n,1,'All policy edits and admissions must reuse one icon object');
    assert.equal(db.prepare('SELECT count(*) AS n FROM administration.policy_history WHERE length(envelope)<>32').get().n,0);
    const diskBytes=['directory-v1.sqlite3','community-administration.sqlite3',pools[0]].reduce((sum,name)=>sum+statSync(path.join(communityRoot,name)).size,0);
    t.diagnostic(`Compact admissions: ${admissions} bytes; unsigned policy material: ${policy.bytes} bytes; shared evidence: ${shared} bytes; ${diskBytes} total SQLite bytes including projections/indexes`);
    t.diagnostic(`Largest signed directory record: ${recordBytes} bytes`);
  } finally {db.close();}
  await later.stop();hosts.delete(later);
  peer=await open('ReconnectPeer',58982);await peer.request('network.start');
  await until(()=>peer.request('network.downloads'),rows=>rows.some(r=>r.connected),'existing member reconnects');
  const target=await peer.connectCommunity();
  const revision=(await source.client.permission.admin({kind:'list_roles'})).policy_revision;
  await until(()=>target.client.permission.admin({kind:'list_roles'}),value=>value.policy_revision===revision,'current policy after recovery');
  assert.deepEqual((await target.client.permission.admin({kind:'list_roles'})).rows.filter(r=>r.kind==='custom').map(r=>[r.id,r.name,r.icon_image]),expectedCustom);
  const channel=(await source.client.channel.list()).channels[0].id;
  for(const [sender,receiver] of [[source,target],[target,source]]){
    const post=`post05_${randomBytes(32).toString('hex')}`,started=performance.now();
    const sent=await sender.client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{operation_id:`op05_${randomBytes(32).toString('hex')}`,post_id:post,channel_id:`channel05_${channel}`,reply_to_post_id:null,body:'Message after reconnect',content_warning:null,attachments:[],mention_profile_ids:[]}}}}}});
    assert.equal(sent.message.args.value.kind,'committed');
    await until(async()=>(await receiver.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'posts',args:{channel_id:`channel05_${channel}`,page:{cursor:null,limit:100}}}}}}})).message.args.value.args.value.rows,rows=>rows.some(r=>r.post_id===post),'live message',5000);
    const elapsed=performance.now()-started;
    t.diagnostic(`Message delivered in ${elapsed.toFixed(0)} ms`);
    assert(elapsed<=5000,`End-to-end message delivery exceeded 5 seconds: ${elapsed.toFixed(0)} ms`);
  }
});
