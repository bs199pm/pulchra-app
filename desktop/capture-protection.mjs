import {randomUUID} from 'node:crypto';

// The caller supplies the main window's trusted, main-frame-only IPC handler.
export function installCaptureProtection(window, invoke) {
  const supported = process.platform === 'win32' || process.platform === 'darwin';
  const regions = new Map();
  let owned = false;
  function restoreWindow() {
    if (!owned || window.isDestroyed()) return;
    window.setContentProtection(false);
    owned = false;
  }

  invoke('desktop:capture-protection', enabled => {
    if (typeof enabled !== 'boolean') throw new TypeError('Expected a boolean');
    if (!supported) return false;
    if (!enabled) {
      restoreWindow();
      return false;
    }
    if (!window.isContentProtected()) {
      window.setContentProtection(true);
      owned = true;
    }
    return window.isContentProtected();
  });
  // Only a one-use name issued to the trusted main frame can open a blank child.
  invoke('desktop:region-create', (passThrough = false) => {
    if (!supported || regions.size >= 16) return null;
    const name = randomUUID();
    regions.set(name, {passThrough: passThrough === true});
    return name;
  });
  window.webContents.on('did-create-window', (child, {frameName}) => {
    const region = regions.get(frameName);
    if (!region?.opening || region.child) return;
    region.child = child;
    child.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    child.webContents.on('will-navigate', event => event.preventDefault());
    child.webContents.on('render-process-gone', () => child.destroy());
    child.once('closed', () => regions.delete(frameName));
    child.setContentProtection(true);
    if (region.passThrough) child.setIgnoreMouseEvents(true, {forward:true});
  });
  function place({child, rect}) {
    if (!child || child.isDestroyed()) return;
    if (!rect || !window.isVisible() || window.isMinimized()) {
      child.hide();
      return;
    }
    const bounds = window.getContentBounds();
    const zoom = window.webContents.getZoomFactor();
    const x = Math.max(0, Math.round(rect.x * zoom));
    const y = Math.max(0, Math.round(rect.y * zoom));
    const width = Math.min(bounds.width - x, Math.round(rect.width * zoom));
    const height = Math.min(bounds.height - y, Math.round(rect.height * zoom));
    if (width < 1 || height < 1) return child.hide();
    if (child.webContents.getZoomFactor() !== zoom) child.webContents.setZoomFactor(zoom);
    child.setBounds({x: bounds.x + x, y: bounds.y + y, width, height});
    if (!child.isVisible()) child.showInactive();
  }
  invoke('desktop:region-bounds', (name, rect) => {
    const region = regions.get(name);
    if (!region?.child?.isContentProtected()) return false;
    if (rect !== null && ![rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isFinite)) return false;
    region.rect = rect;
    place(region);
    return true;
  });
  invoke('desktop:region-close', name => {
    regions.get(name)?.child?.destroy();
    regions.delete(name);
  });
  for (const event of ['move', 'resize', 'hide', 'show', 'minimize', 'restore']) {
    window.on(event, () => regions.forEach(place));
  }
  function reset() {
    for (const region of regions.values()) region.child?.destroy();
    regions.clear();
    restoreWindow();
  }
  // Keep protection through cancelled navigations and Angular route changes.
  window.webContents.on('did-navigate', reset);
  window.webContents.on('render-process-gone', reset);
  return name => {
    const region = regions.get(name);
    if (!region || region.opening) return {action:'deny'};
    region.opening = true;
    return {action:'allow', overrideBrowserWindowOptions:{
      parent:window, show:false, frame:false, transparent:true, hasShadow:false,
      focusable:false, skipTaskbar:true, resizable:false, movable:false, minimizable:false,
      maximizable:false, fullscreenable:false, width:1, height:1,
      webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false, devTools:false},
    }};
  };
}
