import assert from 'node:assert/strict';

export async function verifyMessageMenuFocus(page) {
  await page.getByRole('textbox', {name: 'New message text', exact: true}).fill('Menu focus acceptance');
  await page.getByRole('button', {name: 'Send message', exact: true}).click();
  const message = page.locator('user-message').filter({hasText: 'Menu focus acceptance'});
  await message.waitFor();
  const avatar = message.getByRole('link', {name: 'View user profile', exact: true}).first();
  await avatar.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.getByRole('region', {name: 'Channel messages', exact: true}).evaluate(element => element === document.activeElement), false,
    'Tab navigation must skip the message viewport itself');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tabpanel'), false,
    'Tab navigation must also skip the outer message tab panel');
  const visited = [];
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => ({role: document.activeElement?.getAttribute('role'),
      label: document.activeElement?.getAttribute('aria-label')}));
    visited.push(focused);
    assert.notEqual(focused.role, 'tabpanel', 'Forward navigation must skip the outer message panel');
    assert.notEqual(focused.label, 'Channel messages', 'Forward navigation must skip the message viewport');
    if (await avatar.evaluate(element => element === document.activeElement)) break;
  }
  assert.equal(await avatar.evaluate(element => element === document.activeElement), true,
    `Keyboard navigation must reach the message avatar after the channel-view controls: ${JSON.stringify(visited)}`);
  await message.hover();
  const trigger = message.getByRole('button', {name: 'More message actions', exact: true});
  const focusStyle = async control => {
    await control.focus();
    await control.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    return control.evaluate(element => {
      const style = getComputedStyle(element);
      return {border: style.borderTopWidth, color: style.borderTopColor, shadow: style.boxShadow, outline: style.outlineStyle};
    });
  };
  await page.keyboard.press('Tab');
  const standard = await focusStyle(trigger);
  await trigger.press('Enter');
  await page.locator('.message-more-menu').evaluate(element => Promise.all(element.getAnimations({subtree: true}).map(animation => animation.finished)));
  const copy = page.getByRole('menuitem', {name: 'Copy Text', exact: true});
  const bounds = await copy.boundingBox();
  assert.deepEqual(await focusStyle(copy), standard, 'Copy Text must use the standard Spartan border and outer ring');
  assert.deepEqual(await copy.boundingBox(), bounds, 'Focus must not change the menu row dimensions');
  await page.screenshot({path: 'test-results/message-menu-focus-copy.png'});
  const destructive = await focusStyle(page.getByRole('menuitem', {name: 'Delete message', exact: true}));
  const colors = await page.evaluate(() => {
    const dark = document.documentElement.classList.contains('dark');
    const probe = document.createElement('span');
    document.body.append(probe);
    const color = percent => {
      probe.style.color = `color-mix(in oklab, var(--destructive) ${percent}%, transparent)`;
      return getComputedStyle(probe).color;
    };
    const result = {border: color(40), ring: color(dark ? 40 : 20)};
    probe.remove();
    return result;
  });
  assert.equal(destructive.border, '1px');
  assert.equal(destructive.color, colors.border, 'Delete must use the destructive border');
  assert.ok(destructive.shadow.includes(`${colors.ring} 0px 0px 0px 3px`), 'Delete must use the destructive outer ring');
  await page.screenshot({path: 'test-results/message-menu-focus-delete.png'});
  await page.keyboard.press('Escape');
}
