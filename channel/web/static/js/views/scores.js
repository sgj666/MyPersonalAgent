/* Teacher workbench scores: exam setup/editing, a keyboard-driven score grid
   with sorting, subject/class/exam filters, live ranks and absences, and the
   AI analysis report tab. Mirrors desktop/src/renderer/src/pages/ScoresPage.tsx.

   Scores are keyed by exam and the whole block is PUT back: the store replaces
   one exam's block, so the payload carries every recorded student (including
   the other classes of a shared exam), leaving unrecorded students out.

   These are classic scripts sharing one global scope; see
   channel/web/README.md before changing the load order. */

let twScClasses = [];
let twScExams = [];
let twScSelected = '';
let twScClassId = '';
let twScStudents = [];
let twScScores = {};
let twScLoading = true;
let twScLoadError = '';
let twScScoresLoading = false;
let twScScoresError = '';
let twScStudentsLoading = false;
let twScView = 'entry';
let twScSubjectKeys = null;
let twScSortKey = 'seq';
let twScSortAsc = true;
let twScReport = null;
let twScReportKey = '';
let twScReportGenerating = false;
let twScReportError = '';
let twScSaving = false;
let twScLoadToken = 0;
let twScScoreToken = 0;
let twScStudentToken = 0;
let twScWired = false;
let twScDialogItems = [];

// ---------------------------------------------------------------------
// Small helpers / formatting
// ---------------------------------------------------------------------

function twScErrorText(err) {
    return err && err.message ? err.message : String(err || '');
}

function twScSetStatus(text, isError) {
    twAcadStatus('scores-status', text || '', !!isError);
}

function twScExam() {
    return twScExams.find(e => e.id === twScSelected) || null;
}

function twScClassOf(id) {
    return twScClasses.find(c => c.id === id) || null;
}

function twScClassNameOf(id) {
    const cls = twScClassOf(id);
    return cls ? (cls.name || '') : '';
}

function twScItemColumns(exam) {
    return exam && Array.isArray(exam.items) ? exam.items : [];
}

function twScDefaultSubject(exam) {
    if (!exam) return null;
    const items = twScItemColumns(exam);
    const match = items.find(item => item.label === exam.subject || item.key === exam.subject);
    return match ? [match.key] : null;
}

function twScShownItems(exam) {
    const items = twScItemColumns(exam);
    if (twScSubjectKeys === null) return items;
    return items.filter(item => twScSubjectKeys.indexOf(item.key) !== -1);
}

function twScShowTotal() {
    return twScSubjectKeys === null;
}

function twScDisplayColumns(exam) {
    const shown = twScShownItems(exam).map(item => item.key);
    return twScShowTotal() ? shown.concat(['total']) : shown;
}

function twScNum(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function twScNumberText(value, digits) {
    if (value === null || value === undefined) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return Number(n.toFixed(digits === undefined ? 1 : digits)).toString();
}

function twScWholeText(value) {
    if (value === null || value === undefined) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return Number(n.toFixed(2)).toString();
}

function twScPercentExact(value) {
    if (value === null || value === undefined) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return Number(n.toFixed(2)) + '%';
}

/** A score cell, or null for an empty / non-numeric / 缺考 cell. */
function twScParseScoreCell(cell) {
    const clean = String(cell == null ? '' : cell).trim();
    if (!clean || /^(缺考|缺|-|—|×|x)$/i.test(clean)) return null;
    const value = Number(clean);
    return Number.isFinite(value) ? value : null;
}

/** A pasted block as raw cells; the caller maps them onto visible columns. */
function twScParseScoreBlock(text) {
    return String(text || '')
        .split(/\r?\n/)
        .filter(line => line.trim() !== '')
        .map(line => (line.indexOf('\t') !== -1 ? line.split('\t') : line.split(/[,，]/))
            .map(cell => cell.trim()));
}

// ---------------------------------------------------------------------
// View wiring / loading
// ---------------------------------------------------------------------

function loadScoresView() {
    if (typeof twAiSelectPage === 'function') {
        twAiSelectPage('scores');
        twPlAiInit();
        twPlAiSyncSendButton();
    }
    if (!twScWired) {
        twScWired = true;
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') twScCloseDialogs();
        });
        const main = document.getElementById('scores-main');
        if (main) {
            main.addEventListener('input', e => {
                const input = e.target.closest('.tw-sc-score-input');
                if (input) twScOnCellInput(input);
            });
            main.addEventListener('change', e => {
                if (e.target.closest('.tw-sc-score-input')) twScSyncDerived(true);
            });
            main.addEventListener('keydown', twScGridKeydown);
            main.addEventListener('paste', twScGridPaste);
        }
    }
    return twScLoad();
}

function twScLoad() {
    const token = ++twScLoadToken;
    twScLoading = true;
    twScLoadError = '';
    twScRender();
    return Promise.all([
        twAcadJSON('/api/teaching/classes'),
        twAcadJSON('/api/teaching/exams'),
    ]).then(([classesData, examsData]) => {
        if (token !== twScLoadToken) return;
        twScClasses = Array.isArray(classesData.classes) ? classesData.classes : [];
        twScExams = Array.isArray(examsData.exams) ? examsData.exams : [];
        const previousId = twScSelected;
        if (!twScExams.some(exam => exam.id === twScSelected)) {
            twScSelected = twScExams.length ? twScExams[0].id : '';
        }
        twScLoading = false;
        const exam = twScExam();
        if (!exam) {
            twScSelected = '';
            twScClassId = '';
            twScStudents = [];
            twScScores = {};
            twScSubjectKeys = null;
            twScReport = null;
            twScReportKey = '';
            twScReportError = '';
            twScScoresLoading = false;
            twScStudentsLoading = false;
            twScRender();
            return;
        }
        if (twScSelected !== previousId) {
            twScReport = null;
            twScReportKey = '';
            twScReportError = '';
            twScView = 'entry';
        }
        if (!exam.class_ids.includes(twScClassId)) {
            twScClassId = exam.class_ids[0] || '';
        }
        twScSubjectKeys = twScDefaultSubject(exam);
        twScRender();
        return Promise.all([twScLoadScores(), twScLoadStudents()]);
    }).catch(err => {
        if (token !== twScLoadToken) return;
        twScLoading = false;
        twScLoadError = twScErrorText(err) || t('tw_load_failed');
        twScRender();
    });
}

