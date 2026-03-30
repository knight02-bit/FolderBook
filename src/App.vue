<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'

const createDefaultForm = () => ({
  id: '',
  name: '',
  description: '',
  path: '',
  runtimeType: 'Node.js',
  startCommand: '',
  stopCommand: '',
  port: ''
})

const projects = ref([])
const loading = ref(false)
const saving = ref(false)
const testingPortId = ref('')
const activeActionId = ref('')
const storePath = ref('')
const modalVisible = ref(false)
const modalTitle = ref('新增项目')
const logsVisible = ref(false)
const logsLoading = ref(false)
const currentLogProjectId = ref('')
const currentLogProjectName = ref('')
const projectLogs = ref([])
const logsPanelRef = ref(null)
const errorMessage = ref('')
const portTestMessage = ref('')
const portTestType = ref('')
const selectedStartPreset = ref('')
const form = reactive(createDefaultForm())

const startCommandPresets = [
  { label: 'npm run dev', value: 'npm run dev' },
  { label: 'npm run server', value: 'npm run server' },
  { label: 'npm start', value: 'npm start' },
  { label: 'pnpm dev', value: 'pnpm dev' },
  { label: 'pnpm start', value: 'pnpm start' },
  { label: 'yarn dev', value: 'yarn dev' },
  { label: 'yarn start', value: 'yarn start' },
  { label: 'python app.py', value: 'python app.py' },
  { label: 'python manage.py runserver', value: 'python manage.py runserver' },
  { label: 'uvicorn main:app --reload', value: 'uvicorn main:app --reload' }
]

const summary = computed(() => {
  const running = projects.value.filter((item) => item.runtime?.status === 'running').length
  const total = projects.value.length

  return {
    total,
    running,
    stopped: Math.max(total - running, 0)
  }
})

const terminalLogText = computed(() => {
  return projectLogs.value
    .map((entry) => {
      if (entry.level === 'stdout') {
        return entry.message
      }

      return `[${entry.level}] ${entry.message}`
    })
    .join('\n')
})

function resetForm() {
  Object.assign(form, createDefaultForm())
  selectedStartPreset.value = ''
  errorMessage.value = ''
  portTestMessage.value = ''
  portTestType.value = ''
}

function fillForm(project) {
  Object.assign(form, {
    id: project.id,
    name: project.name,
    description: project.description,
    path: project.path,
    runtimeType: project.runtimeType,
    startCommand: project.startCommand,
    stopCommand: project.stopCommand,
    port: project.port || ''
  })
  selectedStartPreset.value = startCommandPresets.find((item) => item.value === project.startCommand)?.value || ''
}

function applyStartPreset() {
  if (selectedStartPreset.value) {
    form.startCommand = selectedStartPreset.value
  }
}

function showAddModal() {
  resetForm()
  modalTitle.value = '新增项目'
  modalVisible.value = true
}

function showEditModal(project) {
  resetForm()
  fillForm(project)
  modalTitle.value = '编辑项目'
  modalVisible.value = true
}

function closeModal() {
  modalVisible.value = false
}

function closeLogsModal() {
  logsVisible.value = false
}

async function loadProjects() {
  loading.value = true
  errorMessage.value = ''

  try {
    const [projectList, path] = await Promise.all([
      window.folderBook.listProjects(),
      window.folderBook.getStorePath()
    ])

    projects.value = projectList
    storePath.value = path
  } catch (error) {
    errorMessage.value = error.message || '加载项目失败'
  } finally {
    loading.value = false
  }
}

async function chooseDirectory() {
  const selectedPath = await window.folderBook.selectDirectory()

  if (selectedPath) {
    form.path = selectedPath
  }
}

async function handleSave() {
  if (!form.name || !form.path || !form.startCommand) {
    errorMessage.value = '请填写项目名称、项目路径和启动命令'
    return
  }

  saving.value = true
  errorMessage.value = ''

  try {
    await window.folderBook.saveProject({
      ...form,
      port: Number(form.port) || 0
    })

    await loadProjects()
    closeModal()
  } catch (error) {
    errorMessage.value = error.message || '保存失败'
  } finally {
    saving.value = false
  }
}

async function handleStart(project) {
  activeActionId.value = project.id
  errorMessage.value = ''

  try {
    await window.folderBook.startProject(project.id)
    await loadProjects()
  } catch (error) {
    errorMessage.value = error.message || '启动失败'
  } finally {
    activeActionId.value = ''
  }
}

async function handleStop(project) {
  activeActionId.value = project.id
  errorMessage.value = ''

  try {
    await window.folderBook.stopProject(project.id)
    await loadProjects()
  } catch (error) {
    errorMessage.value = error.message || '停止失败'
  } finally {
    activeActionId.value = ''
  }
}

