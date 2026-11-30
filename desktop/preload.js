'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('visualConsole', {
  open: (sessionId) => ipcRenderer.invoke('visual:open', sessionId),
  list: () => ipcRenderer.invoke('visual:list'),
});

// 凭据只通过 IPC 交给当前窗口，不进入 URL、Referer 或 EventSource query。
contextBridge.exposeInMainWorld('mdcAuth', {
  getToken: () => ipcRenderer.invoke('auth:get-token'),
  refreshToken: () => ipcRenderer.invoke('auth:refresh-token'),
});

contextBridge.exposeInMainWorld('mdcDesktop', {
  chooseFolder: () => ipcRenderer.invoke('mdc:choose-folder'),
  openSettings: () => ipcRenderer.invoke('mdc:open-settings'),
  openExternal: (url) => ipcRenderer.invoke('mdc:open-external', url),
});

contextBridge.exposeInMainWorld('mdcShell', {
  openFolder: (folder) => ipcRenderer.invoke('mdc:open-folder', folder),
});
