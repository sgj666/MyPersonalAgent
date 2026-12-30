// server.json compatibility across local / remote / web modes. Electron's app
// module is stubbed so the real server-config.ts read/write path is exercised
// against a temp directory without launching Electron.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = await mkdtemp(path.join(tmpdir(), 'cow-server-config-'))
const outfile = path.join(dir, 'server-config.mjs')
await build({
  stdin: {
    contents: `export { getServerConfig, setServerConfig } from './src/main/server-config.ts';`,
    resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  plugins: [
    {
      name: 'stub-electron',
      setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'stub' }))
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: `export const app = { getPath: () => process.env.TEST_USER_DATA };`,
          loader: 'js',
        }))
      },
    },
  ],
})
process.env.TEST_USER_DATA = dir
const { getServerConfig, setServerConfig } = await import(pathToFileURL(outfile))
const serverJson = path.join(dir, 'server.json')
test.after(() => rm(dir, { recursive: true, force: true }))

test('missing server.json defaults to local', () => {
  assert.deepEqual(getServerConfig(), { mode: 'local', url: '' })
})

test('remote config keeps URL compatibility and trims trailing slash', () => {
  const saved = setServerConfig({ mode: 'remote', url: 'http://1.2.3.4:9899///' })
  assert.deepEqual(saved, { mode: 'remote', url: 'http://1.2.3.4:9899' })
  assert.deepEqual(getServerConfig(), saved)
  assert.throws(() => setServerConfig({ mode: 'remote', url: '' }))
})

test('web mode defaults the URL and saves the default address', async () => {
  const saved = setServerConfig({ mode: 'web', url: '' })
  assert.deepEqual(saved, { mode: 'web', url: 'https://lessonbench.site:8443' })
  assert.deepEqual(JSON.parse(await readFile(serverJson, 'utf8')), saved)
  assert.deepEqual(getServerConfig(), saved)
})

test('web mode rejects insecure non-loopback URLs but allows https and localhost', () => {
  assert.throws(() => setServerConfig({ mode: 'web', url: 'http://192.168.1.20:8443' }))
  assert.deepEqual(setServerConfig({ mode: 'web', url: 'http://localhost:8899' }), {
    mode: 'web',
    url: 'http://localhost:8899',
  })
  assert.deepEqual(setServerConfig({ mode: 'web', url: 'https://lessonbench.site:8443' }), {
    mode: 'web',
    url: 'https://lessonbench.site:8443',
  })
})

test('hand-edited server.json: missing web URL uses default, insecure web URL falls back to local', async () => {
  await writeFile(serverJson, JSON.stringify({ mode: 'web' }))
  assert.deepEqual(getServerConfig(), { mode: 'web', url: 'https://lessonbench.site:8443' })
  await writeFile(serverJson, JSON.stringify({ mode: 'web', url: 'http://10.0.0.5:8443' }))
  assert.deepEqual(getServerConfig(), { mode: 'local', url: 'http://10.0.0.5:8443' })
  await writeFile(serverJson, 'not json')
  assert.deepEqual(getServerConfig(), { mode: 'local', url: '' })
})

test('switching back to local preserves the last server URL', () => {
  setServerConfig({ mode: 'web', url: 'https://lessonbench.site:8443' })
  assert.deepEqual(setServerConfig({ mode: 'local' }), {
    mode: 'local',
    url: 'https://lessonbench.site:8443',
  })
  assert.deepEqual(getServerConfig(), { mode: 'local', url: 'https://lessonbench.site:8443' })
})
