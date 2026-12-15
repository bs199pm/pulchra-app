import {uiOrigin} from './origin.mjs';
import {randomUUID} from 'node:crypto';

// Keep native sources in the main process and grant only an explicitly selected source.
export function installScreenSharing(window, origin, {desktopCapturer, ipcMain, log, BrowserWindow, screen}) {
  let pending = null;
  let selected = null;
  let outline = null;
  const clearOutline = () => { if (outline && !outline.isDestroyed()) outline.destroy(); outline = null; };
  const reset = () => { pending?.finish(); selected = null; clearOutline(); };
  const trusted = frame => !window.isDestroyed() && frame === window.webContents.mainFrame
    && URL.canParse(frame?.url) && uiOrigin(frame.url) === origin;
  ipcMain.handle('desktop:screen-share-indicator', async (event, requestId, active) => {
    if (!trusted(event.senderFrame) || event.sender !== window.webContents || selected?.id !== requestId || typeof active !== 'boolean') return false;
    clearOutline();
    if (!active) { selected = null; return true; }
    const display = selected.source.id.startsWith('screen:')
      ? screen?.getAllDisplays().find(item => String(item.id) === selected.source.display_id) : null;
    if (!display) return true;
    const border = new BrowserWindow({...display.bounds, frame: false, transparent: true, show: false,
      focusable: false, skipTaskbar: true, resizable: false, hasShadow: false,
      webPreferences: {devTools: false, sandbox: true, contextIsolation: true, nodeIntegration: false}});
    outline = border;
    border.setIgnoreMouseEvents(true);
    border.setAlwaysOnTop(true, 'screen-saver');
    border.setContentProtection(true);
    try {
      await border.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>html{box-sizing:border-box;height:100%;border:3px solid #ef4444;background:transparent}body{margin:0}</style></head><body></body></html>'));
      if (outline === border && !border.isDestroyed()) border.showInactive();
    } catch (error) { if (!border.isDestroyed()) log.error('screen_share_outline', error); }
    return true;
  });
  ipcMain.handle('desktop:screen-share-select', (event, requestId, sourceId) => {
    if (!trusted(event.senderFrame) || event.sender !== window.webContents || pending?.id !== requestId) return false;
    const source = sourceId === null ? null : pending.sources.find(item => item.id === sourceId);
    if (sourceId !== null && !source) return false;
    if (source) selected = {id: requestId, source};
    pending.finish(source);
    return true;
  });
  window.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) reset();
  });
  window.on('closed', () => { reset(); ipcMain.removeHandler('desktop:screen-share-select'); ipcMain.removeHandler('desktop:screen-share-indicator'); });
  window.webContents.on('render-process-gone', reset);
  window.webContents.session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!trusted(request.frame) || !URL.canParse(request.securityOrigin) || uiOrigin(request.securityOrigin) !== origin
      || !request.userGesture || !request.videoRequested || pending) { callback({}); return; }
    const state = {id: randomUUID(), sources: [], finish: null};
    state.finish = source => {
      if (pending !== state) return;
      pending = null;
      try { callback(source && trusted(request.frame) ? {video: source, ...(request.audioRequested && process.platform === 'win32' ? {audio: 'loopback'} : {})} : {}); }
      catch (error) { log.error('screen_share_callback', error); }
    };
    pending = state;
    try {
      state.sources = await desktopCapturer.getSources({types: ['screen', 'window'], thumbnailSize: {width: 480, height: 270}});
      if (pending !== state) return;
      if (!trusted(request.frame)) { state.finish(); return; }
      if (!state.sources.length) throw new Error('screen_share_no_sources');
      window.webContents.send('desktop:screen-share-sources', {requestId: state.id, sources: state.sources.map(source => ({
        id: source.id, name: source.name, kind: source.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnail: source.thumbnail.isEmpty() ? null : source.thumbnail.toDataURL(),
      }))});
    } catch (error) { log.error('screen_share_selection', error); state.finish(); }
  });
}
