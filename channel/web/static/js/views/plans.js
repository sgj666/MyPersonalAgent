/* Teacher workbench weekly plans: the redesign of "教学进度" into a weekly
   and multi-week teaching plan. One class at a time; the legacy topic list
   lives in the second tab and keeps its own progress.js functions.

   These are classic scripts sharing one global scope; see
   channel/web/README.md before changing the load order. */

const TW_PL_WEEK_TYPES = ['normal', 'review', 'exam', 'activity'];
const TW_PL_KINDS = ['new', 'review', 'practice', 'comment', 'quiz', 'review_quiz', 'test', 'activity'];
const TW_PL_STATUSES = ['planned', 'done', 'carried'];
const TW_PL_INTENSITIES = ['light', 'standard', 'intensive'];
const TW_PL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
const TW_PL_TERM_KEY = 'cow_teaching_term_start';
const TW_PL_MODALS = [
    'plan-lesson-dialog', 'plan-move-dialog', 'plan-review-dialog',
    'plan-progress-dialog', 'plan-term-dialog',
];
const TW_PL_KIND_FALLBACK = {
    new: '新授课', review: '复习课', practice: '练习课', comment: '讲评课',
    quiz: '检测', review_quiz: '复习检测', test: '考试', activity: '活动课',
};
const TW_PL_TYPE_FALLBACK = {
    normal: '普通周', review: '复习周', exam: '考试周', activity: '活动周',
};
const TW_PL_STATUS_FALLBACK = {
    planned: '未开始', done: '已完成', carried: '顺延',
};
const TW_PL_INTENSITY_FALLBACK = {
    light: '轻量', standard: '标准', intensive: '强化',
};

let twPlClasses = [];
let twPlSelected = '';
let twPlWeekStart = '';
let twPlMode = 'week';
let twPlTab = 'plan';
let twPlWeek = null;
let twPlPlans = [];
let twPlProgressItems = [];
let twPlLoadToken = 0;
let twPlWired = false;
let twPlBusy = false;

function twPlLabel(key, fallback) {
    const value = t(key);
    return value === key ? fallback : value;
}

function twPlTypeLabel(id) {
    return twPlLabel('tw_pl_type_' + id, TW_PL_TYPE_FALLBACK[id] || id);
}

function twPlKindLabel(id) {
    return twPlLabel('tw_pl_kind_' + id, TW_PL_KIND_FALLBACK[id] || id);
}

function twPlStatusLabel(id) {
    return twPlLabel('tw_pl_status_' + id, TW_PL_STATUS_FALLBACK[id] || id);
}

function twPlIntensityLabel(id) {
    return twPlLabel('tw_pl_intensity_' + id, TW_PL_INTENSITY_FALLBACK[id] || id);
}

function twPlWeekdayLabel(day) {
    const key = 'tw_pl_week_' + day;
    const fallback = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][day] || '';
    return twPlLabel(key, fallback);
}

function twPlDateParts(iso) {
    const parts = String(iso || '').split('-').map(Number);
    return { y: parts[0] || 0, m: parts[1] || 0, d: parts[2] || 0 };
}

function twPlDayNumber(iso) {
    const p = twPlDateParts(iso);
    return Math.round(Date.UTC(p.y, (p.m || 1) - 1, p.d || 1) / 86400000);
}

function twPlFormatShort(iso) {
    const p = twPlDateParts(iso);
    if (currentLang === 'en') {
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
            'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return (months[p.m - 1] || '') + ' ' + p.d;
    }
    return p.m + '月' + p.d + '日';
}

function twPlFormatRange(weekStart) {
    const end = twAcadAddDays(weekStart, 6);
    const a = twPlDateParts(weekStart);
    const b = twPlDateParts(end);
    if (a.y !== b.y) {
        return a.y + '年' + twPlFormatShort(weekStart) + ' – ' + b.y + '年' + twPlFormatShort(end);
    }
    return twPlFormatShort(weekStart) + ' – ' + twPlFormatShort(end);
}

function twPlDefaultTermStart() {
    const today = twAcadToday();
    const p = twPlDateParts(today);
    const year = p.m >= 8 ? p.y : p.y;
    const start = p.m >= 8 ? `${year}-09-01` : `${year}-02-01`;
    return twPlMondayOf(start);
}

function twPlTermStart() {
    let stored = '';
    try { stored = localStorage.getItem(TW_PL_TERM_KEY) || ''; } catch (_) { stored = ''; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(stored)) return twPlMondayOf(stored);
    return twPlDefaultTermStart();
}

function twPlMondayOf(iso) {
    return twAcadAddDays(iso, -(twAcadWeekday(iso) - 1));
}

function twPlWeekNumber(weekStart) {
    const diff = twPlDayNumber(weekStart) - twPlDayNumber(twPlTermStart());
    return Math.floor(diff / 7) + 1;
}

function twPlWeekRangeLabel(weekStart) {
    const number = twPlWeekNumber(weekStart);
    if (number < 1) return '';
    return t('tw_pl_week_n').replace('{n}', String(number));
}

function twPlCurrentClass() {
    return twPlClasses.find(c => c.id === twPlSelected) || null;
}

function twPlClassName() {
    const cls = twPlCurrentClass();
    return cls ? (cls.name || '') : '';
}

function twPlCurrentPlan() {
    return twPlWeek && twPlWeek.plan ? twPlWeek.plan : null;
}

function twPlCurrentType() {
    const plan = twPlCurrentPlan();
    return plan && TW_PL_WEEK_TYPES.includes(plan.week_type) ? plan.week_type : 'normal';
}

function twPlFindLesson(id) {
    const plan = twPlCurrentPlan();
    return plan && Array.isArray(plan.lessons)
        ? plan.lessons.find(item => item.id === id) || null
        : null;
}

function twPlSortedLessons(plan) {
    const list = plan && Array.isArray(plan.lessons) ? plan.lessons.slice() : [];
    return list.sort((a, b) =>
        (Number(a.day) || 1) - (Number(b.day) || 1)
        || ((a.period == null ? 99 : Number(a.period)) - (b.period == null ? 99 : Number(b.period)))
        || (Number(a.order) || 0) - (Number(b.order) || 0)
        || String(a.topic || '').localeCompare(String(b.topic || ''), 'zh'));
}

function twPlLessonTime(lesson) {
    const parts = [];
    if (lesson.period !== null && lesson.period !== undefined && lesson.period !== '') {
        parts.push(t('tw_pl_period_n').replace('{n}', String(lesson.period)));
    }
    if (lesson.time_label) parts.push(lesson.time_label);
    if (!parts.length) {
        parts.push(t('tw_pl_period_n').replace('{n}', String(Number(lesson.order) || 1)));
    }
    return parts.join(' · ');
}

// ---------- view entry / tabs ----------

