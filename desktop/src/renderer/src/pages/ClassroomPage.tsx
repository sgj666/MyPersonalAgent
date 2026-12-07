// Classroom: one page of a rendered deck at a time, driven from the keyboard,
// and a record on the 产出 page when the teacher leaves. The page is a
// sandboxed iframe and is paged by shifting it, because the frame deliberately
// cannot be read from here (no allow-same-origin) -- the renderer stacks
// 1280x720 pages 24px apart, which is all the pager needs.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, MonitorPlay, PenLine } from 'lucide-react'
import apiClient from '../api/client'
import { t } from '../i18n'
import { errorText } from '../lib/teaching'
import { showToast } from '../lib/toast'
import { useSessionStore } from '../store/sessionStore'
import {
  CLASSROOM_PAGE_GAP,
  CLASSROOM_PAGE_H,
  CLASSROOM_PAGE_W,
  classroomTarget,
  countClassroomPages,
} from '../lib/classroom'

const PAGE_STEP = CLASSROOM_PAGE_H + CLASSROOM_PAGE_GAP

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
  const stageRef = useRef<HTMLDivElement | null>(null)
  const startedAt = useRef(new Date().toISOString())

  const title = target?.title || (target?.path || '').split(/[\\/]/).pop() || t('cls_title')

  // Load the page once per target. The count comes from the page's own markup:
  // the frame is sandboxed, so reading it from here is not an option.
  useEffect(() => {
    setPage(0)
    setError('')
    setSrc('')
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

  const step = (delta: number) => {
    setPage((current) => Math.max(0, Math.min(pages - 1, current + delta)))
  }

  const endClass = async () => {
    if (!target || saving) return
    setSaving(true)
    setError('')
    try {
      const res = await apiClient.recordClassroom({
        path: target.path,
        title: target.title,
        pages,
        page: page + 1,
        started_at: startedAt.current,
        ended_at: new Date().toISOString(),
        session_id: useSessionStore.getState().activeId || '',
      })
      if (res.status !== 'success' || !res.record) throw new Error(res.message || t('cls_record_failed'))
      showToast(t('cls_recorded').replace('{name}', res.record.rel))
      navigate('/artifacts')
    } catch (err) {
      setError(errorText(err))
      setSaving(false)
    }
  }

  // ← → page, Esc leaves. Held with the latest state so the listener need not
  // be re-bound on every render of the deck.
  const keys = useRef({ step, endClass })
  keys.current = { step, endClass }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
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
    <div className="flex-1 flex flex-col min-h-0 bg-[#131217]">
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
            disabled
            title={t('cls_annotate_soon')}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-btn border border-default text-[13px] font-semibold text-content disabled:opacity-50"
          >
            <PenLine size={14} />
            <span>{t('cls_annotate')}</span>
          </button>
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={page <= 0}
            aria-label={t('cls_prev')}
            className="inline-flex items-center justify-center h-8 w-8 rounded-btn border border-default text-content hover:bg-surface-2 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={page >= pages - 1}
            aria-label={t('cls_next')}
            className="inline-flex items-center justify-center h-8 w-8 rounded-btn bg-accent text-accent-contrast hover:bg-accent-hover cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </header>

      <main ref={stageRef} className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        {!target && (
          <div className="max-w-[520px] px-8 text-center flex flex-col items-center gap-3 text-content-secondary">
            <MonitorPlay size={36} className="text-accent" />
            <h2 className="m-0 text-[17px] text-content">{t('cls_empty_title')}</h2>
            <p className="m-0 text-[13px] leading-relaxed">{t('cls_empty_hint')}</p>
            <div className="flex gap-2 mt-1">
              <button
                type="button"
                onClick={() => navigate('/artifacts')}
                className="h-8 px-3 rounded-btn bg-accent text-[13px] font-semibold text-accent-contrast hover:bg-accent-hover cursor-pointer"
              >
                {t('cls_open_artifacts')}
              </button>
              <button
                type="button"
                onClick={() => navigate('/teaching/courseware')}
                className="h-8 px-3 rounded-btn border border-default text-[13px] font-semibold text-content hover:bg-surface-2 cursor-pointer"
              >
                {t('cls_open_courseware')}
              </button>
            </div>
          </div>
        )}
        {target && (
          <div
            className="relative overflow-hidden rounded-[10px] bg-[#e7eaf0] shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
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
          </div>
        )}
      </main>

      <footer className="flex items-center justify-between gap-4 px-4 h-10 flex-shrink-0 bg-surface border-t border-default">
        <span className="text-[12px] text-content-tertiary truncate">{error || (saving ? t('cls_recording') : '')}</span>
        <span className="text-[12px] text-content-tertiary flex-shrink-0">{t('cls_keys_hint')}</span>
      </footer>
    </div>
  )
}

export default ClassroomPage
