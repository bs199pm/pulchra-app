import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('signing into the original account from unfinished enrollment preserves its credentials', {timeout:30000}, async t=>{
  const dataRoot=await testDirectory(t,'account-cancel-');
  const credentialService='pulchra-account-acceptance-'+randomUUID();
  let host;
  onCleanup(t,async attempt=>{await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(credentialService));});
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58845,signal:t.signal});
  const passphrase='Cancel!7'+randomBytes(24).toString('hex');
  await host.request('account.enroll',{username:'CancelAcceptance',passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Preserved community'});
  await host.request('account.lock');
  await host.request('account.add');
  assert.equal((await host.request('account.status')).kind,'enrollment_required');
  assert.equal((await host.request('account.authenticate',{username:'CancelAcceptance',passphrase,mfa_code:null})).kind,'authenticated');
  assert.ok((await host.request('community.list')).some(row=>row.community_name==='Preserved community'));
});
