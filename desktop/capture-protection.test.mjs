import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {installCaptureProtection} from './capture-protection.mjs';

function fakeWindow() {
  const webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler() {}, getZoomFactor: () => 1,
  });
  return Object.assign(new EventEmitter(), {
    webContents, visible:true, protected:false, destroyed:false,
    isMinimized: () => false,
    isVisible() { return this.visible; },
    showInactive() { this.visible = true; },
    hide() { this.visible = false; },
    setIgnoreMouseEvents(value) { this.clickThrough = value; },
    setContentProtection(value) { this.protected = value; },
    isContentProtected() { return this.protected; },
    getContentBounds() { return this.bounds; },
    setBounds(value) { this.bounds = value; },
    isDestroyed() { return this.destroyed; },
    destroy() { this.destroyed = true; this.emit('closed'); },
  });
}

test('a protected child follows the owner without excluding it from capture', () => {
  const owner = fakeWindow(), child = fakeWindow(), handlers = new Map();
  const open = installCaptureProtection(owner, (name, handler) => handlers.set(name, handler));
  assert.equal(open('unregistered').action, 'deny');
  const frameName = handlers.get('desktop:region-create')();
  if (!['win32', 'darwin'].includes(process.platform)) {
    assert.equal(frameName, null);
    return;
  }
  const options = open(frameName).overrideBrowserWindowOptions;
  assert.equal(options.show, false);
  assert.equal(options.parent, owner);
  assert.equal(open(frameName).action, 'deny');
  owner.webContents.emit('did-create-window', child, {frameName});
  assert.equal(owner.protected, false);
  assert.equal(child.protected, true);
  const bounds = handlers.get('desktop:region-bounds');
  owner.setBounds({x:100, y:30, width:640, height:480});
  assert.equal(bounds(frameName, {x:10,y:20,width:200,height:100}), true);
  assert.deepEqual(child.bounds, {x:110,y:50,width:200,height:100});
  owner.bounds.x = 300;
  owner.emit('move');
  assert.equal(child.bounds.x, 310);
  bounds(frameName, null);
  assert.equal(child.visible, false);
  owner.webContents.emit('did-navigate');
  assert.equal(child.destroyed, true);
  assert.equal(bounds(frameName, null), false);
});

test('the shared channel layer passes input through to the original controls', () => {
  const owner = fakeWindow(), handlers = new Map();
  const open = installCaptureProtection(owner, (name, handler) => handlers.set(name, handler));
  for (const passThrough of [true, false]) {
    const frameName = handlers.get('desktop:region-create')(passThrough);
    if (!['win32', 'darwin'].includes(process.platform)) {
      assert.equal(frameName, null);
      continue;
    }
    const child = fakeWindow();
    open(frameName);
    owner.webContents.emit('did-create-window', child, {frameName});
    assert.equal(child.protected, true);
    assert.equal(!!child.clickThrough, passThrough);
    handlers.get('desktop:region-close')(frameName);
    assert.equal(child.destroyed, true);
  }
});
