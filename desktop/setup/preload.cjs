const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('setup', {
    interfaceError: message => ipcRenderer.invoke('setup:action', 'interface-error', message),
    state: () => ipcRenderer.invoke('setup:action', 'state'),
    install: options => ipcRenderer.invoke('setup:action', 'install', options),
    remove: () => ipcRenderer.invoke('setup:action', 'remove'),
    portable: () => ipcRenderer.invoke('setup:action', 'portable'),
    openBrowser: () => ipcRenderer.invoke('setup:action', 'open-browser'),
    finish: () => ipcRenderer.invoke('setup:action', 'finish'),
    progress: receive => ipcRenderer.on('setup:progress', (_event, message) => receive(message))
});
