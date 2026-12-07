// Saving a produced file from the desktop UI.
//
// With a local backend the file already sits on this computer, so the useful
// affordance is revealing it. With a remote CowAgent server the path and
// raw_url only mean something to that server; a browser navigation there
// previews the file instead of saving it, so the bytes are streamed through the
// shell's save dialog. No React, no network — callers inject the shell/api
// handles, and tests bundle this module directly.

export interface SaveFileResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export type SaveFileFromUrl = (payload: { url: string; fileName: string }) => Promise<SaveFileResult>

export interface ArtifactTarget {
  /** The artifacts/workspace `raw_url`, a server path such as `/api/file?path=…`. */
  rawUrl?: string
  /** Where the file sits on the backend's disk, when the caller knows it. */
  absPath?: string
  /** Name the save dialog suggests; falls back to the basename. */
  fileName?: string
}

export interface ArtifactDownloadDeps {
  remote: boolean
  save?: SaveFileFromUrl
  /** Absolute URL for a server-relative path. */
  absoluteUrl: (path: string) => string
  /** `download=1` URL for a path on the backend's disk. */
  downloadUrl?: (absPath: string) => string
  /** Show a local file in Finder / Explorer. */
  reveal?: (absPath: string) => Promise<void>
}

export type ArtifactDownloadResult =
  | { status: 'saved'; path: string }
  | { status: 'revealed' }
  | { status: 'canceled' }
  | { status: 'unsupported' }
  | { status: 'failed'; message: string }

/** The file endpoint sends an attachment when the query carries `download`. */
export function withDownloadFlag(url: string): string {
  if (!url || /[?&]download=/.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}download=1`
}

/** A name for the save dialog, read from a disk path or a `/api/file?path=…` URL. */
export function fileNameFromPath(pathOrUrl: string, fallback = 'download'): string {
  let raw = pathOrUrl || ''
  const q = raw.indexOf('?')
  if (q >= 0) {
    // The file endpoint names the file in the query, not in its own route.
    const target = new URLSearchParams(raw.slice(q + 1)).get('path')
    raw = target || raw.slice(0, q)
  }
  const base = raw.split(/[\\/]/).filter(Boolean).pop() || fallback
  try {
    return decodeURIComponent(base) || fallback
  } catch {
    return base || fallback
  }
}

/**
 * Persist an artifact where the teacher can reach it.
 *
 * Remote: prefer the `download=1` URL for the backend path (an explicit
 * attachment), else the raw URL with the flag appended; the shell streams it
 * through a save dialog, which reports cancellation separately from failure.
 * Local: reveal the file that already exists, so nothing is copied for nothing.
 * `unsupported` means there is no shell to save or reveal with.
 */
export async function downloadArtifact(
  target: ArtifactTarget,
  deps: ArtifactDownloadDeps
): Promise<ArtifactDownloadResult> {
  if (!deps.remote) {
    if (target.absPath && deps.reveal) {
      try {
        await deps.reveal(target.absPath)
        return { status: 'revealed' }
      } catch (e) {
        return { status: 'failed', message: e instanceof Error ? e.message : String(e) }
      }
    }
    return { status: 'unsupported' }
  }

  const url =
    target.absPath && deps.downloadUrl
      ? deps.downloadUrl(target.absPath)
      : target.rawUrl
        ? withDownloadFlag(deps.absoluteUrl(target.rawUrl))
        : ''
  if (!url) return { status: 'failed', message: '' }
  if (!deps.save) return { status: 'unsupported' }

  const fileName = target.fileName || fileNameFromPath(target.absPath || target.rawUrl || '')
  let res: SaveFileResult
  try {
    res = await deps.save({ url, fileName })
  } catch (e) {
    return { status: 'failed', message: e instanceof Error ? e.message : String(e) }
  }
  if (res.ok) return { status: 'saved', path: res.path || '' }
  if (res.canceled) return { status: 'canceled' }
  return { status: 'failed', message: res.error || '' }
}
