import { app, BrowserWindow, screen, session, shell, ipcMain, dialog, nativeImage, Notification, systemPreferences, crashReporter, Menu, clipboard, net, protocol } from 'electron'
import path from 'path'
import fs from 'fs'
import os from 'os'
import http from 'http'
import { PythonBackend, BackendError } from './python-manager'
import { getServerConfig, setServerConfig, ServerConfig } from './server-config'
import { buildAppMenu } from './menu'
import { createTray, destroyTray, getTray } from './tray'
import { initUpdater, checkForUpdates, startDownload, quitAndInstall, setUpdateLanguage, setUpdateFeedQuery, setUpdateStatusListener } from './updater'
import type { UpdateStatus } from './updater'
import { setupThemeIPC, loadAppConfig } from './themes'
import {
  DEFAULT_WEB_URL,
  buildFallbackUrl,
  decideNavigation,
  decideWindowOpen,
  originOf,
  permissionAllowed,
  resolveLaunchMode,
  sanitizeDownloadFilename,
  shouldClearSession,
  webRouteUrl,
  normalizeServerUrl,
  isLegacyWindows,
  type LaunchDecision,
  type ServerMode,
} from './web-mode'
import { setupHttpRelayIPC } from './http-relay'
import { allowBackendFraming } from './frame-headers'
import { exportImage, exportPdf } from './export'
import { setupScreenshotIPC } from './screenshot'
import {
  setupAppIconIPC,
  applyCachedAppIcon,
  applyCachedAppName,
  repairWindowsShortcuts,
  getRuntimeAppIcon,
} from './app-icon'

// Excalidraw fetches its font subsets itself. Over file:// Chromium's fetch
// cannot read local files, so the production renderer loads them through this
// privileged scheme instead; dev keeps using the Vite middleware.
protocol.registerSchemesAsPrivileged([{
  scheme: 'cowasset',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

// Where the packaged backend keeps its writable data (config.json, run.log).
// Kept in sync with COW_DATA_DIR in python-manager.ts so the desktop shell
// writes its own diagnostics into the SAME run.log the "open log folder" button
// reveals and the in-app Logs page tails — one place to look for both layers.
const COW_DATA_DIR = path.join(os.homedir(), '.cow')

// Mirror the main process's console output and any uncaught crash to run.log.
// Packaged builds have no terminal, so every console.log/error and every
// Electron-layer crash (renderer/GPU gone, main-process exception) used to
// vanish: the backend's run.log covered Python failures, but a white screen or
// a silent app quit left nothing behind. This closes that gap without a crash
// server — the evidence lands locally where the user can already find it.
function initDesktopLogging(): void {
  let stream: fs.WriteStream | null = null
  try {
    fs.mkdirSync(COW_DATA_DIR, { recursive: true })
    // Append so we never clobber the backend's own run.log history; both sides
    // are line-based, so interleaving is fine.
    stream = fs.createWriteStream(path.join(COW_DATA_DIR, 'run.log'), { flags: 'a' })
    stream.on('error', () => { stream = null })
  } catch {
    stream = null
  }

  const write = (level: string, args: unknown[]) => {
    if (!stream) return
    const text = args
      .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.stack || a.message : JSON.stringify(a)))
      .join(' ')
    try {
      stream.write(`[MAIN][${new Date().toISOString()}] [${level}] ${text}\n`)
    } catch {
      // logging must never break the app
    }
  }

  // When the app is launched with stdout/stderr attached to a pipe whose reader
  // later exits (a terminal or launcher), every write fails asynchronously with
  // EPIPE. A try/catch can't see that: it arrives as an 'error' event, and with
  // no listener it becomes an uncaughtException — whose handler logs through
  // console again, looping forever and filling run.log. Console output is
  // best-effort, so swallow stream errors here.
  for (const s of [process.stdout, process.stderr]) {
    s?.on?.('error', () => {})
  }

  // Wrap console so existing console.* calls throughout main also persist,
  // while still printing to stdout for `npm run dev`.
  const patch = (name: 'log' | 'warn' | 'error') => {
    const original = console[name].bind(console)
    console[name] = (...args: unknown[]) => {
      write(name.toUpperCase(), args)
      try {
        original(...args)
      } catch {
        // stdout/stderr unavailable
      }
    }
  }
  patch('log')
  patch('warn')
  patch('error')

  // Native minidumps for hard crashes (segfaults in Electron/Chromium). Stored
  // locally under userData/Crashpad; no upload server is configured.
  try {
    crashReporter.start({ uploadToServer: false })
  } catch {
    // crashReporter is best-effort; never let it block startup
  }

  // Rate-limit crash logging so an error that keeps recurring (e.g. thrown from
  // a timer) can't grow run.log without bound.
  const CRASH_WINDOW_MS = 5000
  const CRASH_MAX_PER_WINDOW = 20
  let crashWindowStart = 0
  let crashCount = 0
  const logCrash = (...args: unknown[]) => {
    const now = Date.now()
    if (now - crashWindowStart > CRASH_WINDOW_MS) {
      crashWindowStart = now
      crashCount = 0
    }
    crashCount++
    if (crashCount <= CRASH_MAX_PER_WINDOW) {
      console.error(...args)
    } else if (crashCount === CRASH_MAX_PER_WINDOW + 1) {
      console.error(`[crash] too many errors, suppressing further output for ${CRASH_WINDOW_MS / 1000}s`)
    }
  }

  // Main-process JS errors that would otherwise kill the app silently.
  process.on('uncaughtException', (err) => {
    logCrash('[crash] uncaughtException:', err?.stack || err)
  })
  process.on('unhandledRejection', (reason) => {
    logCrash('[crash] unhandledRejection:', reason instanceof Error ? reason.stack : reason)
  })

  // Renderer/GPU/utility process crashes. These are the "white screen" and
  // "window vanished" cases the user sees but that leave no trace by default.
  app.on('render-process-gone', (_e, _wc, details) => {
    console.error(`[crash] render-process-gone: reason=${details.reason} exitCode=${details.exitCode}`)
  })
  app.on('child-process-gone', (_e, details) => {
    console.error(`[crash] child-process-gone: type=${details.type} reason=${details.reason} exitCode=${details.exitCode}`)
  })

  app.on('before-quit', () => {
    try {
      stream?.end()
    } catch {
      // ignore
    }
  })
}

// Set up main-process logging + crash capture before anything else runs, so the
// earliest console output and any startup crash are already being persisted.
initDesktopLogging()

// Display name shown in the Dock, menu, tray and window title.
const DEFAULT_APP_NAME = '青禾'
// userData follows the app name, and earlier builds were named CowAgent. The
// directory keeps that name so window state, server.json and the login session
// survive the rename.
const USER_DATA_DIRNAME = 'CowAgent'

// Force the product name so the Dock/menu shows the app name even in dev mode,
// where the default Electron binary would otherwise report "Electron". The name
// can be overridden by the bundled app-config (appName).
const configuredAppName = loadAppConfig()?.appName
app.setName(configuredAppName || DEFAULT_APP_NAME)
  // The web layer may have overridden the name at runtime. Re-apply it here,
  // before app.getPath('userData') is read anywhere, since setName moves it.
const appliedCachedName = applyCachedAppName()
// A configured or runtime name keeps the directory it already moved userData to.
if (!configuredAppName && !appliedCachedName) {
  app.setPath('userData', path.join(app.getPath('appData'), USER_DATA_DIRNAME))
}

// Windows shows notifications only when an AppUserModelID is set; without it
// they are silently dropped. Harmless on macOS/Linux.
if (process.platform === 'win32') {
  // Must match the installer's appId, which stamps it on the shortcuts.
  app.setAppUserModelId(loadAppConfig()?.appUserModelId || 'com.cowagent.desktop')
}

let mainWindow: BrowserWindow | null = null
let pythonBackend: PythonBackend | null = null
// True once the user explicitly quits (menu/tray), so close-to-tray is bypassed.
let isQuitting = false
// Effective interface mode for this launch (web is opt-in; see web-mode.ts).
let launchMode: ServerMode = 'local'
let webServerUrl = ''
let webFallbackActive = false
let launchFallbackReason: LaunchDecision['fallbackReason']
let settingsWindow: BrowserWindow | null = null
let promptedInstallVersion: string | null = null
let notifiedUpdateVersion: string | null = null
const guardedWebContents = new WeakSet<Electron.WebContents>()

const isDev = !app.isPackaged
// Must match `server.port` in vite.config.ts. A single port, not a range:
// strictPort there means our server never drifts, so a neighbouring port can
// only ever belong to somebody else.
const VITE_DEV_PORTS = [5173]

// Launched by the OS at login (Windows passes --hidden; macOS reports it via
// getLoginItemSettings().wasOpenedAsHidden). Start minimized to the tray so
// autostart is unobtrusive.
function launchedHidden(): boolean {
  if (process.argv.includes('--hidden')) return true
  try {
    return app.getLoginItemSettings().wasOpenedAsHidden === true
  } catch {
    return false
  }
}

// The renderer's entry module, as it appears in the index.html Vite serves.
// Used to tell our own dev server apart from an unrelated one holding the port
// (another project's Vite, a static file server). Answering the probe is not
// enough of a test: loading a stranger's page into the window looks exactly
// like the app being broken.
const RENDERER_MARKER = 'src/main.tsx'

function probeViteDevServer(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`http://localhost:${port}`, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        resolve(false)
        return
      }
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += chunk
        // The document we're after is a few KB. Anything much larger isn't it,
        // so stop reading rather than buffering an unrelated response.
        if (body.length > 64 * 1024) {
          req.destroy()
          resolve(false)
        }
      })
      res.on('end', () => resolve(body.includes(RENDERER_MARKER)))
      res.on('error', () => resolve(false))
    })
    req.on('error', () => resolve(false))
    req.setTimeout(500, () => { req.destroy(); resolve(false) })
  })
}

