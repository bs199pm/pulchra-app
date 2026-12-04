import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {newRequestId,centralInviteUri} from '@pulchra/standard-library';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import {onCleanup} from './test-workspace.mjs';
import {startBotHost,connectBotAccount} from '../../morsbot/desktop/central-account.mjs';
import {requestBotAdmission,checkBotAdmission} from '../../morsbot/desktop/central-invitation.mjs';
import {removeFixtureAccount} from '../../morsbot/test/central-fixture-cleanup.mjs';

test('an admitted bot has one managed role badge in the member directory and details',{timeout:180000},async t=>{
  const fixture=await packagedDesktop(t,'desktop-managed-role-',{withServer:true});
  const page=await fixture.launch();
  await fixture.enroll();
  await fixture.client.account.setLockOnBlur({enabled:false,passphrase:fixture.password,code:null});
  const scope=await fixture.community(),owner=fixture.client;
  const config=JSON.parse(await readFile(path.join(fixture.directory,'account/host.json'),'utf8'));
  const botConfig=path.join(fixture.directory,'bot.json');
  await writeFile(botConfig,JSON.stringify({...config,bind:'127.0.0.1:0',data_dir:path.join(fixture.directory,'bot-vault')}));
  const bot=await startBotHost({binary:path.join(path.dirname(fixture.executablePath),'resources/host/pulchra-host-v2.exe'),config:botConfig});
  onCleanup(t,attempt=>attempt(()=>bot.stop()));
  const credentials={username:'managed_role_bot',passphrase:'Bot!9'+randomBytes(24).toString('hex')};
  await connectBotAccount(bot.client,credentials);
  onCleanup(t,attempt=>attempt(()=>removeFixtureAccount(bot.client,credentials)));
  await bot.client.identity.publish({username:credentials.username,displayName:'Morsbot',listed:true});
  const change=async change=>{
    await owner.message.sync(scope);
    return owner.invite.change({scopeId:scope,requestId:newRequestId(),revision:Number((await owner.community.ownership(scope)).revision),change});
  };
  await change({kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false});
  const {invite}=await change({kind:'create',duration:1800,maxUses:1,automatic:true});
  const request=await requestBotAdmission(bot.client,centralInviteUri(invite),newRequestId());
  const review=(await owner.invite.pending({scopeId:scope,after:0})).requests[0];
  await change({kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true,botPermissions:review.botPermissions});
  for(let i=0;;i++){
    if(await checkBotAdmission(bot.client,request,review.identityId,t.signal)==='active')break;
    assert.ok(i<60);await new Promise(resolve=>setTimeout(resolve,250));
  }
  await owner.message.sync(scope);
  const before=await owner.roles.list(scope);
  const assigned=Object.entries(before.roles).filter(([,role])=>role.members.includes(review.identityId));
  assert.deepEqual(assigned.map(([id])=>id),['bot:'+review.identityId],'Admission grants only the managed role');
  await page.evaluate(route=>{history.pushState(null,'',route);window.dispatchEvent(new PopStateEvent('popstate'));},'/a/c/'+scope+'/community-management/members');
  const row=page.locator('tbody tr').filter({hasText:credentials.username});
  await row.locator('[title="Managed bot role"]').waitFor();
  assert.equal(await row.locator('.role-chip').count(),1,'Directory shows the managed role only once');
  assert.equal((await row.locator('.role-chips').innerText()).trim(),'Morsbot');
  await row.getByRole('button',{name:/View/}).click();
  const details=page.locator('.member-facts .role-chips');
  await details.waitFor();
  assert.equal(await details.locator('.role-chip').count(),1,'Details show the managed role only once');
  assert.equal((await details.innerText()).trim(),'Morsbot');
  assert.deepEqual((await owner.roles.list(scope)).roles,before.roles,'Displaying roles does not change permissions or assignments');
  await page.screenshot({path:'test-results/managed-bot-role.png'});
});
