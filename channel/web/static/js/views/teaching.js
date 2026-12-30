/* Teacher workbench teaching tools: five small forms that turn into one
   Chinese prompt and hand it to the existing chat flow (newChat + sendMessage)
   rather than opening a second conversation surface.

   These are classic scripts sharing one global scope; see
   channel/web/README.md before changing the load order. Everything here is
   called at run time from loadTeachingView()/the inline handlers. */

const TW_TEACH_TOOLS = ['plan', 'courseware', 'card', 'advice', 'schedule'];
const TW_TEACH_FALLBACK = '未填写';

/* The four master-teacher deliverables the plan form can ask for. The ids are
   the form values; the rest is copied verbatim into the prompt so the skill
   reads only the index, the curriculum file and the matching master card.
   agent/teaching/master_teacher.py owns the same table, and the teaching tests
   compare the two. */
const TW_PLAN_OUTPUT_TYPES = {
    teaching_design: {
        label: '教学设计',
        section: '完整教学设计',
        method: '以「名师匹配 → 主张落地」为主线：按 references/index/_catalog.md 与学科索引选 1–2 位名师，把其策略写进教学过程的设计意图。',
        curriculum: '「核心素养」与「课程内容」的内容要求，教学目标逐条对应课标条目。',
    },
    lesson_talk: {
        label: '说课稿',
        section: '说课稿',
        method: '用名师主张解释教学选择：说教材、说学情、说教法、说过程各段都要落到所选名师的方法上，不写教学法综述。',
        curriculum: '「课程性质（与理念）」与「核心素养」，作为说教材、说学情与说目标的依据。',
    },
    open_class: {
        label: '公开课全案',
        section: '公开课全案',
        method: '优先 references/masters/ 下的 ★★★ 深度卡片（没有则用学科索引 ★★），按 references/fusion_engine.md 把课标与名师做法合成亮点设计。',
        curriculum: '「核心素养」「教学建议」与「评价建议」，评价量表从评价建议拆出可观察的表现水平。',
    },
    review_advice: {
        label: '评课建议',
        section: '评课建议',
        method: '以 references/masters/课程论/崔允漷.md 的课堂观察框架为评课主线，再对照学科索引里的名师主张给替代策略。',
        curriculum: '「教学建议」与「评价建议」，每条亮点、问题与改进建议都落到具体条目。',
    },
};

let twTeachTool = 'plan';

function twTeachStatus(text, isError) {
    const el = document.getElementById('teach-status');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-error', !!isError);
}

function twTeachToolFromUrl() {
    let tool = '';
    try {
        tool = new URLSearchParams(location.search).get('tool') || '';
    } catch (_) { /* older browsers: fall through to the hash */ }
    if (TW_TEACH_TOOLS.indexOf(tool) === -1) {
        // The home cards link with #/teaching?tool=<id>; honour that too so a
        // copied link lands on the tool it names.
        const hash = String(location.hash || '');
        if (hash.indexOf('#/teaching') === 0 && hash.indexOf('?') !== -1) {
            try {
                tool = new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('tool') || '';
            } catch (_) { /* leave the current tool */ }
        }
    }
    return TW_TEACH_TOOLS.indexOf(tool) === -1 ? '' : tool;
}

function loadTeachingView(tab) {
    // 教学计划 is a full page now (weekly plans + review weeks); the old prompt
    // tab with the same name sends the teacher there instead of showing a
    // second, stale form.
    if (tab === 'schedule') { navigateTo('progress'); return; }
    // The address bar names the tool it opens on (/teaching/card). A link
    // carrying ?tool= -- the home cards' shareable form -- is the fallback,
    // and the lesson plan is what a bare /teaching opens on.
    const routed = TW_TEACH_TOOLS.indexOf(tab) === -1 ? '' : tab;
    const initial = routed || twTeachToolFromUrl();
    if (initial === 'schedule') { navigateTo('progress'); return; }
    twTeachSelectTool(initial || 'plan');
}

function twTeachSelectTool(tool) {
    if (tool === 'schedule') { navigateTo('progress'); return; }
    if (TW_TEACH_TOOLS.indexOf(tool) === -1) return;
    twTeachTool = tool;
    TW_TEACH_TOOLS.forEach(id => {
        const tab = document.getElementById('teaching-tab-' + id);
        if (tab) tab.setAttribute('aria-selected', id === tool ? 'true' : 'false');
        const panel = document.getElementById('teach-form-' + id);
        if (panel) panel.classList.toggle('hidden', id !== tool);
    });
    // The rendered result belongs to the courseware panel; leaving its tab
    // takes the preview (and its load) with it.
    if (tool !== 'courseware') {
        const result = document.getElementById('teach-courseware-result');
        if (result) result.classList.add('hidden');
        const stage = document.getElementById('teach-cw-stage');
        if (stage) stage.classList.add('hidden');
        const frame = document.getElementById('teach-cw-frame');
        if (frame) frame.removeAttribute('src');
    }
    twTeachStatus('');
    twTeachRefreshPreview();
    // The tool is part of the destination: a reload or a shared link has to
    // land on the same form, and the menu lights the entry for this tab.
    routeNoteTab('teaching', tool);
    menuSyncActive();
}

