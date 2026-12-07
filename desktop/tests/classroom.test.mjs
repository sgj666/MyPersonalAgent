// The classroom route carries an absolute backend path, a title and (when the
// caller knows it) a page count. Both ends of the route must agree, and the
// page counter must read the renderer's own markup.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const dir = await mkdtemp(path.join(tmpdir(), 'cow-classroom-'))
const outfile = path.join(dir, 'classroom.mjs')
await build({
  stdin: {
    contents: `export {
      classroomRoute,
      classroomTarget,
      countClassroomPages,
      CLASSROOM_PAGE_H,
      CLASSROOM_PAGE_GAP,
    } from './src/renderer/src/lib/classroom.ts';`,
    resolveDir: path.resolve(root, 'desktop'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'error',
})
const classroom = await import(pathToFileURL(outfile))

test.after(() => rm(dir, { recursive: true, force: true }))

test('a rendered deck counts one page per data-slide section', () => {
  const html =
    '<body><section class="slide" data-slide="1"></section>' +
    '<section class="slide" data-slide="2"></section></body>'
  assert.equal(classroom.countClassroomPages(html), 2)
  assert.equal(classroom.countClassroomPages('<p>dictation sheet</p>'), 0)
  assert.equal(classroom.countClassroomPages(''), 0)
})

test('the route round-trips a path with spaces and Chinese', () => {
  const target = { path: '/home/t/cow/artifacts/教学工具/deck/Unit 3/deck.html', title: 'Unit 3 周末计划', pages: 12 }
  const route = classroom.classroomRoute(target)
  assert.ok(route.startsWith('/classroom?'))
  const parsed = classroom.classroomTarget(route.slice(route.indexOf('?') + 1))
  assert.deepEqual(parsed, target)
})

test('a target without a path is no target; pages are clamped', () => {
  assert.equal(classroom.classroomTarget(''), null)
  assert.equal(classroom.classroomTarget('title=x'), null)
  assert.deepEqual(classroom.classroomTarget('path=%2Fw%2Fdeck.html&pages=99999'), {
    path: '/w/deck.html',
    title: '',
    pages: 400,
  })
  assert.equal(classroom.classroomTarget('path=%2Fw%2Fdeck.html&pages=nope').pages, 0)
})

test('a Windows absolute path is kept as given', () => {
  const route = classroom.classroomRoute({ path: 'C:\\Users\\t\\cow\\deck.html' })
  assert.deepEqual(classroom.classroomTarget(route.slice(route.indexOf('?') + 1)), {
    path: 'C:\\Users\\t\\cow\\deck.html',
    title: '',
    pages: 0,
  })
})

test('one page step is the renderer canvas plus its gap', () => {
  assert.equal(classroom.CLASSROOM_PAGE_H + classroom.CLASSROOM_PAGE_GAP, 744)
})
