/* Classroom: play a rendered deck (or any HTML output) full-screen, page by
   page, and record the period when the teacher leaves.

   Playback deliberately does not reach into the page: the preview iframe is
   sandboxed without allow-same-origin (the same policy workspace.js applies),
   so the deck cannot touch the console. The renderer stacks 1280x720 pages
   24px apart; shifting the whole frame by one page height is enough to turn
   that stack into a pager.

   These are classic scripts sharing one global scope; see
   channel/web/README.md before changing the load order. */

const CLS_TARGET_KEY = 'cow_classroom_target';
const CLS_PAGE_W = 1280;
const CLS_PAGE_H = 720;
const CLS_PAGE_GAP = 24;
const CLS_PAGE_STEP = CLS_PAGE_H + CLS_PAGE_GAP;
const CLS_RECENT_LIMIT = 3;

let clsTarget = null;
let clsPages = 1;
let clsPage = 0;
let clsScale = 1;
let clsStartedAt = '';
let clsEnded = false;
let clsRecent = [];
let clsRecentToken = 0;

/** Start a period from an artifact or from the courseware result. */
function classroomStart(target) {
    if (!target || !target.url) return;
    try { sessionStorage.setItem(CLS_TARGET_KEY, JSON.stringify(target)); } catch (_) { /* private mode */ }
    navigateTo('classroom');
}

function _clsStatus(text, isError) {
    const el = document.getElementById('cls-status');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-error', !!isError);
}

function _clsReadTarget() {
    try {
        const saved = JSON.parse(sessionStorage.getItem(CLS_TARGET_KEY) || 'null');
        return saved && saved.url ? saved : null;
    } catch (_) { return null; }
}

function _clsClearTarget() {
    try { sessionStorage.removeItem(CLS_TARGET_KEY); } catch (_) { /* private mode */ }
}

function _clsSetChrome() {
    const title = (clsTarget && (clsTarget.title || (clsTarget.path || '').split(/[\\/]/).pop())) || '';
    const titleEl = document.getElementById('cls-title');
    if (titleEl) titleEl.textContent = title || t('cls_title');
    const count = document.getElementById('cls-page');
    if (count) {
        count.textContent = clsPages > 1
            ? t('cls_page_of').replace('{n}', String(clsPage + 1)).replace('{total}', String(clsPages))
            : '';
        count.classList.toggle('hidden', clsPages <= 1);
    }
    const prev = document.getElementById('cls-prev');
    const next = document.getElementById('cls-next');
    if (prev) prev.disabled = !clsTarget || clsEnded || clsPage <= 0;
    if (next) next.disabled = !clsTarget || clsEnded || clsPage >= clsPages - 1;
    const annotate = document.getElementById('cls-annotate');
    // Nothing is paged yet: there is no page to draw on.
    if (annotate) annotate.disabled = !clsTarget || clsEnded;
}

function _clsApplyTransform() {
    const frame = document.getElementById('cls-frame');
    const box = document.getElementById('cls-viewport');
    if (!frame || !box) return;
    const stage = document.getElementById('cls-stage');
    if (!stage) return;
    const availW = Math.max(320, stage.clientWidth - 48);
    const availH = Math.max(180, stage.clientHeight - 32);
    clsScale = Math.min(availW / CLS_PAGE_W, availH / CLS_PAGE_H);
    box.style.width = Math.round(CLS_PAGE_W * clsScale) + 'px';
    box.style.height = Math.round(CLS_PAGE_H * clsScale) + 'px';
    frame.style.width = CLS_PAGE_W + 'px';
    frame.style.height = (clsPages * CLS_PAGE_STEP) + 'px';
    frame.style.transform = 'scale(' + clsScale + ') translateY(' + (-clsPage * CLS_PAGE_STEP) + 'px)';
}

/** One page forward or back; the first/last page stays put. */
function classroomStep(delta) {
    if (!clsTarget || clsEnded) return;
    const next = Math.max(0, Math.min(clsPages - 1, clsPage + delta));
    if (next === clsPage) return;
    clsPage = next;
    _clsApplyTransform();
    _clsSetChrome();
    if (window.ClassroomAnnotator) window.ClassroomAnnotator.pageChanged();
}

/** Toggle the annotation canvas over the page (classroom-annotate.js). */
function classroomAnnotate() {
    if (!clsTarget || clsEnded) return;
    if (window.ClassroomAnnotator) window.ClassroomAnnotator.toggle();
}

