import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Coffee, Plus, Printer, Settings2, Trash2, X } from 'lucide-react'
import { t, tf } from '../i18n'
import apiClient from '../api/client'
import { useNavigate } from 'react-router-dom'
import {
  DEFAULT_PERIODS,
  CLASSLESS_KINDS,
  TIMETABLE_KINDS,
  WEEKDAYS,
  errorText,
  isoDate,
  todayISO,
  weekdayLabel,
  weekdayOf,
} from '../lib/teaching'
import { Empty, Loading, Modal, PageError, Status } from './teachingShared'
import AiAssistButton from '../components/AiAssistButton'
import type {
  TeachingClass,
  TeachingTimetable,
  TimetableKind,
  TimetableOverride,
  TimetablePeriod,
  TimetableSlot,
} from '../types'

interface TimetablePageProps {
  baseUrl: string
}

function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

const kindLabel = (kind: TimetableKind) => t(`tw_kind_${kind}`)

// Colours cycle with the class order, so a class keeps its colour across
// renders and matches its chip in the stats row (data-tone in the CSS).
const CLASS_TONES = 8

/**
 * One cell's editor. In fixed mode it changes the recurring slot; with a date
 * chosen it writes a one-off override (a swap or a cancellation) and leaves the
 * fixed table alone — §4: 一次调课或停课不改固定表.
 */