function loadPlansView() {
    if (!twPlWired) {
        twPlWired = true;
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if (document.querySelector('#view-progress .tw-modal:not(.hidden)')) {
                twPlCloseDialogs();
                twPrCloseDialogs();
            }
        });
        const day = document.getElementById('plan-lesson-day');
        const period = document.getElementById('plan-lesson-period');
        if (day) day.addEventListener('change', twPlLessonSlotChanged);
        if (period) period.addEventListener('input', twPlLessonSlotChanged);
    }
    if (typeof twPlAiOnViewLoad === 'function') twPlAiOnViewLoad();
    if (!twPlWeekStart) twPlWeekStart = twPlMondayOf(twAcadToday());
    if (twPlTab === 'progress') {
        twPlShowTab('progress');
        return Promise.resolve();
    }
    if (twPlMode === 'overview') return twPlLoadOverview();
    return twPlLoadClasses();
}

function twPlShowTab(tab) {
    twPlTab = tab === 'progress' ? 'progress' : 'plan';
    const planPane = document.getElementById('pl-pane-plan');
    const progressPane = document.getElementById('pl-pane-progress');
    const planBtn = document.getElementById('pl-tab-plan');
    const progressBtn = document.getElementById('pl-tab-progress');
    if (planPane) planPane.classList.toggle('hidden', twPlTab !== 'plan');
    if (progressPane) progressPane.classList.toggle('hidden', twPlTab !== 'progress');
    if (planBtn) {
        planBtn.classList.toggle('tw-btn-primary', twPlTab === 'plan');
        planBtn.setAttribute('aria-selected', twPlTab === 'plan' ? 'true' : 'false');
    }
    if (progressBtn) {
        progressBtn.classList.toggle('tw-btn-primary', twPlTab === 'progress');
        progressBtn.setAttribute('aria-selected', twPlTab === 'progress' ? 'true' : 'false');
    }
    if (twPlTab === 'progress') {
        return twPrLoadClasses();
    }
    return twPlLoadClasses();
}

function twPlCloseDialogs() {
    TW_PL_MODALS.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });
}

// ---------- classes & loading ----------

function twPlSelect(id) {
    if (twPlSelected === id) return;
    twPlSelected = id;
    twPlRenderClasses();
    twPlLoadCurrent();
}

function twPlSyncControls() {
    const enabled = !!twPlSelected;
    ['plan-add-lesson', 'plan-from-tt', 'plan-copy-prev', 'plan-review-btn',
        'plan-from-progress', 'plan-carry-next', 'plan-save-head'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = !enabled;
    });
}

function twPlLoadClasses() {
    const token = ++twPlLoadToken;
    twAcadStatus('plan-status', '');
    return twAcadJSON('/api/teaching/classes')
        .then(data => {
            if (token !== twPlLoadToken) return;
            twPlClasses = Array.isArray(data.classes) ? data.classes : [];
            if (!twPlClasses.some(c => c.id === twPlSelected)) {
                twPlSelected = twPlClasses.length ? twPlClasses[0].id : '';
            }
            twPlRenderClasses();
            twPlSyncControls();
            if (!twPlSelected) {
                twPlWeek = null;
                twPlRenderWeekHeader();
                twPlRenderNoClass();
                return;
            }
            return twPlLoadCurrent();
        })
        .catch(err => {
            if (token !== twPlLoadToken) return;
            twAcadFail('plan-status', err);
            twPlRenderNoClass(err);
        });
}

function twPlRenderClasses() {
    const list = document.getElementById('plan-classes');
    if (!list) return;
    if (!twPlClasses.length) {
        list.innerHTML = `<div class="tw-empty"><i class="fas fa-users" aria-hidden="true"></i>`
            + `<p>${escapeHtml(t('tw_pr_no_classes'))}</p>`
            + `<button type="button" class="tw-btn" onclick="navigateTo('classes')">${escapeHtml(t('tw_cls_new'))}</button></div>`;
        return;
    }
    list.innerHTML = twPlClasses.map(cls => {
        const meta = [cls.grade, cls.subject, cls.room].filter(Boolean).join(' · ');
        return `<div class="tw-acad-item${cls.id === twPlSelected ? ' is-active' : ''}">
            <button type="button" class="tw-acad-item-main" onclick="twPlSelect('${twAcadAttr(cls.id)}')">
                <b>${escapeHtml(cls.name || '')}</b>${meta ? `<small>${escapeHtml(meta)}</small>` : ''}
            </button>
        </div>`;
    }).join('');
}

function twPlRenderNoClass(err) {
    const body = document.getElementById('plan-week-body');
    const overview = document.getElementById('plan-overview-body');
    twPlWeek = null;
    twPlPlans = [];
    if (body) {
        body.innerHTML = err
            ? `<div class="tw-empty"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i>`
                + `<p>${escapeHtml(t('tw_load_failed'))}</p>`
                + `<button type="button" class="tw-btn" onclick="twPlLoadClasses()">${escapeHtml(t('tw_retry'))}</button></div>`
            : `<div class="tw-empty"><i class="fas fa-calendar-week" aria-hidden="true"></i>`
                + `<p>${escapeHtml(twPlClasses.length ? t('tw_pl_pick') : t('tw_pr_no_classes'))}</p></div>`;
    }
    if (overview) {
        overview.innerHTML = `<p class="tw-hint">${escapeHtml(t('tw_pl_pick'))}</p>`;
    }
}

function twPlLoadCurrent() {
    if (!twPlSelected) {
        twPlRenderNoClass();
        return Promise.resolve();
    }
    return twPlMode === 'overview' ? twPlLoadOverview() : twPlLoadWeek();
}

function twPlLoadWeek() {
    const token = ++twPlLoadToken;
    const cls = twPlCurrentClass();
    if (!cls) return Promise.resolve();
    const body = document.getElementById('plan-week-body');
    if (body) body.innerHTML = `<div class="tw-loading">${escapeHtml(t('tw_loading'))}</div>`;
    twAcadStatus('plan-status', '');
    const url = '/api/teaching/plans/week?class_id=' + encodeURIComponent(cls.id)
        + '&week_start=' + encodeURIComponent(twPlWeekStart);
    return twAcadJSON(url)
        .then(data => {
            if (token !== twPlLoadToken) return;
            twPlWeek = {
                plan: data.plan || null,
                week_start: data.week_start || twPlWeekStart,
                week_end: data.week_end || twAcadAddDays(twPlWeekStart, 6),
                slots: Array.isArray(data.slots) ? data.slots : [],
                progress: Array.isArray(data.progress) ? data.progress : [],
            };
            twPlWeekStart = twPlWeek.week_start;
            twPlRenderWeekHeader();
            twPlRenderWeekBody();
        })
        .catch(err => {
            if (token !== twPlLoadToken) return;
            twAcadFail('plan-status', err);
            if (body) {
                body.innerHTML = `<div class="tw-empty"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i>`
                    + `<p>${escapeHtml(t('tw_load_failed'))}</p>`
                    + `<button type="button" class="tw-btn" onclick="twPlLoadWeek()">${escapeHtml(t('tw_retry'))}</button></div>`;
            }
        });
}

