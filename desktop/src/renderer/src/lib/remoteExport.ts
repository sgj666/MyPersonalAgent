// Artifacts rendered by a remote backend live on the server's disk, so a path
// from /api/teaching/render means nothing to this computer. These helpers keep
// the local path (unchanged) and pull server files through the shell's save
// dialog. No React, no network — tests bundle this module directly.

export interface SaveFileResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export type SaveFileFromUrl = (payload: { url: string; fileName: string }) => Promise<SaveFileResult>

/** The basename a save dialog should suggest for a rendered path. */
export function fileNameOf(renderedPath: string, fallback = 'file'): string {
  const raw = renderedPath.split(/[\\/]/).filter(Boolean).pop() || fallback
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** `lesson.html` → `lesson.pdf`; keeps the teacher-visible name. */
export function suggestedExportName(renderedPath: string, extension: string): string {
  const name = fileNameOf(renderedPath, `lesson.${extension}`)
  const stem = name.replace(/\.[^.]+$/, '') || 'lesson'
  return `${stem}.${extension}`
}

/**
 * Persist a rendered artifact where the teacher can reach it.
 *
 * Local mode: the file already sits on this computer, so return it untouched
 * (no extra dialog). Server mode: stream it through the system save dialog and
 * report the local path; '' means the teacher cancelled.
 */
export async function saveRenderedFile(
  renderedPath: string,
  remote: boolean,
  downloadUrl: (path: string) => string,
  save: SaveFileFromUrl | undefined,
): Promise<string> {
  if (!remote) return renderedPath
  if (!save) throw new Error('当前环境不支持下载文件')
  const res = await save({ url: downloadUrl(renderedPath), fileName: fileNameOf(renderedPath) })
  if (res.ok) return res.path || ''
  if (res.canceled) return ''
  throw new Error(res.error || '下载失败')
}
