import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('native host persists multiline messages unchanged', {timeout:120000}, async t => {
  const dataRoot = await testDirectory(t, 'multiline-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host;
  onCleanup(t, async attempt => {
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:()=>{}});
  await host.request('account.enroll',{username:'MultilineTester',passphrase:`Test!7${randomBytes(24).toString('hex')}`,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Multiline test'});
  const {client} = await host.connectCommunity();
  const query = async query => (await client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  const channel = (await query({kind:'channels',args:{page:{cursor:null,limit:100}}})).rows.find(row=>!row.internal).channel_id;
  for (const [name, body] of [['single line','single line'], ['plain multiline','first\nsecond'], ['windows indentation','first\r\n\tsecond'], ['list','- first\n- second'], ['code','```js\nconst x = 1;\nconsole.log(x);\n```']]) {
    await t.test(name, async () => {
      const post = 'post05_'+randomBytes(32).toString('hex');
      const result = await client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{operation_id:'op05_'+randomBytes(32).toString('hex'),post_id:post,channel_id:channel,reply_to_post_id:null,body,content_warning:null,attachments:[],mention_profile_ids:[]}}}}}});
      assert.equal(result.message.kind,'command_outcome',JSON.stringify(result));
      const posts=await query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}});
      const stored = posts.rows.find(row=>row.post_id===post);
      assert.equal(stored?.body,body);
      const edited = body + '\nEdited\n\tline';
      const edit = await client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'edit_post',args:{operation_id:'op05_'+randomBytes(32).toString('hex'),post_id:post,expected_revision:stored.revision,body:edited,content_warning:null,attachments:[]}}}}}});
      assert.equal(edit.message.kind,'command_outcome',JSON.stringify(edit));
      const updated = await query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}});
      assert.equal(updated.rows.find(row=>row.post_id===post)?.body,edited);
    });
  }
});
