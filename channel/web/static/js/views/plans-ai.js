/* AI assistant drawer for the teaching plan page (progress view).

   It talks to the same web chat session/stream endpoints as the console chat,
   under a fixed session id (ai-plans) so the conversation persists and shows
   up in the normal session list. The model contract (read the page JSON files
   first, write only on request, finish with one line) is prepended to every
   message here; the teacher only sees what they typed.

   These are classic scripts sharing one global scope; see
   channel/web/README.md before changing the load order. */

const TW_PL_AI_SESSION = 'ai-plans';
const TW_PL_AI_WIDTH_KEY = 'twb.aiDrawer.width';
const TW_PL_AI_MIN_W = 380;
const TW_PL_AI_MAX_W = 940;
const TW_PL_AI_DEFAULT_W = 470;
const TW_PL_AI_DATA_FILES = [
    'teaching/plans.json', 'teaching/progress.json',
    'teaching/timetable.json', 'teaching/classes.json',
];

/* One drawer, two teaching pages. The element ids are still written as
   plan-ai-* below; twPlAiEl() maps them to the active page's prefix so the
   plans drawer keeps its markup and the scores page reuses the same chrome. */
const TW_AI_PAGES = {
    plans: {
        prefix: 'plan-ai-',
        session: TW_PL_AI_SESSION,
        files: TW_PL_AI_DATA_FILES,
    },
    scores: {
        prefix: 'scores-ai-',
        session: 'ai-scores',
        files: ['teaching/exams.json', 'teaching/scores.json'],
    },
};

let twAiPage = 'plans';
const twAiBound = {};
let twPlAiWired = false;
let twPlAiOpened = false;
let twPlAiWidth = 0;
let twPlAiDragging = null;
let twPlAiHistoryLoaded = false;
let twPlAiHistoryLoading = null;
let twPlAiStreaming = false;
let twPlAiRequestId = null;
let twPlAiSource = null;
let twPlAiAccum = '';
let twPlAiBotEl = null;
let twPlAiMainDone = false;
let twPlAiCancelled = false;
let twPlAiLastRaw = '';
let twPlAiLastSeq = 0;
let twPlAiReconnectCount = 0;
let twPlAiTriggerEl = null;

function twAiCfg() {
    return TW_AI_PAGES[twAiPage] || TW_AI_PAGES.plans;
}

function twPlAiEl(id) {
    const cfg = twAiCfg();
    const mapped = id.indexOf('plan-ai-') === 0
        ? cfg.prefix + id.slice('plan-ai-'.length)
        : id;
    return document.getElementById(mapped);
}

function twAiSelectPage(pageKey) {
    if (!TW_AI_PAGES[pageKey] || twAiPage === pageKey) return;
    if (twPlAiOpened) twPlAiClose();
    if (twPlAiStreaming) {
        twPlAiStopSource();
        twPlAiStreaming = false;
        twPlAiRequestId = null;
        twPlAiBotEl = null;
    }
    twAiPage = pageKey;
    twPlAiHistoryLoaded = false;
    twPlAiHistoryLoading = null;
    twPlAiWidth = 0;
    twPlAiAccum = '';
    twPlAiLastRaw = '';
    twPlAiLastSeq = 0;
}

function twAiOpenPage(pageKey) {
    if (!TW_AI_PAGES[pageKey]) return;
    twAiSelectPage(pageKey);
    twPlAiInit();
    twPlAiOpen();
}

