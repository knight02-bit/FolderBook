const { spawn } = require('node:child_process')
const { findListeningPortsByPid, isPortListening } = require('./port.cjs')

const runtimeState = new Map()
const maxLogEntries = 400

function stripAnsiCodes(input) {
  return String(input)
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/gi, '')
    .replace(/\u009b[0-?]*[ -/]*[@-~]/gi, '')
}

function sanitizeLogMessage(message) {
  return stripAnsiCodes(message)
    .replace(/\r/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001a\u001c-\u001f\u007f]/g, '')
}

function getRuntime(projectId) {
  return runtimeState.get(projectId) || null
}

function appendLogEntry(projectId, level, message) {
  const runtime = getRuntime(projectId)

  if (!runtime || !message) {
    return []
  }

  const lines = sanitizeLogMessage(message)
    .split('\n')
    .map((line) => line.replace(/\s+$/g, ''))
    .filter((line) => line.length > 0)
    .map((line) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      level,
      message: line,
      time: new Date().toISOString()
    }))

  if (!lines.length) {
    return []
  }

  runtime.logs.push(...lines)

  if (runtime.logs.length > maxLogEntries) {
    runtime.logs.splice(0, runtime.logs.length - maxLogEntries)
  }

  return lines
}

function getRuntimeSnapshot(projectId, port) {
  const runtime = getRuntime(projectId)
  const detectedPorts = Array.isArray(runtime?.detectedPorts) ? runtime.detectedPorts : []
  const activePort = Number(port) || detectedPorts[0] || null

  return {
    pid: runtime?.pid || null,
    status: runtime?.status || 'stopped',
    startedAt: runtime?.startedAt || null,
    lastError: runtime?.lastError || '',
    portListening: Boolean(runtime?.portListening),
    detectedPorts,
    activePort,
    logCount: Array.isArray(runtime?.logs) ? runtime.logs.length : 0,
    url: activePort && runtime?.portListening ? `http://localhost:${activePort}` : ''
  }
}

function getProjectLogs(projectId) {
  const runtime = getRuntime(projectId)
  return Array.isArray(runtime?.logs) ? runtime.logs : []
}

function execCommand(command, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: process.env
    })

    let stderr = ''

    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString()
    })

    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) {
        resolve()
        return
      }

      reject(new Error(stderr || `命令执行失败，退出码 ${code}`))
    })
  })
}

function killTree(pid) {
  if (!pid) {
    return Promise.resolve()
  }

  if (process.platform === 'win32') {
    return execCommand(`taskkill /PID ${pid} /T /F`)
  }

  try {
    process.kill(-pid, 'SIGTERM')
    return Promise.resolve()
  } catch {
    return Promise.resolve()
  }
}

async function startProject(project, onRuntimeChange, onLogsChange) {
  const existing = getRuntime(project.id)

  if (existing?.child && !existing.child.killed && existing.status !== 'stopped') {
    return getRuntimeSnapshot(project.id, project.port)
  }

  if (!project.startCommand) {
    throw new Error('请先配置启动命令')
  }

  const child = spawn(project.startCommand, {
    cwd: project.path,
    shell: true,
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: process.env
  })

  const runtime = {
    child,
    pid: child.pid || null,
    status: 'starting',
    startedAt: new Date().toISOString(),
    lastError: '',
    portListening: false,
    detectedPorts: [],
    logs: []
  }

  runtimeState.set(project.id, runtime)
  appendLogEntry(project.id, 'system', `启动命令：${project.startCommand}`)
  onRuntimeChange(project.id)
  onLogsChange(project.id)

  child.stdout?.on('data', (chunk) => {
    const entries = appendLogEntry(project.id, 'stdout', chunk.toString())

    if (entries.length) {
      onLogsChange(project.id)
    }
  })

  child.stderr?.on('data', (chunk) => {
    const entries = appendLogEntry(project.id, 'stderr', chunk.toString())

    if (entries.length) {
      onLogsChange(project.id)
    }
  })

  child.on('error', (error) => {
    runtime.status = 'error'
    runtime.lastError = error.message
    appendLogEntry(project.id, 'error', error.message)
    onRuntimeChange(project.id)
    onLogsChange(project.id)
  })

  child.on('close', (code) => {
    runtime.status = code === 0 ? 'stopped' : 'error'
    runtime.child = null
    runtime.pid = null
    runtime.portListening = false
    runtime.detectedPorts = []
    runtime.lastError = code && code !== 0 ? `进程异常退出，退出码 ${code}` : runtime.lastError
    appendLogEntry(project.id, code === 0 ? 'system' : 'error', code === 0 ? '进程已停止' : `进程异常退出，退出码 ${code}`)
    onRuntimeChange(project.id)
    onLogsChange(project.id)
  })

  return getRuntimeSnapshot(project.id, project.port)
}

async function stopProject(project) {
  const runtime = getRuntime(project.id)

  if (project.stopCommand) {
    try {
      appendLogEntry(project.id, 'system', `停止命令：${project.stopCommand}`)
      await execCommand(project.stopCommand, project.path)
    } catch (error) {
      appendLogEntry(project.id, 'error', error.message)
      if (!runtime?.pid) {
        throw error
      }
    }
  }

  if (runtime?.pid) {
    await killTree(runtime.pid)
    runtime.status = 'stopped'
    runtime.child = null
    runtime.pid = null
    runtime.portListening = false
    runtime.detectedPorts = []
    appendLogEntry(project.id, 'system', '已请求停止进程')
  }

  return getRuntimeSnapshot(project.id, project.port)
}

async function refreshProjectRuntime(project) {
  const runtime = getRuntime(project.id)

  if (!runtime) {
    return {
      pid: null,
      status: 'stopped',
      startedAt: null,
      lastError: '',
        portListening: false,
        detectedPorts: [],
        activePort: Number(project.port) || null,
        url: ''
    }
  }

  const detectedPorts = runtime.pid ? await findListeningPortsByPid(runtime.pid) : []
  runtime.detectedPorts = detectedPorts

  const configuredPort = Number(project.port) || 0
  const targetPort = configuredPort || detectedPorts[0] || 0
  const portListening = targetPort ? await isPortListening(targetPort) : false
  runtime.portListening = portListening || detectedPorts.length > 0

  if (runtime.status !== 'error') {
    if (runtime.portListening) {
      runtime.status = 'running'
    } else if (runtime.child && !configuredPort) {
      runtime.status = 'running'
    } else if (runtime.child) {
      runtime.status = 'starting'
    }
  }

  return getRuntimeSnapshot(project.id, project.port)
}

module.exports = {
  startProject,
  stopProject,
  refreshProjectRuntime,
  getRuntimeSnapshot,
  getProjectLogs
}
