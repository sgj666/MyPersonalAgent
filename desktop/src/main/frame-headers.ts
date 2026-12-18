import type { Session } from 'electron'

// The backend's two file endpoints, which the renderer shows in sandboxed
// iframes (classroom, artifact preview, knowledge sources).
const FRAMED_BACKEND_PATHS = ['*://*/preview/*', '*://*/api/file?*']

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}

/**
 * Let the renderer frame the backend's file endpoints.
 *
 * A hosted backend sits behind a proxy that answers everything with
 * `X-Frame-Options: SAMEORIGIN`. The renderer is loaded from file:// (or the
 * Vite dev server), never the backend's origin, so Chromium discards those
 * frames and the classroom shows an empty box. Only sub-frame loads of the two
 * file endpoints on the backend's own origin lose the header; every other host
 * keeps its headers, and the iframe's sandbox still isolates the page.
 *
 * @param backendUrl The base URL of the backend in use right now. Read on
 *   every response, so switching between the local and a remote backend needs
 *   no re-registration.
 */
export function allowBackendFraming(ses: Session, backendUrl: () => string): void {
  ses.webRequest.onHeadersReceived({ urls: FRAMED_BACKEND_PATHS, types: ['subFrame'] }, (details, callback) => {
    const backendOrigin = originOf(backendUrl())
    if (!backendOrigin || originOf(details.url) !== backendOrigin) {
      callback({})
      return
    }

    const responseHeaders = { ...details.responseHeaders }
    for (const name of Object.keys(responseHeaders)) {
      if (name.toLowerCase() === 'x-frame-options') delete responseHeaders[name]
    }
    callback({ responseHeaders })
  })
}
