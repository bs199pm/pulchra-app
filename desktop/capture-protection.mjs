// The caller supplies the main window's trusted, main-frame-only IPC handler.
export function installCaptureProtection(window, invoke) {
  let owned = false;
  function reset() {
    if (!owned || window.isDestroyed()) return;
    window.setContentProtection(false);
    owned = false;
  }

  invoke('desktop:capture-protection', enabled => {
    if (typeof enabled !== 'boolean') throw new TypeError('Expected a boolean');
    if (process.platform !== 'win32' && process.platform !== 'darwin') return false;
    if (!enabled) {
      reset();
      return false;
    }
    if (!window.isContentProtected()) {
      window.setContentProtection(true);
      owned = true;
    }
    return window.isContentProtected();
  });
  // Keep protection through cancelled navigations and Angular route changes.
  window.webContents.on('did-navigate', reset);
  window.webContents.on('render-process-gone', reset);
}
