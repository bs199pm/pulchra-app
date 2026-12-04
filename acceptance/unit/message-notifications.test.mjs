import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createMessageNotifications, notificationPreview, notificationMarkdown} from '../fixtures/legacy-runtime/message-notifications.mjs';
import {createNotificationDelivery} from '../fixtures/legacy-runtime/notification-delivery.mjs';

async function until(predicate) {for (let n=0;n<50;n++) {if (predicate()) return; await delay(5);} assert.ok(predicate());}
function fixture(t) {
  const delivered = [], errors = [];
  let channel = {channelID:'dm', kind:'dm', dmType:'direct', name:'Bob', currentUserAccepted:true};
  let message = {messageID:'message',channelID:'dm',userID:'bob',message:'**Hello** ||secret||',timestamp:Math.ceil(Date.now()/1000)};
  let blocked = false, pause;
  const host = {request:async(method, request) => {
    if (method === 'community.list') return [];
    assert.equal(method,'social.request');
    let body;
    switch(request.path) {
      case '/channels/dm': body={channel};break;
      case '/channels/dm/messages': if(pause) await pause; body={items:[message]};break;
      case '/users/me': body={profile:{userID:'alice'}};break;
      case '/users/bob/block': body={block:{interactionBlocked:blocked}};break;
      case '/users/batch': body={items:[{userID:'bob',displayName:'Bob'}]};break;
      default: throw new Error(request.path);
    }
    return {status:200,body};
  }};
  const service = createMessageNotifications({open:async()=>host,community:()=>{throw new Error('No community');},
    deliver:value=>delivered.push(value),reset:()=>{},onError:(operation,error)=>errors.push({operation,error})});
  t.after(()=>{service.stop();assert.deepEqual(errors,[]);});
  const event = (generation='one', authenticated=true) => service.account({generation,authenticated,
    events:authenticated?[{events:[{type:'direct.inbox.changed',channelID:'dm'}]}]:[]});
  return {service,delivered,event,setMessage:value=>{message={...message,...value};},setChannel:value=>{channel={...channel,...value};},
    block:()=>{blocked=true;},pause:value=>{pause=value;}};
}

test('incoming direct messages conceal spoilers and duplicate events do not repeat delivery',async t=>{
  const f=fixture(t);f.event();await until(()=>f.delivered.length===1);
  assert.equal(f.delivered[0].data.preview,'Hello [Spoiler]');
  assert.equal(f.delivered[0].data.markdown,'**Hello** [Spoiler]');
  f.event();await delay(20);assert.equal(f.delivered.length,1);
});

test('text and attachments are both included in desktop and plain notification previews',async t=>{
  const f=fixture(t);f.setMessage({message:'**Here is the file**',attachmentIDs:['file']});
  f.event();await until(()=>f.delivered.length===1);
  assert.equal(f.delivered[0].data.preview,'[1 attachment]\n\nHere is the file');
  assert.equal(f.delivered[0].data.markdown,'[1 attachment]\n\n**Here is the file**');
});

test('attachment summaries remain visible before long text and preserve attachment-only wording',()=>{
  assert.ok(notificationPreview('Long text '.repeat(100),2).startsWith('[2 attachments]\n\n'));
  assert.ok(notificationMarkdown('Long text '.repeat(300),'',2).startsWith('[2 attachments]\n\n'));
  assert.equal(notificationMarkdown('',notificationPreview('',2),2),'Sent 2 attachments');
});
for (const [name, message] of Object.entries({silent:{silentMentions:true},own:{isOwnMessage:true},edited:{isEdited:true},blocked:{isBlocked:true},historical:{timestamp:1}})) {
  test(`${name} direct messages do not notify`,async t=>{const f=fixture(t);f.setMessage(message);f.event();await delay(25);assert.equal(f.delivered.length,0);});
}
test('unaccepted conversations and blocked senders do not notify',async t=>{
  const f=fixture(t);f.setChannel({currentUserAccepted:false});f.event();await delay(20);assert.equal(f.delivered.length,0);
  f.setChannel({currentUserAccepted:true});f.block();f.event();await delay(20);assert.equal(f.delivered.length,0);
});
test('anonymous and NSFW previews omit identity and content',async t=>{
  const f=fixture(t);f.setMessage({isAnonymous:true});f.setChannel({nsfw:true});f.event();await until(()=>f.delivered.length===1);
  assert.equal(f.delivered[0].data.displayName,'Anonymous');assert.equal(f.delivered[0].data.userID,undefined);
  assert.equal(f.delivered[0].data.preview,'New message in an NSFW conversation');
  assert.equal(f.delivered[0].data.markdown,'New message in an NSFW conversation');
  assert.equal(f.delivered[0].data.sender,undefined);
});
test('locking during an outstanding read cancels its notification',async t=>{
  const f=fixture(t);let release;f.pause(new Promise(resolve=>{release=resolve;}));f.event();await delay(10);
  f.event('two',false);release();await delay(25);assert.equal(f.delivered.length,0);
});
test('preview strips formatting and conceals both spoiler forms',()=>{
  assert.equal(notificationPreview('**Hi** [spoiler]secret[/spoiler] ||other||'),'Hi [Spoiler] [Spoiler]');
  assert.equal(notificationPreview('',2),'Sent 2 attachments');
  assert.equal(notificationPreview('Hello ||unfinished secret'),'Hello [Spoiler]');
});

