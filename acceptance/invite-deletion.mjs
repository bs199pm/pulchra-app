import assert from 'node:assert/strict';

export async function verifyRevokedInviteDeletion(page) {
  const list = page.locator('table[aria-labelledby="invite-links-heading"]');
  await list.waitFor();
  const names = () => list.getByRole('button',{name:/^Revoke invite /}).evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
  const before = new Set(await names());
  await page.getByRole('button',{name:'Create invite link',exact:true}).click();
  const creation=page.getByRole('dialog',{name:'Create an invite link',exact:true});
  await creation.getByRole('button',{name:'Create invite link',exact:true}).click();
  await creation.locator('#created-community-invite').waitFor();
  await creation.getByRole('button',{name:'Close',exact:true}).click();
  await page.waitForFunction(count => [...document.querySelectorAll('table[aria-labelledby="invite-links-heading"] button[aria-label^="Revoke invite "]')].length > count, before.size);
  const revokeName=(await names()).find(name => !before.has(name));
  assert.ok(revokeName);
  const deleteName=revokeName.replace('Revoke invite ','Delete invite ');
  assert.equal(await list.getByRole('button',{name:deleteName,exact:true}).count(),0,'Active invite cannot be deleted');
  await list.getByRole('button',{name:revokeName,exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Revoke link',exact:true}).click();
  await page.getByText('Invite link revoked.',{exact:true}).waitFor();
  await page.locator('[role="alertdialog"]').waitFor({state:'detached'});
  await list.scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/invite-deletion-before.png'});
  await list.getByRole('button',{name:deleteName,exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await list.getByRole('button',{name:deleteName,exact:true}).waitFor();
  await list.getByRole('button',{name:deleteName,exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Delete invite',exact:true}).click();
  await page.getByText('Revoked invite deleted.',{exact:true}).waitFor();
  await list.getByRole('button',{name:deleteName,exact:true}).waitFor({state:'detached'});
  await page.reload();
  if (before.size) await list.getByRole('button',{name:[...before][0],exact:true}).waitFor();
  else await list.getByText('No invite links yet.',{exact:true}).waitFor();
  assert.equal(await list.getByRole('button',{name:deleteName,exact:true}).count(),0,'Deleted revoked invite stays absent after reload');
  assert.equal(await list.getByRole('button',{name:revokeName,exact:true}).count(),0);
  await list.scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/invite-deletion.png'});
}
