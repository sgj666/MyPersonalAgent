// A screenshot selection is drawn in CSS pixels on the overlay, but the
// captured bitmap is in device pixels: Retina (2x) and fractional Windows
// scaling must both land on the same on-screen area.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = await mkdtemp(path.join(tmpdir(), 'cow-screenshot-'))
const outfile = path.join(dir, 'geometry.mjs')
await build({
  stdin: { contents: `export { selectionToCrop } from './src/main/screenshot-geometry.ts';`, resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') },
  outfile, bundle: true, platform: 'node', format: 'esm',
})
const { selectionToCrop } = await import(pathToFileURL(outfile))
test.after(() => rm(dir, { recursive: true, force: true }))

const rect = (x, y, width, height) => ({ x, y, width, height })
const size = (width, height) => ({ width, height })

test('1x display maps one to one', () => {
  assert.deepEqual(selectionToCrop(rect(10, 20, 300, 200), size(1920, 1080), size(1920, 1080)), rect(10, 20, 300, 200))
})

test('Retina 2x doubles every edge', () => {
  assert.deepEqual(selectionToCrop(rect(100, 50, 400, 300), size(1440, 900), size(2880, 1800)), rect(200, 100, 800, 600))
})

test('fractional Windows scaling rounds to whole pixels inside the image', () => {
  // 1536x864 DIP at 125% is a 1920x1080 bitmap.
  assert.deepEqual(selectionToCrop(rect(101, 33, 333, 201), size(1536, 864), size(1920, 1080)), rect(126, 41, 417, 252))
  assert.deepEqual(selectionToCrop(rect(0, 0, 1536, 864), size(1536, 864), size(1920, 1080)), rect(0, 0, 1920, 1080))
})

test('scale follows the bitmap when it is not exactly size * scaleFactor', () => {
  // 150% of 1707x960 is 2560.5x1440; the capture comes back 2560 wide.
  const crop = selectionToCrop(rect(1607, 860, 100, 100), size(1707, 960), size(2560, 1440))
  assert.equal(crop.x + crop.width, 2560)
  assert.equal(crop.y + crop.height, 1440)
})

test('a selection hanging off the display is clamped to it', () => {
  assert.deepEqual(selectionToCrop(rect(-20, -10, 120, 110), size(1000, 800), size(2000, 1600)), rect(0, 0, 200, 200))
  assert.deepEqual(selectionToCrop(rect(900, 700, 500, 500), size(1000, 800), size(2000, 1600)), rect(1800, 1400, 200, 200))
})

test('empty, outside or malformed selections give no crop', () => {
  assert.equal(selectionToCrop(rect(10, 10, 0, 50), size(1000, 800), size(2000, 1600)), null)
  assert.equal(selectionToCrop(rect(1200, 10, 50, 50), size(1000, 800), size(2000, 1600)), null)
  assert.equal(selectionToCrop(rect(10, 10, Number.NaN, 50), size(1000, 800), size(2000, 1600)), null)
  assert.equal(selectionToCrop({ x: 1 }, size(1000, 800), size(2000, 1600)), null)
  assert.equal(selectionToCrop(rect(10, 10, 50, 50), size(0, 0), size(2000, 1600)), null)
})
