import assert from 'node:assert/strict';

export async function verifyHeaderTooltips(page) {
  const cases=[
    {name:'Open communities',sheet:'.community-sheet',tooltip:'Your communities'},
    {name:'Open account menu',sheet:'.account-sheet',tooltip:'Your account'},
  ];
  for(const {name,sheet,tooltip} of cases) {
    const trigger=page.getByRole('button',{name,exact:true});
    const tip=page.getByRole('tooltip').filter({hasText:tooltip});
    for(const close of ['backdrop','escape']) {
      await trigger.click();await page.locator(sheet).waitFor();
      await page.mouse.move(640,650);
      if(close==='backdrop') await page.locator('.cdk-overlay-backdrop').click({position:{x:640,y:650}});
      else await page.keyboard.press('Escape');
      await page.locator(sheet).waitFor({state:'detached'});
      await page.waitForFunction(label=>document.activeElement?.getAttribute('aria-label')===label,name);
      // Observe beyond the real tooltip delay and closing animation; an
      // immediate absence check would miss the restored-focus regression.
      await page.waitForTimeout(500);
      assert.equal(await tip.count(),0,`${name}: ${close} closure must not reopen its tooltip`);
    }
    await trigger.hover();await tip.waitFor({state:'visible'});
    await page.mouse.move(640,650);await tip.waitFor({state:'detached'});
    // Returning through Tab must still expose the supplementary label.
    await trigger.focus();
    await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
    await tip.waitFor({state:'visible'});
    await page.keyboard.press('Enter');await page.locator(sheet).waitFor();
    await page.keyboard.press('Escape');await page.locator(sheet).waitFor({state:'detached'});
    await page.waitForFunction(label=>document.activeElement?.getAttribute('aria-label')===label,name);
    await page.waitForTimeout(500);
    assert.equal(await tip.count(),0,`${name}: keyboard closure must restore focus without reopening the tooltip`);
  }
}
