// Classroom: one page of a rendered deck at a time, driven from the keyboard,
// and a record on the 产出 page when the teacher leaves. The page is a
// sandboxed iframe and is paged by shifting it, because the frame deliberately
// cannot be read from here (no allow-same-origin) -- the renderer stacks
// 1280x720 pages 24px apart, which is all the pager needs.
//
// Annotation mode swaps the deck for an Excalidraw surface in the same box
// (bundled locally, fonts included). Each edited page autosaves one
// `.excalidraw` document; leaving class sends them with the record, and the
// current page's marks are composited over a capture of the live deck for the
// record's preview.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, MonitorPlay, PenLine } from 'lucide-react'
import apiClient from '../api/client'
import { t } from '../i18n'
import type { ClassroomAnnotatorHandle } from '../components/ClassroomAnnotator'
import {
  annotationsPayload,
  emptyAnnotationScene,
  normalizeAnnotationScene,
  type AnnotationScene,
} from '../lib/annotation'
import { composeAnnotationPng } from '../lib/annotationPng'
import { errorText } from '../lib/teaching'
import { showToast } from '../lib/toast'
import { useSessionStore } from '../store/sessionStore'
import {
  CLASSROOM_PAGE_GAP,
  CLASSROOM_PAGE_H,
  CLASSROOM_PAGE_W,
  classroomRoute,
  classroomTarget,
  countClassroomPages,
} from '../lib/classroom'
import type { ArtifactListItem } from '../types'

const PAGE_STEP = CLASSROOM_PAGE_H + CLASSROOM_PAGE_GAP
const ANNOTATION_SAVE_DELAY = 800

type AnnotatorProps = {
  scene: AnnotationScene
  scale: number
  onChange: (scene: AnnotationScene) => void
}
type AnnotatorComponent = React.ForwardRefExoticComponent<
  AnnotatorProps & React.RefAttributes<ClassroomAnnotatorHandle>
>