async function findViteDevServer(): Promise<string | null> {
  for (const port of VITE_DEV_PORTS) {
    if (await probeViteDevServer(port)) {
      return `http://localhost:${port}`
    }
  }
  return null
}

function getIconPath(ext: string = 'png'): string | undefined {
  const iconFile = `icon.${ext}`
  const iconPath = isDev
    ? path.resolve(__dirname, '../../resources', iconFile)
    : path.join(process.resourcesPath, iconFile)
  if (fs.existsSync(iconPath)) return iconPath
  return undefined
}

const isMac = process.platform === 'darwin'
const isWin = process.platform === 'win32'

// ---------------------------------------------------------------------------
// Opt-in web mode (server console in the main window, P0 pilot)
// ---------------------------------------------------------------------------

function isWebMode(): boolean {
  return launchMode === 'web'
}

function currentWebUrl(): string {
  return webServerUrl || DEFAULT_WEB_URL
}

function webServerOrigin(): string {
  return isWebMode() ? originOf(currentWebUrl()) : ''
}

function fallbackHtmlPath(): string {
  return path.join(__dirname, '../../resources/web-fallback.html')
}

function settingsHtmlPath(): string {
  return path.join(__dirname, '../../resources/web-settings.html')
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function hideMainWindow() {
  mainWindow?.hide()
}

function showMessageDialog(opts: Electron.MessageBoxOptions) {
  const parent = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined
  return parent ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts)
}

function showNativeNotification(title: string, body: string, onClick: () => void): boolean {
  if (!Notification.isSupported()) return false
  const iconOpt = getRuntimeAppIcon() || getIconPath('png')
  const n = new Notification({
    title,
    body,
    ...(iconOpt ? { icon: iconOpt } : {}),
  })
  n.on('click', onClick)
  n.show()
  return true
}

function describeNetworkError(err: unknown): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return isZhLocale() ? '连接超时' : 'connection timed out'
  const code = e?.cause?.code
  if (code) return `${e?.message || 'network error'} (${code})`
  return e?.message || String(err)
}

function probeWithNode(healthUrl: string): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    try {
      const url = new URL(healthUrl)
      const client = url.protocol === 'https:' ? require('https') : http
      const req = client.get(url, { timeout: 3000 }, (res: http.IncomingMessage) => {
        res.resume()
        if (!res.statusCode || res.statusCode >= 400) {
          resolve({ ok: false, error: `HTTP ${res.statusCode}` })
        } else {
          resolve({ ok: true })
        }
      })
      req.on('timeout', () => {
        req.destroy()
        resolve({ ok: false, error: isZhLocale() ? '连接超时' : 'connection timed out' })
      })
      req.on('error', (err: Error) => resolve({ ok: false, error: err.message }))
    } catch (err) {
      resolve({ ok: false, error: describeNetworkError(err) })
    }
  })
}

async function probeWebServer(baseUrl: string): Promise<{ ok: boolean; error?: string }> {
  const base = (baseUrl || DEFAULT_WEB_URL).replace(/\/+$/, '')
  const health = `${base}/api/health`
  try {
    type NetFetchResponse = {
      ok: boolean
      status: number
      arrayBuffer?: () => Promise<ArrayBuffer>
    }
    const netFetch = (
      net as unknown as {
        fetch?: (url: string, init?: { signal?: AbortSignal; cache?: string }) => Promise<NetFetchResponse>
      }
    )?.fetch
    if (typeof netFetch === 'function') {
      // 3s is short enough that an unreachable server lands on the fallback
      // page quickly instead of showing a blank window.
      const res = await netFetch(health, { signal: AbortSignal.timeout(3000), cache: 'no-store' })
      try {
        await res.arrayBuffer?.()
      } catch {
        // body drain is best-effort
      }
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
      return { ok: true }
    }
    return await probeWithNode(health)
  } catch (err) {
    return { ok: false, error: describeNetworkError(err) }
  }
}

function showWebFallback(reason: string) {
  if (!isWebMode() || !mainWindow || mainWindow.isDestroyed()) return
  webFallbackActive = true
  console.error(`[web-mode] showing fallback: origin=${originOf(currentWebUrl()) || '<none>'} reason=${reason}`)
  const target = buildFallbackUrl(fallbackHtmlPath(), currentWebUrl(), reason)
  void mainWindow.loadURL(target).catch((err) => {
    console.error('[web-mode] fallback page failed to load:', err)
  })
  if (!launchedHidden()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
  }
}

function isAbortError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /ERR_ABORTED|aborted/i.test(message)
}

async function loadWebConsole(route?: string) {
  if (!isWebMode() || !mainWindow || mainWindow.isDestroyed()) return
  const base = currentWebUrl()
  console.log(`[web-mode] probing origin=${originOf(base) || '<none>'}`)
  const probe = await probeWebServer(base)
  if (!isWebMode() || !mainWindow || mainWindow.isDestroyed()) return
  if (!probe.ok) {
    showWebFallback(probe.error || (isZhLocale() ? '无法连接服务器' : 'connection failed'))
    return
  }
  webFallbackActive = false
  const target = route ? webRouteUrl(base, route) : base
  console.log(`[web-mode] loading origin=${originOf(target) || '<none>'}`)
  void mainWindow.loadURL(target).catch((err) => {
    if (isAbortError(err)) return
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[web-mode] loadURL rejected: ${message}`)
    if (!webFallbackActive) showWebFallback(message)
  })
}

function openWebRoute(route: string) {
  if (!isWebMode() || !mainWindow || mainWindow.isDestroyed()) return
  if (webFallbackActive) {
    void loadWebConsole(route)
    return
  }
  const target = webRouteUrl(currentWebUrl(), route)
  console.log(`[web-mode] navigate route=${route}`)
  void mainWindow.loadURL(target).catch((err) => {
    if (isAbortError(err)) return
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[web-mode] route load failed: ${message}`)
    if (!webFallbackActive) showWebFallback(message)
  })
}

function reloadWeb() {
  if (!isWebMode() || !mainWindow || mainWindow.isDestroyed()) return
  if (webFallbackActive) {
    void loadWebConsole()
    return
  }
  mainWindow.webContents.reload()
}

function installUpdateNow() {
  // Let the window actually close so the app can fully quit — otherwise the
  // close-to-tray handler preventDefault()s it, the process stays alive, and
  // Squirrel.Mac can't swap the app bundle (the update silently no-ops and
  // relaunching still shows the old version).
  isQuitting = true
  // Kill the backend SYNCHRONOUSLY before handing off to the installer (win
  // NSIS silent updater would otherwise hit locked backend files).
  try {
    pythonBackend?.stopSync()
  } catch {
    // ignore — proceed with the install regardless
  }
  quitAndInstall()
}

