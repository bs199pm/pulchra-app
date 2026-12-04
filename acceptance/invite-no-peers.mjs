import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('a community creator lists and creates invitations without a connected peer', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t,'invite-no-peers-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  onCleanup(t,async attempt=>{
    await attempt(()=>host?.stop());
    await attempt(()=>cleanupCredentials(credentialService));
  });
  host=await startAccountHost({consent:true},{binary:process.env.PULCHRA_TEST_HOST,dataRoot,
    credentialService,listenerPort:58974,signal:t.signal,log:()=>{}});
  await host.request('account.enroll',{username:'InviteCreator',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'No peers required',description:'',visibility:'private'});
  const session=await host.connectCommunity();
  const invites=operation=>session.client.community.invites(operation);
  assert.equal((await invites({kind:'list',cursor:null})).items.length,0);
  for(let count=1;count<=2;count++) {
    const created=await invites({kind:'create',use_limit:5,expires_at_unix_ms:null,approval_mode:'approval_required'});
    assert.equal(created.items.length,count);
    for(const item of created.items)assert.match(item.invite_uri,/^https:\/\/pulchra\.mors\/join\//);
    assert.equal((await invites({kind:'list',cursor:null})).items.length,count);
  }
});
