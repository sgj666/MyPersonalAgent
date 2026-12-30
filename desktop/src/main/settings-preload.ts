// Minimal preload for the shell's local server-settings window only. Never
// attached to remote web pages (they get no preload at all in P0).
import * as electron from 'electron'
import type { ServerConfig } from './server-config'

const { contextBridge, ipcRenderer } = electron

contextBridge.exposeInMainWorld('cowShell', {
  getServerConfig: () => ipcRenderer.invoke('get-server-config') as Promise<ServerConfig>,
  setServerConfig: (config: Partial<ServerConfig>) =>
    ipcRenderer.invoke('set-server-config', config) as Promise<ServerConfig>,
  isWebModeSupported: () => ipcRenderer.invoke('is-web-mode-supported') as Promise<boolean>,
  getDefaultWebUrl: () => ipcRenderer.invoke('get-default-web-url') as Promise<string>,
  openLogFolder: () => ipcRenderer.invoke('open-log-folder') as Promise<void>,
})