function twScPickExam(id) {
    const exam = twScExams.find(item => item.id === id);
    if (!exam || id === twScSelected) return;
    twScSelected = id;
    twScReport = null;
    twScReportKey = '';
    twScReportError = '';
    twScClassId = exam.class_ids[0] || '';
    twScView = 'entry';
    twScSubjectKeys = twScDefaultSubject(exam);
    twScStudents = [];
    twScScores = {};
    twScScoresError = '';
    twScScoresLoading = true;
    twScStudentsLoading = true;
    twScRender();
    twScLoadScores();
    twScLoadStudents();
}

function twScSelectClass(id) {
    if (id === twScClassId) return;
    twScClassId = id;
    twScRender();
    twScLoadStudents();
}

function twScLoadScores() {
    const exam = twScExam();
    if (!exam) {
        twScScores = {};
        twScScoresLoading = false;
        twScRender();
        return Promise.resolve();
    }
    const token = ++twScScoreToken;
    twScScoresLoading = true;
    twScScoresError = '';
    twScRender();
    return twAcadJSON('/api/teaching/scores/' + encodeURIComponent(exam.id))
        .then(data => {
            if (token !== twScScoreToken) return;
            twScScores = data.scores && typeof data.scores === 'object' ? data.scores : {};
            twScScoresLoading = false;
            twScRender();
        })
        .catch(err => {
            if (token !== twScScoreToken) return;
            twScScoresLoading = false;
            twScScoresError = twScErrorText(err) || t('tw_load_failed');
            twScRender();
        });
}

function twScLoadStudents() {
    const classId = twScClassId;
    if (!classId) {
        twScStudents = [];
        twScStudentsLoading = false;
        twScRender();
        return Promise.resolve();
    }
    const token = ++twScStudentToken;
    twScStudentsLoading = true;
    return twAcadJSON('/api/teaching/students?class_id=' + encodeURIComponent(classId))
        .then(data => {
            if (token !== twScStudentToken) return;
            twScStudents = Array.isArray(data.students) ? data.students : [];
            twScStudentsLoading = false;
            twScRender();
        })
        .catch(err => {
            if (token !== twScStudentToken) return;
            twScStudentsLoading = false;
            twScStudents = [];
            twScSetStatus(t('tw_load_failed_msg').replace('{msg}', twScErrorText(err)), true);
            twScRender();
        });
}

// ---------------------------------------------------------------------
// Derived score state
// ---------------------------------------------------------------------

function twScIsAbsent(entry) {
    if (!entry) return false;
    const items = entry.items || {};
    return entry.total === null
        && !Object.keys(items).some(key => items[key] !== null && items[key] !== undefined);
}

function twScItemsTotal(items, itemColumns) {
    const values = itemColumns
        .map(item => (items || {})[item.key])
        .filter(value => value !== null && value !== undefined);
    if (!values.length) return null;
    return Number(values.reduce((sum, value) => sum + Number(value), 0).toFixed(2));
}

function twScCellValue(entry, column) {
    if (!entry) return '';
    if (column === 'total') return entry.total === null ? '' : String(entry.total);
    const value = (entry.items || {})[column];
    return value === null || value === undefined ? '' : String(value);
}

function twScRankByStudent() {
    const exam = twScExam();
    if (!exam) return {};
    const shown = twScShownItems(exam);
    const showTotal = twScShowTotal();
    const valueOf = student => {
        const entry = twScScores[student.id];
        if (!entry) return null;
        if (showTotal) return entry.total === null || entry.total === undefined ? null : Number(entry.total);
        const values = shown
            .map(item => (entry.items || {})[item.key])
            .filter(value => value !== null && value !== undefined);
        if (!values.length) return null;
        return Number(values.reduce((sum, value) => sum + Number(value), 0).toFixed(2));
    };
    const ranked = twScStudents
        .map(student => ({ id: student.id, value: valueOf(student) }))
        .filter(row => row.value !== null)
        .sort((a, b) => b.value - a.value);
    const ranks = {};
    ranked.forEach((row, index) => {
        const prev = ranked[index - 1];
        ranks[row.id] = prev && prev.value === row.value ? ranks[prev.id] : index + 1;
    });
    return ranks;
}

function twScSortedRows(rankMap) {
    if (twScSortKey === 'seq') return twScStudents.slice();
    const ranks = rankMap || twScRankByStudent();
    const valueOf = student => {
        if (twScSortKey === 'name') return student.name || '';
        if (twScSortKey === 'rank') {
            return ranks[student.id] === undefined ? null : ranks[student.id];
        }
        if (twScSortKey === 'total') {
            const entry = twScScores[student.id];
            return entry && entry.total !== null && entry.total !== undefined ? entry.total : null;
        }
        const entry = twScScores[student.id];
        const value = entry && entry.items ? entry.items[twScSortKey] : null;
        return value === null || value === undefined ? null : value;
    };
    const direction = twScSortAsc ? 1 : -1;
    return twScStudents.slice().sort((a, b) => {
        const left = valueOf(a);
        const right = valueOf(b);
        if (left === null && right === null) return 0;
        if (left === null) return 1;
        if (right === null) return -1;
        if (typeof left === 'number' && typeof right === 'number') {
            return (left - right) * direction;
        }
        return String(left).localeCompare(String(right), 'zh-Hans-CN', { numeric: true }) * direction;
    });
}

function twScToggleSort(key) {
    if (key === twScSortKey) {
        twScSortAsc = !twScSortAsc;
    } else {
        twScSortKey = key;
        const allItemKeys = twScItemColumns(twScExam()).map(item => item.key);
        // rank first, name A→Z, numeric columns high→low.
        twScSortAsc = key === 'rank' || (!allItemKeys.includes(key) && key !== 'total');
    }
    twScRender();
}