function _clsPageCount(html) {
    const hits = String(html || '').match(/data-slide="/g);
    return hits ? hits.length : 0;
}

/** Anything the classroom can page is an HTML artifact, the same rule the
    产出 page's 「课堂播放」 button uses. */
function _clsCanPlay(item) {
    const path = (item && item.abs_path) || '';
    return !!(item && item.exists && /\.html?$/i.test(path) &&
        // Classroom records are HTML in artifacts/课堂 too, but not decks.
        !/(?:^|[\\/])课堂(?:[\\/]|$)/.test(path) &&
        (item.preview_url || item.raw_url));
}

function _clsRecentName(item) {
    return item.title || item.file_name || (item.abs_path || '').split(/[\\/]/).pop() || '';
}

function _clsRenderRecent(items) {
    clsRecent = items;
    const list = document.getElementById('cls-recent');
    const wrap = document.getElementById('cls-recent-wrap');
    const courseware = document.getElementById('cls-empty-courseware');
    if (wrap) wrap.classList.toggle('hidden', items.length === 0);
    // No page to play yet: the only useful next step is making one.
    if (courseware) courseware.classList.toggle('hidden', items.length !== 0);
    if (!list) return;
    list.innerHTML = '';
    items.forEach((item, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cls-recent-item';
        const icon = document.createElement('i');
        icon.className = 'fas fa-file-lines';
        icon.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'cls-recent-name';
        name.textContent = _clsRecentName(item);
        const go = document.createElement('span');
        go.className = 'cls-recent-go';
        go.textContent = t('cls_play');
        btn.append(icon, name, go);
        btn.addEventListener('click', () => _clsPlayRecent(index));
        list.appendChild(btn);
    });
}

/** One click from the empty state into the classroom. */
function _clsPlayRecent(index) {
    const item = clsRecent[index];
    if (!item) return;
    classroomStart({
        url: item.preview_url || item.raw_url,
        path: item.abs_path,
        title: _clsRecentName(item),
    });
}

function _clsLoadRecent() {
    const token = ++clsRecentToken;
    const list = document.getElementById('cls-recent');
    if (list) list.innerHTML = '<p class="cls-recent-loading">' + escapeHtml(t('cls_recent_loading')) + '</p>';
    fetch('/api/artifacts?scope=all&kind=web&limit=12')
        .then(r => r.json())
        .then(data => {
            if (token !== clsRecentToken) return;
            if (data.status !== 'success') throw new Error(data.message || 'Request failed');
            _clsRenderRecent((data.items || []).filter(_clsCanPlay).slice(0, CLS_RECENT_LIMIT));
        })
        .catch(() => {
            if (token === clsRecentToken) _clsRenderRecent([]);
        });
}

function _clsShowEmpty() {
    const empty = document.getElementById('cls-empty');
    const viewport = document.getElementById('cls-viewport');
    if (empty) empty.classList.remove('hidden');
    if (viewport) viewport.classList.add('hidden');
    const count = document.getElementById('cls-page');
    if (count) count.classList.add('hidden');
    const prev = document.getElementById('cls-prev');
    const next = document.getElementById('cls-next');
    if (prev) prev.disabled = true;
    if (next) next.disabled = true;
    _clsLoadRecent();
}

function loadClassroomView() {
    clsTarget = _clsReadTarget();
    clsPages = 1;
    clsPage = 0;
    clsEnded = false;
    clsStartedAt = new Date().toISOString();
    const done = document.getElementById('cls-endcard');
    if (done) done.classList.add('hidden');
    if (window.ClassroomAnnotator) window.ClassroomAnnotator.reset();
    _clsStatus('');
    _clsSetChrome();
    if (!clsTarget) { _clsShowEmpty(); return; }

    const empty = document.getElementById('cls-empty');
    const viewport = document.getElementById('cls-viewport');
    const frame = document.getElementById('cls-frame');
    if (empty) empty.classList.add('hidden');
    if (viewport) viewport.classList.remove('hidden');
    if (!frame) return;
    frame.src = clsTarget.url;

    // The page count comes from the source text: the sandboxed frame cannot be
    // read from here, and the deck's own markup is the only page list there is.
    const asked = Number(clsTarget.pages) || 0;
    fetch(clsTarget.url)
        .then(r => (r.ok ? r.text() : ''))
        .then(html => {
            clsPages = _clsPageCount(html) || asked || 1;
            _clsApplyTransform();
            _clsSetChrome();
        })
        .catch(() => {
            clsPages = asked || 1;
            _clsApplyTransform();
            _clsSetChrome();
        });
}

/** End the period: one record in the workspace, listed on the 产出 page. */
function classroomEnd() {
    if (!clsTarget) { navigateTo('home'); return; }
    if (clsEnded) return;
    clsEnded = true;
    _clsSetChrome();
    _clsStatus(t('cls_recording'));
    const paint = window.ClassroomAnnotator
        ? window.ClassroomAnnotator.collect()
        : { annotations: [], preview_png: null };
    if (window.ClassroomAnnotator) window.ClassroomAnnotator.close();
    const body = {
        path: clsTarget.path || '',
        title: clsTarget.title || '',
        pages: clsPages,
        page: clsPage + 1,
        started_at: clsStartedAt,
        ended_at: new Date().toISOString(),
        session_id: (typeof sessionId === 'string' ? sessionId : ''),
        agent_id: (typeof activeAgentId === 'string' ? activeAgentId : ''),
        annotations: paint.annotations,
    };
    fetch('/api/classroom/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
        .then(r => r.json())
        .then(data => {
            if (data.status !== 'success') throw new Error(data.message || t('cls_record_failed'));
            _clsClearTarget();
            const card = document.getElementById('cls-endcard');
            const text = document.getElementById('cls-endcard-text');
            if (text) {
                text.textContent = data.indexed
                    ? t('cls_recorded').replace('{name}', data.record.rel)
                    : t('cls_recorded_unindexed').replace('{name}', data.record.rel);
            }
            if (card) card.classList.remove('hidden');
            _clsStatus('');
        })
        .catch(err => {
            clsEnded = false;
            _clsSetChrome();
            _clsStatus(err.message || t('cls_record_failed'), true);
        });
}

function classroomOpenArtifacts() {
    navigateTo('artifacts');
}

/** Arrow keys page, Escape ends -- the motions a teacher makes at the desk. */
document.addEventListener('keydown', e => {
    if (typeof currentView === 'undefined' || currentView !== 'classroom') return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (window.ClassroomAnnotator && window.ClassroomAnnotator.isActive()) {
        if (e.key === 'Escape') {
            e.preventDefault();
            window.ClassroomAnnotator.close();
        }
        return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        classroomStep(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        classroomStep(-1);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        classroomEnd();
    }
});

window.addEventListener('resize', () => {
    if (typeof currentView !== 'undefined' && currentView === 'classroom') _clsApplyTransform();
});