function twPlLoadOverview() {
    const token = ++twPlLoadToken;
    const cls = twPlCurrentClass();
    const body = document.getElementById('plan-overview-body') || document.getElementById('plan-week-body');
    if (!cls) {
        twPlRenderNoClass();
        return Promise.resolve();
    }
    if (body) body.innerHTML = `<div class="tw-loading">${escapeHtml(t('tw_loading'))}</div>`;
    twAcadStatus('plan-status', '');
    const from = twAcadAddDays(twPlWeekStart, -7);
    const url = '/api/teaching/plans?class_id=' + encodeURIComponent(cls.id)
        + '&from=' + encodeURIComponent(from) + '&weeks=9';
    return twAcadJSON(url)
        .then(data => {
            if (token !== twPlLoadToken) return;
            twPlPlans = Array.isArray(data.plans) ? data.plans : [];
            twPlRenderOverview();
        })
        .catch(err => {
            if (token !== twPlLoadToken) return;
            twAcadFail('plan-status', err);
            if (body) {
                body.innerHTML = `<div class="tw-empty"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i>`
                    + `<p>${escapeHtml(t('tw_load_failed'))}</p>`
                    + `<button type="button" class="tw-btn" onclick="twPlLoadOverview()">${escapeHtml(t('tw_retry'))}</button></div>`;
            }
        });
}

// ---------- week header ----------

function twPlRenderWeekHeader() {
    twPlRenderWeekNav();
    const chips = document.getElementById('plan-week-types');
    if (chips) {
        const active = twPlCurrentType();
        chips.innerHTML = TW_PL_WEEK_TYPES.map(id =>
            `<button type="button" class="tw-pl-type is-${id}${id === active ? ' is-active' : ''}"
                    aria-pressed="${id === active ? 'true' : 'false'}"
                    onclick="twPlSetWeekType('${id}')">${escapeHtml(twPlTypeLabel(id))}</button>`
        ).join('');
    }
    const plan = twPlCurrentPlan();
    const theme = document.getElementById('plan-theme');
    const goals = document.getElementById('plan-goals');
    const notes = document.getElementById('plan-notes');
    if (theme) theme.value = plan ? (plan.theme || '') : '';
    if (goals) goals.value = plan ? (plan.goals || '') : '';
    if (notes) notes.value = plan ? (plan.notes || '') : '';
    const printHead = document.getElementById('plan-print-head');
    if (printHead) {
        const cls = twPlCurrentClass();
        const meta = [twPlFormatRange(twPlWeekStart), twPlWeekRangeLabel(twPlWeekStart),
            twPlTypeLabel(twPlCurrentType())].filter(Boolean).join(' · ');
        printHead.innerHTML = `<h2>${escapeHtml(cls ? cls.name : '')} · ${escapeHtml(t('tw_pl_title'))}</h2>`
            + `<p>${escapeHtml(meta)}</p>`
            + (plan && plan.theme ? `<p><b>${escapeHtml(t('tw_pl_theme'))}：</b>${escapeHtml(plan.theme)}</p>` : '')
            + (plan && plan.goals ? `<p><b>${escapeHtml(t('tw_pl_goals'))}：</b>${escapeHtml(plan.goals)}</p>` : '')
            + (plan && plan.notes ? `<p><b>${escapeHtml(t('tw_pl_notes'))}：</b>${escapeHtml(plan.notes)}</p>` : '');
    }
}

function twPlRenderWeekNav() {
    const range = document.getElementById('plan-week-range');
    const number = document.getElementById('plan-week-no');
    if (range) range.textContent = twPlFormatRange(twPlWeekStart);
    if (number) {
        const label = twPlWeekRangeLabel(twPlWeekStart);
        number.textContent = label || t('tw_pl_set_term');
    }
}

function twPlStepWeek(delta) {
    twPlWeekStart = twAcadAddDays(twPlWeekStart, delta * 7);
    twPlRenderWeekNav();
    twPlLoadCurrent();
}

function twPlThisWeek() {
    twPlWeekStart = twPlMondayOf(twAcadToday());
    twPlRenderWeekNav();
    twPlLoadCurrent();
}

function twPlSetMode(mode) {
    twPlMode = mode === 'overview' ? 'overview' : 'week';
    const weekBtn = document.getElementById('plan-view-week');
    const ovBtn = document.getElementById('plan-view-overview');
    if (weekBtn) {
        weekBtn.classList.toggle('is-active', twPlMode === 'week');
        weekBtn.setAttribute('aria-pressed', twPlMode === 'week' ? 'true' : 'false');
    }
    if (ovBtn) {
        ovBtn.classList.toggle('is-active', twPlMode === 'overview');
        ovBtn.setAttribute('aria-pressed', twPlMode === 'overview' ? 'true' : 'false');
    }
    ['plan-week-head', 'plan-week-toolbar', 'plan-week-body'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('hidden', twPlMode === 'overview');
    });
    const overview = document.getElementById('plan-overview');
    if (overview) overview.classList.toggle('hidden', twPlMode !== 'overview');
    twPlLoadCurrent();
}

function twPlSetWeekType(type) {
    if (!twPlSelected || !TW_PL_WEEK_TYPES.includes(type)) return;
    return twPlSaveHeader(type);
}

function twPlSaveHeader(overrideType) {
    if (!twPlSelected) return Promise.resolve();
    const type = overrideType || twPlCurrentType();
    const theme = (document.getElementById('plan-theme') || {}).value || '';
    const goals = (document.getElementById('plan-goals') || {}).value || '';
    const notes = (document.getElementById('plan-notes') || {}).value || '';
    twAcadStatus('plan-status', t('tw_saving'));
    return twAcadJSON('/api/teaching/plans', 'POST', {
        class_id: twPlSelected,
        week_start: twPlWeekStart,
        week_type: type,
        theme: theme,
        goals: goals,
        notes: notes,
    }).then(data => {
        if (!twPlWeek) twPlWeek = { plan: null, slots: [], progress: [] };
        twPlWeek.plan = data.plan;
        twPlRenderWeekHeader();
        twAcadStatus('plan-status', t('tw_pl_saved'));
    }).catch(err => twAcadFail('plan-status', err));
}

// ---------- week body ----------

function twPlSummaryRow(labelKey, fallback, value) {
    if (!value) return '';
    return `<div class="tw-pl-sum"><span class="tw-pl-sum-k">${escapeHtml(twPlLabel(labelKey, fallback))}</span>`
        + `<span class="tw-pl-sum-v">${escapeHtml(value)}</span></div>`;
}

