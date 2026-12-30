import { app, Menu, BrowserWindow, shell } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { loadAppConfig } from './themes'

const isMac = process.platform === 'darwin'
const SKILL_HUB_URL = 'https://skills.cowagent.ai/'
const DEFAULT_DOCS_URL = 'https://docs.cowagent.ai'

export interface AppMenuActions {
  isWebMode: () => boolean
  openWebRoute: (route: string) => void
  reloadWeb: () => void
  openServerSettings: () => void
  switchToLocal: () => void
  checkForUpdates: () => void
  openLogFolder: () => void
  showWindow: () => void
  hideWindow: () => void
}

// Send a menu-triggered action to the renderer (e.g. new chat, open settings).
function emit(win: BrowserWindow | null, action: string) {
  win?.webContents.send('menu-action', action)
}

function isWeb(actions?: AppMenuActions): boolean {
  return actions?.isWebMode() === true
}

function runRouteOrEmit(
  win: () => BrowserWindow | null,
  actions: AppMenuActions | undefined,
  action: string,
  webRoute: string,
) {
  if (isWeb(actions)) actions!.openWebRoute(webRoute)
  else emit(win(), action)
}

/**
 * Build a minimal, purpose-built application menu. We intentionally drop most of
 * Electron's verbose defaults and keep only items that are actually useful for
 * this app, plus the shortcuts users expect (New Chat, Settings, Reload, etc).
 * In web mode the same actions navigate the remote web console instead of
 * sending IPC to the bundled React renderer.
 */
export function buildAppMenu(getWindow: () => BrowserWindow | null, actions?: AppMenuActions) {
  const win = () => getWindow()
  const web = isWeb(actions)

  const appMenu: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            {
              label: 'Settings…',
              accelerator: 'Cmd+,',
              click: () => runRouteOrEmit(win, actions, 'open-settings', '/settings'),
            },
            ...(actions
              ? ([
                  { label: 'Server Settings…', click: () => actions.openServerSettings() },
                  ...(web ? [{ label: 'Switch to Local Interface', click: () => actions.switchToLocal() }] : []),
                ] as MenuItemConstructorOptions[])
              : []),
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        },
      ]
    : []

  const fileMenu: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      {
        label: 'New Chat',
        accelerator: 'CmdOrCtrl+N',
        click: () => runRouteOrEmit(win, actions, 'new-chat', '/'),
      },
      ...(web && actions
        ? ([{ label: 'Home', click: () => actions.openWebRoute('/home') }] as MenuItemConstructorOptions[])
        : []),
      ...(!isMac
        ? ([
            {
              label: 'Settings',
              accelerator: 'Ctrl+,',
              click: () => runRouteOrEmit(win, actions, 'open-settings', '/settings'),
            },
            ...(actions
              ? ([
                  { label: 'Server Settings…', click: () => actions.openServerSettings() },
                  ...(web ? [{ label: 'Switch to Local Interface', click: () => actions.switchToLocal() }] : []),
                ] as MenuItemConstructorOptions[])
              : []),
            { type: 'separator' },
            { role: 'quit' },
          ] as MenuItemConstructorOptions[])
        : []),
    ],
  }

  const editMenu: MenuItemConstructorOptions = {
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'selectAll' },
    ],
  }

  const reloadItem: MenuItemConstructorOptions =
    web && actions
      ? { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => actions.reloadWeb() }
      : { role: 'reload' }

  const viewMenu: MenuItemConstructorOptions = {
    label: 'View',
    submenu: [
      reloadItem,
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  }

  const windowMenu: MenuItemConstructorOptions = {
    label: 'Window',
    submenu: [
      ...(web && actions
        ? ([
            { label: 'Show Window', click: () => actions.showWindow() },
            { label: 'Hide to Tray', click: () => actions.hideWindow() },
            { type: 'separator' },
          ] as MenuItemConstructorOptions[])
        : []),
      { role: 'minimize' },
      ...(isMac ? ([{ role: 'zoom' }] as MenuItemConstructorOptions[]) : []),
      { type: 'separator' },
      // Explicit Close so Cmd/Ctrl+W reliably triggers our close-to-tray hide.
      { label: 'Close Window', accelerator: 'CmdOrCtrl+W', click: () => win()?.close() },
    ],
  }

  const appConfig = loadAppConfig()
  const docsUrl = typeof appConfig?.docsUrl === 'string' ? appConfig.docsUrl.trim() : DEFAULT_DOCS_URL
  const linkItems: MenuItemConstructorOptions[] = [
    ...(docsUrl ? [{ label: 'Documentation', click: () => shell.openExternal(docsUrl) }] : []),
    ...(appConfig?.skillHub !== false
      ? [{ label: 'Skill Hub', click: () => shell.openExternal(SKILL_HUB_URL) }]
      : []),
  ]
  const helpMenu: MenuItemConstructorOptions = {
    label: 'Help',
    submenu: [
      {
        label: 'View Logs',
        click: () => runRouteOrEmit(win, actions, 'view-logs', '/logs'),
      },
      ...(actions
        ? ([
            { label: 'Open Log Folder', click: () => actions.openLogFolder() },
            { label: 'Check for Updates…', click: () => actions.checkForUpdates() },
          ] as MenuItemConstructorOptions[])
        : []),
      ...(linkItems.length ? [{ type: 'separator' } as MenuItemConstructorOptions, ...linkItems] : []),
    ],
  }

  const template: MenuItemConstructorOptions[] = [
    ...appMenu,
    fileMenu,
    editMenu,
    viewMenu,
    windowMenu,
    helpMenu,
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
