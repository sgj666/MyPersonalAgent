// The annotation layer over a classroom page. Excalidraw is bundled into the
// renderer; its fonts are copied by the Vite plugin in vite.config.ts to
// `./excalidraw/fonts/`, so nothing is fetched from a CDN at runtime. The
// surface is transparent so the deck's iframe stays visible underneath.
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Excalidraw, exportToBlob, getCommonBounds, serializeAsJSON } from '@excalidraw/excalidraw'
import type { BinaryFiles, ExcalidrawImperativeAPI, NormalizedZoomValue, Zoom } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import '@excalidraw/excalidraw/index.css'
import { getLang } from '../i18n'
import { CLASSROOM_PAGE_H, CLASSROOM_PAGE_W } from '../lib/classroom'
import { excalidrawAssetPath, normalizeAnnotationScene, type AnnotationScene } from '../lib/annotation'

// Excalidraw looks for its font files here. Vite's plugin copies the package's
// `fonts/` tree into the build, and the dev middleware serves the same path, so
// offline Chinese text renders with the bundled faces.
const assetPath = excalidrawAssetPath(window.location.protocol, document.baseURI)
// Excalidraw brands zoom values; the page starts at 1:1 and the origin at (0,0).
const PAGE_ZOOM: Zoom = { value: 1 as NormalizedZoomValue }
window.EXCALIDRAW_ASSET_PATH = assetPath

export interface ClassroomAnnotatorHandle {
  /** The current page as a saveable `.excalidraw` scene. */
  getScene: () => AnnotationScene
  /** True when there is at least one non-deleted element on the page. */
  hasMarks: () => boolean
  /** A 1280×720 transparent PNG positioned like the deck page. */
  exportPng: () => Promise<Blob | null>
}

interface ClassroomAnnotatorProps {
  scene: AnnotationScene
  scale: number
  /** Debounced scene updates for autosave; also emitted on unmount. */
  onChange: (scene: AnnotationScene) => void
}

export const ClassroomAnnotator = forwardRef<ClassroomAnnotatorHandle, ClassroomAnnotatorProps>(
  function ClassroomAnnotator({ scene, scale, onChange }, ref) {
    const apiRef = useRef<ExcalidrawImperativeAPI | null>(null)
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    const sceneRef = useRef(scene)
    const timer = useRef<number | undefined>(undefined)

    const readScene = (): AnnotationScene => {
      const api = apiRef.current
      if (!api) return sceneRef.current
      try {
        const json = serializeAsJSON(
          api.getSceneElementsIncludingDeleted(),
          api.getAppState(),
          api.getFiles(),
          'local',
        )
        sceneRef.current = normalizeAnnotationScene(json)
      } catch {
        // Keep the last good scene if serializing fails mid-draw.
      }
      return sceneRef.current
    }

    const emit = () => {
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = undefined
      }
      onChangeRef.current(readScene())
    }

    const schedule = () => {
      clearTimeout(timer.current)
      timer.current = window.setTimeout(emit, 350)
    }

    useEffect(() => {
      sceneRef.current = scene
    }, [scene])

    // Leaving annotation mode must not lose the last few strokes that were
    // still inside the debounce window.
    useEffect(() => {
      return () => {
        if (timer.current) {
          clearTimeout(timer.current)
          timer.current = undefined
        }
        onChangeRef.current(readScene())
      }
    }, [])

    useImperativeHandle(ref, () => ({
      getScene: readScene,
      hasMarks: () => readScene().elements.some((el) => !el.isDeleted),
      exportPng: async () => {
        const api = apiRef.current
        if (!api) return null
        const elements = api.getSceneElements()
        if (!elements.length) return null
        const blob = await exportToBlob({
          elements,
          files: api.getFiles(),
          mimeType: 'image/png',
          exportPadding: 0,
          appState: {
            ...api.getAppState(),
            exportWithDarkMode: false,
            exportBackground: false,
            viewBackgroundColor: 'transparent',
            exportScale: 1,
          },
        })
        const bounds = getCommonBounds(elements)
        const bitmap = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        canvas.width = CLASSROOM_PAGE_W
        canvas.height = CLASSROOM_PAGE_H
        const ctx = canvas.getContext('2d')
        if (!ctx) return null
        ctx.drawImage(bitmap, bounds[0], bounds[1])
        bitmap.close()
        return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      },
    }))

    const initialElements = scene.elements as unknown as ExcalidrawElement[]
    const initialFiles = (scene.files || {}) as unknown as BinaryFiles

    return (
      <div className="absolute inset-0 overflow-hidden">
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{
            width: CLASSROOM_PAGE_W,
            height: CLASSROOM_PAGE_H,
            transform: `scale(${scale})`,
          }}
        >
          <Excalidraw
            excalidrawAPI={(api) => {
              apiRef.current = api
            }}
            initialData={{
              elements: initialElements,
              files: initialFiles,
              appState: {
                viewBackgroundColor: 'transparent',
                showWelcomeScreen: false,
                scrollX: 0,
                scrollY: 0,
                zoom: PAGE_ZOOM,
                currentItemStrokeColor: '#e03131',
                currentItemStrokeWidth: 2,
                currentItemFontFamily: 1,
                currentItemRoughness: 1,
              },
            }}
            theme="light"
            langCode={getLang() === 'zh' ? 'zh-CN' : 'en'}
            onChange={schedule}
            UIOptions={{
              canvasActions: {
                loadScene: false,
                saveToActiveFile: false,
                saveAsImage: false,
                export: false,
                toggleTheme: false,
                changeViewBackgroundColor: false,
              },
            }}
          />
        </div>
      </div>
    )
  },
)

export default ClassroomAnnotator
