const { app } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

const dataFileName = 'projects.json'
let cachedStorePath = ''

function getPreferredStoreDir() {
  return app.getPath('userData')
}

function getFallbackStoreDir() {
  return path.join(process.cwd(), '.folderbook-data')
}

function getCandidateStorePaths() {
  return [
    path.join(getPreferredStoreDir(), dataFileName),
    path.join(getFallbackStoreDir(), dataFileName)
  ]
}

async function ensureWritableDirectory(directoryPath) {
  await fs.mkdir(directoryPath, { recursive: true })
  const probeFile = path.join(directoryPath, `.write-test-${process.pid}.tmp`)
  await fs.writeFile(probeFile, 'ok', 'utf-8')
  await fs.unlink(probeFile)
}

async function initializeStoreFile(storePath) {
  try {
    await fs.access(storePath)
  } catch {
    await fs.writeFile(storePath, JSON.stringify({ projects: [] }, null, 2), 'utf-8')
  }
}

function isPermissionError(error) {
  return ['EPERM', 'EACCES'].includes(error?.code)
}

async function resolveStorePath() {
  if (cachedStorePath) {
    return cachedStorePath
  }

  const candidates = getCandidateStorePaths()
  let lastError = null

  for (const candidate of candidates) {
    try {
      await ensureWritableDirectory(path.dirname(candidate))
      await initializeStoreFile(candidate)
      cachedStorePath = candidate
      return candidate
    } catch (error) {
      lastError = error
    }
  }

  throw new Error(lastError?.message || '无法初始化本地存储文件')
}

function getStorePath() {
  return cachedStorePath || path.join(getPreferredStoreDir(), dataFileName)
}

async function ensureStoreFile() {
  return resolveStorePath()
}

async function readProjects() {
  const storePath = await ensureStoreFile()
  const raw = await fs.readFile(storePath, 'utf-8')
  const parsed = JSON.parse(raw || '{"projects":[]}')

  return Array.isArray(parsed.projects) ? parsed.projects : []
}

async function writeProjects(projects) {
  const payload = JSON.stringify({ projects }, null, 2)
  const candidates = cachedStorePath
    ? [cachedStorePath, ...getCandidateStorePaths().filter((item) => item !== cachedStorePath)]
    : getCandidateStorePaths()
  let lastError = null

  for (const candidate of candidates) {
    const tempPath = `${candidate}.${process.pid}.tmp`

    try {
      await ensureWritableDirectory(path.dirname(candidate))
      await initializeStoreFile(candidate)
      await fs.writeFile(tempPath, payload, 'utf-8')
      await fs.rename(tempPath, candidate)
      cachedStorePath = candidate
      return
    } catch (error) {
      lastError = error

      try {
        await fs.unlink(tempPath)
      } catch {}

      if (!isPermissionError(error)) {
        continue
      }
    }
  }

  throw new Error(lastError?.message || '写入项目配置失败')
}

function normalizeProject(input) {
  return {
    id: input.id || crypto.randomUUID(),
    name: String(input.name || '').trim(),
    description: String(input.description || '').trim(),
    path: String(input.path || '').trim(),
    runtimeType: String(input.runtimeType || '自定义').trim(),
    startCommand: String(input.startCommand || '').trim(),
    stopCommand: String(input.stopCommand || '').trim(),
    port: Number(input.port) || 0,
    updatedAt: new Date().toISOString(),
    createdAt: input.createdAt || new Date().toISOString()
  }
}

async function saveProject(input) {
  const projects = await readProjects()
  const normalized = normalizeProject(input)
  const index = projects.findIndex((item) => item.id === normalized.id)

  if (index >= 0) {
    projects[index] = {
      ...projects[index],
      ...normalized,
      createdAt: projects[index].createdAt || normalized.createdAt
    }
  } else {
    projects.push(normalized)
  }

  await writeProjects(projects)
  return normalized
}

module.exports = {
  readProjects,
  saveProject,
  writeProjects,
  getStorePath,
  resolveStorePath
}