function twPlRenderWeekBody() {
    const body = document.getElementById('plan-week-body');
    if (!body) return;
    if (!twPlSelected) {
        twPlRenderNoClass();
        return;
    }
    twPlRenderWeekHeader();
    const plan = twPlCurrentPlan();
    const lessons = twPlSortedLessons(plan);
    const days = [1, 2, 3, 4, 5];
    lessons.forEach(item => {
        if (Number(item.day) >= 6 && !days.includes(Number(item.day))) days.push(Number(item.day));
    });
    days.sort((a, b) => a - b);

    if (!lessons.length) {
        body.innerHTML = `<div class="tw-empty tw-pl-empty"><i class="fas fa-calendar-plus" aria-hidden="true"></i>`
            + `<p>${escapeHtml(t('tw_pl_empty_week'))}</p>`
            + `<div class="tw-pl-empty-actions">`
            + `<button type="button" class="tw-btn tw-btn-sm tw-btn-primary" onclick="twPlOpenLessonDialog()">`
            + `<i class="fas fa-plus" aria-hidden="true"></i><span>${escapeHtml(t('tw_pl_add_lesson'))}</span></button>`
            + `<button type="button" class="tw-btn tw-btn-sm" onclick="twPlFromTimetable()">`
            + `<i class="fas fa-table-cells" aria-hidden="true"></i><span>${escapeHtml(t('tw_pl_from_tt'))}</span></button>`
            + `<button type="button" class="tw-btn tw-btn-sm" onclick="twPlOpenReviewDialog()">`
            + `<i class="fas fa-arrows-rotate" aria-hidden="true"></i><span>${escapeHtml(t('tw_pl_review'))}</span></button>`
            + `</div></div>`;
        return;
    }

    body.innerHTML = days.map(day => {
        const date = twAcadAddDays(twPlWeekStart, day - 1);
        const dayLessons = lessons.filter(item => Number(item.day) === Number(day));
        const cards = dayLessons.length
            ? dayLessons.map(twPlRenderLessonCard).join('')
            : `<div class="tw-pl-dayempty">${escapeHtml(t('tw_pl_day_empty'))}</div>`;
        return `<section class="tw-pl-day" aria-label="${twAcadAttr(twPlWeekdayLabel(day))}">
            <header class="tw-pl-dayhead">
                <div class="tw-pl-dayname">
                    <b>${escapeHtml(twPlWeekdayLabel(day))}</b>
                    <span>${escapeHtml(twPlFormatShort(date))}</span>
                </div>
                <span class="tw-pl-daycount">${escapeHtml(t('tw_pl_lessons_n').replace('{n}', String(dayLessons.length)))}</span>
                <button type="button" class="tw-icon-btn tw-pl-dayadd" onclick="twPlOpenLessonDialog(null, {day: ${day}})"
                        title="${twAcadAttr(t('tw_pl_add_lesson'))}" aria-label="${twAcadAttr(t('tw_pl_add_lesson'))}">
                    <i class="fas fa-plus" aria-hidden="true"></i>
                </button>
            </header>
            <div class="tw-pl-cards">${cards}</div>
        </section>`;
    }).join('');
}

function twPlRenderLessonCard(lesson) {
    const done = lesson.status === 'done';
    const carried = lesson.status === 'carried';
    const topic = lesson.topic
        ? `<b class="tw-pl-topic">${escapeHtml(lesson.topic)}</b>`
        : `<b class="tw-pl-topic is-empty">${escapeHtml(t('tw_pl_topic_empty'))}</b>`;
    const statusChip = done
        ? `<span class="tw-chip tw-chip-done">${escapeHtml(twPlStatusLabel('done'))}</span>`
        : (carried ? `<span class="tw-chip tw-pl-chip-carried">${escapeHtml(twPlStatusLabel('carried'))}</span>` : '');
    const summaries = [
        twPlSummaryRow('tw_pl_objectives', '教学目标', lesson.objectives),
        twPlSummaryRow('tw_pl_key_points', '重难点', lesson.key_points),
        twPlSummaryRow('tw_pl_activities', '课堂活动', lesson.activities),
        twPlSummaryRow('tw_pl_homework', '作业', lesson.homework),
        twPlSummaryRow('tw_pl_resources', '资源', lesson.resources),
    ].join('');
    const toggleLabel = done ? t('tw_pl_mark_undone') : t('tw_pl_mark_done');
    return `<article class="tw-pl-card${done ? ' is-done' : ''}${carried ? ' is-carried' : ''}" data-lesson-id="${twAcadAttr(lesson.id)}">
        <button type="button" class="tw-pl-check${done ? ' is-on' : ''}" onclick="twPlToggleStatus('${twAcadAttr(lesson.id)}', '${done ? 'planned' : 'done'}')"
                aria-pressed="${done ? 'true' : 'false'}" aria-label="${twAcadAttr(toggleLabel)}" title="${twAcadAttr(toggleLabel)}">
            <i class="fas ${done ? 'fa-check' : 'fa-circle'}" aria-hidden="true"></i>
        </button>
        <div class="tw-pl-card-main">
            <div class="tw-pl-card-meta">
                <span class="tw-pl-time"><i class="fas fa-clock" aria-hidden="true"></i>${escapeHtml(twPlLessonTime(lesson))}</span>
                <span class="tw-pl-kind is-${twAcadAttr(lesson.kind || 'new')}">${escapeHtml(twPlKindLabel(lesson.kind || 'new'))}</span>
                ${statusChip}
            </div>
            ${topic}
            ${summaries ? `<div class="tw-pl-sums">${summaries}</div>` : ''}
        </div>
        <div class="tw-pl-card-actions">
            <button type="button" class="tw-icon-btn" onclick="twPlOpenLessonDialog('${twAcadAttr(lesson.id)}')"
                    title="${twAcadAttr(t('tw_c_edit'))}" aria-label="${twAcadAttr(t('tw_c_edit'))}">
                <i class="fas fa-pen" aria-hidden="true"></i>
            </button>
            <button type="button" class="tw-icon-btn" onclick="twPlDuplicateLesson('${twAcadAttr(lesson.id)}')"
                    title="${twAcadAttr(t('tw_pl_duplicate'))}" aria-label="${twAcadAttr(t('tw_pl_duplicate'))}">
                <i class="fas fa-copy" aria-hidden="true"></i>
            </button>
            <button type="button" class="tw-icon-btn" onclick="twPlOpenMoveDialog('${twAcadAttr(lesson.id)}')"
                    title="${twAcadAttr(t('tw_pl_move'))}" aria-label="${twAcadAttr(t('tw_pl_move'))}">
                <i class="fas fa-arrows-up-down-left-right" aria-hidden="true"></i>
            </button>
            <button type="button" class="tw-icon-btn${carried ? ' is-active' : ''}" onclick="twPlToggleStatus('${twAcadAttr(lesson.id)}', '${carried ? 'planned' : 'carried'}')"
                    title="${twAcadAttr(t('tw_pl_mark_carried'))}" aria-label="${twAcadAttr(t('tw_pl_mark_carried'))}">
                <i class="fas fa-arrow-right-long" aria-hidden="true"></i>
            </button>
            <button type="button" class="tw-icon-btn is-danger" onclick="twPlDeleteLesson('${twAcadAttr(lesson.id)}')"
                    title="${twAcadAttr(t('tw_delete'))}" aria-label="${twAcadAttr(t('tw_delete'))}">
                <i class="fas fa-trash" aria-hidden="true"></i>
            </button>
        </div>
    </article>`;
}

// ---------- lesson dialog & writes ----------

function twPlDayOptions(selected) {
    return TW_PL_WEEKDAYS.map(day =>
        `<option value="${day}"${Number(selected) === day ? ' selected' : ''}>${escapeHtml(twPlWeekdayLabel(day))}</option>`
    ).join('');
}

