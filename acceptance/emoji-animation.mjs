import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {startAccountHost, newOperationId} from '@pulchra/standard-library';
import {dispatch} from './fixtures/legacy-http/sdk-dispatch.mjs';

test('uploaded animated emoji retains its frames through the desktop bridge and restart', {timeout: 120000}, async t => {
  const root=await testDirectory(t, 'emoji-animation-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const tools=path.resolve('node_modules/@pulchra/standard-library/bin/media-tools');
  const binary=path.resolve(process.env.PULCHRA_TEST_HOST ?? 'node_modules/@pulchra/standard-library/bin/pulchra-host.exe');
  const options={dataRoot:path.join(root,'account'),credentialService,listenerPort:58860,signal:t.signal};
  let host;
  const run=(name,args)=>execFileSync(path.join(tools,`${name}.exe`),args,{windowsHide:true});
  const frames=file=>Number(JSON.parse(run('ffprobe',['-v','error','-count_frames','-show_entries','stream=nb_read_frames','-of','json',file])).streams[0].nb_read_frames);
  onCleanup(t, async attempt => {
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });

  let source=process.env.PULCHRA_TEST_EMOJI;
  if(!source) {
    source=path.join(root,'animated.gif');
    run('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=64x64:rate=5','-frames:v','5',source]);
  }
  const sourceFrames=frames(source);
  assert(sourceFrames>1,'Fixture must be animated');
  host=await startAccountHost({consent:true},{...options,binary:process.env.PULCHRA_PREVIOUS_HOST ?? binary});
  const auth={username:'EmojiAnimation',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,mfa_code:null};
  await host.request('account.enroll',{username:auth.username,passphrase:auth.passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Emoji animation acceptance'});
  let session=await host.connectCommunity();
  const added=await dispatch(session,'asset.communityEmojis',{operation_id:newOperationId(),name:'animated_test',crop:{x:0.5,y:0.5,zoom:1},content_base64:(await readFile(source)).toString('base64')});
  const id=added.id;
  await host.request('account.lock');await host.stop();
  host=await startAccountHost({consent:true},{...options,binary});
  await host.request('account.authenticate',auth);
  const binding=await host.request('core.binding');await host.request('core.handshake',binding);
  await host.request('core.command',{correlation_id:'correlation_emoji-test',idempotency_key:'idempotency_emoji-test',command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  session=await host.connectCommunity();
  const parts=[];let offset=0,total;
  do {
    const value=await dispatch(session,'asset.get',{kind:'emoji_image',emoji_id:id,offset});
    assert.equal(value.media_type,'image/png');
    assert.equal(value.offset,offset);
    if (offset === 0) {
      assert.match(value.still_data_url,/^data:image\/webp;base64,/);
      const stillFile=path.join(root,'returned-still.webp');
      await writeFile(stillFile,Buffer.from(value.still_data_url.split(',')[1],'base64'));
      const still=JSON.parse(run('ffprobe',['-v','error','-count_frames','-show_entries','stream=width,height,nb_read_frames,codec_name','-of','json',stillFile])).streams[0];
      assert.deepEqual([still.width,still.height,Number(still.nb_read_frames),still.codec_name],[40,40,1,'webp']);
    }
    const part=Buffer.from(value.chunk,'base64');assert(part.length>0 && part.length<=240*1024);
    total??=value.total;assert.equal(value.total,total);
    parts.push(part);offset+=part.length;
  } while(offset<total);
  assert.equal(offset,total);
  const output=path.join(root,'returned-image.png');await writeFile(output,Buffer.concat(parts));
  const returnedFrames=frames(output);
  t.diagnostic(`${path.basename(source)}: ${sourceFrames} input frames, ${returnedFrames} displayed frames after restart (${parts.length} chunks, ${total} bytes)`);
  assert.equal(returnedFrames,sourceFrames,'Desktop must receive every animation frame');
  if(process.env.PULCHRA_EMOJI_OUTPUT) await writeFile(process.env.PULCHRA_EMOJI_OUTPUT,Buffer.concat(parts));
  await assert.rejects(dispatch(session,'asset.get',{kind:'emoji_image',emoji_id:id,offset:total}));
  await dispatch(session,'asset.communityEmojis',{kind:'remove',emoji_id:id,operation_id:newOperationId()});
  await assert.rejects(dispatch(session,'asset.get',{kind:'emoji_image',emoji_id:id,offset:0}));

});
