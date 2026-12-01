/**
 * Where the desktop shell gets its backend from.
 *
 * `local` (the default) spawns the bundled Python backend, exactly as before.
 * `remote` talks to a CowAgent server over HTTP instead — either because the
 * user keeps one on a VPS, or because several machines should share one
 * workspace. The choice lives in `server.json` under `userData` rather than in
 * config.json: it decides *which* config.json is in play, so it cannot live
 * inside one.
 */
import * as fs from 'fs'
import * as path from 'path'
import * as electron from 'electron'

export interface ServerConfig {
  mode: 'local' | 'remote'
  /** Base URL without a trailing slash, e.g. `http://1.2.3.4:9899`. */
  url: string
}

function configPath(): string {
  return path.join(electron.app.getPath('userData'), 'server.json')
}

function normaliseUrl(raw: unknown): string {
  const url = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : ''
  if (!url) return ''
  if (!/^https?:\/\/[^\s/]+/i.test(url)) {
    throw new Error('remote url must start with http:// or https://')
  }
  return url
}

export function getServerConfig(): ServerConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8')) as Partial<ServerConfig> | null
    const url = normaliseUrl(raw?.url)
    // A remote mode with no address is not a mode: fall back to local rather
    // than leaving the app pointed at nothing.
    return raw?.mode === 'remote' && url ? { mode: 'remote', url } : { mode: 'local', url }
  } catch {
    return { mode: 'local', url: '' }
  }
}

export function setServerConfig(next: Partial<ServerConfig>): ServerConfig {
  const current = getServerConfig()
  const mode = next?.mode === 'remote' || next?.mode === 'local' ? next.mode : current.mode
  const url = 'url' in (next ?? {}) ? normaliseUrl(next?.url) : current.url
  if (mode === 'remote' && !url) throw new Error('a remote server needs an address')
  const merged: ServerConfig = { mode, url }
  const target = configPath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, `${JSON.stringify(merged, null, 2)}\n`, 'utf8')
  return merged
}
