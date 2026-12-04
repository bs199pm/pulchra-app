import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {randomBytes, randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Measures fresh real-host admission and the initial-history entry gate. Seed
// operations exclude the unavoidable bootstrap/admission records in every join.
test('measure fresh joins with at least 1000 mixed history records', {timeout: 1800000}, async t => {
  const count = Number(process.env.PULCHRA_HISTORY_TRIALS ?? 20);
  const cycles = Number(process.env.PULCHRA_HISTORY_CYCLES ?? 106);
  assert(Number.isInteger(count) && count > 0 && count <= 100);
  const root = await testDirectory(t, 'mixed-history-');
  const hosts = new Set(), services = new Set();
  const receivedByHost = new Map();
  const stagesByHost = new Map();
  const report = {environment: {platform: os.platform(), cpu: os.cpus()[0].model,
    logicalCpus: os.cpus().length, memoryGiB: os.totalmem() / 2 ** 30, node: process.version,
    storageDirectory:root,
    transport: 'two local native hosts, no simulated latency',
    detailedProfiling: Boolean(process.env.PULCHRA_PROFILE_DIR)}, requestedTrials: count,
    seededOperations: {}, trials: []};
  const manifest = process.env.PULCHRA_TEST_HOST
    ? path.join(path.dirname(process.env.PULCHRA_TEST_HOST),'HOST.json')
    : new URL('../node_modules/@pulchra/standard-library/bin/HOST.json', import.meta.url);
  report.host = await readFile(manifest,'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (process.env.PULCHRA_TEST_HOST) report.binaryOverride = process.env.PULCHRA_TEST_HOST;
  report.seededChangeCount = cycles * 10;
  report.workloadNote = `${cycles * 10} seeded application changes plus bootstrap/admission. Each trial reports received policy/message records separately; deleted plaintext is intentionally not exported.`;
  const save = async () => {await mkdir('test-results', {recursive:true});
    await writeFile('test-results/mixed-history-latency.json', JSON.stringify(report, null, 2));};
  onCleanup(t, async attempt => {
    await attempt(save);
    for (const host of hosts) await attempt(async () => {
      let timer;
      try { await Promise.race([host.stop(),new Promise((_,reject) => {
        timer=setTimeout(()=>reject(new Error('Diagnostic host shutdown exceeded 10 seconds')),10000);
      })]); } finally {clearTimeout(timer);}
    });
    for (const service of services) await attempt(() => cleanupCredentials(service));
  });
  const open = async (name, port) => {
    const service = `pulchra-account-acceptance-${randomUUID()}`; services.add(service);
    const host = await startAccountHost({consent:true}, {dataRoot:path.join(root,name),
      credentialService:service, listenerPort:port, signal:t.signal, timeout:15000,
      spawnHost:(binary,args,options)=>spawn(binary,args,{...options,env:{...options.env,
        PULCHRA_HISTORY_METRICS:'1',
        ...(process.env.PULCHRA_PROFILE_DIR ? {PULCHRA_PROFILE_DIR:process.env.PULCHRA_PROFILE_DIR} : {})}}),
      binary:name === 'MixedOwner'
        ? process.env.PULCHRA_HISTORY_SOURCE_HOST ?? process.env.PULCHRA_TEST_HOST
        : process.env.PULCHRA_TEST_HOST, log:line => {
        const stage = /initial-history stage (directory|policy|realtime|messages)_us=(\d+)/.exec(line);
        if (stage) {
          const stages = stagesByHost.get(name) ?? {};
          stages[stage[1]] = (stages[stage[1]] ?? 0) + Number(stage[2]) / 1000;
          stagesByHost.set(name, stages);
        }
        const received = /initial-history records (policy|messages)=(\d+)/.exec(line);
        if (received) {
          const counts = receivedByHost.get(name) ?? {policy:0,messages:0};
          counts[received[1]] += Number(received[2]);
          receivedByHost.set(name,counts);
        }
        if (/error source=|replica .*error|initial-history|finalization failed|message pull|administration|bot-policy/.test(line)) console.error(`[${name}] ${line}`);
      }});
    hosts.add(host);
    await host.request('account.enroll', {username:name, passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
      enable_mfa:false, enable_windows_hello:false, focus_pin:null});
    return {host, service};
  };
  const until = async (read, accept, label) => {
    const deadline = performance.now() + Number(process.env.PULCHRA_HISTORY_TIMEOUT_MS ?? 30000);
    for (;;) {const value = await read(); if (accept(value)) return value;
      assert(performance.now() < deadline, `Timed out: ${label}`); await delay(50, undefined, {signal:t.signal});}
  };
  const hex = () => randomBytes(32).toString('hex');
  const {host:owner} = await open('MixedOwner', 58971);
  await owner.request('community.create', {display_name:'Mixed history benchmark'});
  const source = await owner.connectCommunity();
  const initialChannels = (await source.client.channel.list()).channels;
  const channel = initialChannels[0].id;
  const invite = (await source.client.community.invites({kind:'create', use_limit:count,
    approval_mode:'approval_required'})).items[0];
  assert(invite);
  const record = kind => report.seededOperations[kind] = (report.seededOperations[kind] ?? 0) + 1;
  let policy = (await source.client.permission.admin({kind:'list_roles'})).policy_revision;
  const admin = async operation => {
    const result = await source.client.permission.admin({...operation, operation_id:hex(), expected_policy_revision:policy});
    assert.equal(result.kind,'saved',JSON.stringify(result)); policy=result.policy_revision; record(operation.kind);
  };
  const command = async (kind, args) => {
    const result = (await source.client.message.command({contract:'app-api/0.5', message:{kind:'command_request',
      args:{value:{command:{kind,args:{operation_id:`op05_${hex()}`,...args}}}}}})).message.args.value;
    assert.equal(result.kind,'committed',JSON.stringify(result)); record(kind);
  };
  const keptPosts = new Map();
  for (let i=0; i<cycles; i++) {
    policy = (await source.client.permission.admin({kind:'list_roles'})).policy_revision;
    const role = {id:hex(),kind:'custom',name:`Role ${i}`,description:'',color:null,permissions:'1',
      mentionable:false,display_separately:false,revision:'1'};
    await admin({kind:'create_role',role});
    const savedRole = (await source.client.permission.admin({kind:'list_roles'})).rows.find(row=>row.id===role.id);
    await admin({kind:'update_role',expected_role_revision:savedRole.revision,
      role:{...savedRole,name:`Updated ${i}`,revision:String(BigInt(savedRole.revision)+1n)}});
    await admin({kind:'delete_role',role_id:role.id,expected_role_revision:String(BigInt(savedRole.revision)+1n)});
    const temporaryChannel = `channel05_${hex()}`;
    await command('create_channel',{channel_id:temporaryChannel,channel_group_id:null,name:`Temporary ${i}`,
      description:'',nsfw:false,minimum_role:'member'});
    await command('update_channel',{channel_id:temporaryChannel,expected_revision:'1',name:`Renamed ${i}`,
      description:'Edited history benchmark',nsfw:false,minimum_role:'member'});
    await command('delete_channel',{channel_id:temporaryChannel,expected_revision:'2'});
    const post = `post05_${hex()}`;
    const postArgs = {channel_id:`channel05_${channel}`,reply_to_post_id:null,
      body:`History message ${i}: ${'mixed payload '.repeat(20)}`,content_warning:null,attachments:[],mention_profile_ids:[]};
    await command('create_post',{post_id:post,...postArgs});
    await command('edit_post',{post_id:post,expected_revision:'1',body:`Edited message ${i}`,
      content_warning:null,attachments:[]});
    const second = `post05_${hex()}`;
    await command('create_post',{post_id:second,...postArgs});
    await command('delete_post',{post_id:i%2?second:post,expected_revision:i%2?'1':'2'});
    keptPosts.set(i%2?post:second,i%2?`Edited message ${i}`:postArgs.body);
    if ((i+1)%10===0) console.log(`Seeded ${(i+1)*10}/${cycles*10} mixed changes`);
  }
  assert.equal(Object.values(report.seededOperations).reduce((a,b)=>a+b,0),cycles*10);
  const expectedRoles = await source.client.permission.admin({kind:'list_roles'});
  policy = expectedRoles.policy_revision;
  await save(); await owner.request('network.start');
  for (let i=1; i<=count; i++) {
    const name = `MixedPeer${i}`, {host:peer,service} = await open(name,58972);
    await peer.request('setup.inspect',{invite_uri:invite.invite_uri});
    const started = performance.now();
    await peer.request('setup.confirm');
    const pending = await until(async ()=>(await source.client.community.joins({kind:'list'})).rows.find(row=>row.username===name),Boolean,'admission request');
    const approved = performance.now();
    await source.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
      identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
    await until(()=>peer.request('setup.poll'),value=>value.phase==='complete','membership installed');
    assert.equal((await peer.request('community.list')).find(row=>row.active)?.admission_state,'syncing');
    const syncing = performance.now();
    await peer.request('network.start');
    const networkStartMs = performance.now() - syncing;
    console.log(`Trial ${i}: membership installed; starting initial history synchronization (network.start ${networkStartMs.toFixed(1)} ms)`);
    try {
      await until(()=>peer.request('community.list'),rows=>rows.some(row=>row.active&&row.admission_state==='active'),'initial history ready');
    } catch (error) {
      report.failure = {trial:i,stage:'initial history ready',elapsedSyncMs:performance.now()-syncing,
        completedSamples:report.trials.length,error:error.message};
      await save(); throw error;
    }
    const ready = performance.now();
    const receiving = await peer.connectCommunity();
    const actualRoles = await receiving.client.permission.admin({kind:'list_roles'});
    assert.equal(actualRoles.policy_revision,policy);
    assert.deepEqual(actualRoles.rows,expectedRoles.rows);
    assert.deepEqual((await receiving.client.channel.list()).channels.map(row=>row.id).sort(),initialChannels.map(row=>row.id).sort());
    let cursor=null; const posts=[];
    do {
      const reply = (await receiving.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',
        args:{value:{query:{kind:'posts',args:{channel_id:`channel05_${channel}`,page:{cursor,limit:100}}}}}}})).message.args.value;
      assert.equal(reply.kind,'posts',JSON.stringify(reply));
      posts.push(...reply.args.value.rows); cursor=reply.args.value.next_cursor;
    } while (cursor);
    assert.deepEqual(posts.map(row=>row.post_id).sort(),[...keptPosts.keys()].sort());
    for (const post of posts) assert.equal(post.body,keptPosts.get(post.post_id));
    const receivedRecords = receivedByHost.get(name);
    const stageMs = stagesByHost.get(name);
    const result = {trial:i,syncMs:ready-syncing,networkStartMs,approvalToReadyMs:ready-approved,confirmToReadyMs:ready-started,receivedRecords,
      ...(stageMs ? {stageMs, otherSyncMs:ready-syncing-Object.values(stageMs).reduce((sum,ms)=>sum+ms,0)} : {}),verified:true};
    report.trials.push(result); console.log(JSON.stringify(result)); await save();
    if (cycles >= 106) assert(receivedRecords && receivedRecords.policy + receivedRecords.messages >= 1000,
      'The acceptance workload must transfer at least 1000 policy/message records');
    if (process.env.PULCHRA_HISTORY_DIAGNOSTIC !== '1') {
      assert(result.syncMs < 10000, `Trial ${i}: initial history synchronization exceeded 10 seconds`);
    }
    receiving.stop(); await peer.stop(); hosts.delete(peer);
    await cleanupCredentials(service); services.delete(service);
    await source.renewCredential();
  }
  const stats = key => {
    const values=report.trials.map(row=>row[key]).sort((a,b)=>a-b), n=values.length;
    return {n,mean:values.reduce((a,b)=>a+b,0)/n,median:n%2?values[(n-1)/2]:(values[n/2-1]+values[n/2])/2,
      p95:values[Math.ceil(n*.95)-1],p99:values[Math.ceil(n*.99)-1],min:values[0],max:values.at(-1)};
  };
  report.statisticsMs={sync:stats('syncMs'),approvalToReady:stats('approvalToReadyMs'),confirmToReady:stats('confirmToReadyMs')};
  report.percentileMethod='nearest rank; small samples cannot reliably estimate population p99';
  report.meetsSyncGoal = report.statisticsMs.sync.max < 10000;
  await save(); console.log(JSON.stringify(report.statisticsMs));
  assert(report.meetsSyncGoal, 'Every initial history synchronization must finish in under 10 seconds');
});
