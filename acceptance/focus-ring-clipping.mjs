import assert from 'node:assert/strict';

export async function verifyFocusRingClipping(page) {
  await page.getByRole('button', {name: 'Community menu', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Create channel group', exact: true}).click();
  await page.locator('#create-channel-group-name').fill('Focus clipping');
  await page.getByRole('button', {name: 'Create channel group', exact: true}).click();
  const group = page.locator('.channel-group-label').filter({hasText: 'Focus clipping'});
  await group.waitFor();
  for (const name of ['Focus upper', 'Focus lower']) {
    await page.getByRole('button', {name: 'Create uncategorized message board', exact: true}).click();
    await page.locator('#create-channel-name').fill(name);
    await page.getByRole('button', {name: 'Create message board', exact: true}).click();
    await page.locator('channel-list .channel-button').filter({hasText: name}).waitFor();
  }
  await page.locator('channel-list .channel-button').filter({hasText: 'Focus lower'}).click();
  await page.locator('channel-list .channel-button[data-active]').filter({hasText: 'Focus lower'}).waitFor();
  const rows = page.locator('channel-list .channel-group-label, channel-list .channel-button');
  const bounds = () => rows.evaluateAll(elements => elements.map(element => {
    const {x, y, width, height} = element.getBoundingClientRect();
    return {x, y, width, height};
  }));
  const originalBounds = await bounds();
  await page.keyboard.press('Tab');
  for (const [name, control] of [
    ['adjacent-channel', page.locator('channel-list .channel-button').filter({hasText: 'Focus upper'})],
    ['channel', page.locator('channel-list .channel-button').first()], ['group', group],
  ]) {
    await control.focus();
    await page.locator('channel-list').evaluate(element => Promise.all(element.getAnimations({subtree: true}).map(animation => animation.finished)));
    await page.screenshot({path: `test-results/focus-clipping-${name}.png`});
    if (name === 'adjacent-channel') {
      assert.ok(await control.evaluate(element => Number(getComputedStyle(element.closest('[hlmSidebarMenuItem]')).zIndex) > 0),
        'The focused channel row must paint above the selected row below it');
    }
    assert.deepEqual(await bounds(), originalBounds, 'Focus must preserve row sizes, positions and spacing');
    const clipping = await control.evaluate(element => {
      const ring = element.getBoundingClientRect();
      const failures = [];
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const rect = ancestor.getBoundingClientRect();
        const margin = style.overflow === 'clip' ? parseFloat(style.overflowClipMargin) || 0 : 0;
        if (['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY) &&
            (ring.top - 3 < rect.top - margin || ring.bottom + 3 > rect.bottom + margin)) failures.push(ancestor.className);
      }
      return failures;
    });
    assert.deepEqual(clipping, [], `${name} ring must fit within its ancestors' paint area`);
    assert.ok(await control.evaluate(element => Number(getComputedStyle(element.closest('.channel-section')).zIndex) > 0),
      'The focused section must paint above adjacent rows');
  }
  const uncategorized = page.locator('.channel-group-label').filter({hasText: 'Uncategorized'});
  await uncategorized.click();
  await page.locator('channel-list .channel-button').first().waitFor({state: 'hidden'});
  await uncategorized.click();
  await page.locator('channel-list .channel-button').first().waitFor({state: 'visible'});
}
