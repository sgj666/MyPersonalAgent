// Where the classroom view gets its page: a rendered HTML file on the
// backend, plus the title and (when known) page count the caller passed in.
// Pure helpers so the route shape and the page count can be tested without a
// window.

/** The deck renderer's canvas: 1280x720 pages, 24px apart, stacked in one HTML. */
export const CLASSROOM_PAGE_W = 1280
export const CLASSROOM_PAGE_H = 720
export const CLASSROOM_PAGE_GAP = 24

export interface ClassroomTarget {
  /** Absolute path on the backend's disk; the record and the frame both use it. */
  path: string
  title: string
  /** 0 when the caller did not know; the page counts its own slides in that case. */
  pages: number
}

/** How many pages a rendered deck HTML holds; 0 for any other page. */
export function countClassroomPages(html: string): number {
  const hits = String(html || '').match(/data-slide="/g)
  return hits ? hits.length : 0
}

/** The target named by `/classroom?path=…&title=…&pages=…`, or null. */
export function classroomTarget(source: URLSearchParams | string): ClassroomTarget | null {
  const params = typeof source === 'string' ? new URLSearchParams(source) : source
  const path = (params.get('path') || '').trim()
  if (!path) return null
  const asked = Number(params.get('pages') || '')
  const pages = Number.isFinite(asked) && asked > 0 ? Math.min(400, Math.floor(asked)) : 0
  return { path, title: (params.get('title') || '').trim(), pages }
}

/** The classroom URL for a generated or picked page. */
export function classroomRoute(target: { path: string; title?: string; pages?: number }): string {
  const params = new URLSearchParams({ path: target.path })
  if (target.title) params.set('title', target.title)
  if (target.pages && target.pages > 0) params.set('pages', String(target.pages))
  return `/classroom?${params.toString()}`
}
