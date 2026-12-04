import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir, readFile} from 'node:fs/promises';
import {launchNotificationDesktop} from './desktop-notification-fixture.mjs';
import {notificationMarkdown, notificationPreview} from './fixtures/legacy-runtime/message-notifications.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const user = '22222222-2222-4222-8222-222222222222';
const value = {id, data: {
  displayName: 'Alex Morgan', channelName: 'General Chat', communityName: 'Sharps', direct: false, anonymous: false,
  preview: 'Hello there', markdown: `**Hello** *there* :rocket: <@${user}>\n[fg:#64d8cb]The new notifications are ready.[/fg] [Spoiler]`,
  mentions: {users: {[user]: 'Taylor'}},
  sender: {displayName: 'Alex Morgan', displayNameStyle: {effect: 'solid', colorStop1: '#cf9cff', letterSpacing: 0,
    outlineColor: '#54258c', outlineWidth: 1, glowColor: '#a855f7', glowRadius: 4, glowIntensity: 40}},
}};

async function show(desktop, notification = value, image) {
  const opening = desktop.waitForEvent('window');
  await desktop.evaluate((_, {notification, image}) => {
    globalThis.closeNotification = globalThis.notifications.show(notification, image ? async function* () {yield {artwork: 'data:image/png;base64,' + image};} : undefined);
  }, {notification, image});
  const page = await opening;
  await page.locator('.notification-content').waitFor();
  return page;
}

test('desktop notification shows text together with its attachment count', {timeout:15000}, async t=>{
  const desktop=await launchNotificationDesktop(t);
  const body='**Here is the file**', preview=notificationPreview(body,1);
  const page=await show(desktop,{...value,data:{...value.data,preview,markdown:notificationMarkdown(body,preview,1)}});
  assert.match(await page.locator('.preview').innerText(),/\[1 attachment\]/);
  assert.equal(await page.locator('.preview strong').textContent(),'Here is the file');
});

test('slow channel artwork does not block other images and still appears after two seconds', {timeout: 12000}, async t => {
  const desktop = await launchNotificationDesktop(t);
  const image = (await readFile('acceptance/fixtures/animated.png')).toString('base64');
  const opening = desktop.waitForEvent('window');
  await desktop.evaluate((_, {value, image}) => {
    const bytes=Buffer.from(image,'base64');
    const icon='attachment05_'+'a'.repeat(64), channelID='channel05_'+'b'.repeat(64);
    globalThis.channelReads=0;globalThis.emojiReads=0;
    const gate=new Promise(resolve=>{globalThis.releaseChannel=resolve;});
    const session={communityId:'community',signal:new AbortController().signal,client:{
      channel:{settings:async()=>({kind:'settings',rows:[{channel_id:channelID,icon}]})},
      message:{query:async()=>({message:{args:{value:{kind:'media_presentation',args:{value:{media_type:'image/apng',byte_length:String(bytes.length),presentation_handle:'channel'}}}}}})},
      asset:{get:async request => request.kind==='read' ? {media_type:'image/png',content_base64:image}
        : request.kind==='emojis' ? {rows:[{id:'emoji',name:'catyes',aliases:[]}],next:null}
        : (()=>{if (++globalThis.emojiReads===1) throw Object.assign(new Error('Temporary media failure'),{status:503});return {media_type:'image/apng',offset:0,total:bytes.length,chunk:image};})()},
    }};
    const open=async()=>({request:async()=>{globalThis.channelReads++;await gate;return {offset:0,total_bytes:bytes.length,complete:true,content_base64:image};}});
    const notification={...value,data:{...value.data,markdown:'Hello :catyes:',communityArtworkRevision:'1'},target:{communityID:'community',channelID}};
    const artwork=globalThis.createNotificationArtwork({open,community:async()=>session});
    globalThis.showSlowNotification=()=>globalThis.notifications.show(notification,signal=>artwork.load(notification,signal));
    globalThis.showSlowNotification();
  }, {value,image});
  const page=await opening;
  await page.locator('img.community-artwork').waitFor({timeout:1500});
  await page.locator('img.markdown-emoji').waitFor({timeout:1500});
  await page.locator('article').hover();
  await new Promise(resolve=>setTimeout(resolve,2300));
  await desktop.evaluate(()=>globalThis.releaseChannel());
  await page.locator('img.channel-artwork').waitFor({timeout:1500});
  await page.locator('img.channel-artwork').evaluate(image=>image.decode());
  const closed=page.waitForEvent('close');
  await page.evaluate(id=>window.pulchraNotification.action(id,'dismiss'),value.id);await closed;
  const next=desktop.waitForEvent('window');
  await desktop.evaluate(()=>globalThis.showSlowNotification());
  const cached=await next;
  await cached.locator('img.channel-artwork').waitFor({timeout:1500});
  await cached.locator('img.community-artwork').waitFor({timeout:1500});
  await cached.locator('img.markdown-emoji').waitFor({timeout:1500});
  assert.deepEqual(await desktop.evaluate(()=>({channel:globalThis.channelReads,emoji:globalThis.emojiReads})),{channel:1,emoji:2},'Repeat notification reuses image bytes; temporary emoji failure recovered');
});