function twScWriteCell(studentId, column, raw, prevScores) {
    const exam = twScExam();
    if (!exam) return prevScores || {};
    const next = Object.assign({}, prevScores || twScScores);
    const source = next[studentId];
    const entry = source
        ? { total: source.total, items: Object.assign({}, source.items || {}) }
        : { total: null, items: {} };
    const itemColumns = twScItemColumns(exam);
    const full = column === 'total'
        ? exam.full_score
        : (itemColumns.find(item => item.key === column) || {}).full || 0;
    const parsed = String(raw == null ? '' : raw).trim() === '' ? null : twScParseScoreCell(raw);
    const value = parsed === null ? null : Math.max(0, Math.min(Number(full), parsed));
    if (column === 'total') {
        // An itemised paper's total is the sum of its parts (the store recomputes
        // it on save), so a pasted total must not create a second version of it.
        if (itemColumns.length) return next;
        entry.total = value;
    } else {
        entry.items[column] = value;
        entry.total = twScItemsTotal(entry.items, itemColumns);
    }
    next[studentId] = entry;
    return next;
}

function twScOnCellInput(input) {
    const studentId = input.dataset.sid;
    const column = input.dataset.key;
    if (!studentId || !column) return;
    twScScores = twScWriteCell(studentId, column, input.value);
    twScSyncDerived(false);
}

function twScToggleAbsent(studentId) {
    const next = Object.assign({}, twScScores);
    if (Object.prototype.hasOwnProperty.call(next, studentId)) {
        delete next[studentId];
    } else {
        next[studentId] = { total: null, items: {} };
    }
    twScScores = next;
    twScRender();
}

function twScAbsentCount() {
    return twScStudents.filter(student => twScIsAbsent(twScScores[student.id])).length;
}

