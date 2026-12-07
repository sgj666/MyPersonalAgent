import React, { useEffect, useMemo, useState } from 'react'
import { t, tf } from '../i18n'
import { askConfirm } from '../store/confirmStore'
import type { KnowledgeMeta } from '../types'
import {
  KNOWLEDGE_RES_DEFAULTS,
  KNOWLEDGE_RES_SITES,
  knowledgeResGroupRecent,
  knowledgeResKeyword,
  knowledgeResKeywordForSite,
  knowledgeResPushRecent,
  knowledgeResUrl,
  type KnowledgeResRecent,
} from '../lib/knowledgeResources'

const RECENT_KEY = 'cow_kb_res_recent'
const LAST_KEY = 'cow_kb_res_last'

const loadRecent = (): KnowledgeResRecent[] => {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

const loadLast = (): KnowledgeMeta => {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_KEY) || '{}')
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

/**
 * Open a third-party site outside the app window.
 *
 * The preload bridge is the path the task requires: `window.open` happens to
 * be routed to `shell.openExternal` by the main process today, but relying on
 * that would silently embed the site the day the handler changes.
 */
async function openInBrowser(url: string): Promise<boolean> {
  if (window.electronAPI?.openExternal) {
    try {
      return await window.electronAPI.openExternal(url)
    } catch {
      return false
    }
  }
  // Web preview / dev without the bridge: a new tab, still never in-app.
  window.open(url, '_blank', 'noopener,noreferrer')
  return true
}

interface Props {
  /** Tags of the open document (empty when none is open). */
  meta: KnowledgeMeta
  docTitle: string
  docPath: string | null
  showStatus: (text: string, error?: boolean) => void
}

/**
 * The knowledge page's resources tab: external education sites, reached with
 * a search phrase built from the open document's tags.
 *
 * Nothing here requests a third-party domain while rendering — the cards are
 * plain links, so the tab stays fully usable offline.
 */
