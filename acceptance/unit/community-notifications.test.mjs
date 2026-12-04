import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createMessageNotifications} from '../fixtures/legacy-runtime/message-notifications.mjs';
import {SDK_BINDING} from '../fixtures/legacy-runtime/sdk-binding.mjs';

for (const duringStartup of [false,true]) test(`community notifications skip history, retain startup arrivals and honor mute levels (startup arrival: ${duringStartup})`,async t=>{
  const delivered=[], errors=[];
  let head=64, handshakes=0;
  let batch=Array.from({length:64},(_,i)=>({revision:String(i+1),event:{kind:'projection_changed',args:{resources:[{domain:4,change_kind:1,entity_id:'new'}]}}})), calls=0, mutes={}, communityMutes;
  let post={post_id:'post05_new',channel_id:'channel',author_profile_id:'profile05_bob',body:'Hello ||secret||',content_warning:null,
    revision:'1',created_at_ms:String(Date.now()+1000),attachments:[]};
  const connection={communityId:'community',signal:new AbortController().signal,client:{authorId:'alice',message:{
    handshake:async()=>{
      const checkpoint=String(head);handshakes++;
      if(duringStartup&&handshakes===1)batch.push({revision:String(++head),event:{kind:'projection_changed',args:{resources:[{domain:4,change_kind:1,entity_id:'new'}]}}});
      return {message:{kind:'api_info',args:{value:{binding:SDK_BINDING,state_revision:checkpoint}}}};
    },
    cancel:async()=>({message:{kind:'cancel_outcome',args:{value:'cancelled'}}}),
    events:async({message})=>{calls++;const events=batch.filter(event=>BigInt(event.revision)>BigInt(message.args.value.after_revision));batch=[];return {message:{kind:'event_batch',args:{value:{events}}}};},
    query:async({message})=>({message:{kind:'query_result',args:{value:{kind:message.args.value.query.kind,args:{value:{rows:
      message.args.value.query.kind==='channels'?[{channel_id:'channel',name:'General'}]:[post],next_cursor:null}}}}}}),
  },community:{realtimeSnapshot:async()=>[{identity_id:'bob',account_profile_id:'bob',username:'Bob'}]}}};
  const host={request:async(method,request)=>{
    if(method==='community.list')return [{active:true}];
    let body;
    if(request.path==='/users/me/preferences/channel-notifications')body={mutes,...(communityMutes?{communityMutes}:{})};
    else if(request.path==='/users/batch')body={items:[{displayName:'Bob'}]};
    else if(request.path==='/users/bob/block')body={block:{interactionBlocked:false}};
    else throw new Error(request.path);
    return {status:200,body};
  }};
  const service=createMessageNotifications({open:async()=>host,community:async()=>connection,deliver:value=>delivered.push(value),reset:()=>{},onError:(_,error)=>errors.push(error)});
  t.after(()=>service.stop());
  service.account({authenticated:true,generation:'one',events:[]});
  await delay(10);assert.equal(calls,1);assert.equal(delivered.length,duringStartup?1:0,'Only arrivals after the startup checkpoint notify');
  const send=async(id)=>{post={...post,post_id:'post05_'+id};batch=[{revision:String(++head),event:{kind:'projection_changed',args:{resources:[{domain:4,change_kind:1,entity_id:id}]}}}];service.changed(2);await delay(15);};
  await send('new');assert.equal(delivered.length,1);assert.equal(delivered[0].data.preview,'Hello [Spoiler]');
  mutes={channel:0};await send('muted-channel');assert.equal(delivered.length,1);
  mutes={};communityMutes={community:0};await send('muted-community');assert.equal(delivered.length,1);
  communityMutes={};post={...post,content_warning:'silent:mentions:v1:'};await send('silent');assert.equal(delivered.length,1);
  post={...post,content_warning:null,attachments:[{attachment_id:'one'},{attachment_id:'two'}]};
  await send('with-attachments');
  assert.equal(delivered.length,2);
  assert.equal(delivered[1].data.preview,'[2 attachments]\n\nHello [Spoiler]');
  assert.equal(delivered[1].data.markdown,'[2 attachments]\n\nHello [Spoiler]');
  batch=[{revision:String(++head),event:{kind:'resync_required'}}];
  service.changed(2);await delay(15);
  assert.equal(handshakes,2,'An expired subscription obtains a new checkpoint');
  assert.equal(delivered.length,2,'Resync does not replay old notifications');
  await send('after-resync');assert.equal(delivered.length,3);
  assert.deepEqual(errors,[]);
});