function twScMetaText(exam, absentCount) {
    return [
        exam.subject || '',
        t('tw_sc_full').replace('{n}', String(exam.full_score == null ? '' : exam.full_score)),
        t('tw_sc_absent_count').replace('{n}', String(absentCount)),
    ].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------

function twScSortHeader(key, label) {
    const active = twScSortKey === key;
    const mark = active ? (twScSortAsc ? '↑' : '↓') : '↕';
    return `<button type="button" class="tw-sc-sort" aria-pressed="${active ? 'true' : 'false'}"`
        + ` title="${twAcadAttr(t('tw_sc_sort_hint'))}" onclick="twScToggleSort('${twAcadAttr(key)}')">`
        + `${escapeHtml(label)}<span class="tw-sc-sort-mark${active ? ' is-active' : ''}">${mark}</span></button>`;
}

function twScPageErrorHtml(message, retry) {
    return `<div class="tw-empty"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i>`
        + `<p>${escapeHtml(t('tw_load_failed'))}</p>`
        + (message ? `<p class="tw-hint">${escapeHtml(message)}</p>` : '')
        + `<button type="button" class="tw-btn" onclick="${retry}">${escapeHtml(t('tw_retry'))}</button></div>`;
}

function twScRender() {
    const main = document.getElementById('scores-main');
    if (!main) return;
    const newBtn = document.getElementById('scores-new');
    if (newBtn) newBtn.disabled = !twScClasses.length;

    if (twScLoading) {
        main.innerHTML = `<p class="tw-loading">${escapeHtml(t('tw_loading'))}</p>`;
        return;
    }
    if (twScLoadError) {
        main.innerHTML = twScPageErrorHtml(twScLoadError, 'twScLoad()');
        return;
    }
    const exam = twScExam();
    if (!exam) {
        main.innerHTML = `<section class="tw-card tw-sc-main">`
            + `<div class="tw-empty"><i class="fas fa-graduation-cap" aria-hidden="true"></i>`
            + `<p>${escapeHtml(t('tw_sc_pick_exam'))}</p></div></section>`;
        return;
    }

    const items = twScItemColumns(exam);
    const shown = twScShownItems(exam);
    const showTotal = twScShowTotal();
    const classIds = Array.isArray(exam.class_ids) ? exam.class_ids : [];
    const absentCount = twScAbsentCount();
    const classChips = classIds.length > 1
        ? `<div class="tw-sc-filter-chips" role="group" aria-label="${twAcadAttr(t('tw_sc_classes'))}">`
            + classIds.map(id => {
                const on = id === twScClassId;
                return `<button type="button" class="tw-sc-chip${on ? ' is-on' : ''}"`
                    + ` aria-pressed="${on ? 'true' : 'false'}" onclick="twScSelectClass('${twAcadAttr(id)}')">`
                    + `${escapeHtml(twScClassNameOf(id) || id)}</button>`;
            }).join('')
            + `</div>`
        : '';
    const subjectChips = twScView === 'entry' && items.length > 1
        ? `<div class="tw-sc-filter-chips" role="group" aria-label="${twAcadAttr(t('tw_sc_subject_filter'))}">`
            + `<button type="button" class="tw-sc-chip${twScSubjectKeys === null ? ' is-on' : ''}"`
            + ` aria-pressed="${twScSubjectKeys === null ? 'true' : 'false'}" onclick="twScSetSubjectFilter('')">`
            + `${escapeHtml(t('tw_sc_all_subjects'))}</button>`
            + items.map(item => {
                const on = twScSubjectKeys !== null && twScSubjectKeys.indexOf(item.key) !== -1;
                return `<button type="button" class="tw-sc-chip${on ? ' is-on' : ''}"`
                    + ` aria-pressed="${on ? 'true' : 'false'}" onclick="twScToggleSubject('${twAcadAttr(item.key)}')">`
                    + `${escapeHtml(item.label || item.key)}</button>`;
            }).join('')
            + `</div>`
        : '';
    const examOptions = twScExams.map(row => {
        const label = [row.name, row.subject, row.date].filter(Boolean).join(' · ');
        return `<option value="${twAcadAttr(row.id)}"${row.id === twScSelected ? ' selected' : ''}>`
            + `${escapeHtml(label)}</option>`;
    }).join('');

    let body = '';
    if (twScView === 'entry') {
        if (twScScoresLoading || twScStudentsLoading) {
            body = `<p class="tw-loading">${escapeHtml(t('tw_loading'))}</p>`;
        } else if (twScScoresError) {
            body = twScPageErrorHtml(twScScoresError, 'twScLoadScores()');
        } else if (!twScStudents.length) {
            body = `<div class="tw-empty"><i class="fas fa-graduation-cap" aria-hidden="true"></i>`
                + `<p>${escapeHtml(t('tw_sc_no_students'))}</p></div>`;
        } else {
            body = twScEntryHtml(exam, shown, showTotal, items);
        }
    } else {
        body = twScAnalysisHtml();
    }

    main.innerHTML = `<section class="tw-card tw-sc-main" aria-labelledby="scores-exam-h">
        <div class="tw-card-head tw-sc-card-head">
            <div>
                <h2 id="scores-exam-h">${escapeHtml(exam.name || '')}</h2>
                <p id="scores-exam-meta" class="tw-hint">${escapeHtml(twScMetaText(exam, absentCount))}</p>
            </div>
            <div class="tw-sc-head-tools">
                <span class="tw-sc-exam-tools">
                    <button type="button" class="tw-icon-btn" title="${twAcadAttr(t('tw_sc_exam_edit'))}"
                            aria-label="${twAcadAttr(t('tw_sc_exam_edit'))}"
                            onclick="twScOpenExamDialog('${twAcadAttr(exam.id)}')">
                        <i class="fas fa-pen" aria-hidden="true"></i>
                    </button>
                    <button type="button" class="tw-icon-btn is-danger" title="${twAcadAttr(t('tw_delete'))}"
                            aria-label="${twAcadAttr(t('tw_delete'))}" onclick="twScDeleteExam()">
                        <i class="fas fa-trash" aria-hidden="true"></i>
                    </button>
                </span>
                <div class="tw-segs tw-sc-segs" role="tablist" aria-label="${twAcadAttr(t('tw_sc_title'))}">
                    <button type="button" role="tab" class="tw-seg" aria-selected="${twScView === 'entry' ? 'true' : 'false'}"
                            onclick="twScSetView('entry')">${escapeHtml(t('tw_sc_entry'))}</button>
                    <button type="button" role="tab" class="tw-seg" aria-selected="${twScView === 'analysis' ? 'true' : 'false'}"
                            onclick="twScSetView('analysis')">${escapeHtml(t('tw_sc_analysis'))}</button>
                </div>
            </div>
        </div>

        <div class="tw-sc-filter-bar">
            <label class="tw-sc-filter-field">
                <span class="tw-sc-filter-label">${escapeHtml(t('tw_sc_exam_list'))}</span>
                <select class="tw-sc-filter-select" onchange="twScPickExam(this.value)"
                        aria-label="${twAcadAttr(t('tw_sc_exam_list'))}">${examOptions}</select>
            </label>
            ${classChips}
            ${subjectChips}
        </div>

        ${body}
    </section>`;
}

function twScEntryHtml(exam, shown, showTotal, itemColumns) {
    const rankMap = twScRankByStudent();
    const rows = twScSortedRows(rankMap);
    const shownKeys = shown.map(item => item.key);
    const columnKeys = showTotal ? shownKeys.concat(['total']) : shownKeys;
    const totalIndex = columnKeys.length - 1;
    const headItems = shown.map(item => `<th class="tw-sc-col-score">`
        + twScSortHeader(item.key, item.label || item.key)
        + `<small>/${escapeHtml(String(item.full == null ? '' : item.full))}</small></th>`).join('');
    const totalHead = showTotal
        ? `<th class="tw-sc-col-total">${twScSortHeader('total', t('tw_sc_total'))}`
            + `<small>/${escapeHtml(String(exam.full_score == null ? '' : exam.full_score))}</small></th>`
        : '';
    const body = rows.map((student, row) => {
        const entry = twScScores[student.id];
        const absent = twScIsAbsent(entry);
        const rank = absent ? '—' : (rankMap[student.id] === undefined ? '—' : String(rankMap[student.id]));
        const cells = shown.map((item, column) => {
            const cellValue = twScCellValue(entry, item.key);
            return `<td class="is-num is-cell"><input class="tw-sc-score-input" type="number"`
                + ` min="0" max="${twAcadAttr(item.full)}" data-sid="${twAcadAttr(student.id)}"`
                + ` data-key="${twAcadAttr(item.key)}" data-row="${row}" data-col="${column}"`
                + ` data-cell="${row}-${column}"${absent ? ' disabled' : ''}`
                + ` value="${twAcadAttr(cellValue)}"`
                + ` aria-label="${twAcadAttr((student.name || '') + ' ' + (item.label || item.key))}"></td>`;
        }).join('');
        const totalCell = showTotal
            ? `<td class="is-num is-cell"><input class="tw-sc-score-input tw-sc-score-total" type="number"`
                + ` min="0" max="${twAcadAttr(exam.full_score)}" data-sid="${twAcadAttr(student.id)}"`
                + ` data-key="total" data-row="${row}" data-col="${totalIndex}" data-cell="${row}-${totalIndex}"`
                + `${absent ? ' disabled' : ''}${itemColumns.length ? ' readonly' : ''}`
                + ` value="${twAcadAttr(twScCellValue(entry, 'total'))}"`
                + ` aria-label="${twAcadAttr((student.name || '') + ' ' + t('tw_sc_total'))}"></td>`
            : '';
        const absentLabel = absent ? t('tw_sc_absent') : t('tw_sc_mark_absent');
        return `<tr data-sid="${twAcadAttr(student.id)}" class="${absent ? 'is-absent' : ''}">
            <td class="is-num tw-sc-seq-cell">${row + 1}</td>
            <td>${escapeHtml(student.name || '')}</td>
            <td class="is-num tw-sc-rank-cell">${escapeHtml(rank)}</td>
            ${cells}
            ${totalCell}
            <td><button type="button" class="tw-sc-chip${absent ? ' is-on' : ''}"`
                + ` aria-pressed="${absent ? 'true' : 'false'}" onclick="twScToggleAbsent('${twAcadAttr(student.id)}')">`
                + `${escapeHtml(absentLabel)}</button></td>
        </tr>`;
    }).join('');

    return `<div class="tw-sc-table-wrap" id="scores-grid">
        <table class="tw-table tw-sc-table">
            <thead><tr>
                <th class="tw-sc-col-no">${escapeHtml(t('tw_sc_seq'))}</th>
                <th class="tw-sc-col-name">${twScSortHeader('name', t('tw_c_name'))}</th>
                <th class="tw-sc-col-rank">${twScSortHeader('rank', t('tw_sc_rank'))}</th>
                ${headItems}
                ${totalHead}
                <th class="tw-sc-col-absent">${escapeHtml(t('tw_sc_absent'))}</th>
            </tr></thead>
            <tbody>${body}</tbody>
        </table>
    </div>
    <div class="tw-sc-form-actions">
        <button type="button" id="scores-save" class="tw-btn tw-btn-primary"${twScSaving ? ' disabled' : ''}
                onclick="twScSaveScores()">${escapeHtml(t('tw_sc_save'))}</button>
        <span class="tw-hint">${escapeHtml(t('tw_sc_entry_hint'))}</span>
    </div>`;
}

/** Update the derived cells in place while typing, without replacing the
 *  focused input (a full innerHTML render would drop focus). */
function twScSyncDerived(refreshInputs) {
    const exam = twScExam();
    const table = document.getElementById('scores-grid');
    if (!exam || !table) return;
    const rankMap = twScRankByStudent();
    const itemColumns = twScItemColumns(exam);
    const active = document.activeElement;
    table.querySelectorAll('tr[data-sid]').forEach(row => {
        const sid = row.dataset.sid;
        const entry = twScScores[sid];
        const absent = twScIsAbsent(entry);
        row.classList.toggle('is-absent', absent);
        const rankCell = row.querySelector('.tw-sc-rank-cell');
        if (rankCell) {
            const rank = absent ? '—' : (rankMap[sid] === undefined ? '—' : String(rankMap[sid]));
            if (rankCell.textContent !== rank) rankCell.textContent = rank;
        }
        row.querySelectorAll('.tw-sc-score-input').forEach(input => {
            const key = input.dataset.key;
            input.disabled = absent;
            if (refreshInputs || input !== active) {
                const nextValue = twScCellValue(entry, key);
                if (input.value !== nextValue) input.value = nextValue;
            }
        });
        const absentBtn = row.querySelector('button.tw-sc-chip');
        if (absentBtn) {
            absentBtn.classList.toggle('is-on', absent);
            absentBtn.setAttribute('aria-pressed', absent ? 'true' : 'false');
            const label = absent ? t('tw_sc_absent') : t('tw_sc_mark_absent');
            if (absentBtn.textContent !== label) absentBtn.textContent = label;
        }
    });
    const meta = document.getElementById('scores-exam-meta');
    if (meta) meta.textContent = twScMetaText(exam, twScAbsentCount());
    const save = document.getElementById('scores-save');
    if (save) save.disabled = !!twScSaving;
    // Keep the item total columns in sync if an item changed on a no-filter
    // view; the loop above only writes cells that exist, which is all of them.
    void itemColumns;
}

// ---------------------------------------------------------------------
// Subject filter / tabs
// ---------------------------------------------------------------------

function twScSetSubjectFilter(raw) {
    if (!raw) {
        twScSubjectKeys = null;
    } else {
        twScSubjectKeys = [raw];
    }
    twScRender();
}

function twScToggleSubject(key) {
    const allKeys = twScItemColumns(twScExam()).map(item => item.key);
    if (twScSubjectKeys === null) {
        twScSubjectKeys = [key];
    } else {
        const next = twScSubjectKeys.indexOf(key) !== -1
            ? twScSubjectKeys.filter(item => item !== key)
            : twScSubjectKeys.concat([key]);
        twScSubjectKeys = next.length === 0 || next.length === allKeys.length ? null : next;
    }
    twScRender();
}

function twScSetView(view) {
    const next = view === 'analysis' ? 'analysis' : 'entry';
    if (next === twScView) return;
    twScView = next;
    twScRender();
    if (twScView === 'analysis') twScEnsureReport();
}

// ---------------------------------------------------------------------
// Keyboard + block paste
// ---------------------------------------------------------------------

function twScFocusCell(row, col) {
    const input = document.querySelector(
        `#scores-grid .tw-sc-score-input[data-row="${row}"][data-col="${col}"]`
    );
    if (!input) return false;
    input.focus();
    if (typeof input.select === 'function') input.select();
    return true;
}

function twScGridKeydown(e) {
    const input = e.target.closest('.tw-sc-score-input');
    if (!input) return;
    const row = Number(input.dataset.row);
    const col = Number(input.dataset.col);
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
        e.preventDefault();
        twScFocusCell(row + 1, col);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        twScFocusCell(row - 1, col);
    } else if (e.key === 'ArrowRight' && input.selectionStart === input.value.length) {
        if (twScFocusCell(row, col + 1)) e.preventDefault();
    } else if (e.key === 'ArrowLeft' && input.selectionStart === 0) {
        if (twScFocusCell(row, col - 1)) e.preventDefault();
    }
}

