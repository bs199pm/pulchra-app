import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {readdir} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

test('native local account deletion requires a dedicated one-use authorization', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t,'account-delete-native-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  onCleanup(t,async attempt=>{
    await attempt(()=>host?.stop());
    await attempt(()=>cleanupCredentials(credentialService));
  });
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58903,signal:t.signal,binary:process.env.PULCHRA_ACCEPTANCE_HOST,log:()=>{}});
  const passphrase=`Deletion acceptance!7${randomUUID()}`;
  await host.request('account.enroll',{username:'DeleteNative',passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'GET',path:'/users/me',query:{},body:null});
  const created=await host.request('community.create',{display_name:'Native deletion community'});
  assert.equal(created.state,'ready');
  t.diagnostic('A real native community was created before deletion.');
  const wrong=await host.request('account.security_authorize',{passphrase,mfa_code:null,action:'password'});
  await assert.rejects(host.request('account.delete',{authorization:wrong.authorization}));
  const permit=await host.request('account.security_authorize',{passphrase,mfa_code:null,action:'delete_account'});
  assert.deepEqual(await host.request('account.delete',{authorization:permit.authorization}),{kind:'deleted'});
  await assert.rejects(host.request('account.delete',{authorization:permit.authorization}));
  await assert.rejects(host.request('account.authenticate',{username:'DeleteNative',passphrase,mfa_code:null}));
  assert.equal((await host.request('account.status')).kind,'enrollment_required');
});

test('local account deletion stops a real pending join and removes its checkpoint', {timeout:90000}, async t => {
  const root=await testDirectory(t,'account-delete-pending-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  let owner, applicant;
  onCleanup(t,async attempt=>{
    await attempt(()=>applicant?.stop()); await attempt(()=>owner?.stop());
    await attempt(()=>cleanupCredentials(service)); await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  const launch=(name,credentialService,listenerPort)=>startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService,
    listenerPort,signal:t.signal,binary:process.env.PULCHRA_ACCEPTANCE_HOST,log:()=>{}});
  owner=await launch('owner',service+'-peer',58923);
  applicant=await launch('applicant',service,58922);
  const passphrase=`Pending deletion!7${randomUUID()}`;
  for (const [host,username] of [[owner,'DeletionOwner'],[applicant,'DeletionApplicant']]) {
    await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  }
  await owner.request('community.create',{display_name:'Preserved owner community'});
  await owner.request('network.start');
  const connection=await owner.connectCommunity();
  const invite=(await connection.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await applicant.request('setup.inspect',{invite_uri:invite.invite_uri});
  await applicant.request('setup.confirm');
  let pending=[];
  for (let i=0;i<50;i++) {
    pending=(await connection.client.community.joins({kind:'list'})).rows;
    if (pending.length) break;
    await delay(100,undefined,{signal:t.signal});
  }
  assert.equal(pending.length,1,'The owner must receive the real join request.');
  const checkpoints=path.join(root,'applicant','native','Pulchra','pending-admission-v3');
  assert.ok((await readdir(checkpoints)).length>0);
  const permit=await applicant.request('account.security_authorize',{passphrase,mfa_code:null,action:'delete_account'});
  assert.deepEqual(await applicant.request('account.delete',{authorization:permit.authorization}),{kind:'deleted'});
  assert.deepEqual(await readdir(checkpoints),[]);
  await assert.rejects(applicant.request('account.authenticate',{username:'DeletionApplicant',passphrase,mfa_code:null}));
  assert.equal((await owner.request('community.list'))[0].community_name,'Preserved owner community');
});
