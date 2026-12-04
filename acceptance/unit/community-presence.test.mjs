import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommunityPresence} from '../fixtures/legacy-runtime/community-presence.mjs';

function fixture() {
  const writes=[],errors=[];
  const session={communityId:'community',signal:new AbortController().signal,client:{community:{updatePresence:async value=>{writes.push(value);}}}};
  const presence=createCommunityPresence({open:async()=>({request:async()=>[{active:true,community_id:'community',admission_state:'active'}]}),community:async()=>session,onError:(_,error)=>errors.push(error)});
  const page={authenticated:true,generation:'one'};
  const update=(clientID,status,extra={})=>presence.update({clientID,generation:'one',communityID:'community',presence:status,channelID:null,...extra});
  return {presence,session,writes,errors,page,update};
}

test('login waits for the connected renderer presence instead of publishing temporary Away',async t=>{
  const f=fixture();t.after(()=>f.presence.stop());
  f.presence.connect('desktop');
  f.presence.account(f.page);await f.presence.settled();
  assert.deepEqual(f.writes,[]);
  f.update('desktop','online');await f.presence.settled();
  assert.deepEqual(f.writes,[{presence:'online'}]);
});

test('background defaults to Away; closing one client preserves another and closing the last clears activity',async t=>{
  const f=fixture();t.after(()=>f.presence.stop());
  f.presence.account(f.page);await f.presence.settled();assert.deepEqual(f.writes,[{presence:'away'}]);
  const closeDesktop=f.presence.connect('desktop'),closeBrowser=f.presence.connect('browser');
  f.update('desktop','online');f.update('browser','online');await f.presence.settled();
  assert.equal(f.writes.at(-1).presence,'online');
  closeDesktop();await f.presence.settled();assert.equal(f.writes.at(-1).presence,'online');
  closeBrowser();await f.presence.settled();assert.deepEqual(f.writes.at(-1),{presence:'away'});
  assert.equal(f.update('desktop','online'),false);
  f.presence.connect('reopened');f.update('reopened','online');await f.presence.settled();assert.equal(f.writes.at(-1).presence,'online');
});

test('Busy and active clients outrank hidden ones; privacy, stale generations and scope remain enforced',async t=>{
  const f=fixture();t.after(()=>f.presence.stop());f.presence.account(f.page);await f.presence.settled();
  f.presence.connect('desktop');f.presence.connect('browser');
  f.update('desktop','busy',{channelID:'channel05_'+'a'.repeat(64)});f.update('browser','away');await f.presence.settled();
  assert.deepEqual(f.writes.at(-1),{presence:'busy',channel_id:'a'.repeat(64)});
  f.update('desktop','away');await f.presence.settled();assert.deepEqual(f.writes.at(-1),{presence:'away'});
  f.update('desktop','offline');f.update('browser','offline');await f.presence.settled();assert.equal(f.writes.at(-1).presence,'offline');
  assert.equal(f.update('desktop','online',{generation:'old'}),false);
  assert.equal(f.update('desktop','invalid'),false);
  f.update('desktop','online',{communityID:'different',channelID:'channel05_'+'b'.repeat(64)});await f.presence.settled();assert.deepEqual(f.writes.at(-1),{presence:'online'});
  f.presence.account({authenticated:false,generation:'two'});await f.presence.settled();
  assert.equal(f.update('browser','online'),false);
});

test('a late Online write is followed by Away after the client closes; failed publications retry on account refresh',async t=>{
  const f=fixture();t.after(()=>f.presence.stop());f.presence.account(f.page);await f.presence.settled();
  let release;
  f.session.client.community.updatePresence=async value=>{f.writes.push(value);if(value.presence==='online')await new Promise(resolve=>{release=resolve;});};
  const close=f.presence.connect('desktop');f.update('desktop','online');
  while(!release)await new Promise(resolve=>setImmediate(resolve));
  close();release();await f.presence.settled();assert.equal(f.writes.at(-1).presence,'away');
  let fail=true;
  f.session.client.community.updatePresence=async value=>{if(fail)throw new Error('Temporary failure');f.writes.push(value);};
  f.presence.connect('browser');f.update('browser','online');await f.presence.settled();assert.equal(f.errors.length,1);
  fail=false;f.presence.account(f.page);await f.presence.settled();assert.equal(f.writes.at(-1).presence,'online');
});


test('activity is independent of presence, survives heartbeats and closing, and rejects future values', async t => {
  const f=fixture(); t.after(()=>f.presence.stop());
  f.presence.account(f.page); await f.presence.settled();
  const close=f.presence.connect('desktop');
  const at=Date.now()-1000;
  f.update('desktop','offline',{lastActiveAt:at}); await f.presence.settled();
  assert.deepEqual(f.writes.at(-1),{presence:'offline',last_active_at_unix_ms:at});
  f.update('desktop','away'); await f.presence.settled();
  assert.equal(f.writes.at(-1).last_active_at_unix_ms,at);
  assert.equal(f.update('desktop','online',{lastActiveAt:Date.now()+100000}),false);
  close(); await f.presence.settled();
  assert.equal(f.writes.at(-1).last_active_at_unix_ms,at);
});

test('account activity reaches every joined community, including the hub with no selection',async t=>{
  const writes=[];
  const sessions=new Map(['first','second'].map(id=>[id,{communityId:id,signal:new AbortController().signal,
    client:{community:{updatePresence:async value=>writes.push({id,...value})}}}]));
  const presence=createCommunityPresence({open:async()=>({request:async()=>[
    {community_id:'first',active:false,admission_state:'active'},
    {community_id:'second',active:false,admission_state:'active'},
    {community_id:'pending',active:false,admission_state:'pending'}]}),
    community:async id=>sessions.get(id),onError:(_,error)=>{throw error;}});
  t.after(()=>presence.stop());
  presence.account({authenticated:true,generation:'one'});await presence.settled();
  presence.connect('hub');
  presence.update({clientID:'hub',generation:'one',communityID:null,presence:'online',channelID:null});
  await presence.settled();
  for(const id of sessions.keys())assert.equal(writes.filter(row=>row.id===id).at(-1)?.presence,'online');
  assert.ok(!writes.some(row=>row.id==='pending'));
  for(const status of ['away','busy','offline','online']) {
    presence.update({clientID:'hub',generation:'one',communityID:'first',presence:status,channelID:'channel05_'+'a'.repeat(64)});
    await presence.settled();
    for(const id of sessions.keys()) {
      const latest=writes.filter(row=>row.id===id).at(-1);
      assert.equal(latest.presence,status);
      assert.equal(latest.channel_id,id==='first' && ['online','busy'].includes(status) ? 'a'.repeat(64) : undefined);
    }
  }
});
