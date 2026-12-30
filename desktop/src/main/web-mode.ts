// Pure decisions for the opt-in desktop web mode (server console in the shell).
// Kept free of Electron imports so desktop/tests can exercise every rule
// without launching a window.
import { pathToFileURL } from 'url'

export type ServerMode = 'local' | 'remote' | 'web'

export interface ServerConfigLike {
  mode: ServerMode
  url: string
}

export interface LaunchDecision {
  /** Effective mode for this launch (may fall back from a requested mode). */
  mode: ServerMode
  url: string
  requestedMode: ServerMode
  fallbackReason?: 'legacy-windows' | 'insecure-web-url' | 'missing-remote-url'
}

export const DEFAULT_WEB_URL = 'https://lessonbench.site:8443'

// The web console needs a secure context for clipboard, notifications and the
// microphone, so plain http is only accepted on loopback (local dev/mock).
export function isLoopbackHost(hostname: string): boolean {
  const host = (hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

export function normalizeServerUrl(raw: unknown): string {
  const url = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : ''
  if (!url) return ''
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('unsupported protocol')
    }
    if (!parsed.hostname) throw new Error('missing host')
  } catch {
    throw new Error('remote url must start with http:// or https://')
  }
  return url
}

export function isSecureWebUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'https:') return true
    return parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)
  } catch {
    return false
  }
}

export function isLegacyWindows(platform: string, osRelease: string): boolean {
  if (platform !== 'win32') return false
  const major = Number((osRelease || '').split('.')[0])
  // Windows 7/8/8.1 report NT 6.x; Win10/11 report 10.x.
  return Number.isFinite(major) && major < 10
}

/**
 * Decide which interface this launch should show. `web` is strictly opt-in;
 * `local` and `remote` keep their 2.5.16 behavior. Win7 legacy and insecure
 * (non-https, non-loopback) web URLs fall back to the local renderer.
 */
export function resolveLaunchMode(
  config: Partial<ServerConfigLike> | null | undefined,
  env: { platform: string; osRelease: string },
): LaunchDecision {
  const requested = config?.mode === 'remote' || config?.mode === 'web' ? config.mode : 'local'
  let url = typeof config?.url === 'string' ? config.url.trim().replace(/\/+$/, '') : ''

  if (requested === 'remote') {
    if (!url) return { mode: 'local', url: '', requestedMode: 'remote', fallbackReason: 'missing-remote-url' }
    return { mode: 'remote', url, requestedMode: 'remote' }
  }

  if (requested === 'web') {
    const effectiveUrl = url || DEFAULT_WEB_URL
    if (isLegacyWindows(env.platform, env.osRelease)) {
      return { mode: 'local', url: effectiveUrl, requestedMode: 'web', fallbackReason: 'legacy-windows' }
    }
    if (!isSecureWebUrl(effectiveUrl)) {
      return { mode: 'local', url: effectiveUrl, requestedMode: 'web', fallbackReason: 'insecure-web-url' }
    }
    return { mode: 'web', url: effectiveUrl, requestedMode: 'web' }
  }

  return { mode: 'local', url, requestedMode: 'local' }
}

export function originOf(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.origin
  } catch {
    return ''
  }
}

export type NavigationDecision = 'allow' | 'external' | 'deny'

/** Same-origin http(s) stays in the shell; other http(s) goes to the browser. */
export function decideNavigation(targetUrl: string, serverUrl: string): NavigationDecision {
  let target: URL
  try {
    target = new URL(targetUrl)
  } catch {
    return 'deny'
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return 'deny'
  const serverOrigin = originOf(serverUrl)
  if (!serverOrigin) return 'external'
  return target.origin === serverOrigin ? 'allow' : 'external'
}

/**
 * window.open: same-origin pages (artifact previews, downloads) open in an
 * in-app browser window so they share the login cookie; anything else goes to
 * the system browser; dangerous schemes are denied.
 */
export function decideWindowOpen(targetUrl: string, serverUrl: string): 'internal' | 'external' | 'deny' {
  const decision = decideNavigation(targetUrl, serverUrl)
  if (decision === 'allow') return 'internal'
  if (decision === 'external') return 'external'
  return 'deny'
}

export const WEB_ROUTE_PATHS = {
  newChat: '/',
  home: '/home',
  settings: '/settings',
  logs: '/logs',
} as const

export function webRouteUrl(serverUrl: string, route: string): string {
  const base = (serverUrl || DEFAULT_WEB_URL).replace(/\/+$/, '')
  const normalized = route.startsWith('/') ? route : `/${route}`
  return `${base}${normalized}`
}

export function mapMenuActionToWebRoute(action: string): string | null {
  switch (action) {
    case 'new-chat':
      return WEB_ROUTE_PATHS.newChat
    case 'open-settings':
      return WEB_ROUTE_PATHS.settings
    case 'view-logs':
      return WEB_ROUTE_PATHS.logs
    default:
      return null
  }
}

// Permissions the web console genuinely needs; everything else is refused for
// remote pages. Keep this list deliberately short.
const ALLOWED_WEB_PERMISSIONS = new Set([
  'media',
  'notifications',
  'clipboard-read',
  'clipboard-sanitized-write',
  'fullscreen',
])

export function permissionAllowed(origin: string, permission: string, serverOrigin: string): boolean {
  if (!origin || !serverOrigin || origin !== serverOrigin) return false
  return ALLOWED_WEB_PERMISSIONS.has(permission)
}

export function buildFallbackUrl(fallbackHtmlPath: string, serverUrl: string, error: string): string {
  const url = pathToFileURL(fallbackHtmlPath)
  url.searchParams.set('url', serverUrl)
  url.searchParams.set('error', error)
  return url.toString()
}

/** Clear cookies/session when the target server (or interface) changes. */
export function shouldClearSession(prev: ServerConfigLike, next: ServerConfigLike): boolean {
  if (prev.mode === next.mode && prev.url === next.url) return false
  // local <-> local never touches the server session; anything involving a
  // server (web/remote) must not leave the old account's cookies behind.
  return prev.mode !== 'local' || next.mode !== 'local'
}

export function sanitizeDownloadFilename(name: string, fallback = 'download'): string {
  const base = (name || '').split(/[\\/]/).pop() || ''
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback
  return cleaned
}
