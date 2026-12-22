const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  openPdf: () => ipcRenderer.invoke('dialog:open-pdf'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('window:set-always-on-top', enabled),
  getAlwaysOnTop: () => ipcRenderer.invoke('window:get-always-on-top'),
  getAiStatus: () => ipcRenderer.invoke('ai:get-status'),
  askAboutPage: (payload) => ipcRenderer.invoke('ai:ask-page', payload),
  highlightKeyPoints: (payload) => ipcRenderer.invoke('ai:highlight-key-points', payload),
  generateDiagram: (payload) => ipcRenderer.invoke('ai:generate-diagram', payload),
  insertDiagramPage: (payload) => ipcRenderer.invoke('pdf:insert-diagram-page', payload),
});

