import assert from 'node:assert/strict';
import {verifySettingsSidebar} from './settings-sidebar.mjs';

export async function verifyPresenceSettings(page) {
  await page.getByRole('button',{name:'Open account menu',exact:true}).click();
  await page.locator('.account-sheet').waitFor();
  assert.equal(await page.locator('.account-sheet').getByRole('switch',{name:'Share presence',exact:true}).count(),0);
  await page.getByRole('link',{name:'Edit profile',exact:true}).click();
  await verifySettingsSidebar(page);
  const presence=page.getByRole('switch',{name:'Share presence',exact:true});
  await presence.waitFor();
  assert.equal(await presence.getAttribute('aria-checked'),'true');
  await presence.click();
  await page.getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByText('Settings saved',{exact:true}).waitFor();
  await page.reload();
  await presence.waitFor();
  assert.equal(await presence.getAttribute('aria-checked'),'false','Presence choice must survive a reload');
  await presence.click();
  await page.getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByText('Settings saved',{exact:true}).waitFor();
  await page.reload();await presence.waitFor();
  assert.equal(await presence.getAttribute('aria-checked'),'true');
  await page.getByRole('button',{name:'Open communities',exact:true}).click();
  await page.getByRole('button',{name:'Open Browser Community',exact:true}).click();
  await page.waitForURL('**/message-boards');
}