function twPlKindOptions(selected) {
    return TW_PL_KINDS.map(kind =>
        `<option value="${kind}"${kind === selected ? ' selected' : ''}>${escapeHtml(twPlKindLabel(kind))}</option>`
    ).join('');
}

function twPlStatusOptions(selected) {
    return TW_PL_STATUSES.map(status =>
        `<option value="${status}"${status === selected ? ' selected' : ''}>${escapeHtml(twPlStatusLabel(status))}</option>`
    ).join('');
}

function twPlDefaultDay() {
    const today = twAcadToday();
    if (today >= twPlWeekStart && today <= twAcadAddDays(twPlWeekStart, 6)) {
        return twAcadWeekday(today);
    }
    return 1;
}

function twPlOpenLessonDialog(id, prefill) {
    if (!twPlSelected) return;
    const lesson = id ? twPlFindLesson(id) : null;
    if (id && !lesson) return;
    const data = lesson || prefill || {};
    document.getElementById('plan-lesson-id').value = lesson ? lesson.id : '';
    document.getElementById('plan-lesson-title').textContent = t(lesson ? 'tw_pl_lesson_edit' : 'tw_pl_lesson_add');
    document.getElementById('plan-lesson-day').innerHTML = twPlDayOptions(
        data.day != null ? Number(data.day) : twPlDefaultDay());
    document.getElementById('plan-lesson-period').value = data.period != null ? String(data.period) : '';
    document.getElementById('plan-lesson-time').value = data.time_label || '';
    document.getElementById('plan-lesson-kind').innerHTML = twPlKindOptions(data.kind || 'new');
    document.getElementById('plan-lesson-status').innerHTML = twPlStatusOptions(
        lesson ? (lesson.status || 'planned') : 'planned');
    document.getElementById('plan-lesson-topic').value = data.topic || '';
    document.getElementById('plan-lesson-objectives').value = data.objectives || '';
    document.getElementById('plan-lesson-key').value = data.key_points || '';
    document.getElementById('plan-lesson-activities').value = data.activities || '';
    document.getElementById('plan-lesson-homework').value = data.homework || '';
    document.getElementById('plan-lesson-resources').value = data.resources || '';
    twAcadStatus('plan-lesson-dialog-status', '');
    document.getElementById('plan-lesson-dialog').classList.remove('hidden');
    document.getElementById('plan-lesson-topic').focus();
}

function twPlLessonSlotChanged() {
    const day = Number((document.getElementById('plan-lesson-day') || {}).value || 0);
    const rawPeriod = (document.getElementById('plan-lesson-period') || {}).value || '';
    const period = rawPeriod === '' ? null : Number(rawPeriod);
    if (!twPlWeek || !Array.isArray(twPlWeek.slots)) return;
    const slot = twPlWeek.slots.find(item =>
        Number(item.day) === day && (period == null || Number(item.period) === period));
    if (slot && slot.time_label) {
        const time = document.getElementById('plan-lesson-time');
        if (time && !time.value.trim()) time.value = slot.time_label;
    }
}

function twPlLessonFormFields() {
    const day = Number(document.getElementById('plan-lesson-day').value);
    const rawPeriod = document.getElementById('plan-lesson-period').value.trim();
    const period = rawPeriod === '' ? null : Number(rawPeriod);
    return {
        day: day,
        period: period,
        time_label: document.getElementById('plan-lesson-time').value.trim(),
        kind: document.getElementById('plan-lesson-kind').value,
        status: document.getElementById('plan-lesson-status').value,
        topic: document.getElementById('plan-lesson-topic').value.trim(),
        objectives: document.getElementById('plan-lesson-objectives').value.trim(),
        key_points: document.getElementById('plan-lesson-key').value.trim(),
        activities: document.getElementById('plan-lesson-activities').value.trim(),
        homework: document.getElementById('plan-lesson-homework').value.trim(),
        resources: document.getElementById('plan-lesson-resources').value.trim(),
    };
}

async function twPlSubmitLesson(event) {
    if (event) event.preventDefault();
    if (!twPlSelected) return;
    const id = document.getElementById('plan-lesson-id').value;
    const fields = twPlLessonFormFields();
    if (!fields.topic) {
        twAcadStatus('plan-lesson-dialog-status', t('tw_pl_missing_topic'), true);
        document.getElementById('plan-lesson-topic').focus();
        return;
    }
    if (!(fields.day >= 1 && fields.day <= 7)) {
        twAcadStatus('plan-lesson-dialog-status', t('tw_pl_bad_day'), true);
        return;
    }
    if (fields.period !== null && (!Number.isInteger(fields.period) || fields.period < 1)) {
        twAcadStatus('plan-lesson-dialog-status', t('tw_pl_bad_period'), true);
        return;
    }
    if (twPlBusy) return;
    twPlBusy = true;
    twAcadStatus('plan-lesson-dialog-status', t('tw_saving'));
    try {
        if (id) {
            await twAcadJSON('/api/teaching/plans/lessons', 'PATCH', { id: id, ...fields });
        } else {
            await twAcadJSON('/api/teaching/plans/lessons', 'POST', {
                class_id: twPlSelected, week_start: twPlWeekStart, ...fields,
            });
        }
        twPlCloseDialogs();
        await twPlLoadCurrent();
        twAcadStatus('plan-status', t('tw_pl_saved'));
    } catch (err) {
        twAcadFail('plan-lesson-dialog-status', err);
    } finally {
        twPlBusy = false;
    }
}

function twPlDuplicateLesson(id) {
    const lesson = twPlFindLesson(id);
    if (!lesson || !twPlSelected) return;
    const copy = {
        class_id: twPlSelected,
        week_start: twPlWeekStart,
        day: lesson.day,
        period: lesson.period,
        time_label: lesson.time_label,
        kind: lesson.kind,
        topic: lesson.topic || t('tw_pl_topic_empty'),
        objectives: lesson.objectives,
        key_points: lesson.key_points,
        activities: lesson.activities,
        homework: lesson.homework,
        resources: lesson.resources,
        status: 'planned',
    };
    twAcadStatus('plan-status', t('tw_saving'));
    twAcadJSON('/api/teaching/plans/lessons', 'POST', copy)
        .then(() => twPlLoadCurrent())
        .then(() => twAcadStatus('plan-status', t('tw_pl_saved')))
        .catch(err => twAcadFail('plan-status', err));
}

function twPlDeleteLesson(id) {
    const lesson = twPlFindLesson(id);
    if (!lesson) return;
    showConfirmDialog({
        title: t('tw_pl_delete_title'),
        message: t('tw_pl_delete_msg').replace('{topic}', lesson.topic || t('tw_pl_topic_empty')),
        okText: t('tw_delete'),
        cancelText: t('tw_cancel'),
        tone: 'danger',
        onConfirm: async () => {
            try {
                await twAcadJSON('/api/teaching/plans/lessons', 'DELETE', { id: id });
                await twPlLoadCurrent();
            } catch (err) {
                twAcadFail('plan-status', err);
            }
        },
    });
}

