const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  quit: () => ipcRenderer.send('quit'),
  setFullscreen: (on) => ipcRenderer.send('fullscreen', !!on),
  isFullscreen: () => ipcRenderer.invoke('is-fullscreen'),
  onFullscreen: (fn) => { ipcRenderer.on('fullscreen', (_e, on) => fn(on)); },
});