test('desktop animates entry and dismissal before destroying the window, and respects reduced motion', {timeout: 20000}, async t => {
  const desktop = await launchNotificationDesktop(t);
  desktop.context().setDefaultTimeout(3000);
  const page = await show(desktop);
  const card = page.locator('app-message-notification-toast');
  assert.notEqual(await card.evaluate(el => getComputedStyle(el).animationName), 'none', 'The actual desktop card has an entry animation');
  await card.evaluate(async el => {await Promise.all(el.getAnimations().map(animation => animation.finished));});
  await page.evaluate(id => window.pulchraNotification.action(id, 'dismiss'), id);
  await page.locator('app-message-notification-toast.closing').waitFor({state:'attached'});
  const frame = await card.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.pause(); animation.currentTime = Number(animation.effect.getTiming().duration) / 2;
    return {opacity:Number(getComputedStyle(el).opacity), transform:getComputedStyle(el).transform};
  });
  assert.ok(frame.opacity > 0 && frame.opacity < 1, 'Exit has a visible intermediate fade frame');
  assert.notEqual(frame.transform, 'none', 'Exit slides the card');
  const closed = page.waitForEvent('close');
  await card.evaluate(el => el.getAnimations()[0].finish());
  await closed;
  t.diagnostic('Normal entry and exit completed.');

  const reduced = await show(desktop);
  await reduced.emulateMedia({reducedMotion:'reduce'});
  const reducedStyle = await reduced.locator('app-message-notification-toast').evaluate(el => ({
    duration:parseFloat(getComputedStyle(el).animationDuration), transform:getComputedStyle(el).transform,
  }));
  assert.ok(reducedStyle.duration <= 0.001, 'Reduced motion finishes immediately, including the app-wide accessibility override');
  assert.equal(reducedStyle.transform, 'none');
  const reducedClosed = reduced.waitForEvent('close');
  await reduced.evaluate(id => window.pulchraNotification.action(id, 'dismiss'), id);
  await reducedClosed;
  t.diagnostic('Reduced-motion dismissal completed.');

  const interrupted = await show(desktop);
  t.diagnostic('Interrupted-animation window opened.');
  await interrupted.locator('app-message-notification-toast').evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
  });
  await interrupted.evaluate(id => window.pulchraNotification.action(id, 'dismiss'), id);
  await interrupted.locator('.closing').waitFor({state:'attached'});
  t.diagnostic('Interrupted-animation window is exiting.');
  const interruptedClosed = interrupted.waitForEvent('close');
  await interrupted.locator('.closing').evaluate(el => {for (const animation of el.getAnimations()) animation.cancel();});
  await interruptedClosed;
});