const KnowledgeResources: React.FC<Props> = ({ meta, docTitle, docPath, showStatus }) => {
  const [subject, setSubject] = useState('')
  const [grade, setGrade] = useState('')
  const [edition, setEdition] = useState('')
  const [unit, setUnit] = useState('')
  const [keywordDraft, setKeywordDraft] = useState<string | null>(null)
  const [recent, setRecent] = useState<KnowledgeResRecent[]>(() => loadRecent())

  // Seed from the open document; when there is none, reuse the last choice,
  // then the design's defaults. The file title is the weak unit match the
  // design allows when no explicit tag exists.
  useEffect(() => {
    const last = loadLast()
    setSubject(meta.subject || last.subject || KNOWLEDGE_RES_DEFAULTS.subject || '')
    setGrade(meta.grade || last.grade || KNOWLEDGE_RES_DEFAULTS.grade || '')
    setEdition(meta.edition || last.edition || KNOWLEDGE_RES_DEFAULTS.edition || '')
    setUnit(meta.unit || (docPath ? docTitle.replace(/\.md$/i, '') : ''))
    setKeywordDraft(null)
  }, [docPath, meta.subject, meta.grade, meta.edition, meta.unit, docTitle])

  const keyword = keywordDraft !== null
    ? keywordDraft
    : knowledgeResKeyword({ subject, grade, edition, unit })

  const remember = (next: { subject: string; grade: string; edition: string }) => {
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify(next))
    } catch {
      /* Storage full or disabled; the tab still works. */
    }
  }

  const updateField = (field: 'subject' | 'grade' | 'edition' | 'unit', value: string) => {
    const next = { subject, grade, edition, unit, [field]: value }
    setSubject(next.subject)
    setGrade(next.grade)
    setEdition(next.edition)
    setUnit(next.unit)
    setKeywordDraft(null)
    remember({ subject: next.subject, grade: next.grade, edition: next.edition })
  }

  const saveRecent = (list: KnowledgeResRecent[]) => {
    const capped = list.slice(0, 10)
    setRecent(capped)
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(capped))
    } catch {
      /* ignore */
    }
  }

  const openSite = async (siteId: string) => {
    const phrase = keyword.trim()
    if (!phrase) {
      showStatus(t('knowledge_res_keyword_required'), true)
      return
    }
    const site = KNOWLEDGE_RES_SITES.find((item) => item.id === siteId)
    const forSite = knowledgeResKeywordForSite(siteId, phrase, edition)
    const url = knowledgeResUrl(siteId, forSite, subject)
    if (!site || !url) return
    const ok = await askConfirm({
      titleKey: 'knowledge_res_leave_title',
      msgKey: 'knowledge_res_leave_msg',
      vars: { site: site.name },
      okKey: 'knowledge_res_open',
      tone: 'primary',
    })
    if (!ok) return
    const opened = await openInBrowser(url)
    if (!opened) {
      showStatus(t('knowledge_res_keyword_required'), true)
      return
    }
    saveRecent(
      knowledgeResPushRecent(loadRecent(), {
        site: siteId,
        keyword: phrase,
        subject,
        at: Date.now(),
      })
    )
  }

  const openRecent = async (item: KnowledgeResRecent) => {
    setSubject(item.subject || '')
    setKeywordDraft(item.keyword)
    const site = KNOWLEDGE_RES_SITES.find((entry) => entry.id === item.site)
    if (!site) return
    const url = knowledgeResUrl(item.site, knowledgeResKeywordForSite(item.site, item.keyword, edition), item.subject || subject)
    const ok = await askConfirm({
      titleKey: 'knowledge_res_leave_title',
      msgKey: 'knowledge_res_leave_msg',
      vars: { site: site.name },
      okKey: 'knowledge_res_open',
      tone: 'primary',
    })
    if (!ok) return
    await openInBrowser(url)
    saveRecent(
      knowledgeResPushRecent(loadRecent(), {
        site: item.site,
        keyword: item.keyword,
        subject: item.subject || '',
        at: Date.now(),
      })
    )
  }

  const copyKeyword = async () => {
    const phrase = keyword.trim()
    if (!phrase) {
      showStatus(t('knowledge_res_keyword_required'), true)
      return
    }
    try {
      await navigator.clipboard.writeText(phrase)
      showStatus(t('knowledge_res_copied'))
    } catch {
      showStatus(t('knowledge_res_copied'), true)
    }
  }

  const groups = useMemo(() => knowledgeResGroupRecent(recent), [recent])

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
      <div className="flex flex-col xl:flex-row gap-4">
        <aside className="xl:w-64 flex-shrink-0">
          <div className="rounded-lg border border-default bg-surface p-4 space-y-3">
            <p className="text-xs text-content-tertiary">{t('knowledge_res_context')}</p>
            <p className="text-[11px] text-content-tertiary truncate" title={docPath || ''}>
              {docPath ? `${t('knowledge_res_current_doc')}${docPath}` : t('knowledge_res_no_doc')}
            </p>
            <div>
              <label className="block text-[11px] text-content-tertiary mb-1">
                {t('knowledge_res_subject')}
              </label>
              <input
                value={subject}
                onChange={(e) => updateField('subject', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-btn border border-strong bg-inset text-xs text-content focus:outline-none focus:border-accent"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-content-tertiary mb-1">
                  {t('knowledge_res_grade')}
                </label>
                <input
                  value={grade}
                  onChange={(e) => updateField('grade', e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-btn border border-strong bg-inset text-xs text-content focus:outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-[11px] text-content-tertiary mb-1">
                  {t('knowledge_res_edition')}
                </label>
                <input
                  value={edition}
                  onChange={(e) => updateField('edition', e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-btn border border-strong bg-inset text-xs text-content focus:outline-none focus:border-accent"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-content-tertiary mb-1">
                {t('knowledge_res_unit')}
              </label>
              <input
                value={unit}
                onChange={(e) => updateField('unit', e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-btn border border-strong bg-inset text-xs text-content focus:outline-none focus:border-accent"
              />
            </div>
          </div>
        </aside>

        <section className="flex-1 min-w-0 space-y-4">
          <div className="rounded-lg border border-default bg-surface p-4">
            <div className="flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] text-content-tertiary mb-1">
                  {t('knowledge_res_keyword')}
                </label>
                <input
                  value={keyword}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-btn border border-strong bg-inset text-sm text-content focus:outline-none focus:border-accent"
                />
              </div>
              <button
                type="button"
                onClick={() => void copyKeyword()}
                className="px-3 py-2 rounded-btn border border-strong bg-surface hover:bg-surface-2 text-xs font-medium text-content cursor-pointer transition-colors"
              >
                {t('knowledge_res_copy')}
              </button>
            </div>
            <p className="text-[11px] text-content-tertiary mt-2">{t('knowledge_res_hint')}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
            {KNOWLEDGE_RES_SITES.map((site) => (
              <div key={site.id} className="rounded-lg border border-default bg-surface p-4 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-semibold text-content">{site.name}</h4>
                  <span className="flex-shrink-0 px-1.5 py-0.5 rounded-full text-[10px] text-accent bg-accent-soft">
                    {t('knowledge_res_external')}
                  </span>
                </div>
                <p className="text-[11px] text-content-tertiary mt-1">{site.host}</p>
                <p className="text-[11px] text-content-secondary mt-2 leading-relaxed">
                  {t('knowledge_res_card_hint')}
                </p>
                <div className="flex items-center gap-2 mt-3">
                  <button
                    type="button"
                    onClick={() => void openSite(site.id)}
                    className="flex-1 px-2.5 py-1.5 rounded-btn bg-accent text-accent-contrast hover:bg-accent-hover text-xs font-medium cursor-pointer transition-colors"
                  >
                    {t('knowledge_res_open')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyKeyword()}
                    className="px-2.5 py-1.5 rounded-btn border border-strong text-xs text-content-secondary hover:bg-surface-2 cursor-pointer transition-colors"
                  >
                    {t('knowledge_res_copy_short')}
                  </button>
                </div>
                <p className="text-[10px] text-content-tertiary mt-2">
                  {tf('knowledge_res_provided', { site: site.name })}
                </p>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-default bg-surface p-4">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-semibold text-content-secondary">
                {t('knowledge_res_recent')}
              </h4>
              {recent.length > 0 && (
                <button
                  type="button"
                  onClick={() => saveRecent([])}
                  className="text-[11px] text-content-tertiary hover:text-content cursor-pointer"
                >
                  {t('knowledge_res_recent_clear')}
                </button>
              )}
            </div>
            {!recent.length ? (
              <p className="text-[11px] text-content-tertiary">{t('knowledge_res_recent_empty')}</p>
            ) : (
              <div className="space-y-2">
                {groups.map((group) => (
                  <div key={group.subject}>
                    <p className="text-[10px] font-medium text-content-tertiary mb-1">
                      {group.subject}
                    </p>
                    {group.items.map((item) => {
                      const site = KNOWLEDGE_RES_SITES.find((entry) => entry.id === item.site)
                      return (
                        <button
                          key={`${item.site}:${item.keyword}:${item.at}`}
                          type="button"
                          onClick={() => void openRecent(item)}
                          className="w-full flex items-center gap-2 px-2 py-1 rounded-md text-xs text-content-secondary hover:bg-surface-2 cursor-pointer text-left"
                        >
                          <span className="flex-1 min-w-0 truncate">{item.keyword}</span>
                          <span className="flex-shrink-0 text-[10px] text-content-tertiary">
                            {site?.name || item.site}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="text-[11px] text-content-tertiary">{t('knowledge_res_footer')}</p>
        </section>
      </div>
    </div>
  )
}

export default KnowledgeResources
