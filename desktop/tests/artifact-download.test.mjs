import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = await mkdtemp(path.join(tmpdir(), 'cow-artifact-download-'))
const outfile = path.join(dir, 'artifactDownload.mjs')
await build({
  stdin: {
    contents: `export { downloadArtifact, withDownloadFlag, fileNameFromPath } from './src/renderer/src/lib/artifactDownload.ts';`,
    resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
})
const { downloadArtifact, withDownloadFlag, fileNameFromPath } = await import(pathToFileURL(outfile))
test.after(() => rm(dir, { recursive: true, force: true }))

const absoluteUrl = (p) => `http://server.example${p}`
const downloadUrl = (p) => `http://server.example/api/file?path=${encodeURIComponent(p)}&download=1`

test('remote files stream through the save dialog with the download=1 URL', async () => {
  const seen = []
  const result = await downloadArtifact(
    { absPath: '/srv/artifacts/Unit7-SectionA-2b-逐句跟读-单文件.html', rawUrl: '/api/file?path=x', fileName: 'Unit7.html' },
    {
      remote: true,
      save: async (payload) => {
        seen.push(payload)
        return { ok: true, path: '/Users/teacher/Downloads/Unit7.html' }
      },
      absoluteUrl,
      downloadUrl,
    }
  )
  assert.deepEqual(result, { status: 'saved', path: '/Users/teacher/Downloads/Unit7.html' })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].fileName, 'Unit7.html')
  assert.match(seen[0].url, /download=1$/)
  assert.ok(seen[0].url.includes(encodeURIComponent('/srv/artifacts/Unit7-SectionA-2b-逐句跟读-单文件.html')))
})

test('a raw_url without a disk path still downloads, with the flag appended once', async () => {
  const seen = []
  await downloadArtifact(
    { rawUrl: '/api/file?path=%2Fsrv%2Freport.html' },
    {
      remote: true,
      save: async (payload) => {
        seen.push(payload)
        return { ok: true, path: '/tmp/report.html' }
      },
      absoluteUrl,
    }
  )
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, 'http://server.example/api/file?path=%2Fsrv%2Freport.html&download=1')
  assert.equal(seen[0].fileName, 'report.html')
})

test('local files are revealed, never copied through a save dialog', async () => {
  const revealed = []
  let saves = 0
  const result = await downloadArtifact(
    { absPath: '/Users/teacher/work/lesson.html', rawUrl: '/api/file?path=x' },
    {
      remote: false,
      save: async () => {
        saves++
        return { ok: true, path: '/tmp/x' }
      },
      absoluteUrl,
      reveal: async (p) => {
        revealed.push(p)
      },
    }
  )
  assert.deepEqual(result, { status: 'revealed' })
  assert.deepEqual(revealed, ['/Users/teacher/work/lesson.html'])
  assert.equal(saves, 0)
})

test('local without a reveal handle falls back to the caller', async () => {
  const result = await downloadArtifact(
    { absPath: '/Users/teacher/work/lesson.html' },
    { remote: false, absoluteUrl }
  )
  assert.deepEqual(result, { status: 'unsupported' })
})

test('a cancelled save dialog is not an error', async () => {
  const result = await downloadArtifact(
    { absPath: '/srv/x.html' },
    { remote: true, save: async () => ({ ok: false, canceled: true }), absoluteUrl, downloadUrl }
  )
  assert.deepEqual(result, { status: 'canceled' })
})

test('a failed transfer surfaces the shell message', async () => {
  const result = await downloadArtifact(
    { absPath: '/srv/x.html' },
    { remote: true, save: async () => ({ ok: false, error: 'HTTP 404' }), absoluteUrl, downloadUrl }
  )
  assert.deepEqual(result, { status: 'failed', message: 'HTTP 404' })
})

test('a thrown save is reported instead of escaping', async () => {
  const result = await downloadArtifact(
    { absPath: '/srv/x.html' },
    {
      remote: true,
      save: async () => {
        throw new Error('socket hung up')
      },
      absoluteUrl,
      downloadUrl,
    }
  )
  assert.deepEqual(result, { status: 'failed', message: 'socket hung up' })
})

test('remote without a save handle is unsupported, not a silent no-op', async () => {
  const result = await downloadArtifact({ absPath: '/srv/x.html' }, { remote: true, absoluteUrl, downloadUrl })
  assert.deepEqual(result, { status: 'unsupported' })
})

test('the download flag is appended once and file names come from the query path', () => {
  assert.equal(withDownloadFlag('/api/file?path=a'), '/api/file?path=a&download=1')
  assert.equal(withDownloadFlag('/api/file'), '/api/file?download=1')
  assert.equal(withDownloadFlag('/api/file?path=a&download=1'), '/api/file?path=a&download=1')
  assert.equal(fileNameFromPath('/api/file?path=%2Fsrv%2FUnit%207.html&download=1'), 'Unit 7.html')
  assert.equal(fileNameFromPath('/srv/a%20b.html'), 'a b.html')
  assert.equal(fileNameFromPath('', 'download'), 'download')
})