test('desktop renders the shared rich card without a frontend and opens its conversation', {timeout: 25000}, async t => {
  const desktop = await launchNotificationDesktop(t);
  const communityArtwork = 'data:image/png;base64,' + (await readFile('acceptance/fixtures/animated.png')).toString('base64');
  const avatarArtwork = 'data:image/png;base64,' + (await readFile('acceptance/fixtures/emoji.png')).toString('base64');
  const page = await show(desktop, {...value, data: {...value.data, communityArtwork, avatarArtwork}}, (await readFile('acceptance/fixtures/emoji.png')).toString('base64'));
  await page.locator('img.channel-artwork').evaluate(image => image.decode());
  await page.locator('img.notification-avatar').evaluate(image => image.decode());
  assert.equal(await page.locator('img.notification-avatar').getAttribute('src'), avatarArtwork);
  await page.locator('img.community-artwork').evaluate(image => image.decode());
  assert.equal(await page.locator('img.community-artwork').getAttribute('src'), communityArtwork);
  assert.equal(await page.locator('.community-name').textContent(), value.data.communityName);
  assert.equal(await page.locator('.channel-name').textContent(), value.data.channelName);
  assert.equal(await page.locator('.context, .open-label').count(), 0);
  assert.equal(await page.locator('.channel-artwork').evaluate(image => image.getBoundingClientRect().width), 18);
  assert.match(await page.locator('article').evaluate(el => getComputedStyle(el).backgroundImage), /^linear-gradient/);
  assert.equal(await page.locator('.preview strong').textContent(), 'Hello');
  assert.equal(await page.locator('.preview em').textContent(), 'there');
  assert.equal(await page.locator('.markdown-mention').textContent(), '@Taylor');
  assert.equal(await page.locator('.display-name-fill').evaluate(el => getComputedStyle(el).color), 'rgb(207, 156, 255)');
  assert.equal(await page.locator('.display-name-outline').count(), 1);
  assert.equal(await page.locator('.markdown-emoji').count(), 1);
  assert.ok(await page.locator('.channel-artwork').getAttribute('src').then(src => src.startsWith('data:image/')));
  assert.equal(await desktop.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/__notifications')).isFocused()), false);
  assert.equal(await page.evaluate(() => typeof window.pulchraDesktop), 'undefined');
  assert.equal(await page.evaluate(async () => {try {await fetch('/api/invoke');return false;} catch {return true;}}), true, 'Presentation window cannot invoke the host');
  assert.equal((await desktop.evaluate(() => globalThis.events)).some(event => event.kind === 'unexpected_api'), false);
  await mkdir('test-results', {recursive: true});
  await page.screenshot({path: 'test-results/desktop-notification.png'});
  const closed = page.waitForEvent('close');
  await page.getByRole('button', {name: 'Open message from Alex Morgan in General Chat'}).click();
  await closed;
  assert.ok((await desktop.evaluate(() => globalThis.events)).some(event => event.kind === 'open' && event.uri === `pulchra://notification/${id}`));
});

test('desktop stacks bounded cards, dismisses, pauses, and cancels late artwork on reset', {timeout: 25000}, async t => {
  const desktop = await launchNotificationDesktop(t);
  const page = await show(desktop);
  await desktop.evaluate((_, value) => {
    for (let n = 2; n <= 4; n++) globalThis.notifications.show({...value, id: String(n), data: {...value.data, displayName: 'Sender ' + n}});
  }, value);
  await page.getByRole('button', {name: 'Open message from Sender 4 in General Chat'}).waitFor();
  assert.equal(await page.locator('article').count(), 3);
  await page.getByRole('button', {name: 'Dismiss notification'}).first().click();
  await page.waitForFunction(() => document.querySelectorAll('article').length === 2);
  assert.equal((await desktop.evaluate(() => globalThis.events)).some(event => event.kind === 'open'), false);
  await desktop.evaluate(() => globalThis.notifications.setPaused(true));
  await desktop.evaluate((_, value) => globalThis.notifications.show(value), value);
  assert.equal(await desktop.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().filter(window => window.isVisible()).length), 0);
  await desktop.evaluate(async (_, value) => {
    globalThis.notifications.setPaused(false);
    let release; const pending = new Promise(resolve => {release = resolve;});
    const close = globalThis.notifications.show(value, async function* () {await pending; yield {communityArtwork: 'data:image/png;base64,late'};});
    close(); release(); await new Promise(resolve => setTimeout(resolve, 100));
  }, value);
  assert.equal(await desktop.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().filter(window => window.isVisible()).length), 0);
});

