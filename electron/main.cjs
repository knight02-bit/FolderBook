const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { readProjects, saveProject, resolveStorePath } = require('./store.cjs')
const { isPortAvailable, isPortListening } = require('./port.cjs')
const { getProjectLogs, startProject, stopProject, refreshProjectRuntime } = require('./processManager.cjs')

let mainWindow = null
let runtimeTimer = null

function getProjectUrl(port) {
  return `http://localhost:${port}`
}

async function enrichProjects() {
  const projects = await readProjects()
  const enriched = await Promise.all(
    projects.map(async (project) => {
      const runtime = await refreshProjectRuntime(project)
      const configuredPortListening = project.port ? await isPortListening(project.port) : false
      const detectedActivePort = runtime.activePort || Number(project.port) || null
      const status = runtime.status === 'stopped' && configuredPortListening ? 'running' : runtime.status

      return {
        ...project,
        runtime: {
          ...runtime,
          portListening: runtime.portListening || configuredPortListening,
          status,
          activePort: detectedActivePort,
          url: detectedActivePort && (runtime.portListening || configuredPortListening) ? getProjectUrl(detectedActivePort) : ''
        }
      }
    })
  )

  return enriched
}

async function broadcastRuntimeStatus() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return
  }

  const projects = await enrichProjects()
  mainWindow.webContents.send('runtime:statusChanged', projects)
}

function broadcastProjectLogs(projectId) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return
  }

  mainWindow.webContents.send('logs:updated', {
    projectId,
    logs: getProjectLogs(projectId)
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173'
  const prodUrl = path.join(__dirname, '..', 'dist', 'index.html')
  const hasBuiltRenderer = fs.existsSync(prodUrl)

  if (app.isPackaged || hasBuiltRenderer) {
    mainWindow.loadFile(prodUrl)
  } else {
    mainWindow.loadURL(devUrl)
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })
}

function startRuntimePolling() {
  if (runtimeTimer) {
    clearInterval(runtimeTimer)
  }

  runtimeTimer = setInterval(() => {
    broadcastRuntimeStatus().catch(() => {})
  }, 3000)
}

app.whenReady().then(() => {
  createWindow()
  startRuntimePolling()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  if (runtimeTimer) {
    clearInterval(runtimeTimer)
  }
})

ipcMain.handle('projects:list', async () => {
  return enrichProjects()
})

ipcMain.handle('projects:save', async (_, project) => {
  if (!project.name || !project.path || !project.startCommand) {
    throw new Error('项目名称、路径和启动命令不能为空')
  }

  if (project.port) {
    const portNumber = Number(project.port)
    const available = await isPortAvailable(portNumber)
    const projects = await readProjects()
    const existing = projects.find((item) => item.port === portNumber && item.id !== project.id)
    const current = projects.find((item) => item.id === project.id)
    const samePortAsCurrent = current?.port === portNumber

    if (!available && !existing && !samePortAsCurrent) {
      throw new Error(`端口 ${project.port} 已被占用`)
    }
  }

  const saved = await saveProject({
    ...project,
    port: Number(project.port) || 0
  })

  await broadcastRuntimeStatus()
  return saved
})

ipcMain.handle('projects:start', async (_, projectId) => {
  const projects = await readProjects()
  const project = projects.find((item) => item.id === projectId)

  if (!project) {
    throw new Error('未找到目标项目')
  }

  if (project.port) {
    const available = await isPortAvailable(project.port)
    if (!available) {
      throw new Error(`端口 ${project.port} 当前已被占用`)
    }
  }

  const runtime = await startProject(
    project,
    () => {
      broadcastRuntimeStatus().catch(() => {})
    },
    (targetProjectId) => {
      broadcastProjectLogs(targetProjectId)
    }
  )

  await broadcastRuntimeStatus()
  return runtime
})

ipcMain.handle('projects:stop', async (_, projectId) => {
  const projects = await readProjects()
  const project = projects.find((item) => item.id === projectId)

  if (!project) {
    throw new Error('未找到目标项目')
  }

  const runtime = await stopProject(project)
  await broadcastRuntimeStatus()
  return runtime
})

ipcMain.handle('ports:test', async (_, port) => {
  const portNumber = Number(port)
  const available = await isPortAvailable(portNumber)
  const listening = await isPortListening(portNumber)

  return {
    port: portNumber,
    available,
    listening
  }
})

ipcMain.handle('system:selectDirectory', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory']
  })

  if (result.canceled) {
    return ''
  }

  return result.filePaths[0] || ''
})

ipcMain.handle('system:openProjectUrl', async (_, port) => {
  if (!port) {
    throw new Error('端口无效')
  }

  const url = getProjectUrl(port)
  await shell.openExternal(url)
  return url
})

ipcMain.handle('system:getStorePath', async () => {
  return resolveStorePath()
})

ipcMain.handle('projects:getLogs', async (_, projectId) => {
  return getProjectLogs(projectId)
})
