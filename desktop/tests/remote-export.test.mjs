import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = await mkdtemp(path.join(tmpdir(), 'cow-remote-export-'))
const outfile = path.join(dir, 'remoteExport.mjs')
await build({
  stdin: {
    contents: `export { saveRenderedFile, fileNameOf, suggestedExportName } from './src/renderer/src/lib/remoteExport.ts';`,
    resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
})
const { saveRenderedFile, fileNameOf, suggestedExportName } = await import(pathToFileURL(outfile))
test.after(() => rm(dir, { recursive: true, force: true }))

test('local renders keep their path and never open a save dialog', async () => {
  let calls = 0
  const saved = await saveRenderedFile(
    '/workspace/artifacts/教学工具/dictation/Unit 3/Unit 3.html',
    false,
    (p) => `http://server/api/file?path=${encodeURIComponent(p)}&download=1`,
    async () => {
      calls++
      return { ok: true, path: '/Users/teacher/Downloads/Unit 3.html' }
    }
  )
  assert.equal(saved, '/workspace/artifacts/教学工具/dictation/Unit 3/Unit 3.html')
  assert.equal(calls, 0)
})

test('server renders are downloaded with the download=1 URL and report the local path', async () => {
  const seen = []
  const serverPath = '/srv/cow/artifacts/教学工具/dictation/Unit 3/Unit 3.html'
  const saved = await saveRenderedFile(
    serverPath,
    true,
    (p) => `http://server/api/file?path=${encodeURIComponent(p)}&download=1`,
    async (payload) => {
      seen.push(payload)
      return { ok: true, path: '/Users/teacher/Downloads/Unit 3.html' }
    }
  )
  assert.equal(saved, '/Users/teacher/Downloads/Unit 3.html')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].fileName, 'Unit 3.html')
  assert.match(seen[0].url, /download=1$/)
  assert.ok(seen[0].url.includes(encodeURIComponent('Unit 3/Unit 3.html')))
})

test('a cancelled save reports nothing instead of the server path', async () => {
  const saved = await saveRenderedFile('/srv/render.html', true, (p) => p, async () => ({
    ok: false,
    canceled: true,
  }))
  assert.equal(saved, '')
})

test('a failed download surfaces the shell error', async () => {
  await assert.rejects(
    () => saveRenderedFile('/srv/render.html', true, (p) => p, async () => ({ ok: false, error: 'HTTP 404' })),
    /HTTP 404/
  )
})

test('export names keep the teacher-visible stem', () => {
  assert.equal(suggestedExportName('/srv/Unit 3 单词听写.html', 'pdf'), 'Unit 3 单词听写.pdf')
  assert.equal(suggestedExportName('/srv/no-extension', 'png'), 'no-extension.png')
  assert.equal(fileNameOf('/srv/a%20b.html'), 'a b.html')
})