function promptInstallUpdate(version: string) {
  const zh = isZhLocale()
  const opts: Electron.MessageBoxOptions = {
    type: 'info',
    title: app.name,
    message: zh ? `新版本 v${version} 已下载完成` : `Update v${version} downloaded`,
    detail: zh
      ? '点击「重启安装」立即退出并安装更新；选择「稍后」会在下次退出时自动安装。'
      : 'Choose Restart and Install to quit and install now; Later installs on next quit.',
    buttons: [zh ? '重启安装' : 'Restart and Install', zh ? '稍后' : 'Later'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  }
  void showMessageDialog(opts)
    .then(({ response }) => {
      if (response === 0) installUpdateNow()
    })
    .catch(() => {})
}

function handleWebUpdateStatus(status: UpdateStatus) {
  if (!isWebMode()) return
  const zh = isZhLocale()
  switch (status.state) {
    case 'available': {
      const version = status.version
      if (status.userInitiated) {
        const opts: Electron.MessageBoxOptions = {
          type: 'info',
          title: app.name,
          message: zh ? `发现新版本 v${version}` : `New version v${version} available`,
          detail: zh
            ? '是否现在下载更新？（下载完成后会提示重启安装）'
            : 'Download the update now? You will be asked to restart and install after it downloads.',
          buttons: [zh ? '下载更新' : 'Download', zh ? '稍后' : 'Later'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        }
        void showMessageDialog(opts)
          .then(({ response }) => {
            if (response === 0) startDownload()
          })
          .catch(() => {})
        return
      }
      if (notifiedUpdateVersion === version) return
      notifiedUpdateVersion = version
      const shown = showNativeNotification(
        zh ? `${app.name} 有新版本 v${version}` : `${app.name} update v${version} available`,
        zh ? '点击下载更新；也可在菜单「帮助 → 检查更新」中查看' : 'Click to download. You can also use Help → Check for Updates.',
        () => startDownload(),
      )
      if (!shown) console.warn(`[update] web mode: new version ${version} available`)
      return
    }
    case 'downloaded': {
      if (promptedInstallVersion === status.version) return
      promptedInstallVersion = status.version
      promptInstallUpdate(status.version)
      return
    }
    case 'not-available':
      if (status.userInitiated) {
        void showMessageDialog({
          type: 'info',
          title: app.name,
          message: zh ? '当前已是最新版本' : 'You are up to date',
          detail: `v${app.getVersion()}`,
          buttons: [zh ? '知道了' : 'OK'],
          noLink: true,
        }).catch(() => {})
      }
      return
    case 'error':
      if (status.userInitiated) {
        void showMessageDialog({
          type: 'error',
          title: app.name,
          message: zh ? '检查更新失败' : 'Update check failed',
          detail: status.message,
          buttons: [zh ? '知道了' : 'OK'],
          noLink: true,
        }).catch(() => {})
      } else {
        console.warn(`[update] web mode update check error: ${status.message}`)
      }
      return
    default:
      return
  }
}

function showLaunchFallbackNotice() {
  if (!launchFallbackReason) return
  const zh = isZhLocale()
  const legacy = launchFallbackReason === 'legacy-windows'
  const message = legacy
    ? zh
      ? '当前系统不支持网页版界面，已自动切回本地界面。'
      : 'The web console is not supported on this Windows version; using the local interface.'
    : zh
      ? '网页版界面地址不安全，已切回本地界面。'
      : 'The web console address is not secure; using the local interface.'
  const detail = legacy
    ? zh
      ? '网页版界面试点仅支持 Windows 10/11 与 macOS。'
      : 'The web console pilot supports Windows 10/11 and macOS only.'
    : zh
      ? '网页版界面需要 https:// 或本机地址（localhost / 127.0.0.1）。请在「服务器设置」里修改。'
      : 'Web mode requires an https:// address or localhost. Change it in Server Settings.'
  void dialog
    .showMessageBox({
      type: 'warning',
      title: app.name,
      message,
      detail,
      buttons: [zh ? '知道了' : 'OK'],
      noLink: true,
    })
    .catch(() => {})
}

function fallbackActionFor(targetUrl: string): string | null {
  if (!webFallbackActive || !mainWindow || mainWindow.isDestroyed()) return null
  try {
    const target = new URL(targetUrl)
    const current = new URL(mainWindow.webContents.getURL())
    if (target.protocol !== 'file:' || current.protocol !== 'file:') return null
    if (target.pathname !== current.pathname) return null
    return target.searchParams.get('action') || ''
  } catch {
    return null
  }
}

async function handleFallbackAction(action: string) {
  switch (action) {
    case 'retry':
      await loadWebConsole()
      break
    case 'settings':
      openSettingsWindow()
      break
    case 'local':
      await switchToLocalMode()
      break
    case 'logs':
      void shell.openPath(COW_DATA_DIR).catch(() => {})
      break
    default:
      break
  }
}

function handleWebNavigation(contents: Electron.WebContents, event: Electron.Event, targetUrl: string) {
  if (contents === mainWindow?.webContents) {
    const action = fallbackActionFor(targetUrl)
    if (action !== null) {
      // Fallback page buttons are ?action=... links handled by the shell.
      event.preventDefault()
      if (action) void handleFallbackAction(action)
      return
    }
  }
  const decision = decideNavigation(targetUrl, currentWebUrl())
  if (decision === 'allow') return
  event.preventDefault()
  if (decision === 'external') {
    console.log(`[web-mode] external navigation -> browser: ${originOf(targetUrl) || targetUrl.slice(0, 120)}`)
    void shell.openExternal(targetUrl).catch((err) => console.error('[web-mode] openExternal failed:', err))
  } else {
    console.warn(`[web-mode] blocked navigation: ${targetUrl.slice(0, 160)}`)
  }
}

function attachWebNavigationGuards(contents: Electron.WebContents) {
  if (guardedWebContents.has(contents)) return
  guardedWebContents.add(contents)

  contents.setWindowOpenHandler(({ url }) => {
    const decision = decideWindowOpen(url, currentWebUrl())
    if (decision === 'internal') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1180,
          height: 800,
          minWidth: 700,
          minHeight: 500,
          frame: true,
          backgroundColor: '#ffffff',
          autoHideMenuBar: true,
          webPreferences: {
            // Child windows share the login session but never the old preload.
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      }
    }
    if (decision === 'external') {
      console.log(`[web-mode] popup external -> browser: ${originOf(url) || url.slice(0, 120)}`)
      void shell.openExternal(url).catch((err) => console.error('[web-mode] openExternal failed:', err))
    } else {
      console.warn(`[web-mode] blocked window.open: ${url.slice(0, 160)}`)
    }
    return { action: 'deny' }
  })

  contents.on('will-navigate', (event, url) => handleWebNavigation(contents, event, url))
  contents.on('will-redirect', (event, url) => handleWebNavigation(contents, event, url))
  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
    console.warn('[web-mode] blocked webview attachment')
  })
}

async function clearSessionForSwitch() {
  try {
    await session.defaultSession.clearStorageData({
      storages: ['cookies', 'cachestorage', 'serviceworkers', 'indexdb', 'websql'],
    })
    await session.defaultSession.clearCache()
    console.log('[mode] cleared cookie/session storage for server switch')
  } catch (err) {
    console.warn('[mode] clear session failed:', err)
  }
}

function recreateMainWindow() {
  saveWindowState()
  const old = mainWindow
  mainWindow = null
  if (old && !old.isDestroyed()) {
    // destroy() bypasses the close-to-tray handler and leaves no stale window.
    old.destroy()
  }
  createWindow()
}

async function applyServerConfigSwitch(prev: ServerConfig, saved: ServerConfig) {
  const decision = resolveLaunchMode(saved, { platform: process.platform, osRelease: os.release() })
  if (shouldClearSession(prev, saved)) {
    await clearSessionForSwitch()
  }
  launchMode = decision.mode
  webServerUrl = decision.requestedMode === 'web' ? decision.url : ''
  launchFallbackReason = decision.fallbackReason
  webFallbackActive = false
  console.log(
    `[mode] switched mode=${launchMode} origin=${originOf(decision.url) || '<none>'}${launchFallbackReason ? ` fallback=${launchFallbackReason}` : ''}`,
  )
  try {
    pythonBackend?.stopSync()
  } catch {
    // ignore teardown hiccups
  }
  pythonBackend = null
  recreateMainWindow()
  refreshAppMenu()
  if (launchMode !== 'web') {
    await startBackend()
  } else if (launchFallbackReason) {
    showLaunchFallbackNotice()
  }
}

function switchServerConfig(next: Partial<ServerConfig>): ServerConfig {
  const prev = getServerConfig()
  const saved = setServerConfig(next)
  // Delay so the caller's IPC promise resolves before its window is replaced.
  setTimeout(() => {
    void applyServerConfigSwitch(prev, saved)
  }, 250)
  return saved
}

