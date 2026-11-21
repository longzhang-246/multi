'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('visualConsole', {
  open: (sessionId) => ipcRenderer.invoke('visual:open', sessionId),
  list: () => ipcRenderer.invoke('visual:list'),
});
