const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pomodoroAPI', {
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (data) => ipcRenderer.invoke('save-settings', data),
  notify: (title, body) => ipcRenderer.send('notify', title, body),
  updateTrayTooltip: (text) => ipcRenderer.send('update-tray-tooltip', text),
  updateTrayMenu: (state) => ipcRenderer.send('update-tray-menu', state),

  // Window controls
  minimizeWindow: () => ipcRenderer.send('window-minimize'),
  closeWindow: () => ipcRenderer.send('window-close'),

  // Listen for tray menu actions
  onTrayAction: (callback) => {
    ipcRenderer.on('tray-action', (event, action) => callback(action));
  },
});