async function switchToLocalMode() {
  try {
    if (launchMode === 'local') return
    const prev = getServerConfig()
    const saved = setServerConfig({ mode: 'local' })
    await applyServerConfigSwitch(prev, saved)
  } catch (err) {
    console.error('[mode] switch to local failed:', err)
  }
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show()
    settingsWindow.focus()
    return
  }
  settingsWindow = new BrowserWindow({
    width: 640,
    height: 540,
    minWidth: 540,
    minHeight: 460,
    title: isZhLocale() ? '青禾 · 服务器设置' : 'Qinghe · Server Settings',
    backgroundColor: '#f5f7f5',
    icon: getIconPath(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  settingsWindow.setMenuBarVisibility(false)
  settingsWindow.once('ready-to-show', () => settingsWindow?.show())
  settingsWindow.on('closed', () => {
    settingsWindow = null
  })
  void settingsWindow.loadFile(settingsHtmlPath())
}

function refreshAppMenu() {
  buildAppMenu(() => mainWindow, {
    isWebMode: () => isWebMode(),
    openWebRoute: (route) => openWebRoute(route),
    reloadWeb: () => reloadWeb(),
    openServerSettings: () => openSettingsWindow(),
    switchToLocal: () => void switchToLocalMode(),
    checkForUpdates: () => checkForUpdates(true),
    openLogFolder: () => {
      void shell.openPath(COW_DATA_DIR).catch(() => {})
    },
    showWindow: () => showMainWindow(),
    hideWindow: () => hideMainWindow(),
  })
}

function resolveRequestedServerConfig(): ServerConfig {
  const saved = getServerConfig()
  const override = process.env.COW_DESKTOP_WEB_URL?.trim()
  if (override) {
    try {
      const url = normalizeServerUrl(override)
      if (url) return { mode: 'web', url }
    } catch (err) {
      console.warn('[web-mode] ignoring invalid COW_DESKTOP_WEB_URL:', (err as Error).message)
    }
  }
  return saved
}

function resolveAndApplyLaunchConfig(config?: ServerConfig): LaunchDecision {
  const cfg = config ?? resolveRequestedServerConfig()
  const decision = resolveLaunchMode(cfg, { platform: process.platform, osRelease: os.release() })
  launchMode = decision.mode
  webServerUrl = decision.requestedMode === 'web' ? decision.url : ''
  launchFallbackReason = decision.fallbackReason
  webFallbackActive = false
  if (decision.mode === 'web') {
    console.log(`[mode] mode=web origin=${originOf(decision.url) || '<none>'}`)
  } else if (decision.fallbackReason) {
    console.warn(
      `[mode] requested=${decision.requestedMode} fallback=${decision.mode} reason=${decision.fallbackReason} origin=${originOf(decision.url) || '<none>'}`,
    )
  } else {
    console.log(`[mode] mode=${decision.mode}${decision.mode === 'remote' ? ` origin=${originOf(decision.url) || '<none>'}` : ''}`)
  }
  return decision
}

// Persisted window bounds
const windowStateFile = () => path.join(app.getPath('userData'), 'window-state.json')

type WindowBounds = { width: number; height: number; x?: number; y?: number }

// How much of the window must overlap a display's work area for the user to
// still see it and drag it back.
const MIN_VISIBLE_PX = 100

// A disconnected monitor, a resolution/DPI change, Windows' minimized
// (-32000, -32000), or a third-party tool parking the window far away can all
// leave saved bounds off every display: the window is shown (the taskbar
// previews it) yet clicking it reveals nothing.
function isOnSomeDisplay(b: { x: number; y: number; width: number; height: number }): boolean {
  return screen.getAllDisplays().some(({ workArea: wa }) => {
    const w = Math.min(b.x + b.width, wa.x + wa.width) - Math.max(b.x, wa.x)
    const h = Math.min(b.y + b.height, wa.y + wa.height) - Math.max(b.y, wa.y)
    return w >= MIN_VISIBLE_PX && h >= MIN_VISIBLE_PX
  })
}

// Clamp the size to the primary work area and drop an off-screen position so
// Electron centers the window instead.
function sanitizeWindowState(s: WindowBounds): WindowBounds {
  const wa = screen.getPrimaryDisplay().workArea
  const width = Math.min(Math.max(s.width, 900), wa.width)
  const height = Math.min(Math.max(s.height, 600), wa.height)
  if (typeof s.x !== 'number' || typeof s.y !== 'number') return { width, height }
  if (!isOnSomeDisplay({ x: s.x, y: s.y, width, height })) return { width, height }
  return { width, height, x: s.x, y: s.y }
}

// Pull a window that ended up off-screen (e.g. its monitor was unplugged while
// running) back to the center of the primary display.
function ensureWindowOnScreen(win: BrowserWindow) {
  if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return
  const b = win.getBounds()
  if (isOnSomeDisplay(b)) return
  const wa = screen.getPrimaryDisplay().workArea
  const width = Math.min(b.width, wa.width)
  const height = Math.min(b.height, wa.height)
  win.setBounds({
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + (wa.height - height) / 2),
    width,
    height,
  })
}

function loadWindowState(): WindowBounds {
  try {
    const raw = fs.readFileSync(windowStateFile(), 'utf-8')
    const s = JSON.parse(raw)
    if (typeof s.width === 'number' && typeof s.height === 'number') return sanitizeWindowState(s)
  } catch {
    /* first run or unreadable */
  }
  return { width: 1280, height: 800 }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized() || mainWindow.isFullScreen()) return
  // Keep the restore size while maximized, and never persist an off-screen
  // position, or the next launch would open there again.
  const b = mainWindow.isMaximized() ? mainWindow.getNormalBounds() : mainWindow.getBounds()
  if (!isOnSomeDisplay(b)) return
  try {
    fs.writeFileSync(windowStateFile(), JSON.stringify(b))
  } catch {
    /* ignore */
  }
}

function isZhLocale(): boolean {
  try {
    return /^zh/i.test(app.getLocale() || '')
  } catch {
    return false
  }
}