async function twPlToggleStatus(id, status) {
    if (!twPlFindLesson(id) || !TW_PL_STATUSES.includes(status)) return;
    try {
        await twAcadJSON('/api/teaching/plans/lessons', 'PATCH', { id: id, status: status });
        await twPlLoadCurrent();
    } catch (err) {
        twAcadFail('plan-status', err);
    }
}

function twPlOpenMoveDialog(id) {
    const lesson = twPlFindLesson(id);
    if (!lesson) return;
    document.getElementById('plan-move-id').value = id;
    document.getElementById('plan-move-day').innerHTML = twPlDayOptions(lesson.day);
    document.getElementById('plan-move-period').value = lesson.period != null ? String(lesson.period) : '';
    document.getElementById('plan-move-time').value = lesson.time_label || '';
    document.getElementById('plan-move-where').textContent = (lesson.topic || t('tw_pl_topic_empty'))
        + ' · ' + twPlLessonTime(lesson);
    twAcadStatus('plan-move-status', '');
    document.getElementById('plan-move-dialog').classList.remove('hidden');
    document.getElementById('plan-move-day').focus();
}

async function twPlSubmitMove(event) {
    if (event) event.preventDefault();
    const id = document.getElementById('plan-move-id').value;
    if (!id) return;
    const day = Number(document.getElementById('plan-move-day').value);
    const rawPeriod = document.getElementById('plan-move-period').value.trim();
    const period = rawPeriod === '' ? null : Number(rawPeriod);
    if (period !== null && (!Number.isInteger(period) || period < 1)) {
        twAcadStatus('plan-move-status', t('tw_pl_bad_period'), true);
        return;
    }
    try {
        await twAcadJSON('/api/teaching/plans/lessons/move', 'POST', {
            id: id,
            day: day,
            period: period,
            time_label: document.getElementById('plan-move-time').value.trim(),
        });
        twPlCloseDialogs();
        await twPlLoadCurrent();
        twAcadStatus('plan-status', t('tw_pl_saved'));
    } catch (err) {
        twAcadFail('plan-move-status', err);
    }
}

// ---------- toolbar actions ----------

async function twPlFromTimetable() {
    if (!twPlSelected) return;
    twAcadStatus('plan-status', t('tw_pl_generating'));
    try {
        const data = await twAcadJSON('/api/teaching/plans/from-timetable', 'POST', {
            class_id: twPlSelected,
            week_start: twPlWeekStart,
        });
        await twPlLoadCurrent();
        const added = Number(data.added) || 0;
        const skipped = Number(data.skipped) || 0;
        const msg = added
            ? t('tw_pl_from_tt_result').replace('{n}', String(added))
            : (skipped ? t('tw_pl_from_tt_skipped').replace('{n}', String(skipped))
                : t('tw_pl_from_tt_none'));
        twAcadStatus('plan-status', msg);
    } catch (err) {
        twAcadFail('plan-status', err);
    }
}

function twPlCopyPrev() {
    if (!twPlSelected) return;
    const from = twAcadAddDays(twPlWeekStart, -7);
    const plan = twPlCurrentPlan();
    const hasLessons = !!(plan && Array.isArray(plan.lessons) && plan.lessons.length);
    if (hasLessons) {
        showConfirmDialog({
            title: t('tw_pl_copy_prev'),
            message: t('tw_pl_copy_overwrite_msg').replace('{n}', String(plan.lessons.length)),
            okText: t('tw_pl_copy_overwrite'),
            cancelText: t('tw_cancel'),
            tone: 'danger',
            onConfirm: () => twPlDoCopyPrev(from, true),
        });
        return;
    }
    return twPlDoCopyPrev(from, false);
}

async function twPlDoCopyPrev(from, overwrite) {
    twAcadStatus('plan-status', t('tw_saving'));
    try {
        const data = await twAcadJSON('/api/teaching/plans/copy-week', 'POST', {
            class_id: twPlSelected, from_week: from, to_week: twPlWeekStart,
            overwrite: !!overwrite,
        });
        await twPlLoadCurrent();
        if (data.skipped) {
            twAcadStatus('plan-status', t('tw_pl_copy_skipped'));
        } else {
            twAcadStatus('plan-status', t('tw_pl_copy_result')
                .replace('{n}', String(Number(data.copied) || 0)));
        }
    } catch (err) {
        const message = (err && err.message) || '';
        twAcadStatus('plan-status', /not found/i.test(message)
            ? t('tw_pl_no_prev') : message || t('tw_save_failed'), true);
    }
}

async function twPlCarryNext() {
    if (!twPlSelected) return;
    const next = twAcadAddDays(twPlWeekStart, 7);
    twAcadStatus('plan-status', t('tw_saving'));
    try {
        const data = await twAcadJSON('/api/teaching/plans/carry-over', 'POST', {
            class_id: twPlSelected, from_week: twPlWeekStart, to_week: next,
        });
        await twPlLoadCurrent();
        const carried = Number(data.carried) || 0;
        twAcadStatus('plan-status', carried
            ? t('tw_pl_carry_result').replace('{n}', String(carried))
            : t('tw_pl_carry_none'));
    } catch (err) {
        const message = (err && err.message) || '';
        twAcadStatus('plan-status', /not found/i.test(message)
            ? t('tw_pl_no_plan_week') : message || t('tw_save_failed'), true);
    }
}

// ---------- review week dialog ----------

function twPlOpenReviewDialog() {
    if (!twPlSelected) return;
    const progress = (twPlWeek && twPlWeek.progress) || [];
    const list = document.getElementById('plan-review-topics');
    const chosen = progress.filter(item => {
        const taught = Number(item.taught_periods) || 0;
        const planned = Number(item.planned_periods) || 0;
        return taught > 0 && (planned === 0 || taught < planned);
    });
    if (progress.length) {
        const rows = progress.slice().sort((a, b) => {
            const aChosen = chosen.some(item => item.id === a.id) ? 0 : 1;
            const bChosen = chosen.some(item => item.id === b.id) ? 0 : 1;
            if (aChosen !== bChosen) return aChosen - bChosen;
            return (Number(a.order) || 0) - (Number(b.order) || 0);
        });
        list.innerHTML = rows.map(item => {
            const taught = Number(item.taught_periods) || 0;
            const planned = Number(item.planned_periods) || 0;
            const checked = chosen.some(entry => entry.id === item.id);
            const stateText = planned > 0 && taught >= planned
                ? twPlLabel('tw_pr_complete', '已完成')
                : (taught > 0 ? twPlLabel('tw_pr_in_progress', '进行中')
                    : twPlLabel('tw_pr_not_started', '未开始'));
            return `<label class="tw-pl-pick">
                <input type="checkbox" name="plan-review-topic" value="${twAcadAttr(item.topic)}"${checked ? ' checked' : ''}>
                <span class="tw-pl-pick-main">
                    <b>${escapeHtml(item.topic || '')}</b>
                    <small>${escapeHtml(stateText)} · ${taught}/${planned || '—'}</small>
                </span>
            </label>`;
        }).join('');
    } else {
        list.innerHTML = `<p class="tw-hint">${escapeHtml(t('tw_pl_review_no_progress'))}</p>`;
    }
    document.getElementById('plan-review-extra').value = '';
    const countSelect = document.getElementById('plan-review-count');
    const slotCount = (twPlWeek && Array.isArray(twPlWeek.slots)) ? twPlWeek.slots.length : 0;
    let defaultCount = slotCount || 4;
    defaultCount = Math.max(3, Math.min(6, defaultCount));
    countSelect.innerHTML = [3, 4, 5, 6].map(n =>
        `<option value="${n}"${n === defaultCount ? ' selected' : ''}>${n}</option>`).join('');
    document.getElementById('plan-review-duration').value = '40';
    document.getElementById('plan-review-intensity').innerHTML = TW_PL_INTENSITIES.map(id =>
        `<option value="${id}"${id === 'standard' ? ' selected' : ''}>${escapeHtml(twPlIntensityLabel(id))}</option>`).join('');
    document.getElementById('plan-review-kind').innerHTML = twPlKindOptions('review');
    const plan = twPlCurrentPlan();
    const existing = plan && Array.isArray(plan.lessons) ? plan.lessons.length : 0;
    const note = document.getElementById('plan-review-note');
    if (note) {
        note.textContent = existing
            ? t('tw_pl_review_replace_note').replace('{n}', String(existing))
            : '';
    }
    twAcadStatus('plan-review-status', '');
    document.getElementById('plan-review-dialog').classList.remove('hidden');
}