async function handleTestPort(project) {
  testingPortId.value = project?.id || 'form'
  errorMessage.value = ''
  portTestMessage.value = ''
  portTestType.value = ''

  const rawPort = project?.port || form.port
  const port = Number(rawPort)

  if (!port) {
    portTestMessage.value = '请先填写有效端口'
    portTestType.value = 'warn'
    testingPortId.value = ''
    return
  }

  try {
    const result = await window.folderBook.testPort(port)

    if (result.listening) {
      portTestMessage.value = `端口 ${port} 已被服务监听`
      portTestType.value = 'error'
    } else if (result.available) {
      portTestMessage.value = `端口 ${port} 当前可用`
      portTestType.value = 'success'
    } else {
      portTestMessage.value = `端口 ${port} 已被其他进程占用`
      portTestType.value = 'error'
    }
  } catch (error) {
    portTestMessage.value = error.message || '端口检测失败'
    portTestType.value = 'error'
  } finally {
    testingPortId.value = ''
  }
}

async function openLink(project) {
  const activePort = project.runtime?.activePort || project.port

  if (!activePort) {
    return
  }

  await window.folderBook.openProjectUrl(activePort)
}

async function openLogs(project) {
  currentLogProjectId.value = project.id
  currentLogProjectName.value = project.name
  logsVisible.value = true
  logsLoading.value = true

  try {
    projectLogs.value = await window.folderBook.getProjectLogs(project.id)
  } catch (error) {
    errorMessage.value = error.message || '加载日志失败'
  } finally {
    logsLoading.value = false
  }
}

function formatPort(project) {
  if (project.runtime?.detectedPorts?.length) {
    return project.runtime.detectedPorts.join(', ')
  }

  if (project.runtime?.activePort) {
    return String(project.runtime.activePort)
  }

  if (project.port) {
    return String(project.port)
  }

  return '-'
}

function formatStatus(project) {
  const status = project.runtime?.status || 'stopped'

  if (status === 'running') {
    return '运行中'
  }

  if (status === 'starting') {
    return '启动中'
  }

  if (status === 'error') {
    return '异常'
  }

  return '已停止'
}

function statusClass(project) {
  const status = project.runtime?.status || 'stopped'
  return `status-dot status-${status}`
}

let unsubscribe = null
let unsubscribeLogs = null

onMounted(async () => {
  await loadProjects()
  unsubscribe = window.folderBook.onRuntimeStatusChange((payload) => {
    projects.value = payload
  })
  unsubscribeLogs = window.folderBook.onProjectLogsUpdate((payload) => {
    if (payload.projectId === currentLogProjectId.value) {
      projectLogs.value = payload.logs
    }
  })
})

onBeforeUnmount(() => {
  if (typeof unsubscribe === 'function') {
    unsubscribe()
  }

  if (typeof unsubscribeLogs === 'function') {
    unsubscribeLogs()
  }
})

watch(
  () => [logsVisible.value, projectLogs.value.length],
  async ([visible]) => {
    if (!visible) {
      return
    }

    await nextTick()

    if (logsPanelRef.value) {
      logsPanelRef.value.scrollTop = logsPanelRef.value.scrollHeight
    }
  }
)
</script>

