// Pure rules of the opt-in desktop web mode (server console in the shell).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = await mkdtemp(path.join(tmpdir(), 'cow-web-mode-'))
const outfile = path.join(dir, 'web-mode.mjs')
await build({
  stdin: {
    contents: `export * from './src/main/web-mode.ts';`,
    resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
})
const mod = await import(pathToFileURL(outfile))
test.after(() => rm(dir, { recursive: true, force: true }))

const mac = { platform: 'darwin', osRelease: '24.0.0' }
const win11 = { platform: 'win32', osRelease: '10.0.22631' }
const win7 = { platform: 'win32', osRelease: '6.1.7601' }
const win81 = { platform: 'win32', osRelease: '6.3.9600' }

test('local and remote keep their 2.5.16 behavior', () => {
  assert.deepEqual(mod.resolveLaunchMode({ mode: 'local', url: '' }, mac), {
    mode: 'local',
    url: '',
    requestedMode: 'local',
  })
  assert.deepEqual(mod.resolveLaunchMode({ mode: 'remote', url: 'http://1.2.3.4:9899/' }, mac), {
    mode: 'remote',
    url: 'http://1.2.3.4:9899',
    requestedMode: 'remote',
  })
  const missing = mod.resolveLaunchMode({ mode: 'remote', url: '' }, mac)
  assert.equal(missing.mode, 'local')
  assert.equal(missing.fallbackReason, 'missing-remote-url')
})

test('web mode is opt-in, defaults the URL, and requires https or loopback', () => {
  const def = mod.resolveLaunchMode({ mode: 'web', url: '' }, mac)
  assert.equal(def.mode, 'web')
  assert.equal(def.url, mod.DEFAULT_WEB_URL)

  assert.equal(mod.resolveLaunchMode({ mode: 'web', url: 'https://example.com:8443/' }, mac).mode, 'web')
  assert.equal(mod.resolveLaunchMode({ mode: 'web', url: 'http://localhost:8899' }, mac).mode, 'web')
  assert.equal(mod.resolveLaunchMode({ mode: 'web', url: 'http://127.0.0.1:8899' }, mac).mode, 'web')
  const insecure = mod.resolveLaunchMode({ mode: 'web', url: 'http://192.168.1.20:8443' }, mac)
  assert.equal(insecure.mode, 'local')
  assert.equal(insecure.fallbackReason, 'insecure-web-url')
})

test('Win7/Win8 legacy falls back to local with a reason', () => {
  assert.equal(mod.isLegacyWindows('win32', '6.1.7601'), true)
  assert.equal(mod.isLegacyWindows('win32', '6.3.9600'), true)
  assert.equal(mod.isLegacyWindows('win32', '10.0.22631'), false)
  assert.equal(mod.isLegacyWindows('darwin', '6.1.7601'), false)
  for (const env of [win7, win81]) {
    const decided = mod.resolveLaunchMode({ mode: 'web', url: 'https://lessonbench.site:8443' }, env)
    assert.equal(decided.mode, 'local')
    assert.equal(decided.fallbackReason, 'legacy-windows')
  }
  assert.equal(mod.resolveLaunchMode({ mode: 'web', url: 'https://lessonbench.site:8443' }, win11).mode, 'web')
})

test('URL normalization strips trailing slashes and rejects non-http(s)', () => {
  assert.equal(mod.normalizeServerUrl(' https://lessonbench.site:8443/// '), 'https://lessonbench.site:8443')
  assert.equal(mod.normalizeServerUrl(''), '')
  assert.equal(mod.normalizeServerUrl(undefined), '')
  assert.throws(() => mod.normalizeServerUrl('ftp://example.com'))
  assert.throws(() => mod.normalizeServerUrl('javascript:alert(1)'))
  assert.throws(() => mod.normalizeServerUrl('not a url'))
})

test('navigation whitelist keeps same origin inside and sends other http(s) out', () => {
  const server = 'https://lessonbench.site:8443'
  assert.equal(mod.decideNavigation('https://lessonbench.site:8443/home', server), 'allow')
  assert.equal(mod.decideNavigation('https://lessonbench.site:8443/auth/login?next=/', server), 'allow')
  assert.equal(mod.decideNavigation('https://other.example.com/x', server), 'external')
  assert.equal(mod.decideNavigation('http://lessonbench.site:8443/x', server), 'external')
  assert.equal(mod.decideNavigation('https://sub.lessonbench.site:8443/', server), 'external')
  assert.equal(mod.decideNavigation('file:///etc/passwd', server), 'deny')
  assert.equal(mod.decideNavigation('javascript:alert(1)', server), 'deny')
  assert.equal(mod.decideNavigation('data:text/html,hi', server), 'deny')
  assert.equal(mod.decideNavigation('not a url', server), 'deny')
})

test('window.open uses in-app windows for same origin, browser for external, deny for dangerous', () => {
  const server = 'https://lessonbench.site:8443'
  assert.equal(mod.decideWindowOpen('https://lessonbench.site:8443/api/file?path=x', server), 'internal')
  assert.equal(mod.decideWindowOpen('/home', server), 'deny') // unresolved relative URLs are not trusted
  assert.equal(mod.decideWindowOpen('https://example.com/', server), 'external')
  assert.equal(mod.decideWindowOpen('file:///tmp/a.html', server), 'deny')
  assert.equal(mod.decideWindowOpen('about:blank', server), 'deny')
})

test('web route helpers map shell menu actions to console paths', () => {
  assert.equal(mod.webRouteUrl('https://lessonbench.site:8443/', '/'), 'https://lessonbench.site:8443/')
  assert.equal(mod.webRouteUrl('https://lessonbench.site:8443', 'settings'), 'https://lessonbench.site:8443/settings')
  assert.equal(mod.webRouteUrl('', '/home'), `${mod.DEFAULT_WEB_URL}/home`)
  assert.equal(mod.mapMenuActionToWebRoute('new-chat'), '/')
  assert.equal(mod.mapMenuActionToWebRoute('open-settings'), '/settings')
  assert.equal(mod.mapMenuActionToWebRoute('view-logs'), '/logs')
  assert.equal(mod.mapMenuActionToWebRoute('unknown'), null)
})

test('permission whitelist only grants necessary permissions to the server origin', () => {
  const server = 'https://lessonbench.site:8443'
  assert.equal(mod.permissionAllowed(server, 'media', server), true)
  assert.equal(mod.permissionAllowed(server, 'notifications', server), true)
  assert.equal(mod.permissionAllowed(server, 'clipboard-sanitized-write', server), true)
  assert.equal(mod.permissionAllowed('https://evil.example', 'media', server), false)
  assert.equal(mod.permissionAllowed(server, 'geolocation', server), false)
  assert.equal(mod.permissionAllowed(server, 'midi', server), false)
  assert.equal(mod.permissionAllowed('', 'media', server), false)
  assert.equal(mod.permissionAllowed(server, 'media', ''), false)
})

test('fallback URL carries server address and reason to the local page', () => {
  const file = path.join(dir, 'web-fallback.html')
  const url = mod.buildFallbackUrl(file, 'https://lessonbench.site:8443', '连接超时 (ETIMEDOUT)')
  assert.ok(url.startsWith('file://'))
  const parsed = new URL(url)
  assert.equal(parsed.pathname, pathToFileURL(file).pathname)
  assert.equal(parsed.searchParams.get('url'), 'https://lessonbench.site:8443')
  assert.equal(parsed.searchParams.get('error'), '连接超时 (ETIMEDOUT)')
})

test('session cleanup triggers only when crossing interfaces or server URLs', () => {
  const local = { mode: 'local', url: '' }
  const local2 = { mode: 'local', url: 'https://old.example' }
  const webA = { mode: 'web', url: 'https://a.example' }
  const webA2 = { mode: 'web', url: 'https://a.example/' }
  const webB = { mode: 'web', url: 'https://b.example' }
  const remoteA = { mode: 'remote', url: 'https://a.example' }
  assert.equal(mod.shouldClearSession(local, local), false)
  assert.equal(mod.shouldClearSession(local, local2), false)
  assert.equal(mod.shouldClearSession(local, webA), true)
  assert.equal(mod.shouldClearSession(webA, webB), true)
  assert.equal(mod.shouldClearSession(webA, webA), false)
  assert.equal(mod.shouldClearSession(webA, webA2), true) // raw config strings differ
  assert.equal(mod.shouldClearSession(webA, local), true)
  assert.equal(mod.shouldClearSession(webA, remoteA), true)
  assert.equal(mod.shouldClearSession(remoteA, remoteA), false)
})

test('download filenames keep Chinese names but drop paths and control chars', () => {
  assert.equal(mod.sanitizeDownloadFilename('Unit8-逐句跟读.pptx'), 'Unit8-逐句跟读.pptx')
  assert.equal(mod.sanitizeDownloadFilename('../../etc/周计划.pdf'), '周计划.pdf')
  assert.equal(mod.sanitizeDownloadFilename('C:\\Users\\a\\教案.docx'), '教案.docx')
  assert.equal(mod.sanitizeDownloadFilename('bad\u0000name\n.txt'), 'badname.txt')
  assert.equal(mod.sanitizeDownloadFilename(''), 'download')
  assert.equal(mod.sanitizeDownloadFilename('..'), 'download')
})
