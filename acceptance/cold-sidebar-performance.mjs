import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {extractAll} from '@electron/asar';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {largeNotificationAvatar} from './notification-avatar-fixture.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';

// 101 rows exceed the production page size of 100 in every channel.
const CHANNELS=100, POSTS=Number(process.env.PULCHRA_DIAGNOSTIC_POSTS??101), CATEGORIES=10;
const id=prefix=>`${prefix}_${randomBytes(32).toString('hex')}`;
test('cold 100-channel community: animated icons, categories, paged history and read states', {timeout:3600000}, async t=>{
  const dataRoot=await testDirectory(t,'cold-sidebar-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const auth={username:'ColdSidebar',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,mfa_code:null};
  let host,bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>bridge?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>host?.stop());
    await attempt(()=>cleanupCredentials(credentialService));
  });
  const open=()=>startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58925,signal:t.signal});
  host=await open();
  await host.request('account.enroll',{username:auth.username,passphrase:auth.passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'100 channel performance',description:'',visibility:'private'});
  let session=await host.connectCommunity();
  const call=async(method,value)=>{
    const reply=await session.client.message[method]({contract:'app-api/0.5',message:{kind:`${method}_request`,args:{value}}});
    return reply.message.args.value;
  };
  const query=query=>call('query',{query});
  const command=async command=>{const result=await call('command',{command});assert.equal(result.kind,'committed');return result;};
  const page={cursor:null,limit:100};
  const groups=[];
  for(let n=0;n<CATEGORIES;n++){
    const group=id('channel_group05');groups.push(group);
    await command({kind:'create_channel_group',args:{operation_id:id('op05'),channel_group_id:group,name:`Category ${n}`,description:''}});
  }
  const initial=await query({kind:'channels',args:{page}});
  assert.equal(initial.args.value.rows.length,1);
  const channelIDs=[initial.args.value.rows[0].channel_id];
  for(let n=1;n<CHANNELS;n++){
    const channel=id('channel05');channelIDs.push(channel);
    await command({kind:'create_channel',args:{operation_id:id('op05'),channel_id:channel,channel_group_id:groups[Math.floor(n/10)],
      name:`Sidebar ${String(n).padStart(3,'0')}`,description:'',nsfw:false,minimum_role:'member'}});
  }
  const rows=(await query({kind:'channels',args:{page}})).args.value.rows;
  let totalIconBytes=0;
  for(let n=0;n<CHANNELS;n++){
    const channel=channelIDs[n],row=rows.find(row=>row.channel_id===channel);
    const bytes=await largeNotificationAvatar({size:64,frames:8,seed:123456789+n});totalIconBytes+=bytes.length;
    const asset=await session.client.asset.channelIconImages({operation_id:randomBytes(32).toString('hex'),channel_id:channel.replace('channel05_',''),content_base64:bytes.toString('base64')});
    assert.ok(asset.still,'Animated upload must retain a distinct still asset');
    const saved=await session.client.channel.settings({kind:'save',operation_id:id('op05'),channel_id:channel,expected_revision:row.revision,
      name:`Sidebar ${String(n).padStart(3,'0')}`,description:'',nsfw:false,minimum_role:'member',icon:`attachment05_${asset.attachment_id}`,
      icon_still:`attachment05_${asset.still.attachment_id}`,calling_enabled:true,nsfw_message:'',mention_color:null});
    assert.equal(saved.kind,'saved');
    if((n+1)%10===0)console.log(`Fixture: ${n+1}/${CHANNELS} unique animated icons imported`);
  }
  let next=0,completed=0;
  const seedStart=performance.now();
  await Promise.all(Array.from({length:4},async()=>{
    while(next<CHANNELS){
      const n=next++,channel=channelIDs[n];
      for(let post=0;post<POSTS;post++)await command({kind:'create_post',args:{operation_id:id('op05'),post_id:id('post05'),channel_id:channel,
        reply_to_post_id:null,body:`Stored message ${n}/${post}`,content_warning:null,attachments:[],mention_profile_ids:[]}});
      completed++;
      console.log(`Fixture: ${completed}/${CHANNELS} channels populated (${Math.round((performance.now()-seedStart)/1000)}s)`);
    }
  }));
  // Cursor revisions are community-wide; verify pages after all writers finish.
  for(const channel of POSTS>100?channelIDs:[]){
      const first=await query({kind:'posts',args:{channel_id:channel,page}});
      assert.equal(first.args.value.rows.length,100);assert.ok(first.args.value.next_cursor);
      const second=await query({kind:'posts',args:{channel_id:channel,page:{cursor:first.args.value.next_cursor,limit:100}}});
      assert.equal(second.args.value.rows.length,1);
  }
  await assert.rejects(()=>session.client.channel.sidebar({channel_ids:[channelIDs[0],channelIDs[0]]}));
  await assert.rejects(()=>session.client.channel.sidebar({channel_ids:[...channelIDs,id('channel05')]}));
  await host.request('network.start');
  await host.stop();host=null;
  const variants=[];
  if(process.env.PULCHRA_BASELINE_ASAR){
    const baseline=await testDirectory(t,'cold-sidebar-baseline-');
    extractAll(path.resolve(process.env.PULCHRA_BASELINE_ASAR),baseline);
    variants.push({name:'baseline',root:path.join(baseline,'ui')});
  }
  variants.push({name:'current',root:path.resolve(process.env.PULCHRA_PERFORMANCE_UI??'.package-work/ui/browser')});
  const reports=[];
  for(const variant of variants){
    host=await open();await host.request('account.authenticate',auth);
    const native=[];
    const request=host.request;host.request=async(method,...args)=>{const start=performance.now();try{return await request(method,...args);}finally{native.push({operation:method,start,duration:performance.now()-start});}};
    const connect=host.connectCommunity;host.connectCommunity=async(...args)=>{
      const session=await connect(...args);
      for(const [domain,api] of Object.entries(session.client))if(api&&typeof api==='object'){
        for(const [method,call] of Object.entries(api))if(typeof call==='function')api[method]=async(...args)=>{
          const start=performance.now();try{return await call(...args);}finally{native.push({operation:`${domain}.${method}:${args[0]?.message?.args?.value?.query?.kind??''}`,start,duration:performance.now()-start});}
        };
      }
      return session;
    };
    const origin='http://127.0.0.1:4318';
    bridge=createBridge({origin,frontendRoot:variant.root,launch:async()=>host,signal:t.signal});
    await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(4318,'127.0.0.1',resolve);});
    browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    const browserPage=await browser.newPage({viewport:{width:1400,height:1000}});
    const requests=[],eventPages=[];
    browserPage.on('requestfinished',async request=>{
      const response=await request.response();if(!response||!response.url().includes('/api/'))return;
      let body;try{body=request.postDataJSON();}catch{}
      const kind=body?.request?.message?.args?.value?.query?.kind;
      requests.push({start:request.timing().startTime,operation:`${body?.command??new URL(response.url()).pathname}:${kind??''}`,duration:request.timing().responseEnd});
      if(body?.command==='message.events')try{const reply=await response.json();const events=reply.value.message.args.value.events;
        eventPages.push({after:body.request.message.args.value.after_revision,count:events.length,domains:[...new Set(events.flatMap(row=>row.event.args.resources?.map(value=>value.domain)??[]))]});}catch{}
    });
    await browserPage.addInitScript(count=>{
      window.__sidebarTiming=null;window.__sidebarMetrics={longTasks:[],frames:[],milestones:[]};let first,lastFrame=performance.now(),lastState;
      new PerformanceObserver(list=>{for(const entry of list.getEntries())window.__sidebarMetrics.longTasks.push({start:entry.startTime,duration:entry.duration});}).observe({type:'longtask',buffered:true});
      function check(){
        const now=performance.now();if(now-lastFrame>50)window.__sidebarMetrics.frames.push({start:lastFrame,duration:now-lastFrame});lastFrame=now;
        const rows=[...document.querySelectorAll('.channel-button')].filter(row=>row.textContent.includes('Sidebar '));
        if(rows.length===count){
          first??=performance.now();
          const icons=rows.map(row=>row.querySelector('.channel-icon-still img'));
          const read=rows.filter(row=>row.querySelector('.channel-title-read')).length;
          const complete=icons.filter(img=>img?.complete&&img.naturalWidth>0).length;
          const state=`${read}/${complete}`;if(state!==lastState){window.__sidebarMetrics.milestones.push({time:now,read,complete});lastState=state;}
          if(read===count&&icons.every(img=>img?.complete&&img.naturalWidth>0)){
            window.__sidebarTiming={navigationToSettled:performance.now(),sidebarToSettled:performance.now()-first,icons:icons.length,read};return;
          }
        }
        requestAnimationFrame(check);
      }
      requestAnimationFrame(check);
    },CHANNELS);
    await browserPage.goto(origin);
    let failure;
    try{await browserPage.waitForFunction(()=>window.__sidebarTiming!==null,{},{timeout:120000,polling:'raf'});}catch(error){failure=error.message;}
    const timing=await browserPage.evaluate(()=>window.__sidebarTiming);
    await new Promise(resolve=>setTimeout(resolve,2000));
    if(timing){
      const origin=await browserPage.evaluate(()=>performance.timeOrigin);
      const channelRead=requests.find(row=>row.operation==='message.query:channels');
      assert.ok(channelRead,'Initial channel read must be included in the measurement');
      timing.contentLoadMs=origin+timing.navigationToSettled-channelRead.start;
    }
    const summary=Object.fromEntries(Object.entries(Object.groupBy(requests,row=>row.operation)).map(([operation,rows])=>
      [operation,{count:rows.length,maxMs:Math.round(Math.max(...rows.map(row=>row.duration)))}]));
    const browserMetrics=await browserPage.evaluate(()=>window.__sidebarMetrics);
    reports.push({variant:variant.name,timing,failure,summary,eventPages,native,browserMetrics});
    console.log(JSON.stringify({variant:variant.name,timing,failure,unreadReads:summary['message.query:unread_state'],eventPages}));
    if(variant.name==='current'){
      const securitySession=await host.connectCommunity();
      const sidebar=await securitySession.client.channel.sidebar({channel_ids:[channelIDs[0]]});
      const handle=sidebar.rows[0].icon_presentation.presentation_handle;
      await host.request('media.read',{presentation_handle:handle,offset:0,limit:65536});
      await host.request('account.lock');
      await assert.rejects(host.request('media.read',{presentation_handle:handle,offset:0,limit:65536}));
      await assert.rejects(()=>securitySession.client.channel.sidebar({channel_ids:[channelIDs[0]]}));
      reports.at(-1).lockRevokesSidebarAndIcon=true;
    }
    await mkdir('test-results',{recursive:true});
    await writeFile('test-results/cold-sidebar-performance.json',JSON.stringify({channels:CHANNELS,categories:CATEGORIES,postsPerChannel:POSTS,totalIconBytes,reports},null,2));
    await browser.close();browser=null;
    await bridge.stop();bridge.server.closeAllConnections();await new Promise(resolve=>bridge.server.close(resolve));bridge=null;
    await host.stop();host=null;
  }
  const current=reports.find(row=>row.variant==='current');
  assert.ok(current.timing,'All 100 icons and read states must settle');
  assert.ok(current.timing.contentLoadMs<1000,`Cold content load took ${current.timing.contentLoadMs} ms (including work before sidebar paint)`);
  assert.ok((current.summary['message.query:unread_state']?.count??0)<=CHANNELS+5,'Historical events repeatedly reload the sidebar');
});
