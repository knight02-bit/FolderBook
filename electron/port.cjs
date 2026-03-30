const net = require('node:net')
const { execFile } = require('node:child_process')

function isPortAvailable(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer()

    server.once('error', () => {
      resolve(false)
    })

    server.once('listening', () => {
      server.close(() => resolve(true))
    })

    server.listen(port, host)
  })
}

function isPortListening(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = new net.Socket()

    socket.setTimeout(1200)

    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })

    socket.once('timeout', () => {
      socket.destroy()
      resolve(false)
    })

    socket.once('error', () => {
      socket.destroy()
      resolve(false)
    })

    socket.connect(port, host)
  })
}

function execFileAsync(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message))
        return
      }

      resolve(stdout)
    })
  })
}

function normalizePortList(ports) {
  return [...new Set(ports.filter((item) => Number.isInteger(item) && item > 0))].sort((a, b) => a - b)
}

async function findListeningPortsByPid(pid) {
  const processId = Number(pid)

  if (!processId) {
    return []
  }

  if (process.platform === 'win32') {
    const command = `
      $root = ${processId}
      $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
      $queue = New-Object System.Collections.Generic.Queue[int]
      $seen = New-Object 'System.Collections.Generic.HashSet[int]'
      $result = New-Object System.Collections.Generic.List[int]
      $queue.Enqueue($root)
      while ($queue.Count -gt 0) {
        $current = $queue.Dequeue()
        if (-not $seen.Add($current)) { continue }
        $result.Add($current)
        foreach ($child in $all) {
          if ($child.ParentProcessId -eq $current) {
            $queue.Enqueue([int]$child.ProcessId)
          }
        }
      }
      $pids = $result | Sort-Object -Unique
      Get-NetTCPConnection -State Listen |
        Where-Object { $pids -contains $_.OwningProcess } |
        Select-Object -ExpandProperty LocalPort |
        Sort-Object -Unique
    `.trim()

    const stdout = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', command])
    return normalizePortList(
      stdout
        .split(/\r?\n/)
        .map((item) => Number(item.trim()))
    )
  }

  try {
    const stdout = await execFileAsync('lsof', ['-Pan', '-p', String(processId), '-iTCP', '-sTCP:LISTEN'])
    const ports = stdout
      .split(/\r?\n/)
      .map((line) => {
        const match = line.match(/:(\d+)\s+\(LISTEN\)$/)
        return match ? Number(match[1]) : null
      })
      .filter((item) => item !== null)

    return normalizePortList(ports)
  } catch {
    return []
  }
}

module.exports = {
  isPortAvailable,
  isPortListening,
  findListeningPortsByPid
}
