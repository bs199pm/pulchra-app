import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('existing renderer focus workflow needs producer metadata', {timeout:60000}, async t=>{
 const dir=await testDirectory(t,'fe-account-bootstrap-');
 const {host}=JSON.parse(await readFile('../pulchra-host-v2/test-results/desktop-origin/artifacts.json','utf8'));
 const report={status:'FAIL',hostSha256:host.sha256,limits:'Real installed SDK/local host contract reproduction; not rendered UI acceptance.'};
 let session,created=false;
 const password='Frontend-Focus-'+crypto.randomUUID(),pin='246810';
 onCleanup(t,async attempt=>{
  if(created)await attempt(async()=>{await session.client.account.unlock({passphrase:password});await session.client.account.remove();});
  await attempt(()=>session?.stop());
  await attempt(()=>writeFile('test-results/fe-account-bootstrap-gap.json',JSON.stringify({...report,cleanup:'Owned account removed through authenticated SDK; host stopped; disposable storage removed'},null,2)+'\n'));
 });
 const config=path.join(dir,'host.json');
 await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'vault'),local_token_stdin:true}));
 session=await startCentralHost({binary:host.path,sha256:host.sha256,config});
 const client=session.client;
 await client.account.create({username:'frontend_focus',passphrase:password,pin});created=true;
 await client.account.unlock({passphrase:password});
 await client.account.focusLock();
 await client.account.focusPin({code:pin});
 assert.equal((await client.account.info()).username,'frontend_focus');
 await client.account.focusLock();
 // account.lock and account.prepare dispatch to the same custody lock(false).
 // Use the supported SDK operation, never a generic/direct-host escape hatch.
 await client.account.lock();
 await assert.rejects(client.account.focusPin({code:pin}),e=>e.status===403);
 for(const name of ['prepare','focusPolicy','helloAvailability'])assert.equal(client.account[name],undefined);
 report.status='GAP_REPRODUCED';
 report.checks=['Legitimate PIN enrollment/unlock','focusLock followed by correct focusPin succeeds','full lock destroys focus resume and correct PIN rejects403','SDK has no prepare/focusPolicy/helloAvailability binding'];
 report.sourceEvidence='local_api::dispatch maps account.prepare and account.lock to identical lock(false), Locked; metadata not present in LocalAccount response';
});