async function twPlSubmitReview(event) {
    if (event) event.preventDefault();
    if (!twPlSelected) return;
    const topics = [];
    document.querySelectorAll('input[name="plan-review-topic"]:checked').forEach(input => {
        const value = String(input.value || '').trim();
        if (value && !topics.includes(value)) topics.push(value);
    });
    String(document.getElementById('plan-review-extra').value || '')
        .split(/\r?\n/).forEach(line => {
            const value = line.trim();
            if (value && !topics.includes(value)) topics.push(value);
        });
    if (!topics.length) {
        twAcadStatus('plan-review-status', t('tw_pl_review_need_scope'), true);
        return;
    }
    const count = Number(document.getElementById('plan-review-count').value);
    const duration = Number(document.getElementById('plan-review-duration').value);
    if (!Number.isInteger(duration) || duration < 10 || duration > 180) {
        twAcadStatus('plan-review-status', t('tw_pl_bad_duration'), true);
        return;
    }
    twAcadStatus('plan-review-status', t('tw_pl_generating'));
    try {
        const data = await twAcadJSON('/api/teaching/plans/review-week', 'POST', {
            class_id: twPlSelected,
            week_start: twPlWeekStart,
            topics: topics,
            count: count,
            duration: duration,
            intensity: document.getElementById('plan-review-intensity').value,
            kind: document.getElementById('plan-review-kind').value,
        });
        twPlCloseDialogs();
        await twPlLoadCurrent();
        twAcadStatus('plan-status', t('tw_pl_review_result')
            .replace('{n}', String((data.lessons || []).length)));
    } catch (err) {
        twAcadFail('plan-review-status', err);
    }
}

// ---------- pick from progress ----------

function twPlOpenProgressDialog() {
    if (!twPlSelected) return;
    const list = document.getElementById('plan-progress-list');
    if (list) list.innerHTML = `<div class="tw-loading">${escapeHtml(t('tw_loading'))}</div>`;
    document.getElementById('plan-progress-dialog').classList.remove('hidden');
    twAcadJSON('/api/teaching/progress?class_id=' + encodeURIComponent(twPlSelected))
        .then(data => {
            twPlProgressItems = Array.isArray(data.items) ? data.items : [];
            twPlRenderProgressPicker();
        })
        .catch(err => {
            if (list) {
                list.innerHTML = `<div class="tw-empty"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i>`
                    + `<p>${escapeHtml((err && err.message) || t('tw_load_failed'))}</p></div>`;
            }
        });
}

function twPlRenderProgressPicker() {
    const list = document.getElementById('plan-progress-list');
    if (!list) return;
    if (!twPlProgressItems.length) {
        list.innerHTML = `<div class="tw-empty"><i class="fas fa-list-check" aria-hidden="true"></i>`
            + `<p>${escapeHtml(t('tw_pr_no_topics'))}</p>`
            + `<button type="button" class="tw-btn tw-btn-sm" onclick="twPlCloseDialogs(); twPlShowTab('progress')">`
            + `${escapeHtml(t('tw_pl_open_progress_tab'))}</button></div>`;
        return;
    }
    const rows = twPlProgressItems.slice().sort((a, b) => {
        const done = item => (Number(item.planned_periods) || 0) > 0
            && (Number(item.taught_periods) || 0) >= (Number(item.planned_periods) || 0);
        if (done(a) !== done(b)) return done(a) ? 1 : -1;
        return (Number(a.order) || 0) - (Number(b.order) || 0);
    });
    list.innerHTML = rows.map(item => {
        const taught = Number(item.taught_periods) || 0;
        const planned = Number(item.planned_periods) || 0;
        const done = planned > 0 && taught >= planned;
        const stateText = done ? twPlLabel('tw_pr_complete', '已完成')
            : (taught > 0 ? twPlLabel('tw_pr_in_progress', '进行中')
                : twPlLabel('tw_pr_not_started', '未开始'));
        return `<div class="tw-pl-pick">
            <span class="tw-pl-pick-main">
                <b>${escapeHtml(item.topic || '')}</b>
                <small>${escapeHtml(stateText)} · ${taught}/${planned || '—'}</small>
            </span>
            <button type="button" class="tw-btn tw-btn-sm tw-btn-primary"
                    onclick="twPlPickProgressTopic('${twAcadAttr(item.id)}')">
                <i class="fas fa-plus" aria-hidden="true"></i>
                <span>${escapeHtml(t('tw_pl_use_topic'))}</span>
            </button>
        </div>`;
    }).join('');
}

function twPlPickProgressTopic(id) {
    const item = twPlProgressItems.find(entry => entry.id === id);
    if (!item) return;
    twPlCloseDialogs();
    twPlOpenLessonDialog(null, { topic: item.topic || '', kind: 'new' });
}

// ---------- multi-week overview ----------

