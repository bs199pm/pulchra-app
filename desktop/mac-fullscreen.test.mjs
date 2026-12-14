import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {JSDOM} from 'jsdom';
import {installMacFullscreen} from './mac-fullscreen.mjs';

test('Mac title bars reclaim the controls area in fullscreen and restore it on Escape', () => {
  const window = new EventEmitter(), contents = new EventEmitter(), ipc = new EventEmitter();
  let fullscreen = false;
  window.webContents = contents;
  window.isFullScreen = () => fullscreen;
  window.setFullScreen = value => {
    fullscreen = value;
    window.emit(value ? 'enter-full-screen' : 'leave-full-screen');
  };
  contents.send = (channel, value) => ipc.emit(channel, {}, value);
  ipc.sendSync = () => null;
  const styles = readFileSync(new URL('../src/styles.scss', import.meta.url), 'utf8');
  const macStyles = styles.split('\n').filter(line => line.startsWith('html.mac-desktop')).join('\n');
  const dom = new JSDOM('<style>header { padding-left:12px }' + macStyles + '</style>' +
    '<header class="site-header desktop-titlebar"></header><header class="account-titlebar"></header><window-controls></window-controls>');
  const {document, getComputedStyle} = dom.window;
  runInNewContext(readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8'), {
    process:{platform:'darwin'}, document, require:() => ({ipcRenderer:ipc, contextBridge:{exposeInMainWorld(){}}}),
  });
  installMacFullscreen(window);
  document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  const checkPadding = value => {
    assert.equal(getComputedStyle(document.querySelector('.site-header')).paddingRight, '0.75rem');
    for (const header of document.querySelectorAll('header')) assert.equal(getComputedStyle(header).paddingLeft, value);
    assert.equal(getComputedStyle(document.querySelector('window-controls')).display, 'none');
  };
  const escape = (props = {}) => {
    let consumed = false;
    contents.emit('before-input-event', {preventDefault(){consumed=true;}}, {type:'keyDown',key:'Escape',...props});
    return consumed;
  };
  checkPadding('80px');
  assert.equal(escape(),false);
  window.setFullScreen(true);
  checkPadding('12px');
  document.documentElement.classList.remove('mac-fullscreen');
  contents.emit('dom-ready');
  checkPadding('12px');
  assert.equal(escape({shift:true}),false);
  assert.equal(escape(),true);
  assert.equal(fullscreen,false);
  checkPadding('80px');
  dom.window.close();
});