const CellDialog: React.FC<{
  weekday: number
  period: TimetablePeriod
  date: string
  slot: TimetableSlot | undefined
  override: TimetableOverride | undefined
  classes: TeachingClass[]
  onClose: () => void
  onSaveSlot: (slot: TimetableSlot | null) => void
  onSaveOverride: (override: TimetableOverride | null) => void
}> = ({ weekday, period, date, slot, override, classes, onClose, onSaveSlot, onSaveOverride }) => {
  const initialClass = override?.class_id || slot?.class_id || classes[0]?.id || ''
  const classOf = (id: string) => classes.find((item) => item.id === id)
  const [classId, setClassId] = useState(initialClass)
  const [subject, setSubject] = useState(
    override?.subject || slot?.subject || classOf(initialClass)?.subject || ''
  )
  const [kind, setKind] = useState<TimetableKind>(override?.kind || slot?.kind || 'regular')
  // §7.1: a slot is mine by default; only mine slots raise a lesson reminder.
  const [mine, setMine] = useState(slot?.mine !== false)
  const [error, setError] = useState('')
  // Scope of this edit. Starting from a dated column means the teacher is
  // looking at one day, so that is the default — but changing the weekly slot
  // used to be impossible from there, and every edit vanished the next day.
  // The switch lives in the dialog so "make this permanent" is one click away.
  const [scope, setScope] = useState<'day' | 'week'>(date ? 'day' : 'week')
  const dayMode = scope === 'day'

  const pickClass = (id: string) => {
    setClassId(id)
    // The class carries its subject; only fill it when the field is blank, so
    // a typed subject is not overwritten by a class change.
    if (!subject.trim()) setSubject(classOf(id)?.subject || '')
  }

  // 教研/值班 are the teacher's own time, not a class's lesson.
  const needsClass = !CLASSLESS_KINDS.includes(kind)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (needsClass && !classId) {
      setError(t('tw_tt_pick_class'))
      return
    }
    if (dayMode && !date) {
      setError(t('tw_tt_pick_date'))
      return
    }
    if (dayMode) {
      onSaveOverride({
        date,
        period: period.index,
        class_id: classId,
        subject: subject.trim() || classOf(classId)?.subject || kindLabel(kind),
        kind,
        state: 'changed',
      })
    } else {
      onSaveSlot({
        id: slot?.id || newId('slot'),
        class_id: classId,
        weekday,
        period: period.index,
        subject: subject.trim() || classOf(classId)?.subject || kindLabel(kind),
        kind,
        mine,
        // Display-only attribution the editor does not edit: keep it.
        ...(slot?.teacher ? { teacher: slot.teacher } : {}),
      })
    }
  }

  const cancelLesson = () => {
    if (!dayMode) return
    if (override?.state === 'cancelled') {
      onSaveOverride(null)
      return
    }
    onSaveOverride({
      date,
      period: period.index,
      class_id: classId,
      subject: subject.trim() || classOf(classId)?.subject || '',
      kind,
      state: 'cancelled',
    })
  }

  return (
    <Modal
      titleId="twb-cell-title"
      title={tf(dayMode ? 'tw_tt_cell_override_title' : 'tw_tt_cell_title', {
        day: t(weekdayLabel(weekday)),
        period: period.index,
      })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="twb-btn" onClick={onClose}>
            {t('tw_cancel')}
          </button>
          {dayMode ? (
            <button type="button" className="twb-btn" onClick={cancelLesson}>
              {override?.state === 'cancelled' ? t('tw_tt_undo_cancel') : t('tw_tt_cancel_lesson')}
            </button>
          ) : (
            <button
              type="button"
              className="twb-btn twb-btn-danger"
              disabled={!slot}
              onClick={() => onSaveSlot(null)}
            >
              <Trash2 size={14} />
              <span>{t('tw_tt_clear')}</span>
            </button>
          )}
          <button type="submit" form="twb-cell-form" className="twb-btn twb-btn-primary">
            {t('tw_save')}
          </button>
        </>
      }
    >
      <form id="twb-cell-form" className="twb-form-body" onSubmit={submit}>
        <label className="twb-field">
          <span>{t('tw_tt_scope')}</span>
          <select
            className="twb-select"
            value={scope}
            onChange={(e) => setScope(e.target.value as 'day' | 'week')}
          >
            {date && <option value="day">{tf('tw_tt_scope_day', { date })}</option>}
            <option value="week">{tf('tw_tt_scope_week', { day: t(weekdayLabel(weekday)) })}</option>
          </select>
        </label>
        {dayMode ? (
          <p className="twb-hint">{tf('tw_tt_override_hint', { date })}</p>
        ) : (
          <p className="twb-hint">{tf('tw_tt_scope_week_hint', { day: t(weekdayLabel(weekday)) })}</p>
        )}
        {needsClass ? (
          <label className="twb-field">
            <span>{t('tw_tt_class')}</span>
            <select className="twb-select" value={classId} onChange={(e) => pickClass(e.target.value)}>
              {classes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="twb-hint">{t('tw_tt_no_class_hint')}</p>
        )}
        <div className="twb-field-row">
          <label className="twb-field">
            <span>{t('tw_tt_subject')}</span>
            <input
              className="twb-input"
              type="text"
              maxLength={20}
              value={subject}
              placeholder={classOf(classId)?.subject || t('tw_tt_subject_ph')}
              onChange={(e) => setSubject(e.target.value)}
            />
          </label>
          <label className="twb-field">
            <span>{t('tw_tt_kind')}</span>
            <select
              className="twb-select"
              value={kind}
              onChange={(e) => setKind(e.target.value as TimetableKind)}
            >
              {TIMETABLE_KINDS.map((item) => (
                <option key={item} value={item}>
                  {kindLabel(item)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!dayMode && (
          <>
            <label className="twb-check">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              <span>{t('tw_tt_mine_check')}</span>
            </label>
            <p className="twb-hint">{t('tw_tt_mine_hint')}</p>
          </>
        )}
        {dayMode && override && (
          <button
            type="button"
            className="twb-link"
            onClick={() => onSaveOverride(null)}
          >
            <X size={13} />
            <span>{t('tw_tt_clear_override')}</span>
          </button>
        )}
        {error && <p className="twb-status is-error">{error}</p>}
      </form>
    </Modal>
  )
}

/** The day's period times; removing one also removes that period's slots.
 *
 * A row is either a lesson (`kind: 'period'`) or a break between lessons
 * (`kind: 'break'`). They share one ordered list so the dialog reads top to
 * bottom like the school day does, but only lessons take slots.
 */
/** A row in the dialog: the period plus the number it had when the dialog
 *  opened, which is what lets 保存 tell the backend where each lesson went. */
type PeriodDraft = TimetablePeriod & { oldIndex?: number }

const PeriodsDialog: React.FC<{
  periods: TimetablePeriod[]
  onClose: () => void
  /** 保存 commits the draft; nothing here touches the server before that. */
  onSave: (periods: TimetablePeriod[], periodMap: Record<string, number>) => void
}> = ({ periods, onClose, onSave }) => {
  const [rows, setRows] = useState<PeriodDraft[]>(
    periods.map((row) => ({ ...row, oldIndex: Number(row.index) }))
  )
  const set = (index: number, key: 'start' | 'end' | 'name', value: string) =>
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, [key]: value } : row)))

  /** Insert a row below `at`, entirely in the draft.
   *
   * A lesson takes the next whole number and pushes everything after it up by
   * one; a break slots into the gap with a fractional number and moves nothing.
   * Both are instant, which is what "点加号没反应" was about: the old version
   * awaited a save before it could redraw.
   */
  const insertAfter = (at: number, kind: 'period' | 'break') => {
    setRows((prev) => {
      const cur = Number(prev[at].index)
      if (kind === 'break') {
        const next = at + 1 < prev.length ? Number(prev[at + 1].index) : Math.floor(cur) + 1
        const inGap = prev.filter((row) => Number(row.index) > cur && Number(row.index) < next).length
        const step = (next - cur) / (inGap + 2)
        return [...prev, { index: Number((cur + step).toFixed(2)), kind: 'break' as const, name: '', start: '', end: '' }]
          .sort((a, b) => Number(a.index) - Number(b.index))
      }
      const shifted = prev.map((row) => {
        if (Number(row.index) <= cur) return row
        const moved = Number(row.index) + 1
        return { ...row, index: Number(moved.toFixed(2)) }
      })
      return [...shifted, { index: Math.floor(cur) + 1, kind: 'period' as const, name: '', start: '', end: '' }]
        .sort((a, b) => Number(a.index) - Number(b.index))
    })
  }

  // Numbering counts lessons only, so a break never shifts 第 3 节 to 第 4 节.
  const lessonCount = rows.filter((row) => (row.kind || 'period') === 'period').length

  /** A new row goes after the last one, at a position no lesson can occupy. */
  const append = (kind: 'period' | 'break') => {
    setRows((prev) => {
      const last = prev.reduce((max, row) => Math.max(max, Number(row.index) || 0), 0)
      if (kind === 'period') {
        return [...prev, { index: Math.floor(last) + 1, kind: 'period', name: '', start: '', end: '' }]
      }
      const after = Math.floor(last)
      const nextLesson = prev
        .map((row) => Number(row.index))
        .filter((value) => Number.isFinite(value) && value > after)
        .sort((a, b) => a - b)[0]
      const stop = nextLesson === undefined ? after + 1 : nextLesson
      return [...prev, {
        index: Number(((after + stop) / 2).toFixed(2)),
        kind: 'break',
        name: '',
        start: '',
        end: '',
      }]
    })
  }

  return (
    <Modal
      titleId="twb-periods-title"
      title={t('tw_tt_periods')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="twb-btn" onClick={onClose}>
            {t('tw_cancel')}
          </button>
          <button
            type="button"
            className="twb-btn twb-btn-primary"
            onClick={() => {
              // Keep every row, including one the teacher just inserted and has
              // not given times yet. Dropping empty rows here is what made an
              // inserted period disappear while the lessons below it had already
              // been renumbered.
              const kept = [...rows].sort((a, b) => a.index - b.index)
              const periodMap: Record<string, number> = {}
              kept.forEach((row) => {
                if (row.oldIndex !== undefined) periodMap[String(row.oldIndex)] = Number(row.index)
              })
              onSave(
                kept.map(({ oldIndex, ...row }) => row).length
                  ? kept.map(({ oldIndex, ...row }) => row)
                  : DEFAULT_PERIODS,
                periodMap
              )
            }}
          >
            {t('tw_save')}
          </button>
        </>
      }
    >
      <div className="twb-form-body">
        <p className="twb-hint">{t('tw_tt_periods_hint')}</p>
        <div className="twb-periods">
          {rows.map((row, i) => {
            const isBreak = (row.kind || 'period') === 'break'
            return (
              <div className={`twb-period-row${isBreak ? ' is-break' : ''}`} key={`${row.kind}-${row.index}`}>
                <input
                  className="twb-input twb-period-name"
                  value={row.name || ''}
                  placeholder={
                    isBreak
                      ? t('tw_tt_break_name')
                      : tf('tw_tt_period_n', { n: row.index })
                  }
                  maxLength={12}
                  aria-label={t('tw_tt_period_name')}
                  onChange={(e) => set(i, 'name', e.target.value)}
                />
                <input
                  className="twb-input"
                  type="time"
                  value={row.start}
                  onChange={(e) => set(i, 'start', e.target.value)}
                />
                <span>–</span>
                <input
                  className="twb-input"
                  type="time"
                  value={row.end}
                  onChange={(e) => set(i, 'end', e.target.value)}
                />
                <button
                  type="button"
                  className="twb-icon-btn"
                  aria-label={t('tw_tt_insert_period')}
                  title={t('tw_tt_insert_period')}
                  onClick={() => insertAfter(i, 'period')}
                >
                  <Plus size={12} />
                </button>
                <button
                  type="button"
                  className="twb-icon-btn"
                  aria-label={t('tw_tt_insert_break')}
                  title={t('tw_tt_insert_break')}
                  onClick={() => insertAfter(i, 'break')}
                >
                  <Coffee size={12} />
                </button>
                <button
                  type="button"
                  className="twb-icon-btn is-danger"
                  aria-label={t('tw_delete')}
                  onClick={() => setRows((prev) => prev.filter((_, at) => at !== i))}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )
          })}
        </div>
        <div className="twb-period-add">
          <button type="button" className="twb-btn" onClick={() => append('period')}>
            <Plus size={14} />
            <span>{t('tw_tt_add_period')}</span>
          </button>
          <button type="button" className="twb-btn" onClick={() => append('break')}>
            <Coffee size={14} />
            <span>{t('tw_tt_add_break_end')}</span>
          </button>
        </div>
        <p className="twb-hint">{tf('tw_tt_lesson_count', { n: lessonCount })}</p>
      </div>
    </Modal>
  )
}

