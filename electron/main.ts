import { app, BrowserWindow, dialog, Menu, nativeImage, shell, Tray } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const DEFAULT_PORT = Number(process.env.ADMIN_PORT) || 3007
const SERVER_START_TIMEOUT_MS = 60_000
const DESKTOP_LOG_RETENTION_DAYS = 3

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let serverProcess: ChildProcess | null = null
let quitting = false
let allowedOrigin = ''
let serverUrl = ''
let serverOutput: string[] = []

app.setName('QQ农场智能助手')

function desktopLogFile(date = new Date()) {
  const key = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
  return path.join(app.getPath('logs'), `desktop-${key}.log`)
}

function cleanupDesktopLogs() {
  try {
    const dir = app.getPath('logs')
    const cutoff = Date.now() - DESKTOP_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000
    for (const entry of fs.readdirSync(dir)) {
      if (!/^desktop-\d{4}-\d{2}-\d{2}\.log$/.test(entry)) continue
      const file = path.join(dir, entry)
      if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file)
    }
  }
  catch {}
}

function logDesktop(level: 'info' | 'warn' | 'error', message: string, meta?: unknown) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    module: 'desktop',
    message,
    ...(meta === undefined ? {} : { meta }),
  })
  process.stdout.write(`${line  }\n`)
  try {
    fs.appendFileSync(desktopLogFile(), `${line  }\n`, 'utf8')
  }
  catch {}
}

function uiStateFile() {
  return path.join(app.getPath('userData'), 'desktop-ui.json')
}

function readWindowBackground() {
  try {
    const value = JSON.parse(fs.readFileSync(uiStateFile(), 'utf8')) as { backgroundColor?: unknown }
    const color = String(value.backgroundColor || '')
    if (/^#[0-9a-f]{6}$/i.test(color)) return color
  }
  catch {}
  return '#f4f7fb'
}

function saveWindowBackground(color: string) {
  const normalized = String(color || '').trim()
  if (!/^#[0-9a-f]{6}$/i.test(normalized)) return
  if (normalized === readWindowBackground()) return
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(uiStateFile(), JSON.stringify({ backgroundColor: normalized }), 'utf8')
  }
  catch {}
}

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
  const icon = appIconPath()
  return fs.existsSync(icon) ? icon : undefined
}

function appIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'client', 'dist', 'icon.png')
    : path.resolve(__dirname, '..', 'client', 'public', 'icon.png')
}

function dockIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'client', 'dist', 'icon-mac.png')
    : path.resolve(__dirname, '..', 'client', 'public', 'icon-mac.png')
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

function randomPort() {
  return 20_000 + Math.floor(Math.random() * 20_000)
}

async function pickServerPort() {
  if (!app.isPackaged && await probeHealth(DEFAULT_PORT)) return { port: DEFAULT_PORT, reuse: true }
  if (process.env.ADMIN_PORT || !app.isPackaged) {
    if (await isPortFree(DEFAULT_PORT)) return { port: DEFAULT_PORT, reuse: false }
    throw new Error(
      `端口 ${DEFAULT_PORT} 已被其他程序占用。请先结束占用进程，或设置 ADMIN_PORT 使用其他端口。`,
    )
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    const port = randomPort()
    if (await isPortFree(port)) return { port, reuse: false }
  }
  throw new Error('找不到可用的本地端口，请稍后重试。')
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
    FARM_DESKTOP_LOG_DIR: app.getPath('logs'),
  }
  const dataDir = resolveDataDir()
  if (dataDir) env.FARM_DATA_DIR = dataDir
  if (app.isPackaged) env.FARM_DESKTOP_PACKAGED = '1'

  logDesktop('info', 'starting local server', { entry, port, dataDir: dataDir || '(repo server/data)' })
  const child = spawn(process.execPath, [entry], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  serverProcess = child
  logDesktop('info', 'server process spawned', { pid: child.pid, port })
  child.stdout?.on('data', recordServerOutput)
  child.stderr?.on('data', recordServerOutput)
  child.once('exit', (code, signal) => {
    if (quitting || serverProcess !== child) return
    serverProcess = null
    logDesktop('error', 'server process exited unexpectedly', { code, signal })
    showFailure(`本地服务意外退出（code=${code ?? '-'} signal=${signal ?? '-'}）`, serverOutput.join(''))
  })

  const deadline = Date.now() + SERVER_START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break
    if (await probeHealth(port)) {
      logDesktop('info', 'server health check passed', { port })
      return
    }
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

function killServerNow() {
  const child = serverProcess
  serverProcess = null
  if (!child || child.exitCode !== null) return
  try { child.kill('SIGKILL') }
  catch {}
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
  if (process.platform === 'darwin') app.dock?.show()
  void mainWindow.loadURL(statusPage(message, detail))
  mainWindow.show()
}

function showWindow() {
  if (process.platform === 'darwin') app.dock?.show()
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    if (serverUrl) void mainWindow?.loadURL(serverUrl)
    refreshTrayMenu()
    return
  }
  mainWindow.show()
  mainWindow.focus()
  refreshTrayMenu()
}

function hideWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.hide()
  if (process.platform === 'darwin') app.dock?.hide()
  refreshTrayMenu()
}

function isWindowVisible() {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible())
}

function refreshTrayMenu() {
  if (!tray) return
  const visible = isWindowVisible()
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示主界面', enabled: !visible, click: () => showWindow() },
    { label: '隐藏窗口', enabled: visible, click: () => hideWindow() },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        quitting = true
        app.quit()
      },
    },
  ]))
}

function createTray() {
  if (tray) return
  const iconPath = appIconPath()
  let image = nativeImage.createFromPath(iconPath)
  if (image.isEmpty()) {
    logDesktop('warn', 'tray icon missing', { iconPath })
    image = nativeImage.createEmpty()
  }
  else if (process.platform === 'darwin') {
    image = image.resize({ width: 22, height: 22 })
  }

  tray = new Tray(image)
  tray.setToolTip('QQ农场智能助手')
  refreshTrayMenu()
  logDesktop('info', 'tray created', { iconPath })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: readWindowBackground(),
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
  mainWindow.on('show', () => refreshTrayMenu())
  mainWindow.on('hide', () => refreshTrayMenu())
  mainWindow.on('closed', () => {
    mainWindow = null
    logDesktop('info', 'window closed')
    if (!quitting && process.platform === 'darwin') app.dock?.hide()
    refreshTrayMenu()
  })
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    hideWindow()
    logDesktop('info', 'window hidden to tray')
  })
  mainWindow.webContents.on('did-finish-load', () => {
    logDesktop('info', 'renderer loaded', { url: mainWindow?.webContents.getURL() })
    if (!mainWindow) return
    void mainWindow.webContents.executeJavaScript(
      'getComputedStyle(document.documentElement).getPropertyValue("--theme-bg").trim()',
    ).then((color) => {
      if (typeof color === 'string') saveWindowBackground(color)
    }).catch(() => {})
  })
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    logDesktop('error', 'renderer load failed', { errorCode, errorDescription, validatedURL })
    showFailure('页面加载失败', `${errorDescription}（${errorCode}）\n${validatedURL}`)
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!allowedOrigin || new URL(url).origin === allowedOrigin) return
    event.preventDefault()
    void shell.openExternal(url)
  })
}

async function boot() {
  cleanupDesktopLogs()
  logDesktop('info', 'desktop boot', { packaged: app.isPackaged, version: app.getVersion() })
  if (process.platform === 'darwin') {
    const dockImage = nativeImage.createFromPath(dockIconPath())
    if (!dockImage.isEmpty()) app.dock?.setIcon(dockImage)
  }
  createTray()
  createWindow()
  try {
    if (!process.env.QQFARM_RENDERER_URL && !fs.existsSync(path.join(clientDistRoot(), 'index.html'))) {
      throw new Error(`前端尚未构建：${path.join(clientDistRoot(), 'index.html')}\n请先运行 npm run build:client`)
    }

    const { port, reuse } = await pickServerPort()
    if (!reuse) await startServer(port)

    const targetUrl = process.env.QQFARM_RENDERER_URL || `http://127.0.0.1:${port}`
    allowedOrigin = new URL(targetUrl).origin
    serverUrl = targetUrl
    refreshTrayMenu()
    await mainWindow?.loadURL(targetUrl)
    logDesktop('info', 'renderer target opened', { url: targetUrl })
    mainWindow?.show()
    mainWindow?.focus()
  }
  catch (error) {
    stopServer()
    const message = error instanceof Error ? error.message : String(error)
    logDesktop('error', 'desktop boot failed', { message })
    showFailure('本地服务启动失败', message)
  }
}

process.on('uncaughtException', (error) => {
  logDesktop('error', 'uncaught exception', { message: error.message, stack: error.stack })
})
process.on('unhandledRejection', (reason) => {
  logDesktop('error', 'unhandled rejection', { reason: String(reason) })
})
process.on('exit', () => killServerNow())
process.once('SIGTERM', () => {
  quitting = true
  logDesktop('warn', 'received SIGTERM')
  killServerNow()
  process.exit(0)
})
process.once('SIGINT', () => {
  quitting = true
  logDesktop('warn', 'received SIGINT')
  killServerNow()
  process.exit(0)
})

if (!app.requestSingleInstanceLock()) {
  app.quit()
}
else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore()
    showWindow()
  })
  app.on('before-quit', () => {
    quitting = true
    logDesktop('info', 'app quitting')
    stopServer()
  })
  app.on('will-quit', () => {
    tray?.destroy()
    tray = null
  })
  app.on('window-all-closed', () => {
    // 托盘常驻：窗口关闭只是隐藏，服务继续运行。
  })
  app.on('activate', () => showWindow())
  app.whenReady().then(boot)
}