// Read an image's bytes regardless of scheme: http(s) backend URLs go through
// Electron's `net` (honours the app session, so the auth token in the query is
// enough), while data: URLs are decoded inline.
async function fetchImageBuffer(srcURL: string): Promise<Uint8Array> {
  if (srcURL.startsWith('data:')) {
    const comma = srcURL.indexOf(',')
    const meta = srcURL.slice(5, comma)
    const data = srcURL.slice(comma + 1)
    const buf = meta.includes('base64')
      ? Buffer.from(decodeURIComponent(data.replace(/\s/g, '')), 'base64')
      : Buffer.from(decodeURIComponent(data))
    return new Uint8Array(buf)
  }
  // net.fetch lands in Electron 28; the Win7 legacy build (Electron 22) lacks
  // it, so fall back to a raw http(s) request there. Access it through a loose
  // type: the Win7 build compiles against Electron 22's typings where `Net` has
  // no `fetch`, and a hard reference would fail `tsc` even though the runtime
  // guard below already keeps it off that build.
  type NetFetchResponse = {
    ok: boolean
    status: number
    arrayBuffer: () => Promise<ArrayBuffer>
  }
  const netFetch = (net as unknown as { fetch?: (url: string) => Promise<NetFetchResponse> })
    ?.fetch
  if (typeof netFetch === 'function') {
    const res = await netFetch(srcURL)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const client = srcURL.startsWith('https:') ? require('https') : http
    client
      .get(srcURL, (res: http.IncomingMessage) => {
        if (!res.statusCode || res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode}`))
          res.resume()
          return
        }
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))))
        res.on('error', reject)
      })
      .on('error', reject)
  })
}

// Pick a sensible download filename: the `path=` query the backend file
// endpoint uses names the real file, otherwise fall back to the URL tail.
function imageFileName(srcURL: string): string {
  try {
    const u = new URL(srcURL)
    const p = u.searchParams.get('path')
    const raw = p ? p.split(/[\\/]/).pop() : u.pathname.split('/').pop()
    const name = (raw || '').split('?')[0]
    if (name && /\.[a-z0-9]+$/i.test(name)) return name
  } catch {
    /* not a parseable URL (e.g. data:) */
  }
  return `image-${Date.now()}.png`
}


/** Save any URL the console can reach to a file the user picks.
 *
 * Order matters: the dialog comes FIRST, then the bytes. Doing it the other way
 * round kept the button silently dead for the whole transfer (this link runs at
 * ~200 KB/s, so 9MB is ~45s of nothing), which reads as "the click did nothing".
 *
 * The body is streamed to disk and every chunk is reported back, so a long
 * download shows real progress instead of a spinner, and a stalled one fails
 * with a message instead of hanging forever.
 */
async function saveFileFromUrl(
  event: Electron.IpcMainInvokeEvent,
  srcURL: string,
  fileName: string
): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }> {
  try {
    const safeName = (fileName || 'download').split(/[\\/]/).pop() || 'download'
    const opts = { defaultPath: path.join(app.getPath('downloads'), safeName) }
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    const target = result.filePath

    const res = await net.fetch(srcURL, { signal: AbortSignal.timeout(30 * 60_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length') || 0)
    const out = fs.createWriteStream(target)
    let written = 0
    if (res.body) {
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          written += value.byteLength
          if (!out.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => out.once('drain', () => resolve()))
          }
          event.sender.send('save-progress', { written, total })
        }
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer())
      written = buf.byteLength
      out.write(buf)
    }
    await new Promise<void>((resolve, reject) => {
      out.on('error', reject)
      out.end(() => resolve())
    })
    return { ok: true, path: target }
  } catch (err) {
    console.error('[Electron] Save file failed:', err)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

interface RemoteExportPayload {
  url: string
  fileName?: string
  format?: 'pdf' | 'png' | 'pngs'
  width?: number
  height?: number
  selector?: string
  selectorTemplate?: string
  count?: number
}

interface RemoteExportResult {
  ok: boolean
  path?: string
  paths?: string[]
  canceled?: boolean
  error?: string
}

/** A teacher-facing base name for the save dialog, without separators. */
function remoteExportName(name: string | undefined, extension: string): string {
  const raw = name || `导出.${extension}`
  const base = raw.split(/[\\/]/).pop() || `导出.${extension}`
  const stem = base.replace(/\.[^.]+$/, '') || '导出'
  return `${stem}.${extension}`
}

function ensureExtension(target: string, extension: string): string {
  return target.toLowerCase().endsWith(`.${extension}`) ? target : `${target}.${extension}`
}

/** A server-rendered HTML downloaded to a scratch file, for local printing. */
async function downloadToTemp(srcURL: string): Promise<{ dir: string; file: string }> {
  if (!/^https?:/i.test(srcURL)) throw new Error('invalid URL')
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cow-export-'))
  const file = path.join(dir, 'render.html')
  try {
    const res = await net.fetch(srcURL, { signal: AbortSignal.timeout(10 * 60_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    await fs.promises.writeFile(file, Buffer.from(await res.arrayBuffer()))
    return { dir, file }
  } catch (err) {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {})
    throw err
  }
}

/**
 * Print or capture a server-rendered HTML on this computer.
 *
 * In server mode the HTML (and any images it embeds) lives on the server, so
 * exportPdf/exportImage can't read its path. Fetch the bytes to a scratch file
 * first, then run the same local exporter and write the result to a path the
 * teacher picks. The scratch directory is always removed.
 */
async function exportRemoteHtml(payload: RemoteExportPayload): Promise<RemoteExportResult> {
  const format = payload?.format
  if (!payload?.url || (format !== 'pdf' && format !== 'png' && format !== 'pngs')) {
    return { ok: false, error: 'invalid export request' }
  }
  let temp: { dir: string; file: string } | undefined
  try {
    temp = await downloadToTemp(payload.url)
    const saveOptions = (extension: string) => ({
      defaultPath: path.join(app.getPath('downloads'), remoteExportName(payload.fileName, extension)),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    })

    if (format === 'pdf') {
      const picked = mainWindow
        ? await dialog.showSaveDialog(mainWindow, saveOptions('pdf'))
        : await dialog.showSaveDialog(saveOptions('pdf'))
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
      const result = await exportPdf({ htmlPath: temp.file, outPath: ensureExtension(picked.filePath, 'pdf') })
      return result.ok ? { ok: true, path: result.path } : { ok: false, error: result.error }
    }

    if (format === 'png') {
      const picked = mainWindow
        ? await dialog.showSaveDialog(mainWindow, saveOptions('png'))
        : await dialog.showSaveDialog(saveOptions('png'))
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
      const result = await exportImage({
        htmlPath: temp.file,
        outPath: ensureExtension(picked.filePath, 'png'),
        width: Number(payload.width) || 1080,
        height: Number(payload.height) || 1440,
        selector: payload.selector,
      })
      return result.ok ? { ok: true, path: result.path } : { ok: false, error: result.error }
    }

    // One directory, then every slide as its own PNG — a per-slide dialog
    // would ask a 12-page deck for 12 answers.
    const count = Math.floor(Number(payload.count) || 0)
    if (count < 1) return { ok: false, error: 'count must be positive' }
    const selected = mainWindow
      ? await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (selected.canceled || !selected.filePaths[0]) return { ok: false, canceled: true }
    const dir = selected.filePaths[0]
    const stem = remoteExportName(payload.fileName, 'png').replace(/\.[^.]+$/, '')
    const paths: string[] = []
    for (let n = 1; n <= count; n++) {
      const selector = String(payload.selectorTemplate || '').replace(/\{n\}/g, String(n))
      const outPath = path.join(dir, `${stem}-${String(n).padStart(2, '0')}.png`)
      const result = await exportImage({
        htmlPath: temp.file,
        outPath,
        width: Number(payload.width) || 1080,
        height: Number(payload.height) || 720,
        selector: selector || undefined,
      })
      if (!result.ok) return { ok: false, error: result.error, path: dir, paths }
      paths.push(result.path)
    }
    return { ok: true, path: dir, paths }
  } catch (err) {
    console.error('[Electron] Remote export failed:', err)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (temp) await fs.promises.rm(temp.dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function saveImageFromUrl(srcURL: string): Promise<void> {
  try {
    const buf = await fetchImageBuffer(srcURL)
    const opts = { defaultPath: path.join(app.getPath('downloads'), imageFileName(srcURL)) }
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) return
    fs.writeFileSync(result.filePath, buf)
  } catch (err) {
    console.error('[Electron] Save image failed:', err)
    dialog.showErrorBox(
      isZhLocale() ? '保存失败' : 'Save failed',
      isZhLocale() ? '无法保存该图片。' : 'Could not save the image.'
    )
  }
}

async function copyImageFromUrl(srcURL: string): Promise<void> {
  try {
    const buf = await fetchImageBuffer(srcURL)
    const img = nativeImage.createFromBuffer(Buffer.from(buf))
    if (img.isEmpty()) throw new Error('decode failed')
    clipboard.writeImage(img)
  } catch (err) {
    console.error('[Electron] Copy image failed:', err)
  }
}

function attachWebWindowEvents(win: BrowserWindow) {
  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    console.log(`[web-renderer:${level}] ${message} (${sourceId}:${line})`)
  })
  win.webContents.on('did-finish-load', () => {
    const loaded = win.webContents.getURL()
    if (launchMode === 'web' && loaded.startsWith('http')) {
      // Note: don't clear webFallbackActive here — Chromium also fires this for
      // the failed http navigation right after it hands us to the fallback page.
      console.log(`[web-mode] page loaded origin=${originOf(loaded)}`)
    }
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    console.error(`[web-mode] did-fail-load ${code} ${desc} ${url}`)
    if (code === -3) return // ERR_ABORTED: superseded by another navigation
    if (isMainFrame === false) return
    if (webFallbackActive) return
    if (url.startsWith('file:')) return
    showWebFallback(`${desc} (${code})`)
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error(`[web-mode] render-process-gone reason=${details.reason} exitCode=${details.exitCode}`)
    if (details.reason === 'clean-exit') return
    if (!webFallbackActive) showWebFallback(`渲染进程异常退出 (${details.reason})`)
  })
  win.webContents.on('unresponsive', () => {
    console.warn('[web-mode] renderer unresponsive')
  })
}

function createWindow() {
  const state = loadWindowState()
  const web = isWebMode()

  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 900,
    minHeight: 600,
    ...(web
      ? {
          // The remote web console has no custom titlebar/controls, so web
          // mode must use the native OS frame (drag/close works on Windows).
          frame: true,
          titleBarStyle: 'default' as const,
        }
      : {
          // macOS: native traffic lights inset into our custom titlebar.
          // Windows: fully frameless; we render custom window controls in-app.
          titleBarStyle: isMac ? ('hiddenInset' as const) : ('hidden' as const),
          trafficLightPosition: isMac ? { x: 14, y: 16 } : undefined,
          frame: isMac ? undefined : false,
        }),
    backgroundColor: web ? '#f6f7f9' : '#0e0e10',
    icon: getIconPath(),
    title: app.name,
    show: false,
    webPreferences: web
      ? {
          // Remote pages never get the old preload/IPC surface in P0.
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        }
      : {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
        },
  })

  if (!web) {
    // The window title follows the app name, not the renderer's static <title>.
    // Web mode leaves the default enabled so the web console's unread count
    // in document.title is reflected in the native titlebar.
    mainWindow.on('page-title-updated', (e) => e.preventDefault())
  }
  const persist = () => saveWindowState()
  mainWindow.on('resize', persist)
  mainWindow.on('move', persist)
  mainWindow.on('maximize', emitMaximizeState)
  mainWindow.on('unmaximize', emitMaximizeState)
  // Every way of bringing the window up (tray, taskbar, second-instance,
  // notification click) ends in a show event.
  mainWindow.on('show', () => mainWindow && ensureWindowOnScreen(mainWindow))
  const recheck = () => {
    if (mainWindow?.isVisible()) ensureWindowOnScreen(mainWindow)
  }
  screen.on('display-removed', recheck)
  screen.on('display-metrics-changed', recheck)
  mainWindow.on('closed', () => {
    screen.removeListener('display-removed', recheck)
    screen.removeListener('display-metrics-changed', recheck)
  })

  const rendererHtml = path.join(__dirname, '../renderer/index.html')

  if (web) {
    attachWebWindowEvents(mainWindow)
    attachWebNavigationGuards(mainWindow.webContents)
    void loadWebConsole()
  } else {
    if (isDev) {
      findViteDevServer().then((devUrl) => {
        if (devUrl) {
          console.log(`[Electron] Loading Vite dev server: ${devUrl}`)
          mainWindow?.loadURL(devUrl)
          mainWindow?.webContents.openDevTools()
        } else if (fs.existsSync(rendererHtml)) {
          console.log('[Electron] Vite dev server not found, loading built files')
          mainWindow?.loadFile(rendererHtml)
        } else {
          console.error('[Electron] No renderer available. Run "npm run build:renderer" first.')
        }
      })
    } else {
      mainWindow.loadFile(rendererHtml)
    }

    // Surface renderer-side console output and load failures to the main-process
    // stdout. Without this, "stuck on initializing" hangs are invisible from the
    // terminal because all renderer logs stay in the (closed) devtools.
    mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`)
    })
    mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.error(`[renderer] did-fail-load ${code} ${desc} ${url}`)
    })

    // Replay the backend's current state to a renderer that has just loaded.
    // Backend events are fire-and-forget sends, but the renderer only subscribes
    // once React has mounted — so a failure detected in the first few hundred
    // milliseconds (a missing executable is detected almost immediately) was
    // announced to nobody, and the user was left staring at the generic
    // "initialization failed" with no reason attached.
    mainWindow.webContents.on('did-finish-load', () => {
      sendBackendState()
    })

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url)
      return { action: 'deny' }
    })

    // Last-resort backstop for a stray file drop: Chromium would navigate the
    // renderer to the dropped file and the UI would be gone until restart.
    // Renderer reloads keep the same URL, so they are unaffected.
    mainWindow.webContents.on('will-navigate', (e, url) => {
      if (url.startsWith('file:') && url !== mainWindow?.webContents.getURL()) {
        console.warn(`[Electron] Blocked navigation to dropped file: ${url}`)
        e.preventDefault()
      }
    })
  }

  mainWindow.once('ready-to-show', () => {
    // Skip the initial paint when autostarted hidden: the window stays in the
    // tray/Dock until the user opens it, matching the "unobtrusive" intent.
    if (launchedHidden()) return
    mainWindow?.show()
  })

  // Native right-click menu. Images need a custom Save/Copy because the
  // renderer runs from file:// (or the dev server) and Chromium's built-in
  // "Save image as…" resolves the src against the wrong origin. Editable fields
  // get the Windows-style edit menu — without it a right-click in the chat box
  // does nothing at all.
  mainWindow.webContents.on('context-menu', (_e, params) => {
    const zh = isZhLocale()
    if (params.mediaType === 'image' && params.srcURL) {
      const menu = Menu.buildFromTemplate([
        {
          label: zh ? '图片另存为…' : 'Save Image As…',
          click: () => void saveImageFromUrl(params.srcURL),
        },
        {
          label: zh ? '复制图片' : 'Copy Image',
          click: () => void copyImageFromUrl(params.srcURL),
        },
      ])
      menu.popup({ window: mainWindow ?? undefined })
      return
    }
    if (params.isEditable) {
      const flags = params.editFlags
      const menu = Menu.buildFromTemplate([
        { role: 'undo', label: zh ? '撤销' : 'Undo', enabled: flags.canUndo },
        { role: 'redo', label: zh ? '重做' : 'Redo', enabled: flags.canRedo },
        { type: 'separator' },
        { role: 'cut', label: zh ? '剪切' : 'Cut', enabled: flags.canCut },
        { role: 'copy', label: zh ? '复制' : 'Copy', enabled: flags.canCopy },
        { role: 'paste', label: zh ? '粘贴' : 'Paste', enabled: flags.canPaste },
        { role: 'selectAll', label: zh ? '全选' : 'Select All', enabled: flags.canSelectAll },
      ])
      menu.popup({ window: mainWindow ?? undefined })
      return
    }
    // Selected message text still deserves a copy action.
    if (params.selectionText.trim()) {
      Menu.buildFromTemplate([{ role: 'copy', label: zh ? '复制' : 'Copy' }]).popup({
        window: mainWindow ?? undefined,
      })
    }
  })

  // Close-to-tray: hide the window instead of destroying it, so the tray's
  // "Show" can bring it back. Only a real Quit (menu/tray/Cmd+Q) destroys it.
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function getBackendPath(): string {
  if (isDev) {
    return path.resolve(__dirname, '../../..')
  }
  return path.join(process.resourcesPath, 'backend')
}