const TimetablePage: React.FC<TimetablePageProps> = ({ baseUrl }) => {
  const navigate = useNavigate()
  const [classes, setClasses] = useState<TeachingClass[]>([])
  const [table, setTable] = useState<TeachingTimetable>({ periods: [], slots: [], overrides: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [date, setDate] = useState(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  // `date` is the cell's own day (empty in the fixed week, so the dialog
  // edits the recurring slot); it is not the page's date field.
  const [cell, setCell] = useState<{ weekday: number; period: TimetablePeriod; date: string } | null>(null)
  const [periodsOpen, setPeriodsOpen] = useState(false)
  // Toolbar filter (§7.4): show only the teacher's own lessons.
  const [mineOnly, setMineOnly] = useState(false)
  const saving = useRef(false)

  const load = useCallback(async () => {
    apiClient.setBaseUrl(baseUrl)
    setError('')
    try {
      const [classRows, timetable] = await Promise.all([
        apiClient.listTeachingClasses(),
        apiClient.getTeachingTimetable(),
      ])
      setClasses(classRows)
      setTable(timetable)
      setLoading(false)
    } catch (err) {
      setError(errorText(err))
      setLoading(false)
    }
  }, [baseUrl])

  useEffect(() => {
    void load()
  }, [load])

  const periods = useMemo(() => {
    const rows = (table.periods.length ? table.periods : DEFAULT_PERIODS).slice()
    return rows.sort((a, b) => a.index - b.index)
  }, [table.periods])

  const classById = useMemo(() => new Map(classes.map((item) => [item.id, item])), [classes])
  const classOf = (id: string) => classById.get(id)
  const toneById = useMemo(() => {
    const map = new Map<string, number>()
    classes.forEach((item, i) => map.set(item.id, i % CLASS_TONES))
    return map
  }, [classes])
  const toneOf = (id: string) => toneById.get(id) ?? 0

  const slotAt = (weekday: number, period: number) =>
    table.slots.find((slot) => slot.weekday === weekday && slot.period === period)
  const overrideAt = (onDate: string, period: number, source: TeachingTimetable) =>
    onDate ? source.overrides.find((item) => item.date === onDate && item.period === period) : undefined

  const save = async (
    next: TeachingTimetable,
    message: string,
    periodMap?: Record<string, number>
  ) => {
    if (saving.current) return
    saving.current = true
    // A table that fell back to the built-in periods has never been saved;
    // persist them with the first edit so the slots and their times agree.
    const payload = next.periods.length ? next : { ...next, periods: DEFAULT_PERIODS }
    setTable(payload)
    setStatus(message)
    try {
      await apiClient.saveTeachingTimetable(payload, periodMap)
      // §7.3: the table is what the lesson reminders are built from, so every
      // save re-lays them; the sync is idempotent. Report a failure rather
      // than letting the table look synced when it is not.
      await apiClient.syncTeachingReminders().catch((err) => {
        setStatus(tf('tw_tt_sync_failed', { msg: errorText(err) }))
      })
    } catch (err) {
      setStatus(tf('tw_save_failed', { msg: errorText(err) }))
      await load()
    } finally {
      saving.current = false
    }
  }

  const saveSlot = (weekday: number, period: number, slot: TimetableSlot | null) => {
    setCell(null)
    const slots = slot
      ? [
          ...table.slots.filter((item) => !(item.weekday === weekday && item.period === period)),
          slot,
        ]
      : table.slots.filter((item) => !(item.weekday === weekday && item.period === period))
    void save(
      { ...table, slots },
      slot
        ? tf('tw_tt_slot_saved', {
            day: t(weekdayLabel(weekday)),
            period,
            name: classOf(slot.class_id)?.name || '',
          })
        : t('tw_tt_slot_cleared')
    )
  }

  const saveOverride = (onDate: string, period: number, override: TimetableOverride | null) => {
    setCell(null)
    if (!onDate) return
    const rest = table.overrides.filter((item) => !(item.date === onDate && item.period === period))
    void save(
      { ...table, overrides: override ? [...rest, override] : rest },
      override?.state === 'cancelled'
        ? t('tw_tt_lesson_cancelled')
        : override
          ? t('tw_tt_override_saved')
          : t('tw_tt_override_cleared')
    )
  }

  const stats = useMemo(() => {
    const byClass = new Map<string, Record<TimetableKind, number>>()
    let total = 0
    for (const slot of table.slots) {
      if (mineOnly && slot.mine === false) continue
      total++
      const row = byClass.get(slot.class_id) || ({} as Record<TimetableKind, number>)
      row[slot.kind] = (row[slot.kind] || 0) + 1
      byClass.set(slot.class_id, row)
    }
    return { total, byClass }
  }, [table.slots, mineOnly])

  const weekend = date !== '' && (weekdayOf(date) === 0 || weekdayOf(date) === 6)
  // The grid always shows the whole week: a timetable that hides four days is
  // not a timetable. `date` picks WHICH week, and each column carries that
  // week's date, so a cell click edits the right day whatever the weekday of
  // the chosen date (a Saturday anchor still shows Mon–Fri of that week).
  const columns = WEEKDAYS
  const weekDate = (weekday: number): string => {
    if (!date) return ''
    const jsDow = weekdayOf(date) // 0 = Sunday, 1 = Monday …
    const monday = new Date(date)
    monday.setDate(monday.getDate() - ((jsDow === 0 ? 7 : jsDow) - 1))
    const target = new Date(monday)
    target.setDate(monday.getDate() + (weekday - 1))
    return isoDate(target)
  }

  return (
    <div id="twb-timetable" className="flex-1 flex flex-col min-h-0">
      <div className="twb-scroll">
        <div className="twb-page">
          <header className="twb-page-head twb-tt-head">
            <div>
              <h1>{t('tw_tt_title')}</h1>
              <p>{t('tw_tt_desc')}</p>
            </div>
            <div className="twb-head-controls">
              <label className="twb-field twb-field-inline twb-tt-date">
                <span>{t('tw_tt_date')}</span>
                <input
                  className="twb-input"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              {date !== todayIso() && (
                <button type="button" className="twb-btn" onClick={() => setDate(todayIso())}>
                  <X size={14} />
                  <span>{t('tw_tt_back_today')}</span>
                </button>
              )}
              <label className="twb-check">
                <input
                  type="checkbox"
                  checked={mineOnly}
                  onChange={(e) => setMineOnly(e.target.checked)}
                />
                <span>{t('tw_tt_mine_only')}</span>
              </label>
              <button type="button" className="twb-btn" onClick={() => setPeriodsOpen(true)}>
                <Settings2 size={14} />
                <span>{t('tw_tt_periods')}</span>
              </button>
              <button type="button" className="twb-btn" onClick={() => window.print()}>
                <Printer size={14} />
                <span>{t('tw_tt_print')}</span>
              </button>
              <AiAssistButton
                pageKey="timetable"
                dataFiles={['teaching/timetable.json', 'teaching/classes.json']}
                scene={t('ai_scene_timetable')}
              />
            </div>
          </header>

          <Status text={status} />

          {loading ? (
            <Loading />
          ) : error ? (
            <PageError message={error} onRetry={() => void load()} />
          ) : (
            <>
              {!classes.length && (
                <p className="twb-hint">
                  {t('tw_tt_need_classes')}{' '}
                  <button type="button" className="twb-link" onClick={() => navigate('/classes')}>
                    {t('tw_classes_title')}
                  </button>
                </p>
              )}
              {weekend && <p className="twb-hint">{t('tw_tt_weekend')}</p>}
              <div className="twb-tt-layout">
                <section className="twb-card twb-tt-card" aria-labelledby="twb-tt-grid-title">
                  <div className="twb-card-head">
                    <h2 id="twb-tt-grid-title">
                      {date ? tf('tw_tt_grid_date', { date }) : t('tw_tt_grid_fixed')}
                    </h2>
                    <span className="twb-count">{stats.total}</span>
                  </div>
                  <div className="twb-table-wrap">
                  <div className="twb-tt-summary" aria-label={t('tw_tt_stats')}>
                    <span className="twb-tt-summary-label">{t('tw_tt_stats')}</span>
                    {classes.map((item) => {
                      const row = stats.byClass.get(item.id) || ({} as Record<TimetableKind, number>)
                      const total = TIMETABLE_KINDS.reduce((sum, kind) => sum + (row[kind] || 0), 0)
                      return (
                        <span key={item.id} className="twb-tt-chip" data-tone={toneOf(item.id)}>
                          <i className="twb-tt-tone-dot" aria-hidden="true" />
                          <b>{item.name}</b>
                          <em>{tf('tw_tt_weekly', { n: total })}</em>
                          {TIMETABLE_KINDS.filter((kind) => row[kind]).map((kind) => (
                            <span key={kind} className={`twb-kind twb-kind-${kind}`}>
                              {kindLabel(kind)} {row[kind]}
                            </span>
                          ))}
                        </span>
                      )
                    })}
                    <span className="twb-tt-summary-hint">
                      {mineOnly ? t('tw_tt_stats_hint_mine') : t('tw_tt_stats_hint')}
                    </span>
                  </div>
                    <table className="twb-tt">
                      <thead>
                        <tr>
                          <th className="twb-tt-corner">{t('tw_tt_period')}</th>
                          {columns.map((weekday) => {
                            const dayDate = weekDate(weekday)
                            const isToday = Boolean(dayDate) && dayDate === todayIso()
                            return (
                              <th key={weekday} className={isToday ? 'is-today' : undefined}>
                                {t(weekdayLabel(weekday))}
                                {dayDate && (
                                  <small className="twb-tt-th-date">
                                    {' '}
                                    {isToday ? t('tw_tt_today') : dayDate.slice(5)}
                                  </small>
                                )}
                              </th>
                            )
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {periods.map((period) => {
                          if ((period.kind || 'period') === 'break') {
                            const span = columns.length + 1
                            return (
                              <tr key={`break-${period.index}`} className="twb-tt-break">
                                <td colSpan={span}>
                                  <span className="twb-tt-break-name">
                                    {period.name || t('tw_tt_break_name')}
                                  </span>
                                  <small>
                                    {period.start || '—'}
                                    {period.end ? `–${period.end}` : ''}
                                  </small>
                                </td>
                              </tr>
                            )
                          }
                          return (
                          <tr key={period.index}>
                            <th className="twb-tt-rowhead">
                              <b>{period.name || tf('tw_tt_period_n', { n: period.index })}</b>
                              <small>
                                {period.start || '—'}
                                {period.end ? `–${period.end}` : ''}
                              </small>
                            </th>
                            {columns.map((weekday) => {
                              const slot = slotAt(weekday, period.index)
                              const cellDate = weekDate(weekday)
                              const override = cellDate ? overrideAt(cellDate, period.index, table) : undefined
                              const shownClass = classOf(override?.class_id || slot?.class_id || '')
                              // The cell wears the class's colour; an override
                              // keeps the theme colours so a change stands out.
                              const tone = shownClass && !override ? toneOf(shownClass.id) : undefined
                              // §7.1: a slot without the field is the teacher's own.
                              const mine = slot?.mine !== false
                              // The filter hides other teachers' lessons rather
                              // than blanking the grid: the cell keeps its place
                              // so the week still lines up, but it cannot be
                              // edited into a lesson while it is out of view.
                              if (mineOnly && slot && !mine) {
                                return (
                                  <td key={weekday}>
                                    <div className="twb-tt-cell is-others" title={t('tw_tt_other_hidden')}>
                                      <span className="twb-tt-add">·</span>
                                    </div>
                                  </td>
                                )
                              }
                              return (
                                <td key={weekday}>
                                  <button
                                    type="button"
                                    data-tone={tone}
                                    /* 教研/值班 have no class colour to wear, so the
                                       kind tints them instead: one glance tells a
                                       meeting apart from a lesson. */
                                    data-kind={shownClass ? undefined : slot?.kind || override?.kind}
                                    className={`twb-tt-cell${slot || override ? ' is-filled' : ''}${
                                      override?.state === 'cancelled' ? ' is-cancelled' : ''
                                    }${override ? ' is-override' : ''}${
                                      slot && !mine ? ' is-others' : ''
                                    }`}
                                    onClick={() => {
                                      // Without a class there is nothing to put in
                                      // the cell: say so instead of opening a
                                      // dialog whose class list is empty.
                                      if (!classes.length) {
                                        setStatus(t('tw_tt_need_classes'))
                                        return
                                      }
                                      setCell({ weekday, period, date: cellDate })
                                    }}
                                  >
                                    {slot && mine && override?.state !== 'cancelled' && (
                                      <i className="twb-tt-mine-dot" title={t('tw_tt_mine')} />
                                    )}
                                    {override?.state === 'cancelled' ? (
                                      <>
                                        <b>{t('tw_tt_cancelled')}</b>
                                        <small>{shownClass?.name || ''}</small>
                                      </>
                                    ) : shownClass || override || slot ? (
                                      <>
                                        <b>
                                          {shownClass?.name ||
                                            kindLabel(override?.kind || slot?.kind || 'regular')}
                                        </b>
                                        <small>
                                          {override?.subject || slot?.subject || shownClass?.subject || ''}
                                          {' · '}
                                          {kindLabel(override?.kind || slot?.kind || 'regular')}
                                        </small>
                                        {override && <em>{t('tw_tt_changed')}</em>}
                                      </>
                                    ) : (
                                      <span className="twb-tt-add">＋</span>
                                    )}
                                  </button>
                                </td>
                              )
                            })}
                          </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="twb-hint twb-tt-legend">
                    <i className="twb-tt-mine-dot" />
                    <span>{t('tw_tt_mine_legend')}</span>
                  </p>
                  <p className="twb-hint">
                    {date ? t('tw_tt_cell_hint_date') : t('tw_tt_cell_hint_fixed')}
                  </p>
                </section>

              </div>
            </>
          )}
        </div>
      </div>

      {cell && (
        <CellDialog
          weekday={cell.weekday}
          period={cell.period}
          date={cell.date || ''}
          slot={slotAt(cell.weekday, cell.period.index)}
          override={overrideAt(cell.date || '', cell.period.index, table)}
          classes={classes}
          onClose={() => setCell(null)}
          onSaveSlot={(slot) => saveSlot(cell.weekday, cell.period.index, slot)}
          onSaveOverride={(override) => saveOverride(cell.date || '', cell.period.index, override)}
        />
      )}

      {periodsOpen && (
        <PeriodsDialog
          periods={periods}
          onClose={() => setPeriodsOpen(false)}
          onSave={(next, periodMap) => {
            setPeriodsOpen(false)
            void save(
              { ...table, periods: next },
              t('tw_tt_periods_saved'),
              periodMap
            )
          }}
        />
      )}
    </div>
  )
}

export default TimetablePage
