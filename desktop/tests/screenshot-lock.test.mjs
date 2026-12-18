// Two screenshot requests made back to back must not both start: the second
// one would open an overlay nothing can close.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = await mkdtemp(path.join(tmpdir(), 'cow-screenshot-lock-'))
const outfile = path.join(dir, 'lock.mjs')
await build({
  stdin: { contents: `export { exclusive } from './src/main/screenshot-lock.ts';`, resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') },
  outfile, bundle: true, platform: 'node', format: 'esm',
})
const { exclusive } = await import(pathToFileURL(outfile))
test.after(() => rm(dir, { recursive: true, force: true }))

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('a second call in the same tick is turned away before the first awaits anything', async () => {
  const gate = deferred()
  let started = 0
  const capture = exclusive(async () => { started += 1; await gate.promise; return 'shot' }, () => 'busy')

  const first = capture()
  const second = capture()
  assert.equal(await second, 'busy')
  assert.equal(started, 1)

  gate.resolve()
  assert.equal(await first, 'shot')
})

test('the lock is released after a normal finish', async () => {
  const capture = exclusive(async (n) => n, () => 'busy')
  assert.equal(await capture(1), 1)
  assert.equal(await capture(2), 2)
})

test('the lock is released when the run rejects or throws', async () => {
  let fail = true
  const capture = exclusive(async () => { if (fail) throw new Error('boom'); return 'shot' }, () => 'busy')
  await assert.rejects(capture(), /boom/)
  fail = false
  assert.equal(await capture(), 'shot')

  const sync = exclusive(() => { throw new Error('sync boom') }, () => 'busy')
  await assert.rejects(sync(), /sync boom/)
  await assert.rejects(sync(), /sync boom/)
})

test('a call turned away does not release the running one', async () => {
  const gate = deferred()
  const capture = exclusive(async () => { await gate.promise; return 'shot' }, () => 'busy')
  const first = capture()
  assert.equal(await capture(), 'busy')
  assert.equal(await capture(), 'busy')
  gate.resolve()
  await first
})