test('formatted previews preserve markdown but remove complete and unfinished spoilers before truncating',()=>{
  assert.equal(notificationMarkdown('||secret|| :demoncat: [spoiler]hidden[/spoiler] :freakylick:', ''), '[Spoiler] :demoncat: [Spoiler] :freakylick:');
  assert.equal(notificationMarkdown('**Hi** [spoiler]secret[/spoiler] ||other||','fallback'),'**Hi** [Spoiler] [Spoiler]');
  assert.equal(notificationMarkdown('Hello ||unfinished secret','fallback'),'Hello [Spoiler]');
  assert.equal(notificationMarkdown('Hello [spoiler]unfinished secret','fallback'),'Hello [Spoiler]');
  assert.equal(notificationMarkdown('x'.repeat(1990) + '||' + 'secret'.repeat(400),'fallback'),'x'.repeat(1990) + '[Spoiler]');
});

test('delivery picks one focused client, suppresses the viewed channel, and falls back to native after close',async()=>{
  const shown=[], first=[], second=[];let page={generation:'one',authenticated:true};
  const delivery=createNotificationDelivery({native:{show:value=>{shown.push(value);return ()=>{};}},refresh:async()=>page});
  delivery.account(page);
  const a=delivery.connect(value=>first.push(value)),b=delivery.connect(value=>second.push(value));
  const presence=(clientID,channelID=null)=>delivery.presence({clientID,generation:'one',focused:true,direct:true,channelID});
  presence(a.id);
  const notification={id:'id',generation:'one',target:{channelID:'dm',messageID:'message',direct:true},data:{preview:'Hello'}};
  await delivery.deliver(notification);assert.equal(first.length,1);assert.equal(second.length,0);assert.equal(shown.length,0);
  presence(a.id,'dm');await delivery.deliver({...notification,id:'viewed'});assert.equal(first.length,1);
  a.close();b.close();await delivery.deliver({...notification,id:'closed'});assert.equal(shown.length,1);
  assert.deepEqual(await delivery.activate('closed'),notification.target);
  assert.equal(await delivery.activate('closed'),null);
  page={generation:'two',authenticated:false};delivery.account(page);
  assert.equal(await delivery.activate('id'),null);
});

test('minimized clients receive native notifications even when their route matches the message',async()=>{
  const shown=[];const page={generation:'one',authenticated:true};
  const delivery=createNotificationDelivery({native:{show:value=>shown.push(value)},refresh:async()=>page});
  delivery.account(page);const client=delivery.connect(()=>assert.fail('No in-app delivery'));
  delivery.presence({clientID:client.id,generation:'one',focused:false,direct:true,channelID:'dm'});
  await delivery.deliver({id:'id',generation:'one',target:{direct:true,channelID:'dm'},data:{preview:'Hello'}});
  assert.equal(shown.length,1);
});

test('quick mute validates account ownership and clears only the selected scope after a successful save', async () => {
  let page = {generation:'one',authenticated:true}, fail = false;
  const closed = [], updates = [], saved = [];
  const delivery = createNotificationDelivery({refresh:async()=>page,
    native:{show:entry=>()=>closed.push(entry.id)},
    saveMute:async(entry,scope,duration,current)=>{saved.push({entry,scope,duration});return !fail && await current();}});
  delivery.account(page); delivery.connect(event=>updates.push(event));
  const add = (id, channelID, communityID='community') => delivery.deliver({id,generation:'one',data:{},target:{direct:false,channelID,communityID}});
  await add('a','first'); await add('b','second'); await add('c','first','other');
  assert.equal(await delivery.mute({id:'a',scope:'invalid',duration:900000}),false);
  assert.equal(await delivery.mute({id:'a',scope:'channel',duration:-1}),false);
  assert.equal(saved.length,0);
  fail=true;assert.equal(await delivery.mute({id:'a',scope:'channel',duration:900000}),false);assert.deepEqual(closed,[]);
  fail=false;assert.equal(await delivery.mute({id:'a',scope:'channel',duration:900000}),true);
  assert.deepEqual(closed,['a']);assert.deepEqual(updates.at(-1),{event:'notification-muted',ids:['a'],generation:'one'});
  await add('d','first');assert.equal(await delivery.mute({id:'b',scope:'community',duration:3600000}),true);
  assert.deepEqual(closed,['a','b','d']);assert.ok(await delivery.read('c'));
  page={generation:'two',authenticated:false};
  const count=saved.length;assert.equal(await delivery.mute({id:'c',scope:'community',duration:3600000}),false);assert.equal(saved.length,count);
});
