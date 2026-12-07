// The browser console has no React runtime, so its annotation layer is the
// vanilla canvas fallback. This is its DOM test: load the classic script into
// jsdom, open the layer on a page, draw with pointer events, and check that
// undo and the record payload see the same shapes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'

const here = path.dirname(fileURLToPath(import.meta.url))
const sourcePath = path.resolve(here, '../../channel/web/static/js/views/classroom-annotate.js')

const dom = new JSDOM(
  '<!doctype html><html><body>' +
    '<button id="cls-annotate"><span>批注</span></button>' +
    '<div id="cls-viewport" style="position:relative;width:1280px;height:720px"></div>' +
    '</body></html>',
  { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' },
)
const { window } = dom

const calls = []
const ctx = {
  clearRect() {},
  save() {},
  restore() {},
  beginPath() {},
  moveTo(x, y) { calls.push(['moveTo', x, y]) },
  lineTo(x, y) { calls.push(['lineTo', x, y]) },
  stroke() {},
  closePath() {},
  strokeStyle: '',
  lineWidth: 1,
  lineJoin: '',
  lineCap: '',
}
window.HTMLCanvasElement.prototype.getContext = () => ctx
window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,TESTPNG'
window.HTMLCanvasElement.prototype.setPointerCapture = () => {}
window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
  left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720, x: 0, y: 0,
})
window.fetch = () => Promise.resolve({ json: () => Promise.resolve({ status: 'success' }) })
window.clsTarget = { path: '/w/deck.html', title: 'Deck', url: '/api/file?path=deck' }
window.clsPages = 3
window.clsPage = 0
window.clsEnded = false

window.eval(await readFile(sourcePath, 'utf8'))
const annotator = window.ClassroomAnnotator

function pointer(type, x, y) {
  const event = new window.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })
  window.document.querySelector('.cls-anno-canvas').dispatchEvent(event)
}

test('opening annotation mode mounts one canvas and the tool palette', () => {
  assert.equal(annotator.isActive(), false)
  annotator.toggle()
  assert.equal(annotator.isActive(), true)
  const layer = window.document.getElementById('cls-anno-layer')
  assert.ok(layer)
  assert.equal(layer.classList.contains('hidden'), false)
  assert.equal(window.document.querySelector('.cls-anno-canvas').width, 1280)
  assert.equal(window.document.querySelector('.cls-anno-canvas').height, 720)
  assert.equal(window.document.querySelectorAll('[data-tool]').length, 3)
  assert.equal(window.document.querySelectorAll('[data-color]').length, 5)
  assert.equal(window.document.querySelector('#cls-annotate span').textContent, '播放模式')
})

test('a pen stroke becomes one Excalidraw element and undo removes it', () => {
  pointer('pointerdown', 100, 100)
  pointer('pointermove', 140, 130)
  pointer('pointermove', 180, 170)
  pointer('pointerup', 180, 170)

  let collected = annotator.collect()
  assert.equal(collected.annotations.length, 1)
  assert.equal(collected.annotations[0].page, 1)
  assert.equal(collected.annotations[0].scene.type, 'excalidraw')
  assert.equal(collected.annotations[0].scene.elements.length, 1)
  assert.equal(collected.annotations[0].scene.elements[0].type, 'freedraw')
  assert.equal(collected.preview_png, 'data:image/png;base64,TESTPNG')
  assert.equal(calls.length > 0, true)

  window.document.querySelector('[data-act="undo"]').click()
  collected = annotator.collect()
  assert.equal(collected.annotations.length, 0)
  assert.equal(collected.preview_png, null)
})

test('the arrow tool and eraser change what gets saved', () => {
  window.document.querySelector('[data-tool="arrow"]').click()
  pointer('pointerdown', 300, 300)
  pointer('pointermove', 420, 380)
  pointer('pointerup', 420, 380)
  let scene = annotator.collect().annotations[0].scene
  assert.equal(scene.elements[0].type, 'arrow')

  window.document.querySelector('[data-tool="eraser"]').click()
  pointer('pointerdown', 350, 330)
  pointer('pointerup', 350, 330)
  assert.equal(annotator.collect().annotations.length, 0)
})

test('leaving the page hides the layer and closing resets the label', () => {
  annotator.close()
  assert.equal(annotator.isActive(), false)
  assert.equal(window.document.getElementById('cls-anno-layer').classList.contains('hidden'), true)
  assert.equal(window.document.querySelector('#cls-annotate span').textContent, '批注')
  annotator.reset()
})
