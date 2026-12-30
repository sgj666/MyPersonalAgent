/**
 * Where the desktop shell gets its interface from.
 *
 * `local` (the default) spawns the bundled Python backend and loads the packed
 * renderer, exactly as before. `remote` keeps the old desktop renderer but
 * talks to a CowAgent server over HTTP instead. `web` (opt-in pilot) loads the
 * server's web console directly in the main window. The choice lives in
 * `server.json` under `userData` rather than in config.json: it decides *which*
 * config.json is in play, so it cannot live inside one.
 */
import * as fs from 'fs'
import * as path from 'path'
import * as electron from 'electron'
import { DEFAULT_WEB_URL, isSecureWebUrl, normalizeServerUrl, type ServerMode } from './web-mode'

export interface ServerConfig {
  mode: ServerMode
  /** Base URL without a trailing slash, e.g. `http://1.2.3.4:9899`. */
  url: string
}

function configPath(): string {
  return path.join(electron.app.getPath('userData'), 'server.json')
}

export function getServerConfig(): ServerConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8')) as Partial<ServerConfig> | null
    const url = normalizeServerUrl(raw?.url)
    if (raw?.mode === 'web') {
      const webUrl = url || DEFAULT_WEB_URL
      // A hand-edited insecure web URL silently falls back to the local UI
      // rather than loading a non-secure page in the shell.
      if (!isSecureWebUrl(webUrl)) return { mode: 'local', url }
      return { mode: 'web', url: webUrl }
    }
    // A remote mode with no address is not a mode: fall back to local rather
    // than leaving the app pointed at nothing.
    return raw?.mode === 'remote' && url ? { mode: 'remote', url } : { mode: 'local', url }
  } catch {
    return { mode: 'local', url: '' }
  }
}

export function setServerConfig(next: Partial<ServerConfig>): ServerConfig {
  const current = getServerConfig()
  const mode =
    next?.mode === 'web' || next?.mode === 'remote' || next?.mode === 'local' ? next.mode : current.mode
  let url = 'url' in (next ?? {}) ? normalizeServerUrl(next?.url) : current.url
  if (mode === 'web') {
    if (!url) url = DEFAULT_WEB_URL
    if (!isSecureWebUrl(url)) {
      throw new Error('web mode requires an https:// address or localhost')
    }
  }
  if (mode === 'remote' && !url) throw new Error('a remote server needs an address')
  const merged: ServerConfig = { mode, url }
  const target = configPath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, `${JSON.stringify(merged, null, 2)}\n`, 'utf8')
  return merged
}
