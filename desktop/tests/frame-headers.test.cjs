// Run after npm run build:main: npx electron tests/frame-headers.test.cjs
//
// The hosted backend's proxy sends X-Frame-Options: SAMEORIGIN on everything.
// The renderer is file://, so without allowBackendFraming the classroom's
// iframe is discarded and the page box stays empty.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session } = require('electron')
const { allowBackendFraming } = require('../dist/main/frame-headers')

app.on('window-all-closed', () => {})

const FRAMED = '<!doctype html><script>parent.postMessage("framed", "*")</script>'

/** Whether a file:// page in `ses` gets to render an iframe of `url`. */
async function frames(ses, hostPath, url) {
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses } })
  try {
    await win.loadFile(hostPath, { query: { src: url } })
    return await win.webContents.executeJavaScript(`new Promise((resolve) => {
      addEventListener('message', (e) => e.data === 'framed' && resolve(true))
      setTimeout(() => resolve(false), 1500)
      const frame = document.createElement('iframe')
      frame.sandbox = 'allow-scripts allow-popups allow-forms allow-modals'
      frame.src = new URLSearchParams(location.search).get('src')
      document.body.appendChild(frame)
    })`)
  } finally {
    win.destroy()
  }
}

app.whenReady().then(async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'SAMEORIGIN' })
    res.end(FRAMED)
  })
  await new Promise((resolve) => server.listen(0, resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cow-frame-'))
  const hostPath = path.join(dir, 'host.html')
  await fs.writeFile(hostPath, '<!doctype html><body></body>')

  const fileUrl = `${base}/api/file?path=${encodeURIComponent('/w/Unit8-逐句跟读.html')}&token=t`
  const previewUrl = `${base}/preview/tok/${encodeURIComponent('Unit8-逐句跟读.html')}`
  try {
    const plain = session.fromPartition('frame-plain')
    assert.equal(await frames(plain, hostPath, fileUrl), false, 'the proxy header blocks the frame (the bug)')

    const fixed = session.fromPartition('frame-fixed')
    let backend = base
    allowBackendFraming(fixed, () => backend)
    assert.equal(await frames(fixed, hostPath, fileUrl), true, '/api/file frames')
    assert.equal(await frames(fixed, hostPath, previewUrl), true, '/preview frames')
    assert.equal(await frames(fixed, hostPath, `${base}/chat`), false, 'the console itself stays unframeable')
    // Same server reached as another host: not the backend, header stays.
    const otherHost = fileUrl.replace('127.0.0.1', 'localhost')
    assert.equal(await frames(fixed, hostPath, otherHost), false, 'a non-backend host keeps its header')
    backend = base.replace('127.0.0.1', 'localhost')
    assert.equal(await frames(fixed, hostPath, otherHost), true, 'follows a backend switch')
    assert.equal(await frames(fixed, hostPath, fileUrl), false, 'the previous backend is no longer trusted')
    console.log('frame-headers: ok')
    app.exit(0)
  } catch (err) {
    console.error(err)
    app.exit(1)
  } finally {
    server.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
})
