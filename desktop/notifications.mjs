import {uiOrigin} from './origin.mjs';
import {app, BrowserWindow, ipcMain, screen, session, powerMonitor} from 'electron';
import {fileURLToPath} from 'node:url';

/** One presentation-only window. Account ownership and click targets remain in the bridge. */
export function createDesktopNotifications({openDesktop, log, url, mute, paused = false, duration = 8000, installProtocol}) {
  const entries = new Map();
  let window, ready = false, hovering = false, disposed = false, height = 1;
  const partition = session.fromPartition('pulchra-notifications');
  installProtocol?.(partition.protocol);
  partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  partition.setPermissionCheckHandler(() => false);
  partition.webRequest.onBeforeRequest((details, callback) => {
    const requested = new URL(details.url), trusted = new URL(url());
    // Renderer receives snapshots over its narrow preload; it has no host API or remote network access.
    callback({cancel: !((uiOrigin(requested.href) === uiOrigin(trusted.href) && !requested.pathname.startsWith('/api/') && !requested.pathname.startsWith('/v1/') && details.method === 'GET')
      || requested.protocol === 'data:' || requested.protocol === 'blob:')});
  });
  const quiet = () => paused || disposed || powerMonitor.getSystemIdleState(1) === 'locked';
  const valid = event => window && !window.isDestroyed() && event.sender === window.webContents
    && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === url();
  const position = () => {
    if (!window || window.isDestroyed()) return;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    // The cards stay bottom-anchored; extra transparent space lets their popup
    // extend above the stack without changing a card's size or desktop position.
    const popupSpace = [...entries.values()].some(entry => entry.hold) ? 256 : 0;
    const width = Math.min(420, area.width - 24), fittedHeight = Math.min(height + popupSpace, area.height - 24);
    window.setBounds({x: area.x + area.width - width - 12, y: area.y + area.height - fittedHeight - 12, width, height: fittedHeight});
  };
  function publish() {
    if (ready && window && !window.isDestroyed()) window.webContents.send('notification:items', [...entries.values()].map(entry => ({id: entry.value.id, data: entry.data, closing: !!entry.closing})));
  }
  function remove(entry) {
    if (entries.get(entry.value.id) !== entry) return;
    entries.delete(entry.value.id); clearTimeout(entry.timer); clearTimeout(entry.exitTimer); entry.controller.abort();
    if (entries.size) publish(); else if (window && !window.isDestroyed()) window.destroy();
  }
  function close(entry) {
    if (entries.get(entry.value.id) !== entry || entry.closing) return;
    if (!ready || !window?.isVisible()) {remove(entry); return;}
    entry.closing = true; clearTimeout(entry.timer); entry.controller.abort();
    publish();
    // Keep the native window alive for the renderer's exit animation. A failed
    // renderer must never leave an undismissable card on the desktop.
    entry.exitTimer = setTimeout(() => remove(entry), 600); entry.exitTimer.unref();
  }
  // Pausing notifications, screen lock and disposal clear content immediately.
  function clear() {for (const entry of [...entries.values()]) remove(entry);}
  function timers() {
    for (const entry of entries.values()) {
      clearTimeout(entry.timer);
      if (!hovering && !entry.hold && !entry.saving && !entry.closing) {entry.timer = setTimeout(() => close(entry), duration); entry.timer.unref();}
    }
  }
  function ensureWindow() {
    if (window && !window.isDestroyed()) return;
    ready = false; hovering = false; height = 1;
    const created = new BrowserWindow({show: false, width: 420, height: 1, frame: false, transparent: true,
      title: 'Pulchra notifications', skipTaskbar: true, alwaysOnTop: true, resizable: false, maximizable: false,
      minimizable: false, fullscreenable: false, hasShadow: false,
      webPreferences: {devTools: !app.isPackaged, preload: fileURLToPath(new URL('./notification-preload.cjs', import.meta.url)),
        session: partition, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required'}});
    window = created; position();
    created.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    created.webContents.on('will-navigate', event => event.preventDefault());
    created.webContents.on('will-attach-webview', event => event.preventDefault());
    created.webContents.on('before-input-event', (_event, input) => {
      if (input.key === 'Escape' && ![...entries.values()].some(entry => entry.hold)) for (const entry of entries.values()) close(entry);
    });
    created.on('closed', () => {
      if (window !== created) return;
      window = undefined; ready = false;
      for (const entry of entries.values()) {clearTimeout(entry.timer); clearTimeout(entry.exitTimer); entry.controller.abort();}
      entries.clear();
    });
    created.webContents.on('render-process-gone', (_event, details) => {log.error('notification_renderer', new Error(details.reason)); clear();});
    void created.loadURL(url()).catch(error => {if (window === created) {log.error('notification_load', error); clear();}});
  }
  const listeners = {
    'notification:ready': event => {if (valid(event)) {ready = true; publish();}},
    'notification:resize': (event, value) => {
      if (!valid(event) || !Number.isInteger(value) || value < 1 || value > 1600) return;
      if (entries.size > 1 && value > screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea.height - 24) {
        remove(entries.values().next().value); return;
      }
      height = value; position();
      if (ready && entries.size && !window.isVisible() && !quiet()) {
        window.showInactive(); timers();
        for (const entry of entries.values()) log.event('notification_shown', {id: entry.value.id});
      }
    },
    'notification:action': (event, id, action) => {
      if (!valid(event) || !['open', 'dismiss', 'finished'].includes(action)) return;
      const entry = entries.get(id); if (!entry) return;
      if (action === 'finished') {if (entry.closing) remove(entry); return;}
      if (entry.closing) return;
      if (action === 'open' && !quiet()) openDesktop(`pulchra://notification/${id}`);
      close(entry);
    },
    'notification:hover': (event, value) => {if (valid(event) && typeof value === 'boolean') {hovering = value; timers();}},
    'notification:hold': (event, id, value) => {
      if (!valid(event) || typeof value !== 'boolean') return;
      const entry = entries.get(id); if (entry) {entry.hold = value; position(); timers();}
    },
  };
  ipcMain.handle('notification:mute', async (event, id, scope, duration) => {
    if (!valid(event) || quiet() || !mute) return false;
    const entry = entries.get(id); if (!entry || entry.saving || entry.closing) return false;
    entry.saving = true; timers();
    try {
      const saved = await mute({id, scope, duration});
      if (saved) close(entry);
      return saved === true;
    } catch (error) {log.error('notification_mute', error); return false;}
    finally {entry.saving = false; timers();}
  });
  for (const [name, listener] of Object.entries(listeners)) ipcMain.on(name, listener);
  powerMonitor.on('lock-screen', clear); powerMonitor.on('suspend', clear);
  screen.on('display-metrics-changed', position); screen.on('display-removed', position);
  return {
    show(value, artwork) {
      if (quiet()) return;
      const previous = entries.get(value.id); if (previous) remove(previous);
      const controller = new AbortController();
      const entry = {value, data: {...value.data}, controller};
      // Desktop data is already authorized; do not trigger the in-app artwork endpoint.
      delete entry.data.notificationID;
      entries.set(value.id, entry);
      while (entries.size > 3) remove(entries.values().next().value);
      ensureWindow(); publish(); timers();
      if (artwork) void (async () => {
        const signal = controller.signal;
        for await (const images of artwork(signal)) {
          signal.throwIfAborted();
          Object.assign(entry.data, images); publish();
        }
      })().catch(error => {if (!controller.signal.aborted) log.error('notification_artwork',error);});
      return () => close(entry);
    },
    clear,
    setPaused(value) {paused = value; if (paused) clear();},
    dispose() {
      disposed = true; clear();
      for (const [name, listener] of Object.entries(listeners)) ipcMain.off(name, listener);
      ipcMain.removeHandler('notification:mute');
      powerMonitor.off('lock-screen', clear); powerMonitor.off('suspend', clear);
      screen.off('display-metrics-changed', position); screen.off('display-removed', position);
      partition.webRequest.onBeforeRequest(null);
    },
  };
}
