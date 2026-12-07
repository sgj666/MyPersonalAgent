/* Resource-tab helpers: build a search phrase from a document's context and
   turn it into a URL on a third-party site.

   Kept free of DOM and state so both the console and the Node unit test can
   load the same rules. There is a mirrored TS copy for the desktop client
   (desktop/src/renderer/src/lib/knowledgeResources.ts) — keep them in step. */

// Subject -> 学科网 sub-domain. Anything else falls back to the main site's
// search, which still works, just without the subject filter.
const KNOWLEDGE_RES_SUBJECT_SITE = {
    '数学': 'sx', '语文': 'yw', '英语': 'yy', '物理': 'wl', '化学': 'hx',
    '生物': 'sw', '政治': 'zz', '道德与法治': 'zz', '历史': 'ls', '地理': 'dl',
};

const KNOWLEDGE_RES_SITES = [
    { id: 'smartedu', name: '国家中小学智慧教育平台', host: 'basic.smartedu.cn' },
    { id: 'xkw', name: '学科网', host: 'zxxk.com' },
    { id: 'pep', name: '人教社电子教材', host: 'jc.pep.com.cn' },
];

// Defaults for a first visit: the most common teaching context, and the
// fallback the design names for a teacher opening the tab with no document.
const KNOWLEDGE_RES_DEFAULTS = { subject: '数学', grade: '八年级', edition: '人教版' };

function knowledgeResSubjectSite(subject) {
    return KNOWLEDGE_RES_SUBJECT_SITE[(subject || '').trim()] || '';
}

/** Join the non-empty chips into one search phrase, in reading order. */
function knowledgeResKeyword({ edition, grade, subject, unit } = {}) {
    return [edition, grade, subject, unit]
        .map(value => (value || '').trim())
        .filter(Boolean)
        .join(' ');
}

/**
 * The phrase a particular site gets. The national platform filters by
 * edition with its own tags, so including the edition only narrows the hit
 * rate there; 学科网 wants it.
 */
function knowledgeResKeywordForSite(siteId, keyword, edition) {
    const words = String(keyword || '').split(/\s+/).filter(Boolean);
    if (siteId !== 'smartedu' || !edition) return words.join(' ');
    const drop = String(edition).trim();
    return words.filter(word => word !== drop).join(' ');
}

// encodeURIComponent already renders a space as %20; this wrapper exists so
// the rule is stated once and testable.
function knowledgeResEncode(keyword) {
    return encodeURIComponent(keyword || '');
}

/**
 * Where a card goes. Every site opens on a search results page (carrying the
 * keyword); 人教社 has no search endpoint, so its card opens the textbook
 * home page — the documented "search page → site home" fallback.
 */
function knowledgeResUrl(siteId, keyword, subject) {
    const kw = keyword || '';
    if (siteId === 'smartedu') {
        return `https://basic.smartedu.cn/search?keyword=${knowledgeResEncode(kw)}`;
    }
    if (siteId === 'xkw') {
        const sub = knowledgeResSubjectSite(subject);
        const host = sub ? `${sub}.zxxk.com` : 'www.zxxk.com';
        return `https://${host}/search/?keyword=${knowledgeResEncode(kw)}`;
    }
    if (siteId === 'pep') {
        return 'https://jc.pep.com.cn/';
    }
    return '';
}

/** Rate a card's usefulness for the current subject (fixed order otherwise). */
function knowledgeResSiteApplies(siteId, subject) {
    if (siteId === 'xkw') return !!knowledgeResSubjectSite(subject);
    return true;
}

/**
 * Add a use to the recent list. Newest first, one entry per site + keyword,
 * capped at 10. The list stores no result URL and no third-party content.
 */
function knowledgeResPushRecent(list, entry, max = 10) {
    const items = Array.isArray(list) ? list.slice() : [];
    const at = entry && entry.at ? entry.at : Date.now();
    const clean = {
        site: (entry && entry.site) || '',
        keyword: (entry && entry.keyword) || '',
        subject: (entry && entry.subject) || '',
        at,
    };
    if (!clean.site || !clean.keyword) return items;
    const rest = items.filter(item => !(item.site === clean.site && item.keyword === clean.keyword));
    return [clean, ...rest].slice(0, Math.max(1, max));
}

/** Recent entries grouped by subject, preserving recency inside each group. */
function knowledgeResGroupRecent(list) {
    const groups = [];
    const index = {};
    (Array.isArray(list) ? list : []).forEach(item => {
        const key = item.subject || '未分学科';
        if (!(key in index)) {
            index[key] = groups.length;
            groups.push({ subject: key, items: [] });
        }
        groups[index[key]].items.push(item);
    });
    return groups;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        KNOWLEDGE_RES_SITES,
        KNOWLEDGE_RES_DEFAULTS,
        knowledgeResSubjectSite,
        knowledgeResKeyword,
        knowledgeResKeywordForSite,
        knowledgeResEncode,
        knowledgeResUrl,
        knowledgeResSiteApplies,
        knowledgeResPushRecent,
        knowledgeResGroupRecent,
    };
}