/**
 * Push the backend's current state to the renderer. Used both for the initial
 * replay after a page load and as the shape every live status event follows.
 */
function sendBackendState() {
  if (!pythonBackend || !mainWindow || mainWindow.isDestroyed()) return
  const status = pythonBackend.getStatus()
  if (status === 'ready') {
    mainWindow.webContents.send('backend-status', { status: 'ready', port: pythonBackend.getPort() })
    return
  }
  if (status === 'error') {
    const err = pythonBackend.getLastError()
    mainWindow.webContents.send('backend-status', {
      status: 'error',
      error: err?.message,
      code: err?.code,
      path: err?.path,
    })
    return
  }
  mainWindow.webContents.send('backend-status', { status: 'starting', port: pythonBackend.getPort() })
}

async function startBackend() {
  // Remote mode: the workspace lives on a server, so there is nothing to spawn.
  // The renderer reads the same config and talks to that URL directly; this
  // event only exists so the window stops waiting on a local backend.
  const server = getServerConfig()
  if (server.mode === 'remote') {
    console.log(`[backend] remote mode — ${server.url}`)
    mainWindow?.webContents.send('backend-status', { status: 'ready', remoteUrl: server.url })
    return
  }

  const backendPath = getBackendPath()
  // isDev distinguishes a source checkout from an installed app. The backend
  // manager needs to know: an installed app must never fall back to looking
  // for a Python interpreter, and its writable data always lives in ~/.cow.
  pythonBackend = new PythonBackend(backendPath, !isDev)

  pythonBackend.on('ready', (port: number) => {
    console.log(`[backend] ready on port ${port}`)
    mainWindow?.webContents.send('backend-status', { status: 'ready', port })
  })

  // The port isn't a constant: pickPort() may land on a fallback when the
  // preferred one is unbindable (Windows reserved ranges). Tell the renderer as
  // soon as we know, so it probes the right port from the first attempt.
  pythonBackend.on('port', (port: number) => {
    console.log(`[backend] using port ${port}`)
    mainWindow?.webContents.send('backend-status', { status: 'starting', port })
  })

  // The backend went away after having served requests. Tell the renderer so it
  // drops its cached 'ready' — otherwise the window keeps looking healthy while
  // every request fails, which is how a dead backend used to surface as a bare
  // "TypeError: Failed to fetch" in the chat.
  pythonBackend.on('lost', () => {
    console.warn('[backend] stopped responding')
    mainWindow?.webContents.send('backend-status', { status: 'lost' })
  })

  pythonBackend.on('error', (error: BackendError) => {
    // Mirror to the main-process stdout too: otherwise backend startup errors
    // are only visible in the renderer devtools, making `npm run dev` hangs
    // impossible to diagnose from the terminal.
    console.error(`[backend] error: ${error.code} — ${error.message}${error.path ? ` [${error.path}]` : ''}`)
    sendBackendState()
  })

  pythonBackend.on('log', (line: string) => {
    // Write straight to stdout instead of console.log: initDesktopLogging()
    // patches console.* to also append to run.log, and the backend already
    // writes these same lines to run.log via Python's FileHandler. Routing this
    // mirror through console.log would persist a second (`[MAIN] [backend] ...`)
    // copy of every line. stdout keeps them visible for `npm run dev` without
    // the duplicate on disk. Shell-side diagnostics (crash/exit) are persisted
    // separately by python-manager's own [SHELL] writes.
    process.stdout.write(`[backend] ${line}\n`)
    mainWindow?.webContents.send('backend-log', line)
  })

  await pythonBackend.start()
}

// Interfaces VPNs, containers and VMs create; their addresses are not on the
// network the user's other devices share.
const VIRTUAL_IFACE_RE = /^(utun|tun|tap|wg|zt|tailscale|docker|br-|veth|vmnet|vboxnet|bridge|llw|awdl|vEthernet)/i

/** This machine's IPv4 addresses on private networks, home ranges first. */
function listLanAddresses(): string[] {
  const rank = (ip: string): number => {
    if (ip.startsWith('192.168.')) return 0
    if (ip.startsWith('10.')) return 1
    const m = /^172\.(\d+)\./.exec(ip)
    return m && Number(m[1]) >= 16 && Number(m[1]) <= 31 ? 2 : -1
  }
  const out: string[] = []
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL_IFACE_RE.test(name)) continue
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal && rank(a.address) >= 0 && !out.includes(a.address)) {
        out.push(a.address)
      }
    }
  }
  return out.sort((a, b) => rank(a) - rank(b))
}

