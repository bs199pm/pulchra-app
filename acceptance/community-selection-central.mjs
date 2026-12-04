import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library/browser';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';

test('community selection preserves membership and account-lock authorization', {timeout:120000}, async t=>{
  const binary=process.env.PULCHRA_SWITCH_HOST_BINARY;
  assert.ok(binary,'Set PULCHRA_SWITCH_HOST_BINARY to the independently built host');
  const hostArtifact={path:path.resolve(binary),sha256:createHash('sha256').update(await readFile(binary)).digest('hex')};
  const fixture=await packagedDesktop(t,'community-selection-',{withServer:true,hostArtifact});
  await fixture.launch();await fixture.enroll();
  const host=fixture.client;
  const community=await host.community.create({requestId:newRequestId(),name:'Selection authorization',description:'Disposable acceptance',visibility:'private'});
  assert.equal((await host.community.select({scopeId:community.scopeId})).scopeId,community.scopeId);
  await assert.rejects(host.community.select({scopeId:'scope_'+'a'.repeat(52)}),error=>error.status===403);
  assert.equal((await host.community.selection()).scopeId,community.scopeId);
  await host.account.lock();
  await assert.rejects(host.community.select({scopeId:community.scopeId}),error=>error.status===403);
  await host.account.unlock({passphrase:fixture.password});
  assert.equal((await host.community.select({scopeId:community.scopeId})).scopeId,community.scopeId);
  t.diagnostic('Valid membership accepted; unknown scope and locked account rejected; authorized selection restored after unlock.');
});