test('desktop auto-dismiss pauses while hovered and lock-screen closes the cards', {timeout: 20000}, async t => {
  const desktop = await launchNotificationDesktop(t, {duration: 1500});
  let page = await show(desktop);
  await page.locator('.notification-content').hover();
  await new Promise(resolve => setTimeout(resolve, 1800));
  assert.equal(page.isClosed(), false);
  const closed = page.waitForEvent('close');
  await page.evaluate(() => window.pulchraNotification.hover(false));
  await closed;
  page = await show(desktop);
  const locked = page.waitForEvent('close');
  await desktop.evaluate(({powerMonitor}) => powerMonitor.emit('lock-screen'));
  await locked;
  page = await show(desktop);
  const escaped = page.waitForEvent('close');
  await page.keyboard.press('Escape');
  await escaped;
});

test('quick mute opens a separate popup without moving or resizing the notification', {timeout: 15000}, async t => {
  const desktop = await launchNotificationDesktop(t);
  const page = await show(desktop);
  await page.locator('app-message-notification-toast').evaluate(async el => {await Promise.all(el.getAnimations().map(animation => animation.finished));});
  async function geometry() {
    const bounds = await desktop.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/__notifications')).getBounds());
    const card = await page.locator('article').boundingBox();
    return Object.fromEntries(Object.entries({x:bounds.x+card.x, y:bounds.y+card.y, width:card.width, height:card.height})
      .map(([key, value]) => [key, Math.round(value * 100) / 100]));
  }
  const before = await geometry();
  await page.getByRole('button', {name:'Mute notifications',exact:true}).click();
  await page.locator('.mute-options').waitFor();
  assert.deepEqual(await geometry(), before, 'Opening mute must preserve the card dimensions and screen position');
  const popup = page.getByRole('dialog', {name:'Quick mute'});
  await popup.waitFor();
  const box = await popup.boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= await page.evaluate(() => innerWidth), 'Popup stays inside its native window');
  assert.ok(box.y + box.height <= (await page.locator('article').boundingBox()).y, 'Popup sits above the card, leaving the message visible');
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/desktop-notification-popup.png'});
  await page.keyboard.press('Escape');
  await popup.waitFor({state:'detached'});
  assert.equal(page.isClosed(), false, 'Escape closes the popup only');
  assert.deepEqual(await geometry(), before);
  await page.getByRole('button', {name:'Mute notifications',exact:true}).click();
  await popup.waitFor();
  await page.locator('.cdk-overlay-backdrop').click({position:{x:2,y:2}});
  await popup.waitFor({state:'detached'});
  assert.deepEqual(await geometry(), before);
  assert.equal((await desktop.evaluate(() => globalThis.events)).some(event => event.kind==='open'), false);
});

test('quick mute holds the card open, reports failure, and retries without opening the conversation', {timeout: 15000}, async t => {
  const desktop = await launchNotificationDesktop(t, {duration: 1500});
  const page = await show(desktop);
  await page.getByRole('button', {name:'Mute notifications',exact:true}).click();
  await page.evaluate(() => window.pulchraNotification.hover(false));
  await new Promise(resolve => setTimeout(resolve, 1800));
  assert.equal(page.isClosed(), false, 'Menu interaction suspends dismissal');
  await page.getByRole('button', {name:'For 15 minutes',exact:true}).click();
  await page.getByRole('alert').waitFor();
  await desktop.evaluate(() => {globalThis.muteNotification = async request => {globalThis.events.push({kind:'muted',...request});return true;};});
  await page.getByRole('button', {name:'Community',exact:true}).click();
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/desktop-notification-mute.png'});
  const closed = page.waitForEvent('close');
  await page.getByRole('button', {name:'For 1 hour',exact:true}).click(); await closed;
  const events = await desktop.evaluate(() => globalThis.events);
  assert.ok(events.some(event => event.kind==='muted' && event.scope==='community' && event.duration===3600000));
  assert.equal(events.some(event => event.kind==='open'), false);
});
