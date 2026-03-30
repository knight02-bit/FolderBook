const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('folderBook', {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  saveProject: (project) => ipcRenderer.invoke('projects:save', project),
  selectDirectory: () => ipcRenderer.invoke('system:selectDirectory'),
  testPort: (port) => ipcRenderer.invoke('ports:test', port),
  startProject: (projectId) => ipcRenderer.invoke('projects:start', projectId),
  stopProject: (projectId) => ipcRenderer.invoke('projects:stop', projectId),
  getProjectLogs: (projectId) => ipcRenderer.invoke('projects:getLogs', projectId),
  openProjectUrl: (port) => ipcRenderer.invoke('system:openProjectUrl', port),
  getStorePath: () => ipcRenderer.invoke('system:getStorePath'),
  onRuntimeStatusChange: (callback) => {
    const listener = (_, payload) => callback(payload)
    ipcRenderer.on('runtime:statusChanged', listener)
    return () => ipcRenderer.removeListener('runtime:statusChanged', listener)
  },
  onProjectLogsUpdate: (callback) => {
    const listener = (_, payload) => callback(payload)
    ipcRenderer.on('logs:updated', listener)
    return () => ipcRenderer.removeListener('logs:updated', listener)
  }
})
