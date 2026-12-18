import type { Session } from 'electron'

// The backend's two file endpoints, which the renderer shows in sandboxed
// iframes (classroom, artifact preview, knowledge sources).
const FRAMED_BACKEND_URLS = ['*://*/preview/*', '*://*/api/file?*']

/**
 * Let the renderer frame the backend's file endpoints.
 *
 * A hosted backend sits behind a proxy that answers everything with
 * `X-Frame-Options: SAMEORIGIN`. The renderer is loaded from file:// (or the
 * Vite dev server), never the backend's origin, so Chromium discards those
 * frames and the classroom shows an empty box. Only sub-frame loads of the two
 * file endpoints lose the header; the iframe's sandbox still isolates the page.
 */
export function allowBackendFraming(ses: Session): void {
  ses.webRequest.onHeadersReceived({ urls: FRAMED_BACKEND_URLS, types: ['subFrame'] }, (details, callback) => {
    const responseHeaders = { ...details.responseHeaders }
    for (const name of Object.keys(responseHeaders)) {
      if (name.toLowerCase() === 'x-frame-options') delete responseHeaders[name]
    }
    callback({ responseHeaders })
  })
}