function twTeachValues(tool) {
    const out = {};
    const form = document.getElementById('teach-form-' + tool);
    if (!form) return out;
    form.querySelectorAll('[name]').forEach(field => {
        out[field.name] = String(field.value || '').trim();
    });
    return out;
}

function twTeachValue(values, key) {
    return values[key] ? values[key] : TW_TEACH_FALLBACK;
}

function twTeachBuildPrompt(tool) {
    const values = twTeachValues(tool);
    const v = key => twTeachValue(values, key);
    if (tool === 'plan') {
        const type = TW_PLAN_OUTPUT_TYPES[values.output_type] || TW_PLAN_OUTPUT_TYPES.teaching_design;
        const subject = values.subject || '';
        const subjectDir = subject || '<学科>';
        const hours = values.hours ? `${values.hours} 课时` : TW_TEACH_FALLBACK;
        return [
            `请使用 skill「master-teacher」生成${type.label}（Markdown），结构、篇幅与自检按该技能第 2 节的「${type.section}」。`,
            `输出类型：${type.label}`,
            `学段：${v('stage')}`,
            `学科：${v('subject')}`,
            `教材版本：${v('book')}`,
            `单元 / 课题：${v('unit')}`,
            `课型：${v('lesson_type')}`,
            `课时：${hours}`,
            `教学目标：${v('goal')}`,
            '',
            `方法论：${type.method}`,
            `课标：references/curriculum/${subjectDir}.md 的${type.curriculum}（高中学科先看同目录的「高中${subjectDir}.md」，没有再退回本文件）`,
            `按需读取：先读 SKILL.md，再按它的两级检索读 references/index/_catalog.md 与 references/index/${subjectDir}.md；不要一次加载全部课标与索引。`,
            '信息不全：缺失项按 SKILL.md 第 3 节追问（最多 2–3 个问题），不要编造；能推断的按默认值并在开头说明假设。',
            '离线：不要联网检索；资料不足时按 SKILL.md 第 7 节标注来源等级。',
        ].join('\n');
    }
    if (tool === 'courseware') {
        return [
            '请生成一套课件（.pptx）。',
            `单元 / 课题：${v('unit')}`,
            `教案来源：${v('source')}`,
            `母版模板：${v('template')}`,
            `页数：约 ${v('slides')} 页`,
            '',
            '要求：',
            '1. 先生成结构化内容：封面、目录、每页标题 + 要点 + 备注稿。',
            `2. 使用「${v('template')}」母版；只用主题字体，不嵌字体，避免跨机版式错乱。`,
            '3. 输出真实 .pptx 文件到产出目录，完成后告诉我文件路径。',
        ].join('\n');
    }
    if (tool === 'card') {
        return [
            '请生成一份作业卡片（单文件 HTML）。',
            `题目来源：${v('source')}`,
            `版式：${v('layout')}`,
            `题目数量：${v('count')} 道`,
            '',
            '要求：',
            '1. 单文件自包含：内联 CSS，无外链、无网络请求，便于在产出视图内嵌预览。',
            '2. 页面内提供「导出图片」，打印样式隐藏按钮与页边距。',
            '3. 字体使用系统字体栈（PingFang SC / Microsoft YaHei 回退），不引 webfont。',
            '4. 生成后保存到产出目录的「作业卡片」分类。',
        ].join('\n');
    }
    if (tool === 'advice') {
        return [
            '请给出教学建议。',
            `班级情况：${v('class_name')}`,
            `单元 / 课题：${v('unit')}`,
            `关注点：${v('focus')}`,
            '',
            '要求：结合学情给出可执行的课堂策略（导入、活动、分层任务、评价与作业），并指出 2–3 个需要提前准备的风险点。',
        ].join('\n');
    }
    if (tool === 'schedule') {
        return [
            '请生成学期教学计划（Markdown 表格）。',
            `学期：${v('term')}`,
            `单元范围：${v('scope')}`,
            `周数：${v('weeks')} 周`,
            '',
            '要求：',
            '1. 表格列：周次 / 单元 / 课题 / 课时 / 教学目标 / 评价方式。',
            '2. 课时总量与周数匹配，注明期中、期末复习周。',
            '3. 表格可直接打印。',
        ].join('\n');
    }
    return '';
}

