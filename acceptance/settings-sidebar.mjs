import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

export async function verifySettingsSidebar(page) {
  await page.getByRole('heading',{name:'Profile settings',exact:true}).waitFor();
  const navigation=page.getByRole('navigation',{name:'Settings sections',exact:true});
  assert.equal(await navigation.count(),1,'Settings sections must use the shared sidebar');
  assert.equal(await page.getByRole('tablist',{name:'Settings sections',exact:true}).count(),0);
  const names=['Profile','Name style','Profile theme','Privacy','Storage','Content warnings'];
  assert.deepEqual((await navigation.getByRole('link').allTextContents()).map(text=>text.trim()),names);
  assert.equal(await page.locator('.settings-header').count(),0,'The content header should be removed');
  const footer=page.locator('[data-sidebar="footer"]');
  const save=footer.getByRole('button',{name:'Save changes',exact:true});
  await save.waitFor();
  assert.equal(await save.getAttribute('form'),'user-settings-form');
  const saveBox=await save.boundingBox();
  assert.ok(saveBox.y+saveBox.height>page.viewportSize().height-40,'Save stays at the sidebar bottom');
  const displayName=page.getByLabel('Display name',{exact:true});
  const original=await displayName.inputValue();
  await displayName.fill(`${original} draft`);
  for(const name of names.slice(1)) {
    await navigation.getByRole('link',{name,exact:true}).click();
    await page.locator('.settings-scroll').and(page.getByRole('region',{name,exact:true})).waitFor();
    assert.equal(await navigation.getByRole('link',{name,exact:true}).getAttribute('aria-current'),'page');
  }
  await navigation.getByRole('link',{name:'Profile',exact:true}).click();
  assert.equal(await displayName.inputValue(),`${original} draft`);
  await displayName.fill(original);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/settings-sidebar-desktop.png'});
  const viewport=page.viewportSize();
  await page.setViewportSize({width:800,height:844});
  assert.equal(await page.locator('.settings-scroll').evaluate(element=>element.scrollWidth<=element.clientWidth),true);
  await page.setViewportSize({width:390,height:844});
  await navigation.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Toggle settings sidebar',exact:true}).click();
  await navigation.waitFor({state:'visible'});
  await save.waitFor();
  await page.locator('[data-mobile="true"]').evaluate(async element=>{
    await Promise.all(element.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})));
  });
  assert.notEqual(await save.evaluate(element=>getComputedStyle(element).backgroundColor),'rgba(0, 0, 0, 0)',
    'The portaled mobile Save button must retain its theme color');
  const mobileSaveBox=await save.boundingBox();
  assert.ok(mobileSaveBox.y>=0&&mobileSaveBox.y+mobileSaveBox.height<=844,'Mobile Save must fit on screen');
  await page.screenshot({path:'test-results/settings-sidebar-mobile.png'});
  await navigation.getByRole('link',{name:'Privacy',exact:true}).click();
  await navigation.waitFor({state:'hidden'});
  await page.getByRole('switch',{name:'Share presence',exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('tab'),'privacy');
  await page.getByRole('switch',{name:'Share presence',exact:true}).click();
  await page.getByRole('button',{name:'Toggle settings sidebar',exact:true}).click();
  await save.click();
  await page.getByText('Settings saved',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await navigation.waitFor({state:'hidden'});
  await page.reload();
  const presence=page.getByRole('switch',{name:'Share presence',exact:true});
  await presence.waitFor();
  assert.equal(await presence.getAttribute('aria-checked'),'false','Mobile sidebar Save must persist changes');
  await presence.click();
  await page.getByRole('button',{name:'Toggle settings sidebar',exact:true}).click();
  await save.click();
  await page.getByText('Settings saved',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await navigation.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.setViewportSize(viewport);
  await navigation.waitFor({state:'visible'});
}