<template>
  <div class="page-shell">
    <header class="hero-card">
      <div>
        <p class="eyebrow">FolderBook</p>
        <h1>本地项目统一管理台</h1>
        <p class="subtitle">集中维护项目路径、命令、端口与运行状态，适合日常本地开发环境管理。</p>
      </div>
      <div class="hero-actions">
        <button class="primary-button" @click="showAddModal">新增项目</button>
        <button class="secondary-button" @click="loadProjects" :disabled="loading">刷新状态</button>
      </div>
    </header>

    <section class="stats-grid">
      <article class="stat-card">
        <span>项目总数</span>
        <strong>{{ summary.total }}</strong>
      </article>
      <article class="stat-card">
        <span>运行中</span>
        <strong>{{ summary.running }}</strong>
      </article>
      <article class="stat-card">
        <span>已停止</span>
        <strong>{{ summary.stopped }}</strong>
      </article>
      <article class="stat-card">
        <span>配置存储</span>
        <strong class="store-path">{{ storePath || '加载中...' }}</strong>
      </article>
    </section>

    <section class="message-area">
      <p v-if="errorMessage" class="message error">{{ errorMessage }}</p>
      <p v-if="portTestMessage" :class="['message', portTestType]">{{ portTestMessage }}</p>
    </section>

    <section class="table-card">
      <div class="table-header">
        <h2>项目列表</h2>
        <span>{{ loading ? '正在加载...' : `共 ${projects.length} 个项目` }}</span>
      </div>

      <div class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>项目名称</th>
              <th>项目描述</th>
              <th>本地路径</th>
              <th>运行环境</th>
              <th>状态</th>
              <th>端口</th>
              <th>操作区</th>
            </tr>
          </thead>
          <tbody v-if="projects.length">
            <tr v-for="project in projects" :key="project.id">
              <td>{{ project.name }}</td>
              <td>{{ project.description || '-' }}</td>
              <td class="path-cell">{{ project.path }}</td>
              <td>{{ project.runtimeType }}</td>
              <td>
                <div class="status-cell">
                  <span :class="statusClass(project)"></span>
                  <span>{{ formatStatus(project) }}</span>
                </div>
              </td>
              <td>
                <button
                  v-if="project.runtime?.url"
                  class="link-button"
                  @click="openLink(project)"
                >
                  {{ formatPort(project) }}
                </button>
                <span v-else>{{ formatPort(project) }}</span>
              </td>
              <td>
                <div class="action-row">
                  <button class="primary-button" @click="handleStart(project)" :disabled="activeActionId === project.id">
                    启动
                  </button>
                  <button class="secondary-button" @click="handleStop(project)" :disabled="activeActionId === project.id">
                    停止
                  </button>
                  <button class="secondary-button" @click="showEditModal(project)">编辑</button>
                  <button class="secondary-button" @click="handleTestPort(project)" :disabled="testingPortId === project.id">
                    测端口
                  </button>
                  <button class="secondary-button" @click="openLogs(project)">
                    日志
                  </button>
                  <button
                    v-if="project.runtime?.url"
                    class="secondary-button"
                    @click="openLink(project)"
                  >
                    直达
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
          <tbody v-else>
            <tr>
              <td colspan="7">
                <div class="empty-state">
                  <h3>还没有项目</h3>
                  <p>点击右上角“新增项目”开始配置本地开发项目。</p>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div v-if="modalVisible" class="modal-mask">
      <div class="modal-card">
        <div class="modal-header">
          <h2>{{ modalTitle }}</h2>
          <button class="ghost-button" @click="closeModal">关闭</button>
        </div>

        <div class="form-grid">
          <label>
            <span>项目名称</span>
            <input v-model.trim="form.name" type="text" placeholder="例如：官网前端" />
          </label>
          <label>
            <span>运行环境</span>
            <select v-model="form.runtimeType">
              <option>Node.js</option>
              <option>Python</option>
              <option>Java</option>
              <option>自定义</option>
            </select>
          </label>
          <label class="field-span-2">
            <span>项目描述</span>
            <input v-model.trim="form.description" type="text" placeholder="补充项目用途、环境说明等" />
          </label>
          <label class="field-span-2">
            <span>本地路径</span>
            <div class="path-input-group">
              <input v-model.trim="form.path" type="text" placeholder="选择或粘贴本地目录" />
              <button class="secondary-button" @click="chooseDirectory">选择文件夹</button>
            </div>
          </label>
          <label class="field-span-2">
            <span>启动命令</span>
            <div class="command-input-group">
              <select v-model="selectedStartPreset" @change="applyStartPreset">
                <option value="">选择常用命令</option>
                <option
                  v-for="preset in startCommandPresets"
                  :key="preset.value"
                  :value="preset.value"
                >
                  {{ preset.label }}
                </option>
              </select>
              <input v-model.trim="form.startCommand" type="text" placeholder="例如：npm run dev" />
            </div>
          </label>
          <label class="field-span-2">
            <span>停止命令</span>
            <input v-model.trim="form.stopCommand" type="text" placeholder="例如：npm run stop 或留空" />
          </label>
          <label>
            <span>绑定端口</span>
            <input v-model.trim="form.port" type="number" min="0" placeholder="例如：3000" />
          </label>
          <div class="port-actions">
            <span>保存前可先检测端口占用。</span>
            <button class="secondary-button" @click="handleTestPort()" :disabled="testingPortId === 'form'">
              测试端口
            </button>
          </div>
        </div>

        <div class="modal-footer">
          <button class="secondary-button" @click="closeModal">取消</button>
          <button class="primary-button" @click="handleSave" :disabled="saving">
            {{ saving ? '保存中...' : '保存项目' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="logsVisible" class="modal-mask">
      <div class="modal-card logs-modal-card">
        <div class="modal-header">
          <div>
            <h2>{{ currentLogProjectName }} 日志</h2>
            <p class="logs-subtitle">实时查看启动输出、错误信息与停止记录</p>
          </div>
          <button class="ghost-button" @click="closeLogsModal">关闭</button>
        </div>

        <div class="logs-toolbar">
          <span>日志条数：{{ projectLogs.length }}</span>
          <span>项目 ID：{{ currentLogProjectId || '-' }}</span>
        </div>

        <div ref="logsPanelRef" class="logs-panel">
          <div v-if="logsLoading" class="logs-empty">正在加载日志...</div>
          <div v-else-if="!projectLogs.length" class="logs-empty">当前还没有日志，启动项目后会在这里显示输出。</div>
          <pre v-else class="terminal-output">{{ terminalLogText }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>