function twScGridPaste(e) {
    const input = e.target.closest('.tw-sc-score-input');
    if (!input) return;
    const clipboard = e.clipboardData || window.clipboardData;
    if (!clipboard) return;
    const text = clipboard.getData('text');
    if (!text || !/[\n\t]/.test(text)) return;
    e.preventDefault();
    const block = twScParseScoreBlock(text);
    if (!block.length) return;
    // A header row copied from Excel is not a student row.
    if (block[0].length > 1 && /姓名|學號|学号|总分|總分|name|total/i.test(block[0].join(' '))) {
        block.shift();
    }
    if (!block.length) return;
    const exam = twScExam();
    if (!exam) return;
    const rows = twScSortedRows();
    const columns = twScDisplayColumns(exam);
    const startRow = Number(input.dataset.row);
    const startCol = Number(input.dataset.col);
    let next = twScScores;
    block.forEach((cells, rowOffset) => {
        const student = rows[startRow + rowOffset];
        if (!student) return;
        cells.forEach((cell, columnOffset) => {
            const column = columns[startCol + columnOffset];
            if (!column) return;
            next = twScWriteCell(student.id, column, cell, next);
        });
    });
    twScScores = next;
    twScSyncDerived(true);
}

// ---------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------

function twScSaveScores() {
    const exam = twScExam();
    if (!exam || !twScClassId || twScSaving) return Promise.resolve(false);
    twScSaving = true;
    const save = document.getElementById('scores-save');
    if (save) save.disabled = true;
    const itemColumns = twScItemColumns(exam);
    const payload = {};
    Object.keys(twScScores).forEach(studentId => {
        const entry = twScScores[studentId] || { total: null, items: {} };
        if (itemColumns.length) {
            const items = {};
            itemColumns.forEach(item => {
                items[item.key] = entry.items && entry.items[item.key] !== undefined
                    ? entry.items[item.key]
                    : null;
            });
            payload[studentId] = { total: entry.total, items: items };
        } else {
            payload[studentId] = { total: entry.total, items: {} };
        }
    });
    return twAcadJSON('/api/teaching/scores/' + encodeURIComponent(exam.id), 'PUT', { scores: payload })
        .then(() => {
            twScSetStatus(t('tw_sc_saved').replace('{n}', String(Object.keys(payload).length)));
            return true;
        })
        .catch(err => {
            twScSetStatus(t('tw_save_failed').replace('{msg}', twScErrorText(err)), true);
            return false;
        })
        .finally(() => {
            twScSaving = false;
            const btn = document.getElementById('scores-save');
            if (btn) btn.disabled = false;
        });
}

