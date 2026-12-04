import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomBytes, randomUUID, createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('sender preview is persisted with the channel message', {timeout:120000}, async t => {
  const root = await testDirectory(t, 'link-preview-storage-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, peer;
  onCleanup(t, async attempt => {
    await attempt(() => peer?.stop());
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
    await attempt(() => cleanupCredentials(credentialService+'-peer'));
  });
  host = await startAccountHost({consent:true},{dataRoot:path.join(root,'sender'),credentialService,
    listenerPort:58966,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
  await host.request('account.enroll',{username:'PreviewSender',passphrase:`Preview!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Preview acceptance'});
  const {client} = await host.connectCommunity();
  const query = async query => (await client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  const channel = (await query({kind:'channels',args:{page:{cursor:null,limit:100}}})).rows.find(row=>!row.internal).channel_id;
  const bytes=await readFile('acceptance/fixtures/emoji.png');
  const upload=await host.request('media.begin',{display_name:'preview.png',media_type:'image/png',byte_length:bytes.length});
  const selected=await host.request('media.chunk',{upload_id:upload.upload_id,offset:0,content_base64:bytes.toString('base64'),complete:true});
  const attachment=`attachment05_${randomBytes(32).toString('hex')}`;
  await client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'register_media',args:{
    operation_id:`op05_${randomBytes(32).toString('hex')}`,attachment_id:attachment,channel_id:channel,source_handle:selected.source_handle,
    display_name:selected.display_name,media_type:selected.media_type,declared_byte_length:selected.declared_size
  }}}}}});
  const preview = {url:'https://example.org/article',title:'Sender snapshot',description:'Stored, not fetched by readers.',image_attachment_index:0};
  const post = `post05_${randomBytes(32).toString('hex')}`;
  const result = await client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{
    operation_id:`op05_${randomBytes(32).toString('hex')}`,post_id:post,channel_id:channel,reply_to_post_id:null,
    body:preview.url,content_warning:null,attachments:[attachment],mention_profile_ids:[],link_preview:preview,
  }}}}}});
  assert.equal(result.message.kind,'command_outcome',JSON.stringify(result));
  const posts = await query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}});
  const stored=posts.rows.find(row=>row.post_id===post);
  assert.deepEqual(stored?.link_preview,preview);
  const presentation=await query({kind:'media_presentation',args:{channel_id:channel,attachment_id:stored.attachments[stored.link_preview.image_attachment_index]}});
  const media=await host.request('media.read',{presentation_handle:presentation.presentation_handle,offset:0,limit:65536});
  assert.deepEqual(Buffer.from(media.content_base64,'base64'),bytes);
  await client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'edit_post',args:{
    operation_id:`op05_${randomBytes(32).toString('hex')}`,post_id:post,expected_revision:stored.revision,body:'Edited text',content_warning:null,attachments:[]
  }}}}}});
  assert.equal((await query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}})).rows.find(row=>row.post_id===post).link_preview,undefined);
  const social=async(method,path,body=null,controller=host)=>{
    const response=await controller.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query:{},body});
    assert.equal(response.status,200,JSON.stringify(response));return response.body;
  };
  const dm=(await social('POST','/channels',{kind:'dm',dmType:'group',name:'Preview DM',restricted:true})).channel;
  peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'recipient'),credentialService:credentialService+'-peer',listenerPort:58967,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
  await peer.request('account.enroll',{username:'PreviewReader',passphrase:`Reader!7${randomBytes(24).toString('hex')}`,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  const {link}=await social('GET','/users/me/link',null,peer);
  const {profile}=await social('POST','/users/connect',{link});
  await social('POST',`/channels/${dm.channelID}/members`,{userID:profile.userID});
  // Invitations are delivered asynchronously over the real peer connection.
  let invited=false;
  for (let attempt=0;attempt<40;attempt++) {
    const response=await peer.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'GET',path:`/channels/${dm.channelID}`,query:{},body:null});
    if (response.status===200) {invited=true;break;}
    assert.equal(response.status,404,JSON.stringify(response));await delay(250,undefined,{signal:t.signal});
  }
  assert.ok(invited,'Recipient received the DM invitation');
  await social('PATCH',`/channels/${dm.channelID}/membership`,{accepted:true},peer);
  const reserved=await social('POST','/media',{mimeType:'image/png',fileSizeBytes:bytes.length,checksumSHA256:createHash('sha256').update(bytes).digest('hex')});
  await social('PUT',`/media/${reserved.mediaID}/content`,{offset:0,data:bytes.toString('base64'),complete:true});
  const textPreview={...preview,image_attachment_index:0};
  const sent=(await social('POST',`/channels/${dm.channelID}/messages`,{message:preview.url,attachmentIDs:[reserved.mediaID],linkPreview:textPreview})).message;
  assert.deepEqual(sent.linkPreview,textPreview);
  const read=(await social('GET',`/channels/${dm.channelID}/messages/${sent.messageID}`)).message;
  assert.deepEqual(read.linkPreview,textPreview);
  const received=(await social('GET',`/channels/${dm.channelID}/messages/${sent.messageID}`,null,peer)).message;
  assert.deepEqual(received.linkPreview,textPreview);
  const recipientImageID=received.attachmentIDs[received.linkPreview.image_attachment_index];
  assert.ok(recipientImageID);
  const recipientMedia=await social('GET',`/media/${recipientImageID}`,null,peer);
  assert.equal(recipientMedia.mediaID ?? recipientMedia.asset?.mediaID,recipientImageID);
  const forwarded=(await social('POST',`/channels/${dm.channelID}/messages/${sent.messageID}/forward`,{destinationChannelID:dm.channelID})).message;
  assert.deepEqual(forwarded.forwardedMessage.linkPreview,textPreview);
  t.diagnostic('Channel thumbnail bytes, recipient DM snapshot and forwarding verified.');
  const edited=(await social('PATCH',`/channels/${dm.channelID}/messages/${sent.messageID}`,{message:'Changed link'})).message;
  assert.equal(edited.linkPreview,null);

});
