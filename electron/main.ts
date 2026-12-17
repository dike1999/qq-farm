import { app, BrowserWindow, dialog, shell } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const DEFAULT_PORT = Number(process.env.ADMIN_PORT) || 3007
const SERVER_START_TIMEOUT_MS = 60_000

let mainWindow: BrowserWindow | null = null
let serverProcess: ChildProcess | null = null
let quitting = false
let allowedOrigin = ''
let serverOutput: string[] = []

function serverRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'server')
    : path.resolve(__dirname, '..', 'server')
}

function clientDistRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'client', 'dist')
    : path.resolve(__dirname, '..', 'client', 'dist')
}

function windowIcon() {
  const icon = path.join(clientDistRoot(), 'icon.png')
  return fs.existsSync(icon) ? icon : undefined
}

function resolveDataDir() {
  if (process.env.FARM_DATA_DIR) return path.resolve(process.env.FARM_DATA_DIR)
  return app.isPackaged ? path.join(app.getPath('userData'), 'data') : undefined
}

function delay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function probeHealth(port: number) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return false
    const data = await response.json() as { ok?: boolean, status?: string }
    return data.ok === true && data.status === 'ok'
  }
  catch {
    return false
  }
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(port, '127.0.0.1')
  })
}

async function pickServerPort() {
  if (await probeHealth(DEFAULT_PORT)) return { port: DEFAULT_PORT, reuse: true }
  if (await isPortFree(DEFAULT_PORT)) return { port: DEFAULT_PORT, reuse: false }
  throw new Error(
    `端口 ${DEFAULT_PORT} 已被其他程序占用。请先结束占用进程，或设置 ADMIN_PORT 使用其他端口。`,
  )
}

function recordServerOutput(chunk: Buffer) {
  const text = chunk.toString()
  process.stdout.write(text)
  serverOutput.push(text)
  if (serverOutput.length > 60) serverOutput = serverOutput.slice(-60)
}

async function startServer(port: number) {
  const root = serverRoot()
  const entry = path.join(root, 'client.js')
  if (!fs.existsSync(entry)) throw new Error(`找不到服务端入口：${entry}`)

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    ADMIN_PORT: String(port),
    FARM_RUNTIME_MODE: process.env.FARM_RUNTIME_MODE || 'thread',
  }
  const dataDir = resolveDataDir()
  if (dataDir) env.FARM_DATA_DIR = dataDir

  const child = spawn(process.execPath, [entry], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  serverProcess = child
  child.stdout?.on('data', recordServerOutput)
  child.stderr?.on('data', recordServerOutput)
  child.once('exit', (code, signal) => {
    if (quitting || serverProcess !== child) return
    serverProcess = null
    showFailure(`本地服务意外退出（code=${code ?? '-'} signal=${signal ?? '-'}）`, serverOutput.join(''))
  })

  const deadline = Date.now() + SERVER_START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break
    if (await probeHealth(port)) return
    await delay(300)
  }
  throw new Error(serverOutput.join('').trim() || '本地服务启动超时')
}

function stopServer() {
  const child = serverProcess
  serverProcess = null
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  const timer = setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL')
  }, 8000)
  timer.unref()
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&#39;',
  }[char] as string))
}

function statusPage(title: string, detail = '') {
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<style>
  html,body{height:100%;margin:0;background:#0f1115;color:#e7e9ee;
    font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
  .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:32px}
  .spinner{width:36px;height:36px;border-radius:50%;border:3px solid #2b3444;border-top-color:#5aa9ff;
    animation:spin 900ms linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  h1{font-size:17px;font-weight:600;margin:0}
  pre{max-width:80vw;max-height:40vh;overflow:auto;background:#171a21;border:1px solid #262d3a;
    border-radius:10px;padding:14px;font-size:12px;line-height:1.5;color:#b7bfcc;white-space:pre-wrap}
</style></head>
<body><div class="wrap">
  <div class="spinner"></div>
  <h1>${escapeHtml(title)}</h1>
  ${detail ? `<pre>${escapeHtml(detail)}</pre>` : ''}
</div></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

function showFailure(message: string, detail = '') {
  if (!mainWindow || mainWindow.isDestroyed()) {
    dialog.showErrorBox(message, detail)
    return
  }
  void mainWindow.loadURL(statusPage(message, detail))
  mainWindow.show()
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#0f1115',
    title: 'QQ农场智能助手',
    icon: windowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  if (process.platform !== 'darwin') mainWindow.setMenuBarVisibility(false)
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => { mainWindow = null })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!allowedOrigin || new URL(url).origin === allowedOrigin) return
    event.preventDefault()
    void shell.openExternal(url)
  })
  void mainWindow.loadURL(statusPage('正在启动本地服务…'))
}

async function boot() {
  createWindow()
  try {
    if (!process.env.QQFARM_RENDERER_URL && !fs.existsSync(path.join(clientDistRoot(), 'index.html'))) {
      throw new Error(`前端尚未构建：${path.join(clientDistRoot(), 'index.html')}\n请先运行 npm run build:client`)
    }

    const { port, reuse } = await pickServerPort()
    if (!reuse) await startServer(port)

    const targetUrl = process.env.QQFARM_RENDERER_URL || `http://127.0.0.1:${port}`
    allowedOrigin = new URL(targetUrl).origin
    await mainWindow?.loadURL(targetUrl)
    mainWindow?.show()
    mainWindow?.focus()
  }
  catch (error) {
    stopServer()
    const message = error instanceof Error ? error.message : String(error)
    showFailure('本地服务启动失败', message)
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
}
else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })
  app.on('before-quit', () => {
    quitting = true
    stopServer()
  })
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(boot)
}