function setupIPC() {
  ipcMain.handle('export-image', (_event, options) => exportImage(options))
  ipcMain.handle('export-pdf', (_event, options) => exportPdf(options))
  // The classroom preview is deck iframe + annotation canvas already composed
  // on screen, so capture the live window region instead of re-rendering the
  // HTML in a scratch window (which would lose the overlay).
  ipcMain.handle('capture-region', async (event, rect) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return { ok: false, error: '窗口不可用' }
      const values = [rect?.x, rect?.y, rect?.width, rect?.height].map(Number)
      if (values.some((n) => !Number.isFinite(n)) || values[2] <= 0 || values[3] <= 0) {
        return { ok: false, error: '截图区域无效' }
      }
      const [contentW, contentH] = win.getContentSize()
      const x = Math.max(0, Math.floor(values[0]))
      const y = Math.max(0, Math.floor(values[1]))
      const width = Math.min(Math.ceil(values[2]), contentW - x)
      const height = Math.min(Math.ceil(values[3]), contentH - y)
      if (width <= 0 || height <= 0) return { ok: false, error: '截图区域超出窗口' }
      const image = await event.sender.capturePage({ x, y, width, height })
      if (image.isEmpty()) return { ok: false, error: '页面截图为空' }
      return { ok: true, dataUrl: image.toDataURL() }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  // Await the port decision rather than reading the current guess: the renderer
  // usually asks before startBackend() has probed anything, and a wrong answer
  // here means it polls a port nothing will ever listen on.
  ipcMain.handle('get-backend-port', async () => {
    return pythonBackend ? pythonBackend.whenPortReady() : null
  })

  ipcMain.handle('get-backend-status', () => {
    return pythonBackend?.getStatus() ?? 'stopped'
  })

  // Pull-based access to the last failure, so the renderer can always ask why
  // startup failed instead of depending on having been subscribed at the exact
  // moment the event fired.
  ipcMain.handle('get-backend-error', () => {
    return pythonBackend?.getLastError() ?? null
  })

  // Where config.json and run.log live, so the error screen can open the folder
  // for a user whose UI never came up.
  ipcMain.handle('get-data-dir', () => {
    return pythonBackend?.getDataDir() ?? ''
  })

  // Secret shared with the spawned backend; lets the renderer prove a request
  // comes from this desktop shell (see COW_DESKTOP_TOKEN in python-manager).
  ipcMain.handle('get-desktop-token', () => {
    return pythonBackend?.getDesktopToken() ?? ''
  })

  ipcMain.handle('get-lan-addresses', () => listLanAddresses())

  ipcMain.handle('restart-backend', async () => {
    await pythonBackend?.restart()
    return true
  })

  // Local / remote / web interface. Changing it tears down whichever backend is
  // running, clears the old server session when needed, and rebuilds the main
  // window so the right frame/preload/loading path takes effect.
  ipcMain.handle('get-server-config', () => getServerConfig())
  ipcMain.handle('is-web-mode-supported', () => !isLegacyWindows(process.platform, os.release()))
  ipcMain.handle('get-default-web-url', () => DEFAULT_WEB_URL)
  ipcMain.handle('open-log-folder', async () => {
    await shell.openPath(COW_DATA_DIR)
  })

  ipcMain.handle('set-server-config', async (_event, next: Partial<ServerConfig>) => {
    if (next?.mode === 'web' && isLegacyWindows(process.platform, os.release())) {
      throw new Error('current Windows version does not support web mode')
    }
    return switchServerConfig(next)
  })

  ipcMain.handle('save-file-from-url', (event, payload: { url: string; fileName?: string }) =>
    saveFileFromUrl(event, payload?.url || '', payload?.fileName || 'download'))

  ipcMain.handle('export-remote-html', (_event, payload: RemoteExportPayload) => exportRemoteHtml(payload))

  ipcMain.handle('copy-image-from-path', (_event, targetPath: string) => {
    try {
      const img = nativeImage.createFromPath(targetPath)
      if (img.isEmpty()) return false
      clipboard.writeImage(img)
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('select-directory', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
    })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle('select-file', async (_event, filters?: Electron.FileFilter[]) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: filters || [{ name: 'All Files', extensions: ['*'] }],
    })
    return result.canceled ? null : result.filePaths[0]
  })

  // Open a local file with the OS default app; falls back to revealing it in
  // the file manager when no handler exists. Returns '' on success.
  ipcMain.handle('open-path', async (_event, targetPath: string) => {
    if (!targetPath) return 'empty path'
    const err = await shell.openPath(targetPath)
    if (err) shell.showItemInFolder(targetPath)
    return err
  })

  ipcMain.handle('reveal-path', (_event, targetPath: string) => {
    if (targetPath) shell.showItemInFolder(targetPath)
  })

  // External links go to the user's browser, never into the app window (an
  // in-app navigation would look like embedding a third-party site). http(s)
  // only: a renderer must not be able to launch arbitrary schemes.
  ipcMain.handle('open-external', async (_event, url: string) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false
    try {
      await shell.openExternal(url)
      return true
    } catch {
      return false
    }
  })

  // Custom window controls (used by Windows frameless titlebar)
  ipcMain.handle('window-minimize', () => mainWindow?.minimize())
  ipcMain.handle('window-maximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })
  ipcMain.handle('window-close', () => mainWindow?.close())
  ipcMain.handle('window-is-maximized', () => mainWindow?.isMaximized() ?? false)

  // Current app version, shown in the NavRail footer.
  ipcMain.handle('get-app-version', () => app.getVersion())

  // Launch-at-login: backed by the OS login-item registry on macOS and the
  // Run registry key on Windows (both handled natively by Electron). Linux has
  // no reliable cross-desktop mechanism, so it reports/accepts nothing there.
  //
  // Windows caveat: we register our Run key WITH `args: ['--hidden']`. Per the
  // Electron docs, `openAtLogin` only reports true when getLoginItemSettings()
  // is called with the SAME `args` — so we MUST pass them here to match, or the
  // toggle "snaps back" to off (a false readback overwrites the flip). We do NOT
  // use `executableWillLaunchAtLogin`: it ignores args and reports true for ANY
  // startup entry for this exe (e.g. one added by an installer / Startup-folder
  // shortcut), which made the toggle appear ON by default. Matching args keeps
  // the default OFF and only reflects the entry this app actually created.
  const WIN_LOGIN_ARGS = ['--hidden']
  const isLaunchAtLoginEnabled = (): boolean => {
    if (isWin) return app.getLoginItemSettings({ args: WIN_LOGIN_ARGS }).openAtLogin === true
    if (isMac) return app.getLoginItemSettings().openAtLogin
    return false
  }
  ipcMain.handle('get-login-item', () => isLaunchAtLoginEnabled())
  // Returns the real outcome so the UI never lies: { ok, enabled, error }.
  // - ok=false + error: writing the login item threw (surface it, don't swallow).
  // - ok=true but enabled!=requested: the OS/policy silently refused the change.
  // The renderer shows the reason instead of just snapping the toggle back.
  ipcMain.handle('set-login-item', (_event, enabled: boolean) => {
    if (!isMac && !isWin) {
      return { ok: false, enabled: false, error: 'unsupported-platform' }
    }
    try {
      app.setLoginItemSettings({
        openAtLogin: !!enabled,
        // Start hidden/minimized so autostart is unobtrusive; the window can
        // still be brought up from the Dock/tray.
        openAsHidden: isMac ? true : undefined,
        args: isWin ? WIN_LOGIN_ARGS : undefined,
      })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      console.error('[login-item] setLoginItemSettings failed:', error)
      return { ok: false, enabled: isLaunchAtLoginEnabled(), error }
    }
    const effective = isLaunchAtLoginEnabled()
    return { ok: effective === !!enabled, enabled: effective, error: '' }
  })

  // Auto-update controls (renderer-driven: check, then opt-in download/install).
  // The renderer passes its current UI language so downloads can be routed to
  // the China CDN mirror (zh) or R2 (others).
  ipcMain.handle('update-check', (_event, lang?: string) => {
    setUpdateLanguage(lang)
    // This channel is only hit by an explicit "check for update" click, so the
    // panel should re-open even if the version was previously dismissed.
    checkForUpdates(true)
  })
  ipcMain.handle('update-download', (_event, lang?: string) => {
    setUpdateLanguage(lang)
    startDownload()
  })
  ipcMain.handle('update-feed-query', (_event, params: unknown) => {
    setUpdateFeedQuery(params)
  })
  ipcMain.handle('update-install', () => {
    installUpdateNow()
  })

  // Synchronous OS locale lookup (e.g. "zh-CN", "en-US"). Used by the renderer
  // to pick a sensible default UI language on first run before any paint.
  ipcMain.on('get-system-locale', (event) => {
    event.returnValue = app.getLocale() || app.getSystemLocale?.() || ''
  })

  // Show a native OS notification (e.g. a scheduler reminder or a finished
  // task). Clicking it brings the window forward and asks the renderer to open
  // the given session.
  ipcMain.handle('notify', (_event, payload: { title?: string; body?: string; sessionId?: string; silent?: boolean; force?: boolean }) => {
    if (!Notification.isSupported() || !payload?.body) return false
    // Skip when the window is focused: the user is already watching, so a
    // notification (and sound) would just be noise, especially for short tasks.
    // Exception: a scheduled task (force) may fire into a session the user
    // isn't viewing even while the window is focused, so they must be told.
    if (!payload.force && mainWindow?.isFocused()) return false
    // Use the runtime app icon if one was set (via set-app-icon), so the
    // notification matches the current window/Dock icon. Falls back to the
    // packaged icon.
    const iconOpt = getRuntimeAppIcon() || getIconPath('png')
    const n = new Notification({
      title: payload.title || app.name,
      body: payload.body,
      silent: !!payload.silent,
      ...(iconOpt ? { icon: iconOpt } : {}),
    })
    n.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      }
      if (payload.sessionId) {
        mainWindow?.webContents.send('open-session', payload.sessionId)
      }
    })
    n.show()
    return true
  })
}