function twTeachRefreshPreview() {
    const preview = document.getElementById('teach-prompt-preview');
    if (!preview) return;
    preview.value = twTeachBuildPrompt(twTeachTool);
}

// ---------------------------------------------------------------------
// 课件: render straight to files
// ---------------------------------------------------------------------
// The prompt path below still exists (the 发送到对话 button), but the courseware
// tab's primary action renders: POST /api/teaching/render turns the form into
// an editable .pptx and a single-file HTML preview, both on this machine.

let twCwResult = null;

function twCoursewareSource() {
    const values = twTeachValues('courseware');
    return {
        unit: values.unit || '',
        template: values.template || '讲授',
        pages: Number(values.slides) || 15,
        outline: values.outline || '',
    };
}

function twCoursewareFile(format) {
    const files = (twCwResult && twCwResult.files) || [];
    return files.find(f => f.format === format) || null;
}

function twCoursewareShow(data) {
    twCwResult = data;
    const html = twCoursewareFile('html');
    const pptx = twCoursewareFile('pptx');
    const stage = document.getElementById('teach-cw-stage');
    const frame = document.getElementById('teach-cw-frame');
    if (stage) stage.classList.add('hidden');
    if (frame) frame.removeAttribute('src');
    const meta = document.getElementById('teach-cw-meta');
    if (meta) meta.textContent = t('tw_cw_pages').replace('{n}', String((html && html.pages) || 0));
    const warnings = document.getElementById('teach-cw-warnings');
    if (warnings) warnings.textContent = (data.warnings || []).join('；');
    const preview = document.getElementById('teach-cw-preview');
    const download = document.getElementById('teach-cw-download');
    const classroom = document.getElementById('teach-cw-classroom');
    if (preview) preview.disabled = !html;
    if (download) download.disabled = !pptx;
    if (classroom) classroom.disabled = !html;
    const panel = document.getElementById('teach-courseware-result');
    if (panel) {
        panel.classList.remove('hidden');
        panel.scrollIntoView({ block: 'nearest' });
    }
}

function twTeachCoursewareSubmit(event) {
    if (event) event.preventDefault();
    const form = document.getElementById('teach-form-courseware');
    if (form && typeof form.reportValidity === 'function' && !form.reportValidity()) return;
    const btn = document.getElementById('teach-courseware-generate');
    if (btn) btn.disabled = true;
    twTeachStatus(t('tw_cw_generating'));
    fetch('/api/teaching/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'deck', source: twCoursewareSource(), formats: ['pptx', 'html'] }),
    })
        .then(r => r.json())
        .then(data => {
            if (data.status !== 'success') throw new Error(data.message || t('tw_cw_failed'));
            twTeachStatus(t('tw_cw_ready'));
            twCoursewareShow(data);
        })
        .catch(err => twTeachStatus(err.message || t('tw_cw_failed'), true))
        .finally(() => { if (btn) btn.disabled = false; });
}

function twCoursewarePreview() {
    const html = twCoursewareFile('html');
    const stage = document.getElementById('teach-cw-stage');
    const frame = document.getElementById('teach-cw-frame');
    if (!html || !stage || !frame) return;
    const show = stage.classList.contains('hidden');
    if (show) frame.src = html.preview_url;
    stage.classList.toggle('hidden', !show);
}

function twCoursewareDownload() {
    const pptx = twCoursewareFile('pptx');
    if (!pptx) return;
    if (typeof wsTriggerDownload === 'function') {
        wsTriggerDownload(pptx.raw_url, pptx.file_name || 'courseware.pptx');
    }
}

function twCoursewareClassroom() {
    const html = twCoursewareFile('html');
    if (!html) return;
    const meta = (twCwResult && twCwResult.draft && twCwResult.draft.meta) || {};
    classroomStart({
        url: html.preview_url || html.raw_url,
        path: html.path,
        title: meta.title || twCoursewareSource().unit,
        pages: html.pages,
    });
}

function twTeachSubmit(tool, event) {
    if (event) event.preventDefault();
    const form = document.getElementById('teach-form-' + tool);
    if (form && typeof form.reportValidity === 'function' && !form.reportValidity()) return;
    const prompt = twTeachBuildPrompt(tool).trim();
    if (!prompt) return;

    // navigateTo returns false when a document editor refuses to drop unsaved
    // changes; sending then would leave the prompt nowhere.
    if (navigateTo('chat') === false) {
        twTeachStatus(t('tw_teach_leave_blocked'), true);
        return;
    }
    if (typeof newChat === 'function') newChat();
    if (typeof chatInput === 'undefined' || !chatInput) {
        twTeachStatus(t('tw_load_failed'), true);
        return;
    }
    chatInput.value = prompt;
    if (typeof autoResizeComposer === 'function') autoResizeComposer();
    chatInput.focus();
    if (typeof sendMessage === 'function') sendMessage();
}
