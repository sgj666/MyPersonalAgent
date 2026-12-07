/* Resource-tab helpers: build a search phrase from a document's context and
   turn it into a URL on a third-party site.

   Mirrors channel/web/static/js/core/knowledge-resources.js, which is what the
   browser console loads; keep the two in step. Pure functions only, so the
   Node unit test can import them without React or Electron. */

export interface KnowledgeResContext {
  subject?: string
  grade?: string
  edition?: string
  unit?: string
}

export interface KnowledgeResSite {
  id: 'smartedu' | 'xkw' | 'pep'
  name: string
  host: string
}

export interface KnowledgeResRecent {
  site: string
  keyword: string
  subject?: string
  at: number
}

// Subject -> 学科网 sub-domain. Anything else falls back to the main site's
// search, which still works, just without the subject filter.
const SUBJECT_SITE: Record<string, string> = {
  数学: 'sx',
  语文: 'yw',
  英语: 'yy',
  物理: 'wl',
  化学: 'hx',
  生物: 'sw',
  政治: 'zz',
  道德与法治: 'zz',
  历史: 'ls',
  地理: 'dl',
}

export const KNOWLEDGE_RES_SITES: KnowledgeResSite[] = [
  { id: 'smartedu', name: '国家中小学智慧教育平台', host: 'basic.smartedu.cn' },
  { id: 'xkw', name: '学科网', host: 'zxxk.com' },
  { id: 'pep', name: '人教社电子教材', host: 'jc.pep.com.cn' },
]

// Defaults for a first visit: the most common teaching context, and the
// fallback the design names for a teacher opening the tab with no document.
export const KNOWLEDGE_RES_DEFAULTS: KnowledgeResContext = {
  subject: '数学',
  grade: '八年级',
  edition: '人教版',
}

export function knowledgeResSubjectSite(subject?: string): string {
  return SUBJECT_SITE[(subject || '').trim()] || ''
}

/** Join the non-empty chips into one search phrase, in reading order. */
export function knowledgeResKeyword(ctx: KnowledgeResContext = {}): string {
  return [ctx.edition, ctx.grade, ctx.subject, ctx.unit]
    .map((value) => (value || '').trim())
    .filter(Boolean)
    .join(' ')
}

/**
 * The phrase a particular site gets. The national platform filters by edition
 * with its own tags, so including the edition only narrows the hit rate there;
 * 学科网 wants it.
 */
export function knowledgeResKeywordForSite(
  siteId: string,
  keyword: string,
  edition?: string
): string {
  const words = String(keyword || '')
    .split(/\s+/)
    .filter(Boolean)
  if (siteId !== 'smartedu' || !edition) return words.join(' ')
  const drop = String(edition).trim()
  return words.filter((word) => word !== drop).join(' ')
}

// encodeURIComponent already renders a space as %20; this wrapper exists so
// the rule is stated once and testable.
export function knowledgeResEncode(keyword: string): string {
  return encodeURIComponent(keyword || '')
}

/**
 * Where a card goes. Every site opens on a search results page (carrying the
 * keyword); 人教社 has no search endpoint, so its card opens the textbook home
 * page — the documented "search page → site home" fallback.
 */
export function knowledgeResUrl(siteId: string, keyword: string, subject?: string): string {
  const kw = keyword || ''
  if (siteId === 'smartedu') {
    return `https://basic.smartedu.cn/search?keyword=${knowledgeResEncode(kw)}`
  }
  if (siteId === 'xkw') {
    const sub = knowledgeResSubjectSite(subject)
    const host = sub ? `${sub}.zxxk.com` : 'www.zxxk.com'
    return `https://${host}/search/?keyword=${knowledgeResEncode(kw)}`
  }
  if (siteId === 'pep') {
    return 'https://jc.pep.com.cn/'
  }
  return ''
}

/**
 * Add a use to the recent list. Newest first, one entry per site + keyword,
 * capped at 10. The list stores no result URL and no third-party content.
 */
export function knowledgeResPushRecent(
  list: KnowledgeResRecent[] | undefined,
  entry: KnowledgeResRecent,
  max = 10
): KnowledgeResRecent[] {
  const items = Array.isArray(list) ? list.slice() : []
  const clean: KnowledgeResRecent = {
    site: (entry && entry.site) || '',
    keyword: (entry && entry.keyword) || '',
    subject: (entry && entry.subject) || '',
    at: entry && entry.at ? entry.at : Date.now(),
  }
  if (!clean.site || !clean.keyword) return items
  const rest = items.filter((item) => !(item.site === clean.site && item.keyword === clean.keyword))
  return [clean, ...rest].slice(0, Math.max(1, max))
}

/** Recent entries grouped by subject, preserving recency inside each group. */
export function knowledgeResGroupRecent(
  list: KnowledgeResRecent[] | undefined
): Array<{ subject: string; items: KnowledgeResRecent[] }> {
  const groups: Array<{ subject: string; items: KnowledgeResRecent[] }> = []
  const index: Record<string, number> = {}
  ;(Array.isArray(list) ? list : []).forEach((item) => {
    const key = item.subject || '未分学科'
    if (!(key in index)) {
      index[key] = groups.length
      groups.push({ subject: key, items: [] })
    }
    groups[index[key]].items.push(item)
  })
  return groups
}
