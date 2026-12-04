import assert from 'node:assert/strict';

// Runs after the emoji management scenario leaves its animated PickerEmoji in the catalog.
export async function verifyCommunityEmojiRename(page) {
  const oldName='PickerEmoji', newName='Renamed_Emoji';
  const manage=async()=>{
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.getByRole('link',{name:'Emojis & soundbites',exact:true}).click();
    await page.getByRole('heading',{name:'Community emojis',exact:true}).waitFor();
  };
  const message=page.locator('user-message').filter({hasText:'Rename history proof'});
  const oldImage=message.locator(`img[alt=":${oldName}:"]`);
  const digest=async image=>{
    const deadline=Date.now()+5000;
    while(!await image.evaluate(element=>element.complete && element.naturalWidth>0 && !!element.getAttribute('src'))) {
      if(Date.now()>deadline) throw new Error('Emoji image did not become ready within 5 seconds');
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    return image.evaluate(async element=>{
      const bytes=await (await fetch(element.src)).arrayBuffer();
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    });
  };
  console.log('Rename acceptance: send historical shortcode and add reaction');
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill(`Rename history proof :${oldName}:`);
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  await oldImage.waitFor();
  const originalImage=await digest(oldImage);
  await message.hover();
  await message.getByRole('button',{name:'Add reaction',exact:true}).click();
  const picker=page.locator('emoji-panel');
  await picker.getByRole('searchbox',{name:'Search emoji',exact:true}).fill(oldName);
  await picker.getByRole('button',{name:oldName,exact:true}).click();
  await message.getByRole('button',{name:`${oldName}: 1 reactions`,exact:true}).waitFor();
  await manage();
  const table=page.getByRole('table',{name:'Community emojis',exact:true});
  await table.getByRole('button',{name:`Rename ${oldName}`,exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Rename emoji',exact:true});
  const name=dialog.getByLabel('Emoji name',{exact:true});
  const save=dialog.getByRole('button',{name:'Save changes',exact:true});
  assert.equal(await name.inputValue(),oldName);
  assert.equal(await save.isDisabled(),true);
  await name.fill('bad name'); assert.equal(await save.isDisabled(),true);
  await name.fill('CancelledRename');
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await table.getByRole('row').filter({hasText:`:${oldName}:`}).waitFor();
  assert.equal(await table.getByRole('row').filter({hasText:':CancelledRename:'}).count(),0);
  await table.getByRole('button',{name:`Rename ${oldName}`,exact:true}).click();
  assert.equal(await name.inputValue(),oldName);
  await name.fill(newName);
  await page.waitForFunction(()=>!document.querySelector('hlm-dialog-content button[type=submit]')?.disabled);
  await page.screenshot({path:'test-results/community-emoji-rename-desktop.png'});
  const viewport=page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>{
    const content=document.querySelector('hlm-dialog-content'); if(!content)return false;
    const bounds=content.getBoundingClientRect();
    return bounds.left>=8 && bounds.right<=innerWidth-8 && bounds.top>=0 && bounds.bottom<=innerHeight && content.scrollWidth<=content.clientWidth+1;
  },null,{timeout:3000});
  await page.screenshot({path:'test-results/community-emoji-rename-mobile.png'});
  await page.setViewportSize(viewport);
  console.log('Rename acceptance: save and reload catalog');
  await save.click(); await dialog.waitFor({state:'detached'});
  await page.getByText('Emoji renamed.',{exact:true}).waitFor();
  await table.getByRole('row').filter({hasText:`:${newName}:`}).waitFor();
  assert.equal(await table.getByRole('row').filter({hasText:`:${oldName}:`}).count(),0);
  await page.reload();
  await table.getByRole('row').filter({hasText:`:${newName}:`}).waitFor();
  await page.getByRole('link',{name:'Back to channels',exact:true}).click();
  await oldImage.waitFor({state:'detached'});
  assert.ok((await message.innerText()).includes(`:${oldName}:`),'Retired shortcode remains plain text');
  const reaction=message.getByRole('button',{name:`${newName}: 1 reactions`,exact:true});
  await reaction.waitFor(); assert.equal(await digest(reaction.locator('img')),originalImage,'Existing reaction retains the image and updated name');
  console.log('Rename acceptance: verify picker search after reload');
  await page.getByRole('button',{name:'Insert emoji',exact:true}).click();
  await picker.getByRole('searchbox',{name:'Search emoji',exact:true}).fill(newName);
  await picker.getByRole('button',{name:newName,exact:true}).first().waitFor();
  await picker.getByRole('searchbox',{name:'Search emoji',exact:true}).fill(oldName);
  await picker.getByText('No emoji found',{exact:false}).waitFor();
  await page.keyboard.press('Escape');
  console.log('Rename acceptance: reload message board and verify image again');
  await page.reload();
  await oldImage.waitFor({state:'detached'}); await reaction.waitFor();
  assert.equal(await digest(reaction.locator('img')),originalImage);
  await page.screenshot({path:'test-results/community-emoji-rename-history.png'});
  console.log('Rename acceptance: retired shortcode is plain text; stable reaction and current picker name persist after reload');
}
