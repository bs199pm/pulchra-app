import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {newRequestId} from '@pulchra/standard-library';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';

test('profile posts load on scroll and stop at the end, including a one-post profile',{timeout:180000},async t=>{
  const fixture=await packagedDesktop(t,'desktop-post-pagination-',{withServer:true});
  const page=await fixture.launch();await fixture.enroll();
  const host=fixture.client;
  await host.account.setLockOnBlur({enabled:false,passphrase:fixture.password,code:null});
  const {identityId}=await host.server.session();
  const contentBase64=(await readFile('acceptance/fixtures/emoji.png')).toString('base64');
  async function publish(index){
    const requestId=newRequestId();
    const {scopeId}=await host.post.prepare({requestId,text:'Pagination post '+index,followersOnly:false,nsfw:false,spoilered:false});
    await host.message.sync(scopeId,{catchUp:true});
    const {fileId}=await host.file.create({requestId:newRequestId(),scopeId,filename:'image.png',mimeType:'image/png',contentBase64});
    for(let step=0;;step++){if((await host.file.upload(fileId)).availableRemotely)break;assert.ok(step<8);}
    await host.post.publish({requestId,attachments:[fileId]});
  }
  await publish(1);
  const requests=[];
  page.on('request',request=>{if(new URL(request.url()).pathname==='/v1/posts/list')requests.push(request.postDataJSON());});
  const open=()=>page.goto(new URL(`/a/u/${identityId}?tab=posts`,page.url()).href);
  await open();await page.locator('.post-tile').first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Load more',exact:true}).count(),0,'No manual post pagination button');
  await page.waitForFunction(()=>!document.querySelector('.posts-continuation')&&!document.querySelector('.post-grid-skeleton'));
  assert.equal(await page.locator('.post-tile').count(),1);
  const endRequests=requests.length;await page.waitForTimeout(500);
  assert.equal(requests.length,endRequests,'Exhausted profile must not repeatedly fetch');
  for(let i=2;i<=9;i++)await publish(i);
  await page.setViewportSize({width:1000,height:600});
  await open();await page.locator('.post-tile').first().waitFor();
  await page.locator('.profile-page').hover();
  for(let i=0;i<25;i++){
    await page.mouse.wheel(0,700);await page.waitForTimeout(300);
    if(await page.locator('.post-tile').count()===9 && await page.locator('.posts-continuation').count()===0)break;
  }
  assert.equal(await page.locator('.post-tile').count(),9,'Scrolling loads every real post');
  assert.equal(await page.locator('.posts-continuation').count(),0,'Stops after the final page');
  assert.ok(requests.some(request=>request.after),'Scrolled gallery requested a continuation');
  assert.equal(await page.getByRole('button',{name:'Load more',exact:true}).count(),0);
});