function twPlAiBuildPrompt(request) {
    if (twAiPage === 'scores') {
        const cfg = twAiCfg();
        return [
            request,
            '',
            '要求：',
            '1. 先读这些文件拿到真实数据：' + cfg.files.map(file => '~/cow/' + file).join('、') +
                '。文件不存在或为空就直说「目前还没有数据」，不要编造，也不要说「接口不可用」。',
            '2. 只有用户明确要求改动时才写入；写入前核对班级、考试、分项和分数，避免覆盖别人刚改的内容。',
            '3. 写 teaching/exams.json 或 teaching/scores.json 前先完整读出来再改，不要凭记忆重建；保留所有未改动的考试、班级与学生成绩。',
            '4. 最后用一句话说明改了什么；没有改动就说「本次未修改数据」。',
            '回答尽量简洁，用中文。',
        ].join('\n');
    }
    return [
        request,
        '',
        '要求：',
        '1. 先读这些文件拿到真实数据：' + TW_PL_AI_DATA_FILES.join('、') +
            '（相对当前工作目录，也就是本智能体的工作区根目录，默认是 ~/cow/）。' +
            '文件不存在或为空就直说「目前还没有数据」，不要编造，也不要说「接口不可用」。',
        '2. 只有用户明确要求改动时才写入；写入前核对班级、周次和字段，避免覆盖别人刚改的内容。',
        '3. 写 teaching/plans.json 前先完整读出来再改，不要凭记忆重建；保留 version、id 和所有未改动的字段与课节，用整份 JSON 覆盖写入。写入后提醒老师刷新或重新打开页面查看。',
        '4. 最后用一句话说明改了什么；没有改动就说「本次未修改数据」。',
        '回答尽量简洁，用中文。',
    ].join('\n');
}

function twPlAiClampWidth(width) {
    const cap = Math.max(TW_PL_AI_MIN_W, Math.min(TW_PL_AI_MAX_W, Math.round(window.innerWidth * 0.92)));
    const value = Number(width) > 0 ? Number(width) : TW_PL_AI_DEFAULT_W;
    return Math.max(TW_PL_AI_MIN_W, Math.min(cap, Math.round(value)));
}

function twPlAiApplyWidth() {
    const drawer = twPlAiEl('plan-ai-drawer');
    if (drawer) drawer.style.width = twPlAiWidth + 'px';
    const resize = twPlAiEl('plan-ai-resize');
    if (resize) resize.setAttribute('aria-valuenow', String(twPlAiWidth));
}

function twPlAiSetWidth(width, persist) {
    twPlAiWidth = twPlAiClampWidth(width);
    twPlAiApplyWidth();
    if (persist !== false) {
        try { localStorage.setItem(TW_PL_AI_WIDTH_KEY, String(twPlAiWidth)); } catch (_) { /* private mode */ }
    }
}

function twPlAiBindElements() {
    const cfg = twAiCfg();
    if (twAiBound[cfg.prefix]) return;
    const layer = twPlAiEl('plan-ai-layer');
    if (!layer) return;
    twAiBound[cfg.prefix] = true;

    const input = twPlAiEl('plan-ai-input');
    if (input) {
        input.addEventListener('keydown', e => {
            if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
            e.preventDefault();
            if (twPlAiStreaming) return;
            twPlAiSendFromInput();
        });
        input.addEventListener('input', twPlAiAutoResize);
    }

    const resize = twPlAiEl('plan-ai-resize');
    if (resize) {
        resize.addEventListener('pointerdown', e => {
            e.preventDefault();
            twPlAiDragging = { x: e.clientX, width: twPlAiWidth };
            try { resize.setPointerCapture(e.pointerId); } catch (_) { /* no pointer capture */ }
        });
        resize.addEventListener('pointermove', e => {
            if (!twPlAiDragging) return;
            twPlAiSetWidth(twPlAiDragging.width + (twPlAiDragging.x - e.clientX), false);
        });
        const endDrag = e => {
            if (!twPlAiDragging) return;
            twPlAiDragging = null;
            try { resize.releasePointerCapture(e.pointerId); } catch (_) { /* already released */ }
            twPlAiSetWidth(twPlAiWidth, true);
        };
        resize.addEventListener('pointerup', endDrag);
        resize.addEventListener('pointercancel', () => {
            if (!twPlAiDragging) return;
            twPlAiDragging = null;
            twPlAiSetWidth(twPlAiWidth, true);
        });
        resize.addEventListener('dblclick', () => twPlAiSetWidth(TW_PL_AI_DEFAULT_W, true));
    }
}

