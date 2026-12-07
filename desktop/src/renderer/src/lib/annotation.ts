// The annotation document a classroom page carries. Both the Excalidraw
// surface and the server speak this shape: a standard `.excalidraw` scene
// (`{type, version, elements, appState, files}`), one file per page under
// `artifacts/课堂/<slug>/`. Pure helpers so the save/read path and the record
// payload can be tested without a browser.

export interface AnnotationElement {
  id?: string
  type: string
  isDeleted?: boolean
  [key: string]: unknown
}

export interface AnnotationScene {
  type: 'excalidraw'
  version: number
  source: string
  elements: AnnotationElement[]
  appState?: Record<string, unknown>
  files?: Record<string, unknown>
}

/** One page in the `annotations` array POST /api/classroom/record takes. */
export interface AnnotationPagePayload {
  page: number
  scene: AnnotationScene
  png?: string
}

export const MAX_ANNOTATION_ELEMENTS = 5000
export const MAX_ANNOTATION_PAGE = 400

/**
 * Where Excalidraw fetches its font subsets. A packaged renderer runs from
 * file://, where fetch cannot read local files, so it uses the shell's
 * privileged scheme; dev serves the same tree through Vite.
 */
export function excalidrawAssetPath(protocol: string, baseURI: string): string {
  if (protocol === 'file:') return 'cowasset://assets/'
  return new URL('./excalidraw/', baseURI).toString()
}

export function emptyAnnotationScene(): AnnotationScene {
  return { type: 'excalidraw', version: 2, source: 'cowagent-classroom', elements: [] }
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** A saved scene, or an empty one when the response is missing/garbled. */
export function normalizeAnnotationScene(raw: unknown): AnnotationScene {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return emptyAnnotationScene()
    }
  }
  const scene = recordOf(value)
  if (!scene) return emptyAnnotationScene()
  const elements = Array.isArray(scene.elements)
    ? scene.elements
        .filter((el): el is AnnotationElement => {
          const item = recordOf(el)
          return !!item && typeof item.type === 'string'
        })
        .slice(0, MAX_ANNOTATION_ELEMENTS)
    : []
  const appState = recordOf(scene.appState)
  const files = recordOf(scene.files)
  return {
    type: 'excalidraw',
    version: Number(scene.version) || 2,
    source: typeof scene.source === 'string' && scene.source ? scene.source : 'cowagent-classroom',
    elements,
    ...(appState ? { appState } : {}),
    ...(files ? { files } : {}),
  }
}

/** Whether this page has anything worth saving (deleted elements do not count). */
export function annotationSceneHasMarks(scene: AnnotationScene | null | undefined): boolean {
  return !!scene?.elements?.some((el) => !el.isDeleted)
}

/**
 * The record's annotations array: only marked pages, ascending, with the
 * current page's composited PNG attached when the caller has one.
 */
export function annotationsPayload(
  scenes: Record<number, AnnotationScene>,
  current?: { page: number; png?: string },
): AnnotationPagePayload[] {
  const pages = Object.keys(scenes)
    .map((key) => Number(key))
    .filter((page) => Number.isInteger(page) && page >= 1 && page <= MAX_ANNOTATION_PAGE)
    .sort((a, b) => a - b)
  const payloads: AnnotationPagePayload[] = []
  for (const page of pages) {
    const scene = scenes[page]
    if (!annotationSceneHasMarks(scene)) continue
    const png = current && current.page === page ? current.png : undefined
    payloads.push({ page, scene, ...(png ? { png } : {}) })
  }
  return payloads
}
