import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost, startHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('a real admitted bot operates without adding community storage capacity', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'bot-storage-');
  const namespace = `pulchra-account-acceptance-${randomUUID()}`;
  const lifetime = new AbortController();
  const signal = AbortSignal.any([t.signal, lifetime.signal]);
  let owner, bot, joining;
  onCleanup(t, async attempt => {
    lifetime.abort();
    await attempt(() => joining?.catch(() => {}));
    await attempt(() => bot?.stop());
    await attempt(() => owner?.stop());
    await attempt(() => cleanupCredentials(namespace));
    await attempt(() => cleanupCredentials(namespace + '-peer'));
  });
  const options = {binary:process.env.PULCHRA_TEST_HOST, signal, spawnHost:(...args) => {
    const child = spawn(...args);
    child.stderr.on('data', chunk => {
      for (const line of chunk.toString().split('\n')) {
        if (/thread .*overflowed its stack|fatal runtime error: stack overflow/.test(line)) console.error(line);
      }
    });
    return child;
  }};
  const until = async (read, ready, label) => {
    const deadline = Date.now() + 45000;
    for (;;) {
      const value = await read();
      if (ready(value)) return value;
      assert.ok(Date.now() < deadline, `${label}: ${JSON.stringify(value)}`);
      await delay(200, undefined, {signal});
    }
  };
  owner = await startAccountHost({consent:true}, {...options, dataRoot:path.join(root,'owner'),
    credentialService:namespace, listenerPort:58877});
  await owner.request('account.enroll', {username:'StorageOwner',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await owner.request('community.create', {display_name:'Bot storage acceptance'});
  await owner.request('network.start');
  const session = await owner.connectCommunity();
  const [community] = await owner.request('community.list');
  const social = await owner.request('social.request', {contract:'pulchra-social/1',operation_id:randomUUID(),
    method:'GET',path:'/users/me/storage',query:{},body:null});
  assert.equal(social.status,200);
  const capacity = async () => (await session.client.permission.administration({contract:'app-api/0.5',
    message:{kind:'administration_request',value:{community_id:community.community_id,operation:{kind:'committed_capacity'}}}})).message.value;
  const before = await until(capacity, value => Number(value.bytes) > 0, 'Human capacity published');
  const invite = (await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  const pending = Promise.withResolvers();
  joining = startHost({authentication:{kind:'bot',username:'StorageBot',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`},
    consent:true,community_access:true,invite_uri:invite.invite_uri,requested_permissions:'3',profile:{displayName:'Storage Bot'}},
    {...options,dataRoot:path.join(root,'bot'),credentialService:namespace+'-peer',listenerPort:58878,onPending:pending.resolve})
    .then(value => (bot = value));
  joining.catch(pending.reject);
  await pending.promise;
  const requests = await until(() => session.client.community.joins({kind:'list'}), value => value.rows.length > 0, 'Bot admission');
  const row = requests.rows.find(value => value.username === 'StorageBot');
  assert.ok(row);
  await session.client.community.joins({kind:'review',host_device:row.host_device,request_id:row.request_id,
    identity_id:row.identity_id,device_id:row.device_id,approve:true});
  await joining;
  await session.renewCredential();
  const channels = await until(() => bot.client.channel.list(), value => value.channels.length > 0, 'Bot channel access');
  await bot.client.message.send('Bot remains operational without a storage commitment', {channelId:channels.channels[0].id});
  await until(() => session.client.message.list({channelId:channels.channels[0].id}),
    value => value.messages.some(message => message.body === 'Bot remains operational without a storage commitment'), 'Bot message received');
  assert.equal((await capacity()).bytes,before.bytes,'Bot must not increase committed capacity');
  t.diagnostic('Bot joined and sent a message; committed capacity remained human-only.');
});
