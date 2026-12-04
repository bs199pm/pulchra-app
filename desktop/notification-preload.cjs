const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('pulchraNotification', {
  onChange: receive => {
    const listener = (_event, items) => receive(items);
    ipcRenderer.on('notification:items', listener);
    return () => ipcRenderer.removeListener('notification:items', listener);
  },
  ready: () => ipcRenderer.send('notification:ready'),
  resize: height => ipcRenderer.send('notification:resize', height),
  action: (id, action) => ipcRenderer.send('notification:action', id, action),
  hover: value => ipcRenderer.send('notification:hover', value),
  hold: (id, value) => ipcRenderer.send('notification:hold', id, value),
  mute: (id, scope, duration) => ipcRenderer.invoke('notification:mute', id, scope, duration),
});