// ---------------------------------------------------------------------
// AI analysis report
// ---------------------------------------------------------------------

function twScEnsureReport() {
    const exam = twScExam();
    if (!exam) return;
    if (twScReportKey === exam.id) return;
    const examId = exam.id;
    twAcadJSON('/api/teaching/exam/report?exam_id=' + encodeURIComponent(examId))
        .then(data => {
            const current = twScExam();
            if (!current || current.id !== examId) return;
            twScReport = data.report || null;
            twScReportKey = examId;
            if (twScView === 'analysis') twScRender();
        })
        .catch(() => {
            const current = twScExam();
            if (!current || current.id !== examId) return;
            twScReportKey = examId;
            if (twScView === 'analysis') twScRender();
        });
}

function twScGenerateReport() {
    const exam = twScExam();
    if (!exam || twScReportGenerating) return;
    const examId = exam.id;
    twScReportGenerating = true;
    twScReportError = '';
    twScRender();
    twAcadJSON('/api/teaching/exam/report', 'POST', { exam_id: examId })
        .then(data => {
            const current = twScExam();
            if (!current || current.id !== examId) return;
            const next = data.report || null;
            twScReport = next;
            twScReportKey = examId;
            twScReportError = next && next.ok === false ? t('tw_an_ai_failed') : '';
        })
        .catch(err => {
            const current = twScExam();
            if (!current || current.id !== examId) return;
            twScReportError = twScErrorText(err) || t('tw_an_ai_failed');
        })
        .finally(() => {
            twScReportGenerating = false;
            if (twScView === 'analysis') twScRender();
        });
}

function twScKpi(label, value, hint) {
    return `<div class="tw-sc-kpi"><span>${escapeHtml(label)}</span>`
        + `<b>${escapeHtml(value)}</b>`
        + (hint ? `<small>${escapeHtml(hint)}</small>` : '')
        + `</div>`;
}

function twScFactsHtml(facts) {
    if (!facts || typeof facts !== 'object') return '';
    const overall = facts.overall && typeof facts.overall === 'object' ? facts.overall : {};
    const items = Array.isArray(facts.items) ? facts.items : [];
    const bands = Array.isArray(facts.distribution) ? facts.distribution : [];
    const trend = Array.isArray(facts.trend) ? facts.trend : [];
    const top = Array.isArray(facts.top) ? facts.top : [];
    const kpis = [
        twScKpi(t('tw_an_count'), twScWholeText(twScNum(overall.scored) === null ? 0 : twScNum(overall.scored)),
            t('tw_an_absent_n').replace('{n}', String(twScNum(overall.absent) === null ? 0 : twScNum(overall.absent)))),
        twScKpi(t('tw_an_average'), twScNumberText(twScNum(overall.average), 2)),
        twScKpi('最高 / 最低', `${twScNumberText(twScNum(overall.max), 2)} / ${twScNumberText(twScNum(overall.min), 2)}`),
        twScKpi(t('tw_an_pass'), twScPercentExact(twScNum(overall.pass_rate))),
        twScKpi(t('tw_an_excellent'), twScPercentExact(twScNum(overall.excellent_rate))),
        twScKpi(t('tw_an_stddev'), twScNumberText(twScNum(overall.stddev), 2)),
    ].join('');

    let panels = '';
    if (bands.length || items.length) {
        const bandMax = Math.max(1, ...bands.map(band => Number(band.count) || 0));
        const bandsHtml = bands.length
            ? `<section class="tw-sc-vpanel"><h4>${escapeHtml(t('tw_an_bands'))}</h4><div class="tw-sc-bands">`
                + bands.map((band, index) => {
                    const tone = index === 0 ? 'low' : (index >= bands.length - 1 ? 'high' : 'mid');
                    const width = Math.round(((Number(band.count) || 0) / bandMax) * 100);
                    return `<div class="tw-sc-band"><span class="tw-sc-band-label">${escapeHtml(band.label || '')}</span>`
                        + `<div class="tw-sc-band-track"><i style="width:${width}%" data-tone="${tone}"></i></div>`
                        + `<b>${escapeHtml(String(band.count == null ? 0 : band.count))}</b></div>`;
                }).join('')
                + `</div></section>`
            : '';
        const itemsHtml = items.length
            ? `<section class="tw-sc-vpanel"><h4>${escapeHtml(t('tw_an_rate'))}</h4><div class="tw-sc-bands">`
                + items.map(item => {
                    const rate = twScNum(item.rate) === null ? 0 : twScNum(item.rate);
                    const width = Math.max(2, Math.min(100, rate));
                    const tone = rate >= 80 ? 'high' : (rate >= 55 ? 'mid' : 'low');
                    return `<div class="tw-sc-band"><span class="tw-sc-band-label">${escapeHtml(item.label || '')}</span>`
                        + `<div class="tw-sc-band-track"><i style="width:${width}%" data-tone="${tone}"></i></div>`
                        + `<b>${escapeHtml(twScPercentExact(twScNum(item.rate)))}</b></div>`;
                }).join('')
                + `</div></section>`
            : '';
        panels = `<div class="tw-sc-visual-row">${bandsHtml}${itemsHtml}</div>`;
    }

    let trendTop = '';
    if (trend.length > 1 || top.length) {
        const peak = Math.max(1, ...trend.map(point => Number(point.average) || 0));
        const trendHtml = trend.length > 1
            ? `<section class="tw-sc-vpanel"><h4>${escapeHtml(t('tw_an_trend'))}</h4><div class="tw-sc-trend">`
                + trend.map(point => {
                    const average = Number(point.average) || 0;
                    const height = Math.max(6, (average / peak) * 100);
                    return `<div class="tw-sc-trend-col"><b>${escapeHtml(twScNumberText(twScNum(point.average)))}</b>`
                        + `<div class="tw-sc-trend-bar"><i style="height:${height}%"></i></div>`
                        + `<span>${escapeHtml(point.name || '')}</span></div>`;
                }).join('')
                + `</div></section>`
            : '';
        const topHtml = top.length
            ? `<section class="tw-sc-vpanel"><h4>${escapeHtml(t('tw_an_top'))}</h4><ol class="tw-sc-podium">`
                + top.slice(0, 5).map(row => `<li data-rank="${twAcadAttr(row.rank)}">`
                    + `<span class="tw-sc-podium-rank">${escapeHtml(String(row.rank))}</span>`
                    + `<span class="tw-sc-podium-name">${escapeHtml(row.name || '')}</span>`
                    + `<b>${escapeHtml(twScNumberText(twScNum(row.total)))}</b></li>`).join('')
                + `</ol></section>`
            : '';
        trendTop = `<div class="tw-sc-visual-row">${trendHtml}${topHtml}</div>`;
    }

    return `<div class="tw-sc-visuals"><div class="tw-sc-kpis">${kpis}</div>${panels}${trendTop}</div>`;
}

