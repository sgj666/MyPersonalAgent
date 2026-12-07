// The annotation document is the contract between the Excalidraw surface, the
// server's `.excalidraw` files and the record payload. These tests pin the
// save/read normalization and the payload shape without a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const dir = await mkdtemp(path.join(tmpdir(), 'cow-annotation-'))
const outfile = path.join(dir, 'annotation.mjs')
await build({
  stdin: {
    contents: `export {
      emptyAnnotationScene,
      normalizeAnnotationScene,
      annotationSceneHasMarks,
      annotationsPayload,
      excalidrawAssetPath,
    } from './src/renderer/src/lib/annotation.ts';`,
    resolveDir: path.resolve(root, 'desktop'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'error',
})
const annotation = await import(pathToFileURL(outfile))

test.after(() => rm(dir, { recursive: true, force: true }))

const stroke = (id, deleted = false) => ({
  id,
  type: 'freedraw',
  strokeColor: '#e03131',
  isDeleted: deleted,
  points: [[0, 0], [10, 10]],
})

test('a saved scene round-trips through JSON', () => {
  const scene = {
    type: 'excalidraw',
    version: 2,
    source: 'cowagent-classroom',
    elements: [stroke('a')],
    appState: { viewBackgroundColor: 'transparent' },
    files: {},
  }
  assert.deepEqual(annotation.normalizeAnnotationScene(JSON.parse(JSON.stringify(scene))), scene)
  assert.deepEqual(annotation.normalizeAnnotationScene(JSON.stringify(scene)), scene)
})

test('a missing or garbled scene becomes an empty one, never a crash', () => {
  for (const raw of [null, undefined, '', '{not json', 42, { elements: 'nope' }, []]) {
    const scene = annotation.normalizeAnnotationScene(raw)
    assert.equal(scene.type, 'excalidraw')
    assert.equal(scene.version, 2)
    assert.deepEqual(scene.elements, [])
  }
})

test('elements without a type are dropped; deleted ones are kept', () => {
  const scene = annotation.normalizeAnnotationScene({
    elements: [stroke('a'), { id: 'bad' }, null, stroke('b', true)],
  })
  assert.deepEqual(scene.elements.map((el) => el.id), ['a', 'b'])
})

test('only non-deleted elements count as marks', () => {
  assert.equal(annotation.annotationSceneHasMarks(annotation.emptyAnnotationScene()), false)
  assert.equal(annotation.annotationSceneHasMarks({ elements: [stroke('a', true)] }), false)
  assert.equal(annotation.annotationSceneHasMarks({ elements: [stroke('a')] }), true)
  assert.equal(annotation.annotationSceneHasMarks(null), false)
})

test('the record payload keeps marked pages in order and previews only its page', () => {
  const scenes = {
    3: { type: 'excalidraw', version: 2, source: 't', elements: [stroke('c')] },
    1: { type: 'excalidraw', version: 2, source: 't', elements: [stroke('a')] },
    2: { type: 'excalidraw', version: 2, source: 't', elements: [] },
  }
  const payload = annotation.annotationsPayload(scenes, { page: 3, png: 'data:image/png;base64,AA' })
  assert.deepEqual(payload.map((row) => row.page), [1, 3])
  assert.equal(payload[0].png, undefined)
  assert.equal(payload[1].png, 'data:image/png;base64,AA')
  assert.deepEqual(annotation.annotationsPayload(scenes), [
    { page: 1, scene: scenes[1] },
    { page: 3, scene: scenes[3] },
  ])
})

test('pages outside 1..400 never reach the record', () => {
  const scene = { type: 'excalidraw', version: 2, source: 't', elements: [stroke('a')] }
  const payload = annotation.annotationsPayload({ 0: scene, 1: scene, 401: scene })
  assert.deepEqual(payload.map((row) => row.page), [1])
})

test('fonts come from the shell scheme in production and Vite in dev', () => {
  assert.equal(
    annotation.excalidrawAssetPath('file:', 'file:///Applications/Cow/renderer/index.html'),
    'cowasset://assets/',
  )
  assert.equal(
    annotation.excalidrawAssetPath('http:', 'http://localhost:5173/'),
    'http://localhost:5173/excalidraw/',
  )
})
