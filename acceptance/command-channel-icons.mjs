import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('command channel picker keeps its argument highlighted and anchored, with real channel icons', {timeout: 90000}, async t => {
  const dataRoot = await testDirectory(t, 'command-channel-icons-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4200';
  const bridge = createBridge({origin, dataRoot, credentialService, listenerPort: 58977, signal: t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1',
      port: req.url.startsWith('/api/') ? bridge.server.address().port : Number(new URL(origin).port),
      path: req.url, method: req.method, headers: {...req.headers, host: new URL(origin).host, origin}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => {
      await mkdir('test-results', {recursive: true});
      await writeFile('test-results/command-channel-icons-body.txt', await page.locator('body').innerText());
    });
    await attempt(() => browser?.close()); await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  const host = await bridge.open();
  await host.request('account.enroll', {username: 'ChannelPicker', passphrase: 'Acceptance!7' + randomUUID(),
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await host.request('community.create', {display_name: 'Channel picker icons'});
  const channels = async () => {
    const session = await host.connectCommunity();
    return (await session.client.message.query({contract: 'app-api/0.5', message: {
      kind: 'query_request', args: {value: {query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}}},
    }})).message.args.value.args.value.rows;
  };
  const plain = (await channels())[0];
  let choices = [];
  const choiceRequests = [];
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage({viewport: {width: 1280, height: 900}}); page.setDefaultTimeout(15000);
  await page.emulateMedia({reducedMotion: 'reduce'});
  // Only the command catalog is controlled. Channels, uploads, metadata and icon bytes use the real host.
  await page.route('**/api/invoke', async route => {
    const body = route.request().postDataJSON();
    if (body?.command !== 'command.request') return route.continue();
    if (body.request.kind === 'choices') choiceRequests.push(body.request);
    const value = body.request.kind === 'catalog' ? {kind: 'page', can_use: true, next: '0', rows: [{
      actor: 'a'.repeat(64), id: 'b'.repeat(64), action: {kind: 'register', commands: [{name: 'channel_picker',
        description: 'Choose a channel', options: [
          {name: 'channel', description: 'Channel', kind: 'channel', required: false},
          {name: 'mode', description: 'Mode', kind: 'string', required: false, choices: [{label: 'Recent', value: 'recent'}]},
          {name: 'confirm', description: 'Confirm', kind: 'boolean', required: false},
          {name: 'reason', description: 'Reason (up to 2,000 UTF-8 bytes)', kind: 'string', required: false},
          {name: 'days', description: 'Days', kind: 'integer', required: false}]},
        ...Array.from({length: 20}, (_, index) => ({name: `extra_${String(index).padStart(2, '0')}`, description: 'Additional command', options: []}))]},
    }]} : body.request.kind === 'usage' ? {kind: 'usage', rows: [], next: '0'}
      : body.request.kind === 'choices' ? {kind: 'choices', page: {
        choices: body.request.after ? choices.slice(1) : choices.slice(0, 1), next: body.request.after ? null : choices[0]?.value ?? null}} : null;
    if (value) return route.fulfill({json: {value}});
    return route.continue();
  });
  await page.goto(`http://127.0.0.1:${proxy.address().port}/message-boards`);
  await page.getByRole('button', {name: /Create (uncategorized message board|message board in)/}).first().click();
  await page.locator('#create-channel-name').fill('Icon channel');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name: 'Choose image', exact: true}).click();
  await (await chooser).setFiles('acceptance/fixtures/emoji.png');
  await page.getByRole('heading', {name: 'Crop channel icon'}).waitFor();
  await page.getByRole('button', {name: 'Use picture', exact: true}).click();
  await page.getByRole('button', {name: 'Change image', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Create message board', exact: true}).click();
  await page.getByRole('heading', {name: 'Create a message board', exact: true}).waitFor({state: 'hidden'});
  const icon = (await channels()).find(channel => channel.name === 'Icon channel');
  assert.ok(icon);
  choices = [plain, icon].map(channel => ({label: channel.name, value: channel.channel_id.replace(/^channel05_/, '')}));
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.fill('/');
  const commandList = page.locator('.command-suggestions [role="listbox"]');
  await commandList.locator('[role="option"]').first().waitFor();
  await commandList.evaluate(el => el.scrollTop = el.scrollHeight);
  await page.getByRole('option', {name: '/extra_19: Additional command', exact: true}).waitFor({timeout: 3000});
  assert.equal(await commandList.locator('[role="option"]').count(), 21, 'Scrolling reaches commands beyond the former twelve-item cap');
  assert.ok(await page.getByRole('option', {name: '/extra_19: Additional command', exact: true}).evaluate(el => {
    const row = el.getBoundingClientRect(), list = el.closest('[role="listbox"]').getBoundingClientRect();
    return row.top >= list.top && row.bottom <= list.bottom + 1;
  }), 'The final command is visible inside the scrolled list');
  await editor.fill('/extra_19');
  await page.getByRole('option', {name: '/channel_picker: Choose a channel', exact: true}).waitFor({state: 'hidden'});
  await page.getByRole('option', {name: '/extra_19: Additional command', exact: true}).waitFor();
  assert.equal(await commandList.locator('[role="option"]').count(), 1, 'Search includes commands beyond the initial twelve');
  await editor.fill('/');
  await page.getByRole('option', {name: '/channel_picker: Choose a channel', exact: true}).waitFor();
  await editor.press('ArrowUp');
  await page.getByRole('option', {name: '/extra_19: Additional command', exact: true, selected: true}).waitFor();
  await editor.press('Enter');
  await page.locator('.selected-command-name').filter({hasText: '/extra_19'}).waitFor();
  await page.getByRole('button', {name: 'Cancel command', exact: true}).click();
  await page.getByRole('textbox', {name: 'New message text', exact: true}).fill('/channel_picker');
  await page.getByRole('option', {name: '/channel_picker: Choose a channel', exact: true}).click();
  const trigger = page.locator('command-choice-picker .choice-trigger');
  await trigger.click();
  await page.locator('.choice-popup input').focus();
  const help = page.locator('.command-help-copy');
  assert.equal(await help.locator('strong').innerText(), 'channel', 'The picker search keeps its argument help');
  await page.waitForFunction(() => {
    const argument = document.querySelector('command-choice-picker .choice-trigger')?.closest('.command-value');
    const popup = document.querySelector('.choice-popup');
    return argument && popup && Math.abs(argument.getBoundingClientRect().left - popup.getBoundingClientRect().left) <= 1;
  });
  const attachment = await trigger.evaluate(el => {
    const argument = el.closest('.command-value');
    const popup = document.querySelector('.choice-popup');
    return {argumentLeft: argument.getBoundingClientRect().left, popupLeft: popup.getBoundingClientRect().left,
      ring: getComputedStyle(argument).boxShadow, focusInPopup: popup.contains(document.activeElement)};
  });
  assert.equal(attachment.focusInPopup, true);
  assert.notEqual(attachment.ring, 'none', 'The argument stays highlighted while its popup owns focus');
  assert.ok(Math.abs(attachment.argumentLeft - attachment.popupLeft) <= 1, JSON.stringify(attachment));
  const iconOption = page.locator('.choice-item').filter({hasText: 'Icon channel'});
  assert.equal(await page.getByRole('option', {name: 'Not set', exact: true}).count(), 0);
  assert.equal(await page.getByRole('button', {name: 'More choices', exact: true}).count(), 0);
  await iconOption.locator('img').waitFor();
  assert.ok(await iconOption.locator('img').evaluate(img => img.complete && img.naturalWidth > 0));
  const plainOption = page.locator('.choice-item').filter({hasText: plain.name});
  assert.equal(await plainOption.locator('ng-icon[name=lucideHash]').count(), 1);
  assert.equal(choiceRequests.length, 2, 'Both pages load without a More choices button');
  const search = page.locator('.choice-popup input');
  await search.fill('Icon channel');
  await plainOption.waitFor({state: 'hidden'});
  await iconOption.waitFor({state: 'visible'});
  await search.fill('no matching channel');
  await iconOption.waitFor({state: 'hidden'});
  await page.getByText('No available choices', {exact: true}).waitFor();
  await search.fill('');
  await plainOption.waitFor({state: 'visible'});
  await iconOption.waitFor({state: 'visible'});
  assert.equal(choiceRequests.length, 2, 'Search filters the loaded list without more requests');
  await mkdir('test-results', {recursive: true});
  await page.screenshot({path: 'test-results/command-channel-icons.png'});
  await iconOption.click();
  await trigger.locator('img').waitFor();
  assert.match(await trigger.innerText(), /Icon channel/);
  assert.equal(await trigger.evaluate(el => getComputedStyle(el.closest('.command-value')).borderTopStyle), 'dashed', 'A selected optional argument keeps its dashed border');
  await page.locator('.choice-popup').waitFor({state: 'hidden'});
  await trigger.click(); await page.locator('.choice-item').filter({hasText: plain.name}).click();
  await trigger.locator('ng-icon[name=lucideHash]').waitFor();
  assert.equal(await trigger.locator('ng-icon[name=lucideHash]').count(), 1);
  assert.ok((await trigger.innerText()).includes(plain.name));
  await page.locator('.choice-popup').waitFor({state: 'hidden'});
  await trigger.focus();
  await trigger.press('ArrowDown');
  await page.locator('.choice-popup input').waitFor();
  await page.waitForFunction(() => document.querySelector('.choice-popup')?.contains(document.activeElement));
  await page.waitForFunction(() => {
    const argument = document.querySelector('command-choice-picker .choice-trigger')?.closest('.command-value');
    const popup = document.querySelector('.choice-popup');
    return argument && popup && Math.abs(argument.getBoundingClientRect().left - popup.getBoundingClientRect().left) <= 1;
  });
  assert.notEqual(await trigger.evaluate(el => getComputedStyle(el.closest('.command-value')).boxShadow), 'none');
  const keyboardAlignment = await trigger.evaluate(el => Math.abs(el.closest('.command-value').getBoundingClientRect().left - document.querySelector('.choice-popup').getBoundingClientRect().left));
  assert.ok(keyboardAlignment <= 1, `Keyboard-opened popup offset: ${keyboardAlignment}`);
  await page.locator('.choice-popup input').press('Escape');
  await page.locator('.choice-popup').waitFor({state: 'hidden'});
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true, 'Escape restores focus to the argument');
  await trigger.click();
  await page.locator('.choice-popup input').waitFor();
  await page.locator('.selected-command-name').click();
  await page.locator('.choice-popup').waitFor({state: 'hidden'});
  await trigger.evaluate(el => el.blur());
  await help.locator('strong').filter({hasText: '/channel_picker'}).waitFor();
  assert.ok((await help.innerText()).includes('Choose a channel'), 'Leaving the arguments restores overall command help');
  assert.equal(await trigger.evaluate(el => getComputedStyle(el.closest('.command-value')).boxShadow), 'none', 'The closed, unfocused argument clears its ring');
  assert.equal(choiceRequests.length, 2, 'Reopening reuses the loaded choices');
  const mode = page.locator('[id$="-arg-mode"]');
  const confirm = page.locator('[id$="-arg-confirm"]');
  const reason = page.locator('[id$="-arg-reason"]');
  const days = page.locator('[id$="-arg-days"]');
  await mode.click();
  await help.locator('strong').filter({hasText: /^mode$/}).waitFor();
  await page.getByRole('option', {name: 'Recent', exact: true}).click();
  await confirm.click();
  await help.locator('strong').filter({hasText: /^confirm$/}).waitFor();
  await page.getByRole('option', {name: 'No', exact: true}).click();
  await reason.fill('ab');
  const counter = page.locator('.command-character-count');
  await counter.filter({hasText: '2 of 2,000 characters'}).waitFor({timeout: 3000});
  assert.ok(!(await help.innerText()).includes('UTF-8'), 'The info bar uses character counts instead of encoding terminology');
  await reason.fill('😀');
  await counter.filter({hasText: '1 of 2,000 characters'}).waitFor();
  await reason.fill('😀'.repeat(501));
  await page.getByText('This text is too long. Shorten it to continue.', {exact: true}).waitFor();
  assert.equal(await reason.getAttribute('aria-invalid'), 'true');
  await reason.fill('ab');
  await days.fill('25');
  await help.locator('strong').filter({hasText: /^days$/}).waitFor();
  assert.equal(await counter.count(), 0, 'Number and choice arguments do not show a text counter');
  await days.press('Backspace');
  assert.equal(await days.inputValue(), '2');
  await days.press('Backspace');
  assert.equal(await days.inputValue(), '');
  assert.equal(await days.evaluate(el => el === document.activeElement), true);
  await days.dispatchEvent('keydown', {key: 'Backspace', repeat: true, bubbles: true, cancelable: true});
  assert.equal(await days.evaluate(el => el === document.activeElement), true, 'Holding Backspace stops at the empty argument');
  await days.press('Backspace');
  assert.equal(await reason.evaluate(el => el === document.activeElement), true, 'An empty number moves to the preceding argument');
  assert.equal(await reason.inputValue(), 'ab', 'Moving back preserves the previous value');
  await reason.press('Backspace');
  assert.equal(await reason.inputValue(), 'a');
  await counter.filter({hasText: '1 of 2,000 characters'}).waitFor();
  await reason.press('Backspace');
  assert.equal(await reason.inputValue(), '');
  await reason.press('Backspace');
  assert.equal(await confirm.evaluate(el => el === document.activeElement), true);
  await confirm.press('Backspace');
  await confirm.filter({hasText: 'Choose'}).waitFor();
  assert.match(await confirm.innerText(), /Choose/);
  assert.equal(await confirm.evaluate(el => el === document.activeElement), true, 'Clearing a choice keeps focus on it');
  await confirm.press('Backspace');
  assert.equal(await mode.evaluate(el => el === document.activeElement), true);
  assert.match(await mode.innerText(), /Recent/);
  await mode.press('Backspace');
  await mode.filter({hasText: 'Choose'}).waitFor();
  assert.match(await mode.innerText(), /Choose/);
  assert.equal(await mode.evaluate(el => el === document.activeElement), true);
  await mode.press('Backspace');
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
  assert.ok((await trigger.innerText()).includes(plain.name));
  await trigger.press('Backspace');
  await trigger.filter({hasText: 'Choose'}).waitFor();
  assert.match(await trigger.innerText(), /Choose/);
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
  await trigger.press('Backspace');
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true, 'The first empty argument stays focused');
  await trigger.click();
  await plainOption.click();
  await page.locator('.choice-popup').waitFor({state: 'hidden'});
  await trigger.click();
  await search.fill('Icon');
  await search.press('Backspace');
  assert.equal(await search.inputValue(), 'Ico');
  await search.fill('');
  await search.press('Backspace');
  assert.equal(await search.evaluate(el => el === document.activeElement), true, 'An empty picker search does not navigate arguments');
  assert.ok((await trigger.innerText()).includes(plain.name), 'Search Backspace does not clear the selected choice');
  await search.press('Escape');
  t.diagnostic('Backspace deletes text and numbers normally, then moves backward; choices clear on one press and move on the next. Holding Backspace and editing picker searches preserve earlier arguments. Preloading, focus, alignment and channel icons remain correct.');
});
