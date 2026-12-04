import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {centralServer} from './central-server-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('profile contributions count accepted activity once and protect private totals',async t=>{
  const pins=JSON.parse(await readFile(new URL('../SDK_COMPATIBILITY.json',import.meta.resolve('@pulchra/standard-library/central/node'))));
  const server=await centralServer(t,{path:process.env.PULCHRA_SERVER_BINARY,sha256:pins.serverSha256},{
    observeRequest:(method,url)=>status=>{if(status>=400)t.diagnostic(method+' '+url.split('?')[0].replace(/(?:scope_|pid_|op_)[a-z2-7]+/g,'[id]')+' '+status);}
  });
  const dir=await testDirectory(t,'contributions-');
  async function account(username){
    const config=path.join(dir,username+'.json'),passphrase='Fixture!7'+randomUUID();
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,username),
      media_tools_dir:path.resolve('../pulchra-host-v2/media-tools'),default_server_url:server.origin,allow_loopback_server_http:true}));
    const host=await startCentralHost({binary:process.env.PULCHRA_V2_BINARY,sha256:pins.hostSha256,config});
    onCleanup(t,attempt=>attempt(()=>host.stop()));
    const client=host.client;
    await client.account.create({username,passphrase});
    onCleanup(t,attempt=>attempt(async()=>{await client.account.unlock({passphrase});await client.account.remove();}));
    const {identityId}=await client.server.enroll();
    await client.identity.publish({username,displayName:username,listed:true});
    return {client,identityId};
  }
  const {client:a,identityId}=await account('contribution_author');
  const {client:b,identityId:reader}=await account('contribution_reader');
  const own=()=>a.profile.contributions(identityId),visible=()=>b.profile.contributions(identityId);
  assert.deepEqual(await own(),{visibility:'all',items:[]});
  const {scopeId:root}=await a.community.create({requestId:newRequestId(),name:'Counter test',visibility:'private'});
  const {scopeId:channel}=await a.channel.create({requestId:newRequestId(),parentScopeId:root,
    parentRevision:Number((await a.roles.list(root)).revision),name:'general',private:false});
  const msg={requestId:newRequestId(),scopeId:channel,text:'Private contribution'};
  await a.message.send(msg);await a.message.send(msg);
  await a.message.sync(channel,{catchUp:true});
  const {operationId}= (await a.message.read(channel)).messages.find(row=>row.text===msg.text);
  const reaction={requestId:newRequestId(),scopeId:channel,operationId,reaction:'👍',revision:0,active:true};
  await a.message.react(reaction);await a.message.react(reaction);
  await a.message.react({...reaction,requestId:newRequestId(),revision:1,active:false});
  const {scopeId:room}=await a.channel.create({requestId:newRequestId(),parentScopeId:root,
    parentRevision:Number((await a.roles.list(root)).revision),name:'Anonymous',private:false,anonymous:true});
  await a.message.anonymous({requestId:newRequestId(),scopeId:room,text:'Anonymous contribution'});
  const upload=async scopeId=>{
    const contentBase64=(await readFile('acceptance/fixtures/emoji.png')).toString('base64');
    await a.message.sync(scopeId,{catchUp:true});
    const file=scopeId===root?await a.asset.create({requestId:newRequestId(),scopeId,kind:'emoji',contentBase64}):await a.file.create({requestId:newRequestId(),scopeId,filename:'pixel.png',mimeType:'image/png',
      contentBase64});
    for(let i=0;i<8;i++)if((await a.file.upload(file.fileId)).availableRemotely)return file.fileId;
    throw Error('File upload did not commit');
  };
  const emoji={id:'ce_0123456789abcdef0123456789ab',name:'pixel',aliases:[],imageId:await upload(root),stillId:null};
  const put=(name)=>a.emojis.change({requestId:newRequestId(),scopeId:root,revision:revision++,change:{kind:'put',emoji:{...emoji,name}}});
  let revision=Number((await a.roles.list(root)).revision);
  await put('pixel');await put('renamed');
  assert.deepEqual(await visible(),{visibility:'public',items:[]});
  const requestId=newRequestId();
  const post=await a.post.prepare({requestId,text:'Published post',followersOnly:false,nsfw:false,spoilered:false});
  const publish={requestId,attachments:[await upload(post.scopeId)]};
  await a.post.publish(publish);await a.post.publish(publish);
  const chat=await a.profileChat.create({requestId:newRequestId(),postingPolicy:0});
  await a.message.sync(chat.scopeId,{catchUp:true});
  await a.message.send({requestId:newRequestId(),scopeId:chat.scopeId,text:'Public profile message'});
  await server.restart();
  const publicCounts={messages:1,posts:1,reactions:0,emojisAdded:0};
  assert.deepEqual(await visible(),{visibility:'public',items:[{scopeId:'',counts:publicCounts}]});
  assert.deepEqual(await own(),{visibility:'all',items:[{scopeId:'',counts:publicCounts},
    {scopeId:root,counts:{messages:2,posts:0,reactions:1,emojisAdded:1}}]});
  await a.social.change({requestId:newRequestId(),kind:'block.set',targetIdentity:reader,revision:0,value:true});
  await assert.rejects(visible(),e=>e.status===403);
});