function twPlRenderOverview() {
    const body = document.getElementById('plan-overview-body');
    if (!body) return;
    const cls = twPlCurrentClass();
    if (!cls) {
        twPlRenderNoClass();
        return;
    }
    const byWeek = new Map(twPlPlans.map(plan => [plan.week_start, plan]));
    const start = twAcadAddDays(twPlWeekStart, -7);
    const rows = [];
    for (let index = 0; index < 9; index += 1) {
        const weekStart = twAcadAddDays(start, index * 7);
        const plan = byWeek.get(weekStart) || null;
        const lessons = plan ? (plan.lessons || []) : [];
        const done = lessons.filter(item => item.status === 'done').length;
        const carried = lessons.filter(item => item.status === 'carried').length;
        const percent = lessons.length ? Math.round(done / lessons.length * 100) : 0;
        const isCurrent = weekStart === twPlWeekStart;
        const type = plan ? plan.week_type : 'normal';
        const typeChip = plan
            ? `<span class="tw-pl-type is-${twAcadAttr(type)} is-chip">${escapeHtml(twPlTypeLabel(type))}</span>`
            : `<span class="tw-chip tw-pl-chip-empty">${escapeHtml(t('tw_pl_unplanned'))}</span>`;
        rows.push(`<article class="tw-pl-ov-row${isCurrent ? ' is-current' : ''}${plan ? '' : ' is-empty'}${type === 'review' && plan ? ' is-review' : ''}">
            <div class="tw-pl-ov-week">
                <b>${escapeHtml(twPlFormatRange(weekStart))}</b>
                <small>${escapeHtml(twPlWeekRangeLabel(weekStart) || '—')}</small>
            </div>
            <div class="tw-pl-ov-main">
                <div class="tw-pl-ov-title">
                    ${typeChip}
                    <b>${escapeHtml(plan && plan.theme ? plan.theme : t('tw_pl_no_theme'))}</b>
                    ${isCurrent ? `<span class="tw-pl-ov-now">${escapeHtml(t('tw_pl_current_week'))}</span>` : ''}
                </div>
                <div class="tw-pl-ov-meta">
                    <span>${escapeHtml(t('tw_pl_lessons_n').replace('{n}', String(lessons.length)))}</span>
                    <span>${escapeHtml(t('tw_pl_done_n').replace('{n}', String(done)))}</span>
                    ${carried ? `<span class="tw-pl-ov-carried">${escapeHtml(twPlStatusLabel('carried'))} ${carried}</span>` : ''}
                </div>
                <span class="tw-pr-bar" role="img" aria-label="${percent}%"><span style="width:${percent}%"></span></span>
            </div>
            <div class="tw-pl-ov-actions">
                <button type="button" class="tw-btn tw-btn-sm${plan ? '' : ' tw-btn-primary'}"
                        onclick="twPlOpenWeekFromOverview('${twAcadAttr(weekStart)}')">
                    <i class="fas ${plan ? 'fa-pen' : 'fa-plus'}" aria-hidden="true"></i>
                    <span>${escapeHtml(plan ? t('tw_c_edit') : t('tw_pl_new_week'))}</span>
                </button>
            </div>
        </article>`);
    }
    body.innerHTML = `<div class="tw-pl-ov-list">${rows.join('')}</div>`;
}

function twPlOpenWeekFromOverview(weekStart) {
    twPlWeekStart = weekStart;
    twPlMode = 'week';
    const weekBtn = document.getElementById('plan-view-week');
    const ovBtn = document.getElementById('plan-view-overview');
    if (weekBtn) {
        weekBtn.classList.add('is-active');
        weekBtn.setAttribute('aria-pressed', 'true');
    }
    if (ovBtn) {
        ovBtn.classList.remove('is-active');
        ovBtn.setAttribute('aria-pressed', 'false');
    }
    ['plan-week-head', 'plan-week-toolbar', 'plan-week-body'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('hidden');
    });
    const overview = document.getElementById('plan-overview');
    if (overview) overview.classList.add('hidden');
    twPlLoadWeek().then(() => {
        const theme = document.getElementById('plan-theme');
        if (theme) theme.focus();
    });
}

function twPlNewNextWeek() {
    twPlOpenWeekFromOverview(twAcadAddDays(twPlWeekStart, 7));
}

// ---------- print / markdown / term ----------

function twPlPrint() {
    twPlRenderWeekHeader();
    window.print();
}

function twPlMarkdown() {
    const cls = twPlCurrentClass();
    const plan = twPlCurrentPlan();
    const lines = [];
    lines.push('# ' + (cls ? cls.name : '') + ' · ' + t('tw_pl_title'));
    lines.push('');
    const meta = [twPlFormatRange(twPlWeekStart), twPlWeekRangeLabel(twPlWeekStart),
        twPlTypeLabel(twPlCurrentType())].filter(Boolean).join(' · ');
    lines.push('**' + meta + '**');
    if (plan && plan.theme) lines.push('**' + t('tw_pl_theme') + '：** ' + plan.theme);
    if (plan && plan.goals) lines.push('**' + t('tw_pl_goals') + '：** ' + plan.goals);
    if (plan && plan.notes) lines.push('**' + t('tw_pl_notes') + '：** ' + plan.notes);
    lines.push('');
    const lessons = twPlSortedLessons(plan);
    if (!lessons.length) {
        lines.push(t('tw_pl_empty_week'));
    }
    const days = [1, 2, 3, 4, 5, 6, 7];
    days.forEach(day => {
        const dayLessons = lessons.filter(item => Number(item.day) === day);
        if (!dayLessons.length) return;
        const date = twAcadAddDays(twPlWeekStart, day - 1);
        lines.push('## ' + twPlWeekdayLabel(day) + '（' + twPlFormatShort(date) + '）');
        lines.push('');
        dayLessons.forEach(lesson => {
            const status = lesson.status === 'done' ? ' ✅' : (lesson.status === 'carried' ? ' ⏭' : '');
            lines.push('### ' + twPlLessonTime(lesson) + ' ｜ ' + twPlKindLabel(lesson.kind || 'new')
                + ' ｜ ' + (lesson.topic || t('tw_pl_topic_empty')) + status);
            if (lesson.objectives) lines.push('- ' + t('tw_pl_objectives') + '：' + lesson.objectives);
            if (lesson.key_points) lines.push('- ' + t('tw_pl_key_points') + '：' + lesson.key_points);
            if (lesson.activities) lines.push('- ' + t('tw_pl_activities') + '：' + lesson.activities);
            if (lesson.homework) lines.push('- ' + t('tw_pl_homework') + '：' + lesson.homework);
            if (lesson.resources) lines.push('- ' + t('tw_pl_resources') + '：' + lesson.resources);
            lines.push('');
        });
    });
    return lines.join('\n').trim() + '\n';
}

async function twPlCopyMarkdown() {
    if (!twPlSelected) return;
    const ok = await twAcadCopy(twPlMarkdown());
    twAcadStatus('plan-status', ok ? t('tw_pl_md_copied') : t('tw_pl_md_copy_failed'), !ok);
}

function twPlOpenTermDialog() {
    const input = document.getElementById('plan-term-date');
    if (input) input.value = twPlTermStart();
    document.getElementById('plan-term-dialog').classList.remove('hidden');
    if (input) input.focus();
}

function twPlSubmitTerm(event) {
    if (event) event.preventDefault();
    const value = (document.getElementById('plan-term-date') || {}).value || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    try { localStorage.setItem(TW_PL_TERM_KEY, twPlMondayOf(value)); } catch (_) { /* private mode */ }
    twPlCloseDialogs();
    twPlRenderWeekHeader();
    if (twPlMode === 'overview') twPlLoadOverview();
    twAcadStatus('plan-status', t('tw_pl_saved'));
}