function twScAnalysisHtml() {
    const report = twScReport;
    const meta = report && report.generated_at && !twScReportGenerating
        ? `<span class="tw-sc-report-meta">${escapeHtml(t('tw_an_ai_updated').replace(
            '{t}', String(report.generated_at).replace('T', ' ').slice(0, 16)))}</span>`
        : '';
    const label = report && report.markdown ? t('tw_an_ai_regenerate') : t('tw_an_ai_generate');
    let content = '';
    if (twScReportGenerating) {
        content = `<div class="tw-sc-report-skeleton" aria-busy="true">`
            + `<span></span><span></span><span></span><span></span>`
            + `<p>${escapeHtml(t('tw_an_ai_generating'))}</p></div>`;
    } else if (report && report.markdown) {
        content = twScFactsHtml(report.facts)
            + `<div class="tw-sc-report-body"><div class="msg-content">${renderMarkdown(report.markdown)}</div></div>`;
    } else {
        content = `<p class="tw-sc-report-empty">${escapeHtml(twScReportError || t('tw_an_ai_empty'))}</p>`;
    }
    return `<div class="tw-sc-analysis">
        <section class="tw-sc-report" aria-labelledby="scores-report-title">
            <div class="tw-sc-report-head">
                <div class="tw-sc-report-title">
                    <span class="tw-sc-report-icon"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i></span>
                    <h3 id="scores-report-title">${escapeHtml(t('tw_an_ai_title'))}</h3>
                    ${meta}
                </div>
                <button type="button" class="tw-btn tw-btn-primary"${twScReportGenerating ? ' disabled' : ''}
                        onclick="twScGenerateReport()">
                    <i class="fas ${twScReportGenerating ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'}" aria-hidden="true"></i>
                    <span>${escapeHtml(label)}</span>
                </button>
            </div>
            ${content}
        </section>
    </div>`;
}

// ---------------------------------------------------------------------
// Exam dialog
// ---------------------------------------------------------------------

function twScCloseDialogs() {
    const dialog = document.getElementById('exam-dialog');
    if (dialog) dialog.classList.add('hidden');
}

function twScRenderExamClassPicks(selectedIds) {
    const wrap = document.getElementById('exam-class-picks');
    if (!wrap) return;
    const picked = Array.isArray(selectedIds) ? selectedIds : [];
    wrap.innerHTML = twScClasses.map(cls => `<label class="tw-sc-check">
        <input type="checkbox" value="${twAcadAttr(cls.id)}"${picked.indexOf(cls.id) !== -1 ? ' checked' : ''}>
        <span>${escapeHtml(cls.name || '')}</span>
    </label>`).join('');
}

function twScDialogItemHtml(item, index) {
    return `<div class="tw-sc-item-row" data-index="${index}" data-key="${twAcadAttr(item.key)}">`
        + `<input class="tw-input" type="text" maxlength="12" aria-label="${twAcadAttr(t('tw_sc_item_label'))}"`
        + ` placeholder="${twAcadAttr(t('tw_sc_item_label'))}" value="${twAcadAttr(item.label || '')}"`
        + ` oninput="twScDialogChanged()">`
        + `<input class="tw-input tw-sc-narrow" type="number" min="1" max="1000"`
        + ` aria-label="${twAcadAttr(t('tw_sc_full_score'))}" value="${twAcadAttr(item.full == null ? '' : item.full)}"`
        + ` oninput="twScDialogChanged()">`
        + `<button type="button" class="tw-icon-btn is-danger" aria-label="${twAcadAttr(t('tw_delete'))}"`
        + ` title="${twAcadAttr(t('tw_delete'))}" onclick="twScRemoveItemRow(${index})">`
        + `<i class="fas fa-xmark" aria-hidden="true"></i></button></div>`;
}

function twScRenderDialogItems() {
    const box = document.getElementById('exam-items-box');
    if (!box) return;
    box.innerHTML = twScDialogItems.map((item, index) => twScDialogItemHtml(item, index)).join('');
}

function twScDialogReadItems() {
    const box = document.getElementById('exam-items-box');
    if (!box) return [];
    return Array.from(box.querySelectorAll('.tw-sc-item-row')).map(row => {
        const label = row.querySelector('input[type="text"]');
        const full = row.querySelector('input[type="number"]');
        return {
            key: row.dataset.key || '',
            label: String(label ? label.value : '').trim(),
            full: Number(full ? full.value : 0) || 0,
        };
    });
}

