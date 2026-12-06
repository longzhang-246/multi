'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mdcAuth', {
  getToken: () => ipcRenderer.invoke('auth:get-token'),
  refreshToken: () => ipcRenderer.invoke('auth:refresh-token'),
});
contextBridge.exposeInMainWorld('mdcDesktop', {
  chooseFolder: () => ipcRenderer.invoke('mdc:choose-folder'),
  openExternal: (url) => ipcRenderer.invoke('mdc:open-external', url),
});
contextBridge.exposeInMainWorld('mdcShell', {
  openFolder: (folder) => ipcRenderer.invoke('mdc:open-folder', folder),
});
