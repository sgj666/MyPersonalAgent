import { BrowserWindow, desktopCapturer, ipcMain, screen, shell, systemPreferences } from 'electron'
import path from 'path'
import { selectionToCrop, type Rect } from './screenshot-geometry'
import { exclusive } from './screenshot-lock'

/** Overlay texts, supplied by the renderer so they follow its i18n. */
interface OverlayLabels {
  hint: string
  confirm: string
  cancel: string
}

export interface ScreenshotOptions {
  hideWindow: boolean
  labels: OverlayLabels
}

export type ScreenshotResult =
  | { ok: true; dataUrl: string }
  | { ok: false; canceled?: boolean; error?: 'permission' | 'busy' | string }

interface OverlaySession {
  overlay: BrowserWindow
  /** Frozen screen shown under the selection mask. */
  backdrop: string
  labels: OverlayLabels
  finish: (selection: Rect | null) => void
}

// Hiding a window is animated on both macOS and Windows; capturing sooner
// leaves a half-faded ghost of it in the screenshot.
const HIDE_SETTLE_MS = 250
const BACKDROP_JPEG_QUALITY = 90
const MAC_SCREEN_CAPTURE_SETTINGS =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

let active: OverlaySession | null = null

// The overlay is a single self-contained page: it only needs the frozen screen
// image and a rectangle picker, so it does not go through the React renderer.
const OVERLAY_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent;
    cursor: crosshair; user-select: none; font: 13px -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif }
  #shot { position: fixed; background-repeat: no-repeat }
  #mask { position: fixed; inset: 0; background: rgba(0, 0, 0, .4) }
  #hint { position: fixed; top: 48px; left: 50%; transform: translateX(-50%); padding: 6px 14px;
    border-radius: 6px; color: #fff; background: rgba(0, 0, 0, .7); pointer-events: none }
  #sel { position: fixed; display: none; box-sizing: border-box; border: 1px solid #22c55e;
    box-shadow: 0 0 0 99999px rgba(0, 0, 0, .4) }
  #bar { position: fixed; display: none; gap: 4px; padding: 4px; border-radius: 6px;
    background: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, .35); cursor: default }
  #bar button { width: 30px; height: 26px; border: 0; border-radius: 4px; background: transparent;
    font-size: 17px; line-height: 1; cursor: pointer }
  #bar button:hover { background: #eee }
  #no { color: #dc2626 } #ok { color: #16a34a }
</style></head><body>
<div id="shot"></div><div id="mask"></div><div id="hint"></div><div id="sel"></div>
<div id="bar"><button id="no">&#10005;</button><button id="ok">&#10003;</button></div>
<script>
  const api = window.electronAPI
  const $ = (id) => document.getElementById(id)
  const MIN_SIZE = 4, BAR_W = 72, BAR_H = 34, GAP = 6
  let anchor = null, rect = null

  api.screenshotOverlayInit().then((init) => {
    if (!init) return
    const shot = $('shot')
    shot.style.left = -init.offset.x + 'px'
    shot.style.top = -init.offset.y + 'px'
    shot.style.width = init.display.width + 'px'
    shot.style.height = init.display.height + 'px'
    shot.style.backgroundSize = '100% 100%'
    shot.style.backgroundImage = 'url(' + init.backdrop + ')'
    $('hint').textContent = init.labels.hint
    $('ok').title = init.labels.confirm
    $('no').title = init.labels.cancel
  })

  const done = (selection) => api.screenshotOverlayDone(selection)

  function draw() {
    const sel = $('sel')
    sel.style.display = 'block'
    sel.style.left = rect.x + 'px'
    sel.style.top = rect.y + 'px'
    sel.style.width = rect.width + 'px'
    sel.style.height = rect.height + 'px'
    $('mask').style.display = 'none'
    $('hint').style.display = 'none'
  }

  function placeBar() {
    const bar = $('bar')
    // Below the selection's right edge; above it (or inside) when there is no room.
    let top = rect.y + rect.height + GAP
    if (top + BAR_H > innerHeight) top = rect.y - BAR_H - GAP
    if (top < 0) top = rect.y + rect.height - BAR_H - GAP
    bar.style.top = top + 'px'
    bar.style.left = Math.max(0, rect.x + rect.width - BAR_W) + 'px'
    bar.style.display = 'flex'
  }

  addEventListener('mousedown', (e) => {
    if (e.button !== 0 || $('bar').contains(e.target)) return
    anchor = { x: e.clientX, y: e.clientY }
    $('bar').style.display = 'none'
  })
  addEventListener('mousemove', (e) => {
    if (!anchor) return
    rect = {
      x: Math.min(anchor.x, e.clientX), y: Math.min(anchor.y, e.clientY),
      width: Math.abs(e.clientX - anchor.x), height: Math.abs(e.clientY - anchor.y),
    }
    draw()
  })
  addEventListener('mouseup', () => {
    if (!anchor) return
    anchor = null
    // A plain click (no drag) keeps the previous selection, if any.
    if (rect && rect.width >= MIN_SIZE && rect.height >= MIN_SIZE) placeBar()
  })
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') done(null)
    if (e.key === 'Enter' && $('bar').style.display === 'flex') done(rect)
  })
  addEventListener('contextmenu', (e) => { e.preventDefault(); done(null) })
  $('ok').addEventListener('click', () => done(rect))
  $('no').addEventListener('click', () => done(null))