function twPlAiInit() {
    twPlAiBindElements();
    if (twPlAiWired) return;
    twPlAiWired = true;

    document.addEventListener('keydown', e => {
        if (!twPlAiOpened) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            twPlAiClose();
            return;
        }
        if (e.key !== 'Tab') return;
        const drawer = twPlAiEl('plan-ai-drawer');
        if (!drawer) return;
        const items = Array.from(drawer.querySelectorAll(
            'button:not([disabled]), textarea:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(el => el.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    });

    window.addEventListener('resize', () => {
        if (twPlAiOpened && twPlAiWidth) twPlAiSetWidth(twPlAiWidth, false);
    });
}

function twPlAiOnViewLoad() {
    twAiSelectPage('plans');
    twPlAiInit();
    twPlAiSyncSendButton();
}

function twPlAiAutoResize() {
    const input = twPlAiEl('plan-ai-input');
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = Math.min(140, Math.max(60, input.scrollHeight)) + 'px';
    twPlAiSyncSendButton();
}

function twPlAiSyncSendButton() {
    const btn = twPlAiEl('plan-ai-send');
    if (!btn) return;
    const input = twPlAiEl('plan-ai-input');
    btn.classList.toggle('tw-pl-ai-send-stop', twPlAiStreaming);
    if (twPlAiStreaming) {
        btn.innerHTML = '<i class="fas fa-stop" aria-hidden="true"></i><span>' +
            escapeHtml(t('tw_pl_ai_stop')) + '</span>';
        btn.disabled = false;
        btn.setAttribute('aria-label', t('tw_pl_ai_stop'));
    } else {
        btn.innerHTML = '<i class="fas fa-paper-plane" aria-hidden="true"></i><span>' +
            escapeHtml(t('tw_pl_ai_send')) + '</span>';
        btn.disabled = !(input && input.value.trim());
        btn.setAttribute('aria-label', t('tw_pl_ai_send'));
    }
}

function twPlAiFocusInput() {
    const input = twPlAiEl('plan-ai-input');
    if (input) {
        try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
    }
}

function twPlAiSetHistoryIdle() {
    twPlAiHistoryLoading = null;
}

function twPlAiOpen() {
    twPlAiInit();
    const layer = twPlAiEl('plan-ai-layer');
    if (!layer) return;
    if (twPlAiOpened) return;
    twPlAiOpened = true;
    if (!twPlAiWidth) {
        let saved = 0;
        try { saved = Number(localStorage.getItem(TW_PL_AI_WIDTH_KEY)); } catch (_) { saved = 0; }
        twPlAiWidth = twPlAiClampWidth(Number.isFinite(saved) && saved > 0 ? saved : TW_PL_AI_DEFAULT_W);
    }
    twPlAiApplyWidth();
    layer.classList.remove('hidden');
    const trigger = twPlAiEl('plan-ai-btn');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    twPlAiTriggerEl = document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : trigger;
    twPlAiSyncSendButton();
    twPlAiEnsureHistory().then(() => {
        if (twPlAiOpened) twPlAiFocusInput();
    });
}

function twPlAiClose() {
    if (!twPlAiOpened) return;
    twPlAiOpened = false;
    const layer = twPlAiEl('plan-ai-layer');
    if (layer) layer.classList.add('hidden');
    const trigger = twPlAiEl('plan-ai-btn');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (twPlAiTriggerEl && typeof twPlAiTriggerEl.focus === 'function') {
        try { twPlAiTriggerEl.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    }
    twPlAiTriggerEl = null;
}

function twPlAiEnsureHistory() {
    if (twPlAiHistoryLoaded) return Promise.resolve();
    if (twPlAiHistoryLoading) return twPlAiHistoryLoading;
    const box = twPlAiEl('plan-ai-messages');
    if (box) {
        box.innerHTML = '<div class="tw-pl-ai-loading">' + escapeHtml(t('tw_pl_ai_loading')) + '</div>';
    }
    const request = fetch('/api/history?session_id=' + encodeURIComponent(twAiCfg().session) + '&page=1&page_size=100')
        .then(r => r.json())
        .then(data => {
            if (!data || data.status !== 'success') {
                throw new Error((data && data.message) || 'history');
            }
            twPlAiHistoryLoaded = true;
            twPlAiSetHistoryIdle();
            twPlAiRenderHistory(Array.isArray(data.messages) ? data.messages : []);
        })
        .catch(() => {
            twPlAiSetHistoryIdle();
            if (box) {
                box.innerHTML = '<div class="tw-pl-ai-error-line">' +
                    escapeHtml(t('tw_pl_ai_history_failed')) + '</div>';
            }
        });
    twPlAiHistoryLoading = request;
    return request;
}

function twPlAiRenderHistory(messages) {
    const box = twPlAiEl('plan-ai-messages');
    if (!box) return;
    box.innerHTML = '';
    let visible = 0;
    messages.forEach(msg => {
        if (!msg || !msg.role) return;
        if (msg.role === 'user') {
            const text = (typeof msg.display === 'string' && msg.display.trim())
                ? msg.display
                : (msg.content || '');
            if (!String(text).trim()) return;
            twPlAiAppendUser(text, true);
            visible++;
            return;
        }
        if (msg.role !== 'assistant') return;
        const content = msg.content || '';
        if (String(content).trim()) {
            twPlAiAppendBotMessage(content, msg.run_state === 'interrupted');
            visible++;
        } else if (msg.run_state === 'interrupted') {
            twPlAiAppendStatusNote(t('tw_pl_ai_interrupted'));
            visible++;
        }
    });
    if (visible) twPlAiHideSuggestions();
    else twPlAiShowSuggestions();
    twPlAiScrollBottom();
}

function twPlAiShowSuggestions() {
    const box = twPlAiEl('plan-ai-suggestions');
    if (box) box.classList.remove('hidden');
}

function twPlAiHideSuggestions() {
    const box = twPlAiEl('plan-ai-suggestions');
    if (box) box.classList.add('hidden');
}

function twPlAiScrollBottom() {
    const box = twPlAiEl('plan-ai-messages');
    if (box) box.scrollTop = box.scrollHeight;
}

function twPlAiAppendUser(text, noScroll) {
    const box = twPlAiEl('plan-ai-messages');
    if (!box) return null;
    const wrap = document.createElement('div');
    wrap.className = 'tw-pl-ai-msg tw-pl-ai-msg-user';
    const bubble = document.createElement('div');
    bubble.className = 'tw-pl-ai-bubble tw-pl-ai-bubble-user msg-content user-bubble';
    bubble.innerHTML = renderMarkdown(String(text || ''));
    wrap.appendChild(bubble);
    box.appendChild(wrap);
    twPlAiHideSuggestions();
    if (!noScroll) twPlAiScrollBottom();
    return wrap;
}

function twPlAiCreateBotWrap() {
    const box = twPlAiEl('plan-ai-messages');
    if (!box) return null;
    const wrap = document.createElement('div');
    wrap.className = 'tw-pl-ai-msg tw-pl-ai-msg-bot';
    wrap.innerHTML = `
        <div class="tw-pl-ai-avatar" aria-hidden="true"><i class="fas fa-wand-magic-sparkles"></i></div>
        <div class="tw-pl-ai-bubble tw-pl-ai-bubble-bot">
            <div class="tw-pl-ai-steps"></div>
            <div class="tw-pl-ai-answer msg-content"></div>
            <div class="tw-pl-ai-actions"></div>
        </div>`;
    box.appendChild(wrap);
    twPlAiHideSuggestions();
    twPlAiScrollBottom();
    return wrap;
}

function twPlAiSetStatus(el, text) {
    if (!el) return;
    const steps = el.querySelector('.tw-pl-ai-steps');
    if (!steps) return;
    if (!text) {
        steps.innerHTML = '';
        return;
    }
    steps.innerHTML = '<div class="tw-pl-ai-status">' + escapeHtml(text) + '</div>';
}

function twPlAiSetTypingStatus(el, text) {
    if (!el) return;
    const steps = el.querySelector('.tw-pl-ai-steps');
    if (!steps) return;
    steps.innerHTML = '<div class="tw-pl-ai-status">' + escapeHtml(text) +
        '<span class="tw-pl-ai-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>';
}

function twPlAiAppendBotMessage(content, interrupted) {
    const wrap = twPlAiCreateBotWrap();
    if (!wrap) return null;
    const answer = wrap.querySelector('.tw-pl-ai-answer');
    if (answer) answer.innerHTML = renderMarkdown(String(content || ''));
    if (interrupted) {
        wrap.querySelector('.tw-pl-ai-steps').innerHTML =
            '<div class="tw-pl-ai-status">' + escapeHtml(t('tw_pl_ai_interrupted')) + '</div>';
    }
    return wrap;
}

function twPlAiAppendStatusNote(text) {
    const wrap = twPlAiCreateBotWrap();
    if (!wrap) return null;
    twPlAiSetStatus(wrap, text);
    return wrap;
}

function twPlAiAppendError(message) {
    const box = twPlAiEl('plan-ai-messages');
    if (!box) return;
    const wrap = document.createElement('div');
    wrap.className = 'tw-pl-ai-msg tw-pl-ai-msg-bot';
    wrap.innerHTML = `
        <div class="tw-pl-ai-avatar tw-pl-ai-avatar-error" aria-hidden="true"><i class="fas fa-triangle-exclamation"></i></div>
        <div class="tw-pl-ai-bubble tw-pl-ai-bubble-bot tw-pl-ai-bubble-error">
            <div class="tw-pl-ai-answer">${escapeHtml(String(message || t('tw_pl_ai_error')))}</div>
            <div class="tw-pl-ai-actions">
                <button type="button" class="tw-btn tw-btn-sm tw-pl-ai-retry">
                    <i class="fas fa-rotate-right" aria-hidden="true"></i>
                    <span>${escapeHtml(t('tw_pl_ai_retry'))}</span>
                </button>
            </div>
        </div>`;
    const retry = wrap.querySelector('.tw-pl-ai-retry');
    if (retry) {
        retry.addEventListener('click', () => {
            const raw = twPlAiLastRaw;
            if (!raw || twPlAiStreaming) return;
            wrap.remove();
            twPlAiSubmit(raw, { retry: true });
        });
    }
    box.appendChild(wrap);
    twPlAiHideSuggestions();
    twPlAiScrollBottom();
}

function twPlAiFillSuggestion(btn) {
    const input = twPlAiEl('plan-ai-input');
    if (!input || !btn) return;
    const text = String(btn.textContent || '').trim();
    if (!text) return;
    input.value = text;
    try { input.setSelectionRange(text.length, text.length); } catch (_) { /* ignore */ }
    twPlAiAutoResize();
    twPlAiFocusInput();
}

function twPlAiOnSubmit(event) {
    if (event) event.preventDefault();
    if (twPlAiStreaming) {
        twPlAiCancel();
        return;
    }
    twPlAiSendFromInput();
}

function twPlAiSendFromInput() {
    const input = twPlAiEl('plan-ai-input');
    if (!input) return;
    const raw = input.value.trim();
    if (!raw || twPlAiStreaming) return;
    input.value = '';
    twPlAiAutoResize();
    twPlAiSubmit(raw, {});
}

function twPlAiSubmit(raw, opts) {
    const text = String(raw || '').trim();
    if (!text || twPlAiStreaming) return;
    twPlAiLastRaw = text;
    const retry = !!(opts && opts.retry);
    if (!retry) {
        twPlAiAppendUser(text);
        const input = twPlAiEl('plan-ai-input');
        if (input && input.value.trim() === text) {
            input.value = '';
            twPlAiAutoResize();
        }
    }
    twPlAiHideSuggestions();
    twPlAiAccum = '';
    twPlAiMainDone = false;
    twPlAiCancelled = false;
    twPlAiLastSeq = 0;
    twPlAiReconnectCount = 0;
    twPlAiStreaming = true;
    twPlAiRequestId = null;
    twPlAiBotEl = twPlAiCreateBotWrap();
    twPlAiSetTypingStatus(twPlAiBotEl, t('tw_pl_ai_thinking'));
    twPlAiSyncSendButton();

    const body = {
        session_id: twAiCfg().session,
        message: twPlAiBuildPrompt(text),
        display: text,
        stream: true,
        timestamp: new Date().toISOString(),
        lang: currentLang,
    };
    fetch('/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
        .then(r => r.json())
        .then(data => {
            if (!data || data.status !== 'success') {
                throw new Error((data && data.message) || 'request failed');
            }
            if (data.inline_reply) {
                if (twPlAiBotEl) twPlAiBotEl.remove();
                twPlAiBotEl = null;
                twPlAiStreaming = false;
                twPlAiRequestId = null;
                twPlAiSyncSendButton();
                twPlAiAppendBotMessage(data.inline_reply, false);
                twPlAiScrollBottom();
                return;
            }
            if (!data.request_id) throw new Error('missing request_id');
            twPlAiRequestId = data.request_id;
            twPlAiConnectStream(data.request_id, 0);
            twPlAiSyncSendButton();
        })
        .catch(() => {
            if (!twPlAiStreaming && twPlAiMainDone) return;
            twPlAiFail(t('tw_pl_ai_error'));
        });
}

function twPlAiStopSource() {
    if (twPlAiSource) {
        try { twPlAiSource.close(); } catch (_) { /* ignore */ }
        twPlAiSource = null;
    }
}

function twPlAiConnectStream(requestId, afterSeq) {
    twPlAiStopSource();
    let es;
    try {
        es = new EventSource('/stream?request_id=' + encodeURIComponent(requestId) +
            '&after_seq=' + encodeURIComponent(String(afterSeq || 0)));
    } catch (_) {
        twPlAiFail(t('tw_pl_ai_error_stream'));
        return;
    }
    twPlAiSource = es;
    es.onmessage = function (event) {
        let item;
        try { item = JSON.parse(event.data); } catch (_) { return; }
        const seq = Number(item.seq || 0);
        if (seq && seq <= twPlAiLastSeq) return;
        if (seq) twPlAiLastSeq = seq;
        twPlAiReconnectCount = 0;
        twPlAiHandleEvent(item);
    };
    es.onerror = function () {
        if (twPlAiSource !== es) return;
        try { es.close(); } catch (_) { /* ignore */ }
        twPlAiSource = null;
        if (twPlAiMainDone) {
            twPlAiFinishStream();
            return;
        }
        if (twPlAiCancelled) {
            twPlAiFinishStream();
            return;
        }
        if (twPlAiReconnectCount < 3 && twPlAiStreaming && twPlAiRequestId === requestId) {
            twPlAiReconnectCount++;
            const delay = 800 * twPlAiReconnectCount;
            setTimeout(() => {
                if (twPlAiStreaming && twPlAiRequestId === requestId) {
                    twPlAiConnectStream(requestId, twPlAiLastSeq);
                }
            }, delay);
            return;
        }
        twPlAiFail(t('tw_pl_ai_error_stream'));
    };
}

function twPlAiHandleEvent(item) {
    if (!item || !item.type) return;
    const type = item.type;
    if (type === 'delta') {
        twPlAiSetStatus(twPlAiBotEl, '');
        twPlAiAccum += String(item.content || '');
        if (twPlAiBotEl) {
            const answer = twPlAiBotEl.querySelector('.tw-pl-ai-answer');
            if (answer) {
                answer.classList.add('sse-streaming');
                answer.innerHTML = renderMarkdown(twPlAiAccum);
            }
            twPlAiScrollBottom();
        }
        return;
    }
    if (type === 'reasoning') {
        if (twPlAiBotEl && !twPlAiAccum.trim()) {
            twPlAiSetTypingStatus(twPlAiBotEl, t('tw_pl_ai_thinking'));
        }
        return;
    }
    if (type === 'phase') {
        if (item.content) twPlAiSetStatus(twPlAiBotEl, String(item.content));
        return;
    }
    if (type === 'tool_start') {
        twPlAiSetStatus(twPlAiBotEl, t('tw_pl_ai_tooling').replace('{tool}', String(item.tool || '')));
        return;
    }
    if (type === 'tool_end') {
        return;
    }
    if (type === 'message_end') {
        if (twPlAiBotEl && item.has_tool_calls && twPlAiAccum.trim()) {
            twPlAiAccum = '';
            const answer = twPlAiBotEl.querySelector('.tw-pl-ai-answer');
            if (answer) answer.innerHTML = '';
        }
        return;
    }
    if (type === 'text') {
        if (typeof item.content === 'string' && item.content) {
            twPlAiAccum = item.content;
            twPlAiSetStatus(twPlAiBotEl, '');
            if (twPlAiBotEl) {
                const answer = twPlAiBotEl.querySelector('.tw-pl-ai-answer');
                if (answer) answer.innerHTML = renderMarkdown(twPlAiAccum);
                twPlAiScrollBottom();
            }
        }
        return;
    }
    if (type === 'cancelled') {
        twPlAiCancelled = true;
        if (twPlAiBotEl) twPlAiSetStatus(twPlAiBotEl, t('tw_pl_ai_cancelled'));
        return;
    }
    if (type === 'done') {
        twPlAiMainDone = true;
        const finalText = item.content || twPlAiAccum;
        // The web channel surfaces upstream model failures as a "❌ ..." done
        // bubble. Keep the retry affordance instead of leaving raw English.
        if (String(finalText || '').trim().startsWith('❌')) {
            twPlAiStopSource();
            twPlAiFail(t('tw_pl_ai_error'));
            return;
        }
        if (twPlAiBotEl) {
            const answer = twPlAiBotEl.querySelector('.tw-pl-ai-answer');
            if (answer) {
                answer.classList.remove('sse-streaming');
                if (finalText) answer.innerHTML = renderMarkdown(finalText);
            }
            if (twPlAiCancelled) twPlAiSetStatus(twPlAiBotEl, t('tw_pl_ai_cancelled'));
            else twPlAiSetStatus(twPlAiBotEl, '');
        }
        twPlAiStopSource();
        twPlAiFinishStream();
        return;
    }
    if (type === 'stream_end') {
        twPlAiStopSource();
        twPlAiFinishStream();
        return;
    }
    if (type === 'resync_required') {
        twPlAiFail(t('tw_pl_ai_error_stream'));
        return;
    }
    if (type === 'error') {
        if (twPlAiCancelled || twPlAiMainDone) {
            twPlAiStopSource();
            twPlAiFinishStream();
            return;
        }
        twPlAiFail(t('tw_pl_ai_error_stream'));
    }
}

function twPlAiFinishStream() {
    if (twPlAiBotEl) {
        const answer = twPlAiBotEl.querySelector('.tw-pl-ai-answer');
        if (answer) answer.classList.remove('sse-streaming');
        if (!twPlAiCancelled) {
            const steps = twPlAiBotEl.querySelector('.tw-pl-ai-steps');
            if (steps) steps.innerHTML = '';
        }
    }
    twPlAiBotEl = null;
    twPlAiStreaming = false;
    twPlAiRequestId = null;
    twPlAiSyncSendButton();
}

function twPlAiFail(message) {
    twPlAiStopSource();
    if (twPlAiBotEl) {
        const hasText = !!(twPlAiAccum && twPlAiAccum.trim());
        if (!hasText) {
            twPlAiBotEl.remove();
        } else {
            const answer = twPlAiBotEl.querySelector('.tw-pl-ai-answer');
            if (answer) answer.classList.remove('sse-streaming');
            const steps = twPlAiBotEl.querySelector('.tw-pl-ai-steps');
            if (steps) steps.innerHTML = '';
        }
        twPlAiBotEl = null;
    }
    twPlAiStreaming = false;
    twPlAiRequestId = null;
    twPlAiSyncSendButton();
    twPlAiAppendError(message || t('tw_pl_ai_error'));
}

function twPlAiCancel() {
    if (!twPlAiStreaming || !twPlAiRequestId) return;
    const requestId = twPlAiRequestId;
    twPlAiCancelled = true;
    const btn = twPlAiEl('plan-ai-send');
    if (btn) btn.disabled = true;
    if (twPlAiBotEl) twPlAiSetStatus(twPlAiBotEl, t('tw_pl_ai_stopping'));
    fetch('/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            request_id: requestId,
            session_id: twAiCfg().session,
            lang: currentLang,
        }),
    }).catch(() => { /* the stream will settle on its own */ });
}
