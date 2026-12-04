import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('one online account can enter and leave an empty call', {timeout:60000}, async t => {
  const dataRoot = await testDirectory(t, 'solo-call-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host;
  onCleanup(t, async attempt => {
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService,
    listenerPort:58863, signal:t.signal,
    ...(process.env.PULCHRA_TEST_HOST ? {binary:process.env.PULCHRA_TEST_HOST} : {})});
  await host.request('account.enroll', {username:'SoloCallAcceptance',
    passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false, enable_windows_hello:false, focus_pin:'2468'});
  await host.request('community.create', {display_name:'Solo call', description:'', visibility:'private'});
  await host.request('core.handshake', SDK_BINDING);
  const owner = await host.connectCommunity();
  await owner.client.message.handshake({contract:'app-api/0.5',message:{kind:'handshake_request',args:{value:SDK_BINDING}}});
  const channels = await owner.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
  const channel = channels.message.args.value.args.value.rows.find(row => !row.internal);
  assert.ok(channel);
  const request = async (kind, value) => (await owner.client.call.request({contract:'calls_v1', message:{kind,args:{value}}})).message.args.value;
  await request('handshake_request', {extension:'pulchra.calls.v1'});
  await request('events_request', {channel_id:channel.channel_id,after_revision:'18446744073709551615'});
  const session = await request('start_request', {channel_id:channel.channel_id});
  assert.equal(session.participants.length, 1);
  await request('leave_request', {call_id:session.call_id,generation:session.generation});
  t.diagnostic('A real account started and left an empty call with no other peers online.');
});
