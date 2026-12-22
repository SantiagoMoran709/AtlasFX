const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('deterministicFrames', {
  select: (job, list) => ipcRenderer.invoke('private-render:select', job, list),
  write: (job, index, bytes) =>
    ipcRenderer.invoke('private-render:write', job, index, bytes),
});