const ClassroomPage: React.FC = () => {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const search = params.toString()
  const target = useMemo(() => classroomTarget(new URLSearchParams(search)), [search])

  const [pages, setPages] = useState(() => target?.pages || 1)
  const [page, setPage] = useState(0)
  const [scale, setScale] = useState(0.6)
  const [src, setSrc] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [annotating, setAnnotating] = useState(false)
  const [scenes, setScenes] = useState<Record<number, AnnotationScene>>({})
  // Recent decks/dictation sheets for the empty state; null while loading.
  const [recents, setRecents] = useState<ArtifactListItem[] | null>(null)
  const [Annotator, setAnnotator] = useState<AnnotatorComponent | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const pageBoxRef = useRef<HTMLDivElement | null>(null)
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const annotatorRef = useRef<ClassroomAnnotatorHandle | null>(null)
  const startedAt = useRef(new Date().toISOString())
  const lastPreviewBlob = useRef<Blob | null>(null)
  const lastPreviewPage = useRef(0)
  const saveTimer = useRef<number | undefined>(undefined)
  const pendingSave = useRef<{ page: number; scene: AnnotationScene } | null>(null)

  const title = target?.title || (target?.path || '').split(/[\\/]/).pop() || t('cls_title')

  // Load the page once per target. The count comes from the page's own markup:
  // the frame is sandboxed, so reading it from here is not an option.
  useEffect(() => {
    setPage(0)
    setError('')
    setSrc('')
    setAnnotating(false)
    setScenes({})
    startedAt.current = new Date().toISOString()
    if (!target) {
      setPages(1)
      return
    }
    setPages(target.pages || 1)
    const url = apiClient.getServeFileUrl(target.path)
    let cancelled = false
    fetch(url)
      .then((res) => (res.ok ? res.text() : ''))
      .then((html) => {
        if (cancelled) return
        setPages(countClassroomPages(html) || target.pages || 1)
      })
      .catch(() => {
        if (!cancelled) setPages(target.pages || 1)
      })
      .finally(() => {
        if (!cancelled) setSrc(url)
      })
    return () => {
      cancelled = true
    }
  }, [target])

  // Nothing is open: offer the newest pages that can actually play. Any HTML
  // artifact plays (the 产出 page's rule), except the classroom's own records.
  useEffect(() => {
    if (target) return
    let cancelled = false
    apiClient
      .listArtifacts({ scope: 'all', kind: 'web', limit: 12 })
      .then((res) => {
        if (cancelled) return
        setRecents(
          (res.items || [])
            .filter(
              (item) =>
                item.exists &&
                /\.html?$/i.test(item.file_name || '') &&
                // Classroom records live in artifacts/课堂 too; they are not decks.
                !/(?:^|[\\/])课堂(?:[\\/]|$)/.test(item.abs_path || '')
            )
            .slice(0, 3)
        )
      })
      .catch(() => {
        if (!cancelled) setRecents([])
      })
    return () => {
      cancelled = true
    }
  }, [target])

  // Fit one 1280x720 page into the stage; the box is the clipped viewport.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const update = () => {
      const availW = Math.max(320, stage.clientWidth - 48)
      const availH = Math.max(180, stage.clientHeight - 32)
      setScale(Math.min(availW / CLASSROOM_PAGE_W, availH / CLASSROOM_PAGE_H))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [target])

  // Excalidraw is a large, lazy chunk: only annotation mode pays for it.
  useEffect(() => {
    if (!annotating || Annotator) return
    let cancelled = false
    import('../components/ClassroomAnnotator')
      .then((mod) => {
        if (!cancelled) setAnnotator(() => mod.ClassroomAnnotator)
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err))
      })
    return () => {
      cancelled = true
    }
  }, [annotating, Annotator])

  const persistScene = (pageNo: number, scene: AnnotationScene) => {
    setScenes((prev) => ({ ...prev, [pageNo]: scene }))
    pendingSave.current = { page: pageNo, scene }
    clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      void flushSave()
    }, ANNOTATION_SAVE_DELAY)
  }

  // Autosave is best effort: a lost save still reaches the record at exit.
  const flushSave = async () => {
    clearTimeout(saveTimer.current)
    saveTimer.current = undefined
    const job = pendingSave.current
    pendingSave.current = null
    if (!job || !target) return
    try {
      await apiClient.saveClassroomAnnotation({
        path: target.path,
        title: target.title || title,
        page: job.page,
        scene: job.scene,
      })
    } catch {
      // The record sends the same scene again; losing an autosave is not fatal.
    }
  }

  // Reopening a deck restores what was drawn last time, unless this page was
  // already edited in the current session.
  useEffect(() => {
    if (!annotating || !target) return
    const pageNo = page + 1
    if (scenes[pageNo]) return
    let cancelled = false
    apiClient
      .loadClassroomAnnotation(target.path, pageNo, title)
      .then((res) => {
        if (cancelled || res.status !== 'success' || !res.exists) return
        const scene = normalizeAnnotationScene(res.scene)
        setScenes((prev) => (prev[pageNo] ? prev : { ...prev, [pageNo]: scene }))
      })
      .catch(() => {
        // No saved annotation yet (or the read failed); start from a blank page.
      })
    return () => {
      cancelled = true
    }
  }, [annotating, target, page, title, scenes])

  const step = (delta: number) => {
    const next = Math.max(0, Math.min(pages - 1, page + delta))
    if (next === page) return
    if (annotating) {
      const live = annotatorRef.current?.getScene()
      if (live) persistScene(page + 1, live)
      void flushSave()
    }
    lastPreviewBlob.current = null
    setPage(next)
  }

  const toggleAnnotate = async () => {
    if (!target || saving) return
    if (annotating) {
      const live = annotatorRef.current?.getScene()
      if (live) persistScene(page + 1, live)
      const blob = await annotatorRef.current?.exportPng()
      if (blob) {
        lastPreviewBlob.current = blob
        lastPreviewPage.current = page + 1
      }
      void flushSave()
      setAnnotating(false)
      return
    }
    lastPreviewBlob.current = null
    setAnnotating(true)
  }

  /** Base capture + transparent annotation PNG → one record preview. */
  const capturePreview = async (pageNo: number): Promise<string | undefined> => {
    const annotation = lastPreviewBlob.current
    if (!annotation || lastPreviewPage.current !== pageNo) return undefined
    let base: string | null = null
    const box = pageBoxRef.current
    const capture = window.electronAPI?.captureRegion
    if (box && capture) {
      const rect = box.getBoundingClientRect()
      const overlay = overlayRef.current
      if (overlay) overlay.style.visibility = 'hidden'
      try {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        })
        const result = await capture({
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        })
        if (result.ok && result.dataUrl) base = result.dataUrl
      } catch {
        // No capture: the annotation-only preview is still worth keeping.
      } finally {
        if (overlay) overlay.style.visibility = ''
      }
    }
    const png = await composeAnnotationPng(base, annotation)
    return png || undefined
  }

  const endClass = async () => {
    if (!target || saving) return
    setSaving(true)
    setError('')
    try {
      const pageNo = page + 1
      let current = scenes[pageNo]
      if (annotating) {
        const live = annotatorRef.current?.getScene()
        if (live) {
          current = live
          persistScene(pageNo, live)
        }
        const blob = await annotatorRef.current?.exportPng()
        if (blob) {
          lastPreviewBlob.current = blob
          lastPreviewPage.current = pageNo
        }
      }
      await flushSave()
      const png = await capturePreview(pageNo)
      const allScenes = current ? { ...scenes, [pageNo]: current } : scenes
      const res = await apiClient.recordClassroom({
        path: target.path,
        title: target.title || title,
        pages,
        page: pageNo,
        started_at: startedAt.current,
        ended_at: new Date().toISOString(),
        session_id: useSessionStore.getState().activeId || '',
        annotations: annotationsPayload(allScenes, { page: pageNo, png }),
      })
      if (res.status !== 'success' || !res.record) throw new Error(res.message || t('cls_record_failed'))
      showToast(t('cls_recorded').replace('{name}', res.record.rel))
      navigate('/artifacts')
    } catch (err) {
      setError(errorText(err))
      setSaving(false)
    }
  }

  // ← → page, Esc leaves (or leaves annotation mode). Held with the latest
  // state so the listener need not be re-bound on every render of the deck.
  const keys = useRef({ step, endClass, toggleAnnotate, annotating })
  keys.current = { step, endClass, toggleAnnotate, annotating }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (keys.current.annotating) {
        // Excalidraw owns arrows, space and typing while its surface is up.
        if (e.key === 'Escape') {
          e.preventDefault()
          void keys.current.toggleAnnotate()
        }
        return
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault()
        keys.current.step(1)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault()
        keys.current.step(-1)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        void keys.current.endClass()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const boxW = Math.round(CLASSROOM_PAGE_W * scale)
  const boxH = Math.round(CLASSROOM_PAGE_H * scale)

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-base">
      <header className="flex items-center gap-3 px-4 h-12 flex-shrink-0 bg-surface border-b border-default">
        <button
          type="button"
          onClick={() => void endClass()}
          disabled={!target || saving}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-btn border border-default text-[13px] font-semibold text-content hover:bg-surface-2 cursor-pointer disabled:opacity-50 disabled:cursor-default"
        >
          <ArrowLeft size={14} />
          <span>{t('cls_exit')}</span>
        </button>
        <div className="flex-1 min-w-0 flex items-baseline gap-3">
          <h1 className="m-0 text-[14px] font-semibold text-content truncate">{title}</h1>
          {pages > 1 && (
            <span className="text-[12px] text-content-tertiary tabular-nums flex-shrink-0">
              {t('cls_page_of').replace('{n}', String(page + 1)).replace('{total}', String(pages))}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleAnnotate()}
            disabled={!target || !src || saving}
            title={annotating ? t('cls_play_mode') : t('cls_annotate_hint')}
            aria-pressed={annotating}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-btn border text-[13px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-default ${
              annotating
                ? 'bg-accent text-accent-contrast border-accent hover:bg-accent-hover'
                : 'border-default text-content hover:bg-surface-2'
            }`}
          >
            <PenLine size={14} />
            <span>{annotating ? t('cls_play_mode') : t('cls_annotate')}</span>
          </button>
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={!target || page <= 0}
            aria-label={t('cls_prev')}
            className="inline-flex items-center justify-center h-8 w-8 rounded-btn border border-default text-content hover:bg-surface-2 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={!target || page >= pages - 1}
            aria-label={t('cls_next')}
            className="inline-flex items-center justify-center h-8 w-8 rounded-btn bg-accent text-accent-contrast hover:bg-accent-hover cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </header>

      <main
        ref={stageRef}
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-base"
      >
        {!target && (
          <div className="w-full max-w-[640px] px-6">
            <div className="bg-surface border border-default rounded-card shadow-sm px-7 py-6 flex flex-col gap-5">
              <div className="flex items-start gap-3.5">
                <span className="flex items-center justify-center w-10 h-10 rounded-full bg-accent-soft text-accent flex-shrink-0">
                  <MonitorPlay size={20} />
                </span>
                <div className="min-w-0">
                  <h2 className="m-0 text-[17px] font-semibold text-content">{t('cls_empty_title')}</h2>
                  <p className="m-0 mt-1.5 text-[13px] leading-relaxed text-content-secondary">{t('cls_what')}</p>
                </div>
              </div>

              <ol className="m-0 p-0 list-none flex flex-col gap-2">
                {(['cls_step1', 'cls_step2', 'cls_step3'] as const).map((key, i) => (
                  <li key={key} className="flex items-start gap-2.5 text-[13px] text-content-secondary">
                    <span className="flex items-center justify-center w-5 h-5 mt-0.5 rounded-full bg-surface-2 border border-default text-[11px] font-semibold text-content tabular-nums flex-shrink-0">
                      {i + 1}
                    </span>
                    <span className="leading-6">{t(key)}</span>
                  </li>
                ))}
              </ol>

              {(recents === null || recents.length > 0) && (
                <div className="border-t border-subtle pt-4">
                  <div className="flex items-baseline justify-between gap-3 mb-2">
                    <span className="text-[12.5px] font-semibold text-content">{t('cls_recent_title')}</span>
                    <span className="text-[11.5px] text-content-tertiary">{t('cls_recent_hint')}</span>
                  </div>
                  {recents === null ? (
                    <p className="m-0 text-[12.5px] text-content-tertiary">{t('cls_recent_loading')}</p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {recents.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            navigate(
                              classroomRoute({ path: item.abs_path, title: item.title || item.file_name })
                            )
                          }
                          className="flex items-center gap-2.5 w-full px-3 h-10 rounded-btn border border-default bg-surface text-left hover:bg-surface-2 cursor-pointer"
                        >
                          <FileText size={15} className="text-content-tertiary flex-shrink-0" />
                          <span className="flex-1 min-w-0 truncate text-[13px] text-content">
                            {item.title || item.file_name}
                          </span>
                          <span className="text-[11.5px] text-content-tertiary flex-shrink-0">
                            {t('cls_play')}
                          </span>
                          <ChevronRight size={14} className="text-content-tertiary flex-shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/artifacts')}
                  className="h-8 px-3 rounded-btn bg-accent text-[13px] font-semibold text-accent-contrast hover:bg-accent-hover cursor-pointer"
                >
                  {t('cls_open_artifacts')}
                </button>
                {recents && recents.length === 0 && (
                  <button
                    type="button"
                    onClick={() => navigate('/teaching/courseware')}
                    className="h-8 px-3 rounded-btn border border-default text-[13px] font-semibold text-content hover:bg-surface-2 cursor-pointer"
                  >
                    {t('cls_open_courseware')}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {target && (
          <div
            ref={pageBoxRef}
            className="relative overflow-hidden rounded-[10px] bg-[#e7eaf0] border border-default shadow-md"
            style={{ width: boxW, height: boxH }}
          >
            {src && (
              <iframe
                src={src}
                title="classroom"
                sandbox="allow-scripts allow-popups allow-forms allow-modals"
                referrerPolicy="no-referrer"
                className="absolute top-0 left-0 origin-top-left border-0 block"
                style={{
                  width: CLASSROOM_PAGE_W,
                  height: pages * PAGE_STEP,
                  transform: `scale(${scale}) translateY(${-page * PAGE_STEP}px)`,
                }}
              />
            )}
            {annotating && Annotator && (
              <div ref={overlayRef} className="absolute inset-0 z-10">
                <Annotator
                  key={page}
                  ref={annotatorRef}
                  scene={scenes[page + 1] || emptyAnnotationScene()}
                  scale={scale}
                  onChange={(scene) => persistScene(page + 1, scene)}
                />
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="flex items-center justify-between gap-4 px-4 h-10 flex-shrink-0 bg-surface border-t border-default">
        <span className="text-[12px] text-content-tertiary truncate">
          {error || (saving ? t('cls_recording') : annotating ? t('cls_annotate_hint') : '')}
        </span>
        <span className="text-[12px] text-content-tertiary flex-shrink-0">
          {annotating ? t('cls_annotate_keys') : t('cls_keys_hint')}
        </span>
      </footer>
    </div>
  )
}

export default ClassroomPage