function twScDialogChanged() {
    const fullInput = document.getElementById('exam-full-score');
    const sumEl = document.getElementById('exam-items-sum');
    const items = twScDialogReadItems();
    const full = Math.max(1, Number(fullInput ? fullInput.value : 100) || 0);
    const sum = items.reduce((total, item) => total + (Number(item.full) || 0), 0);
    if (sumEl) {
        if (!items.length) {
            sumEl.textContent = '';
            sumEl.classList.remove('is-error');
        } else {
            sumEl.textContent = t('tw_sc_items_sum')
                .replace('{sum}', String(sum))
                .replace('{full}', String(full));
            sumEl.classList.toggle('is-error', sum !== full);
        }
    }
}

function twScAddItemRow() {
    const items = twScDialogReadItems().map(item => Object.assign({}, item));
    const fullInput = document.getElementById('exam-full-score');
    const full = Math.max(1, Number(fullInput ? fullInput.value : 100) || 0);
    let n = items.length + 1;
    while (items.some(item => item.key === 'p' + n)) n++;
    items.push({ key: 'p' + n, label: '', full: Math.max(1, Math.round(full / 2)) });
    twScDialogItems = items;
    twScRenderDialogItems();
    twScDialogChanged();
    const box = document.getElementById('exam-items-box');
    const rows = box ? box.querySelectorAll('.tw-sc-item-row') : [];
    const last = rows[rows.length - 1];
    const label = last ? last.querySelector('input[type="text"]') : null;
    if (label) label.focus();
}

function twScRemoveItemRow(index) {
    const items = twScDialogReadItems();
    items.splice(index, 1);
    twScDialogItems = items;
    twScRenderDialogItems();
    twScDialogChanged();
}

function twScOpenExamDialog(examId) {
    const target = examId ? twScExams.find(item => item.id === examId) || null : null;
    const title = document.getElementById('exam-dialog-title');
    if (title) {
        const key = target ? 'tw_sc_exam_edit' : 'tw_sc_exam_new';
        title.setAttribute('data-i18n', key);
        title.textContent = t(key);
    }
    document.getElementById('exam-id').value = target ? target.id : '';
    document.getElementById('exam-name').value = target ? (target.name || '') : '';
    document.getElementById('exam-date').value = target ? (target.date || '') : twAcadToday();
    document.getElementById('exam-subject').value = target
        ? (target.subject || '')
        : (twScClasses.length ? (twScClasses[0].subject || '') : '');
    document.getElementById('exam-full-score').value = String(target ? (target.full_score || 100) : 100);
    const classIds = target && Array.isArray(target.class_ids) ? target.class_ids : [];
    twScRenderExamClassPicks(classIds);
    twScDialogItems = target && Array.isArray(target.items)
        ? target.items.map(item => ({ key: item.key, label: item.label || item.key, full: item.full }))
        : [];
    twScRenderDialogItems();
    twScDialogChanged();
    twAcadStatus('exam-dialog-status', '');
    const save = document.getElementById('exam-save');
    if (save) save.disabled = false;
    document.getElementById('exam-dialog').classList.remove('hidden');
    const nameInput = document.getElementById('exam-name');
    if (nameInput) nameInput.focus();
}

async function twScSubmitExam(event) {
    if (event) event.preventDefault();
    const form = document.getElementById('exam-form');
    if (form && typeof form.reportValidity === 'function' && !form.reportValidity()) return;
    const examId = document.getElementById('exam-id').value;
    const name = document.getElementById('exam-name').value.trim();
    const date = document.getElementById('exam-date').value || '';
    const subject = document.getElementById('exam-subject').value.trim();
    const fullScore = Math.max(1, Number(document.getElementById('exam-full-score').value) || 0);
    const classIds = Array.from(document.querySelectorAll('#exam-class-picks input:checked'))
        .map(input => input.value);
    const items = twScDialogReadItems().filter(item => item.label);
    if (!name) {
        twAcadStatus('exam-dialog-status', t('tw_sc_exam_name_required'), true);
        return;
    }
    if (!classIds.length) {
        twAcadStatus('exam-dialog-status', t('tw_sc_pick_class'), true);
        return;
    }
    if (items.some(item => !(Number(item.full) > 0))) {
        twAcadStatus('exam-dialog-status', t('tw_sc_item_full'), true);
        return;
    }
    const save = document.getElementById('exam-save');
    if (save) save.disabled = true;
    twAcadStatus('exam-dialog-status', '');
    const payload = {
        name: name,
        date: date,
        subject: subject,
        class_ids: classIds,
        full_score: fullScore,
        items: items.map(item => ({ key: item.key, label: item.label, full: item.full })),
    };
    try {
        let createdId = '';
        if (examId) {
            await twAcadJSON('/api/teaching/exams', 'PATCH', Object.assign({ id: examId }, payload));
        } else {
            const data = await twAcadJSON('/api/teaching/exams', 'POST', payload);
            createdId = data.exam && data.exam.id ? data.exam.id : (data.id || '');
        }
        twScCloseDialogs();
        twScSetStatus(t(examId ? 'tw_sc_exam_saved' : 'tw_sc_exam_created')
            .replace('{name}', name));
        if (createdId) {
            twScSelected = createdId;
            twScClassId = classIds[0] || '';
        }
        await twScLoad();
    } catch (err) {
        twAcadStatus('exam-dialog-status', t('tw_save_failed').replace('{msg}', twScErrorText(err)), true);
    } finally {
        if (save) save.disabled = false;
    }
}

function twScDeleteExam() {
    const exam = twScExam();
    if (!exam) return;
    showConfirmDialog({
        title: t('tw_sc_exam_delete_title'),
        message: t('tw_sc_exam_delete_confirm').replace('{name}', exam.name || ''),
        okText: t('tw_delete'),
        cancelText: t('tw_cancel'),
        tone: 'danger',
        onConfirm: async () => {
            try {
                await twAcadJSON('/api/teaching/exams?id=' + encodeURIComponent(exam.id), 'DELETE', { id: exam.id });
                twScSetStatus(t('tw_sc_exam_deleted').replace('{name}', exam.name || ''));
                twScSelected = '';
                twScReport = null;
                twScReportKey = '';
                twScReportError = '';
                await twScLoad();
            } catch (err) {
                twScSetStatus(t('tw_save_failed').replace('{msg}', twScErrorText(err)), true);
            }
        },
    });
}