</script></body></html>`

function hasScreenAccess(): boolean {
  if (process.platform !== 'darwin') return true
  return systemPreferences.getMediaAccessStatus('screen') === 'granted'
}

async function captureDisplay(display: Electron.Display): Promise<Electron.NativeImage> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    },
  })
  // display_id can be empty on some systems; the source order then follows
  // the display order.
  const index = screen.getAllDisplays().findIndex((d) => d.id === display.id)
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[index] ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('screen capture returned no image')
  return source.thumbnail
}

/** Show the frozen screen with a rectangle picker; resolves with the selection or null. */
function pickSelection(display: Electron.Display, backdrop: string, labels: OverlayLabels): Promise<Rect | null> {
  return new Promise((resolve) => {
    const overlay = new BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      // Without this macOS keeps the window below the menu bar.
      enableLargerThanScreen: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    overlay.setAlwaysOnTop(true, 'screen-saver')
    // macOS only: without it the overlay stays on the Space it was created on,
    // so over a full-screen app (or another display's Space) it is invisible
    // while the main window is already hidden. skipTransformProcessType keeps
    // the Dock icon. Windows has no Spaces; a topmost window is enough there.
    if (process.platform === 'darwin') {
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    }
    overlay.setBounds(display.bounds)

    let settled = false
    const finish = (selection: Rect | null) => {
      if (settled) return
      settled = true
      // Map against where the OS actually put the overlay, read before it closes.
      const bounds = overlay.isDestroyed() ? display.bounds : overlay.getBounds()
      const onDisplay = selection && {
        ...selection,
        x: Number(selection.x) + bounds.x - display.bounds.x,
        y: Number(selection.y) + bounds.y - display.bounds.y,
      }
      active = null
      if (!overlay.isDestroyed()) overlay.destroy()
      resolve(onDisplay)
    }
    active = { overlay, backdrop, labels, finish }
    // Closed by the OS (Alt+F4 / Cmd+W) counts as a cancel.
    overlay.on('closed', () => finish(null))
    overlay
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`)
      .then(() => overlay.focus())
      .catch((err) => {
        console.error('[Electron] Screenshot overlay failed to load:', err)
        finish(null)
      })
  })
}

async function runCapture(win: BrowserWindow | null, options: ScreenshotOptions): Promise<ScreenshotResult> {
  if (!hasScreenAccess()) {
    // Asking for sources is what makes macOS show its prompt and list the app
    // under Screen Recording; the image it returns without access is useless.
    await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => [])
    return { ok: false, error: 'permission' }
  }

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const shouldHide = !!options?.hideWindow && !!win && win.isVisible()
  try {
    if (shouldHide) {
      win.hide()
      await new Promise((resolve) => setTimeout(resolve, HIDE_SETTLE_MS))
    }
    const image = await captureDisplay(display)
    const backdrop = `data:image/jpeg;base64,${image.toJPEG(BACKDROP_JPEG_QUALITY).toString('base64')}`
    const selection = await pickSelection(display, backdrop, options.labels)
    if (!selection) return { ok: false, canceled: true }

    const crop = selectionToCrop(selection, display.size, image.getSize())
    if (!crop) return { ok: false, canceled: true }
    return { ok: true, dataUrl: image.crop(crop).toDataURL() }
  } catch (err) {
    console.error('[Electron] Screenshot failed:', err)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    // Whatever went wrong, never leave a topmost overlay behind or the main
    // window hidden.
    const leftover = active?.overlay
    active = null
    if (leftover && !leftover.isDestroyed()) leftover.destroy()
    if (win && !win.isDestroyed()) {
      if (shouldHide) win.show()
      win.focus()
    }
  }
}

// One capture at a time: a second click while the window is still hiding would
// otherwise open a second overlay that nothing can close.
const captureScreenshot = exclusive(runCapture, (): ScreenshotResult => ({ ok: false, error: 'busy' }))

export function setupScreenshotIPC(): void {
  ipcMain.handle('screenshot-capture', (event, options: ScreenshotOptions) =>
    captureScreenshot(BrowserWindow.fromWebContents(event.sender), options),
  )
  ipcMain.handle('screenshot-open-settings', () =>
    process.platform === 'darwin' ? shell.openExternal(MAC_SCREEN_CAPTURE_SETTINGS) : undefined,
  )

  // Overlay-only channels: ignore any sender that is not the live overlay.
  ipcMain.handle('screenshot-overlay-init', (event) => {
    if (!active || event.sender !== active.overlay.webContents) return null
    const bounds = active.overlay.getBounds()
    const display = screen.getDisplayMatching(bounds)
    return {
      backdrop: active.backdrop,
      labels: active.labels,
      display: display.size,
      offset: { x: bounds.x - display.bounds.x, y: bounds.y - display.bounds.y },
    }
  })
  ipcMain.handle('screenshot-overlay-done', (event, selection: Rect | null) => {
    if (!active || event.sender !== active.overlay.webContents) return
    active.finish(selection)
  })
}