function emitMaximizeState() {
  const max = mainWindow?.isMaximized() ?? false
  mainWindow?.webContents.send('window-maximize-changed', max)
}

// Single-instance lock: focus the existing window instead of opening a second app.
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
}

function serveExcalidrawAssets() {
  const root = path.join(__dirname, '..', 'renderer', 'excalidraw')
  protocol.handle('cowasset', async (request) => {
    try {
      const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')
      const file = path.resolve(root, rel)
      if (file !== root && !file.startsWith(root + path.sep)) {
        return new Response('not found', { status: 404 })
      }
      const data = await fs.promises.readFile(file)
      return new Response(data, {
        headers: {
          'Content-Type': rel.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream',
          'Access-Control-Allow-Origin': '*',
        },
      })
    } catch {
      return new Response('not found', { status: 404 })
    }
  })
}

app.whenReady().then(async () => {
  resolveAndApplyLaunchConfig()
  serveExcalidrawAssets()
  app.on('web-contents-created', (_event, contents) => {
    if (isWebMode()) attachWebNavigationGuards(contents)
  })
  allowBackendFraming(session.defaultSession, () => {
    if (isWebMode()) return currentWebUrl()
    const server = getServerConfig()
    if (server.mode === 'remote') return server.url
    return pythonBackend ? `http://127.0.0.1:${pythonBackend.getPort()}` : ''
  })
  // Set Dock icon on macOS (PNG is most reliable for nativeImage)
  if (process.platform === 'darwin') {
    const pngPath = getIconPath('png')
    if (pngPath) {
      const icon = nativeImage.createFromPath(pngPath)
      if (!icon.isEmpty()) {
        app.dock.setIcon(icon)
        console.log('[Electron] Dock icon set:', pngPath)
      } else {
        console.warn('[Electron] Dock icon loaded but empty:', pngPath)
      }
    } else {
      console.warn('[Electron] Dock icon not found in resources/')
    }
  }

  // The chat input's voice recording uses getUserMedia. Local/remote keep the
  // old permissive behavior; web mode only grants the short whitelist to the
  // configured server origin and refuses everything else.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!isWebMode()) {
      callback(true)
      return
    }
    const requestingUrl =
      (details as { requestingUrl?: string } | undefined)?.requestingUrl || webContents?.getURL() || ''
    const origin = originOf(requestingUrl)
    if (!permissionAllowed(origin, permission, webServerOrigin())) {
      console.warn(`[web-mode] denied permission=${permission} origin=${origin || '<none>'}`)
      callback(false)
      return
    }
    if (permission === 'media' && process.platform === 'darwin') {
      const mediaTypes = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes || []
      const wantsVideo = mediaTypes.length > 0 && mediaTypes.every((t) => t === 'video')
      void (async () => {
        try {
          const kind = wantsVideo ? 'camera' : 'microphone'
          if (systemPreferences.getMediaAccessStatus(kind) === 'granted') {
            callback(true)
            return
          }
          callback(await systemPreferences.askForMediaAccess(kind))
        } catch {
          callback(false)
        }
      })()
      return
    }
    callback(true)
  })
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    if (!isWebMode()) return true
    const requestingUrl =
      (details as { requestingUrl?: string } | undefined)?.requestingUrl || webContents?.getURL() || ''
    const origin = originOf(requestingOrigin) || originOf(requestingUrl)
    return permissionAllowed(origin, permission, webServerOrigin())
  })

  // Web downloads get a native save dialog with the Content-Disposition name
  // (including Chinese names) pre-filled in the user's Downloads folder.
  session.defaultSession.on('will-download', (_event, item) => {
    if (!isWebMode()) return
    const filename = sanitizeDownloadFilename(item.getFilename())
    const defaultPath = path.join(app.getPath('downloads'), filename)
    item.setSaveDialogOptions({ defaultPath })
    console.log(`[web-mode] download started: ${filename} origin=${originOf(item.getURL()) || '<none>'}`)
    item.once('done', (_doneEvent, state) => {
      const savePath = item.getSavePath()
      if (state === 'completed') {
        console.log(`[web-mode] download completed: ${filename} -> ${savePath}`)
        return
      }
      console.warn(`[web-mode] download ${state}: ${filename}${savePath ? ` -> ${savePath}` : ''}`)
      if (savePath) void fs.promises.rm(savePath, { force: true }).catch(() => {})
    })
  })

  // On macOS the Chromium-layer handler above isn't enough: getUserMedia also
  // needs system-level (TCC) microphone authorization, which only the native
  // askForMediaAccess prompt can grant. The renderer asks for it right before
  // the first recording, so the system dialog only appears when mic is used.
  ipcMain.handle('mic-request-access', async () => {
    if (process.platform !== 'darwin') return true
    try {
      if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true
      return await systemPreferences.askForMediaAccess('microphone')
    } catch {
      return false
    }
  })

  setupIPC()
  setupThemeIPC(() => pythonBackend?.getDataDir() ?? '')
  setupHttpRelayIPC()
  setupScreenshotIPC()
  setupAppIconIPC({ getWindow: () => mainWindow, getTray })
  createWindow()
  refreshAppMenu()
  if (launchFallbackReason) showLaunchFallbackNotice()
  // No menu-bar tray on macOS — the Dock + window controls are enough there.
  // Keep the tray on Windows/Linux where minimizing to a tray icon is expected.
  if (!isMac) {
    createTray({
      getWindow: () => mainWindow,
      iconPath: getIconPath('png'),
      onQuit: () => {
        isQuitting = true
        app.quit()
      },
      isWebMode: () => isWebMode(),
      onWebRoute: (route) => openWebRoute(route),
      onOpenServerSettings: () => openSettingsWindow(),
      onReload: () => {
        if (isWebMode()) reloadWeb()
        else mainWindow?.webContents.reload()
      },
      onCheckForUpdates: () => checkForUpdates(true),
    })
  }
  // Re-apply a previously set icon/title before the page loads.
  applyCachedAppIcon()
  // Undo any damage the last update did to this app's shortcuts.
  try {
    repairWindowsShortcuts()
  } catch (e) {
    console.warn('[app-icon] shortcut repair failed:', (e as Error).message)
  }
  if (launchMode !== 'web') await startBackend()

  // Wire auto-update: a first silent check a few seconds after launch (so it
  // doesn't compete with backend startup), then poll every 4 hours so a
  // long-running window still surfaces new releases. Both are automatic checks
  // (userInitiated=false): the panel auto-opens once per new version, and once
  // the user dismisses it these polls only keep the footer/menu dot lit rather
  // than re-popping the panel. autoDownload is off, so any update is opt-in.
  initUpdater(() => mainWindow)
  // Web mode has no React renderer listening for update-status, so the shell
  // shows native notifications/dialogs instead (local/remote still use the UI).
  setUpdateStatusListener(handleWebUpdateStatus)
  setTimeout(() => checkForUpdates(), 5000)
  const UPDATE_POLL_MS = 4 * 60 * 60 * 1000
  setInterval(() => checkForUpdates(), UPDATE_POLL_MS)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else {
      showMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  isQuitting = true
  saveWindowState()
  destroyTray()
  pythonBackend?.stop()
})
