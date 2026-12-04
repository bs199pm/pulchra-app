import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {testDirectory} from '../acceptance/test-workspace.mjs';
import {channelSelections} from './channel-selection.mjs';

test('desktop channel preferences survive a new process store and reject malformed entries',async t=>{
  const file=path.join(await testDirectory(t,'channel-selection-'),'selection.json');
  const store=channelSelections(file);
  assert.equal(store.read('account/community'),null);
  assert.equal(store.save('account/community','channel-b'),true);
  assert.equal(store.save('other/community','channel-a'),true);
  assert.equal(channelSelections(file).read('account/community'),'channel-b');
  assert.equal(store.save('account/community','x'.repeat(129)),false);
  assert.equal(channelSelections(file).read('account/community'),'channel-b');
  await writeFile(file,'{}');assert.equal(channelSelections(file).read('account/community'),null);
});
