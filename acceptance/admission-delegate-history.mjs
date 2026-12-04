import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';

test('a delegated approver admits a member after large policy history with the owner offline', {timeout:900000}, async t=>{
  const root=await testDirectory(t,'delegate-history-');
  const services=Object.fromEntries(['Owner','Delegate','Applicant'].map(name=>[name,`pulchra-account-acceptance-${randomUUID()}`]));
  const progress=message=>console.log(`[delegate history] ${message}`);
  const hosts=[];
  const secrets=new Map();
  const warnings=[];
  const id=()=>randomBytes(32).toString('hex');
  onCleanup(t,async attempt=>{
    for(const line of [...new Set(warnings)].slice(-60))t.diagnostic(line);
    for(const host of hosts.reverse())await attempt(()=>host.stop());
    for(const name of ['Owner','Delegate','Applicant'])await attempt(()=>cleanupCredentials(services[name]));
  });
  const open=async(name,port)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:services[name],
      listenerPort:port,binary:name==='Applicant'?process.env.PULCHRA_TEST_HOST:(process.env.PULCHRA_SEED_HOST??process.env.PULCHRA_TEST_HOST),signal:t.signal,
      log:line=>{if(/finalization failed|error source=|applicant could not accept/.test(line))warnings.push(line);}});
    hosts.push(host);
    const passphrase=`Acceptance!7${id()}`;secrets.set(name,passphrase);
    await host.request('account.enroll',{username:name,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  const until=async(read,accept,label)=>{
    const deadline=Date.now()+180000;
    for(;;){
      const value=await read();
      if(accept(value))return value;
      assert(Date.now()<deadline,`${label}: ${warnings.at(-1)??JSON.stringify(value)}`);
      await delay(250,undefined,{signal:t.signal});
    }
  };
  const join=async(session,name,port,issuer=session,beforeApproval=async()=>{})=>{
    progress(`Inviting ${name}`);
    const previous=new Set((await issuer.client.community.invites({kind:'list'})).items.map(invite=>invite.invite_id));
    const created=(await issuer.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items
      .filter(invite=>!previous.has(invite.invite_id));
    assert.equal(created.length,1,'Use the newly created invitation, independently of list ordering');
    const invite=created[0];
    const peer=await open(name,port);
    await peer.request('setup.inspect',{invite_uri:invite.invite_uri});
    await peer.request('setup.confirm');
    const pending=await until(async()=> (await session.client.community.joins({kind:'list'})).rows.find(row=>row.username===name),Boolean,'Approver receives request');
    await beforeApproval();
    await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
      identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
    await until(()=>peer.request('setup.poll'),value=>value.phase==='complete','Approved applicant joins');
    progress(`${name} joined`);
    return {host:peer,session:await peer.connectCommunity()};
  };
    const reopen=async(name,port)=>{
      const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:services[name],
        listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,
        log:line=>{if(/finalization failed|error source=|applicant could not accept/.test(line))warnings.push(line);}});
      hosts.push(host);
      await host.request('account.authenticate',{username:name,passphrase:secrets.get(name),mfa_code:null});
      await host.request('core.handshake',SDK_BINDING);
      await host.request('core.command',{correlation_id:'correlation_history-unlock',idempotency_key:'idempotency_history-unlock',
        command:{kind:'begin_unlock',args:{method:'operating_system'}}});
      await host.request('network.start');
      return host;
    };
  let owner=await open('Owner',58902);
  await owner.request('community.create',{display_name:'Delegate history'});
  await owner.request('network.start');
  let ownerSession=await owner.connectCommunity();
  let delegate=await join(ownerSession,'Delegate',58903);
  await delegate.host.request('network.start');
  await ownerSession.renewCredential();
  let roles=await ownerSession.client.permission.admin({kind:'list_roles'});
  const role=id();
  const save=async operation=>{
    const result=await ownerSession.client.permission.admin({...operation,operation_id:id(),expected_policy_revision:roles.policy_revision});
    assert.equal(result.kind,'saved',JSON.stringify(result));roles={policy_revision:result.policy_revision};
  };
  await save({kind:'create_role',role:{id:role,kind:'custom',name:'Admission reviewer',description:'',color:null,
    permissions:String((1<<12)|(1<<13)|(1<<14)|(1<<15)|(1<<16)|(1<<17)),mentionable:false,display_separately:false,revision:'1'}});
  await save({kind:'assign_role',role_id:role,member_id:delegate.session.client.authorId,expected_role_revision:'1'});
  for(let i=0;i<Number(process.env.PULCHRA_POLICY_EDITS??200);i++){
    await save({kind:'create_role',role:{id:id(),kind:'custom',name:`History ${i}`,description:'',color:null,
      permissions:'1',mentionable:false,display_separately:false,revision:'1'}});
    if ((i+1)%25===0)progress(`Created ${i+1} policy records`);
  }
  progress('Waiting for delegate policy replication');
  await until(()=>delegate.session.client.permission.admin({kind:'list_roles'}),value=>value.policy_revision===roles.policy_revision,'Delegate receives complete policy');
  if(process.env.PULCHRA_SEED_HOST){
    progress('Reopening populated profiles on the fixed host');
    await delegate.host.stop();
    await owner.stop();
    owner=await reopen('Owner',58902);
    ownerSession=await owner.connectCommunity();
    const host=await reopen('Delegate',58903);
    delegate={host,session:await host.connectCommunity()};
  }
  await delegate.session.renewCredential();
  const applicant=await join(delegate.session,'Applicant',58904,ownerSession,()=>owner.stop());
  assert((await applicant.host.request('community.list')).some(row=>row.admission_state==='active'));
  progress('Reopening the admitted applicant to verify persistence');
  await applicant.host.stop();
  const reopened=await reopen('Applicant',58904);
  await reopened.connectCommunity();
  assert((await reopened.request('community.list')).some(row=>row.admission_state==='active'));
  t.diagnostic('Delegate approved with the original owner offline; applicant joined and reopened successfully.');
});
