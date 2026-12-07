/* Knowledge base tree, import and relation graph.
   Split out of console.js. These are classic scripts sharing one global
   scope; see channel/web/README.md before changing the load order. */

// =====================================================================
// Knowledge View
// =====================================================================
let _knowledgeTreeData = [];
let _knowledgeRootFiles = [];
let _knowledgeCurrentFile = null;
let _knowledgeGraphLoaded = false;
// Which tab is selected, and whether the base has anything to show in it.
// Both panels stay hidden behind the empty state until the list says there
// are pages; starts false so the first load shows only the loading text.
let _knowledgeTab = 'docs';
let _knowledgeHasPages = false;
// The last document's tags, seeded from /api/knowledge/read. The resources tab
// builds its search phrase from these even when the doc panel is not showing.
let _knowledgeDocMeta = {};
let _knowledgeDocMetaTitle = '';
let _knowledgeSearchTimer = null;
let _knowledgeSearchSeq = 0;
const KNOWLEDGE_IMPORT_MAX_FILES = 100;
const KNOWLEDGE_IMPORT_MAX_FILE_SIZE = 10 * 1024 * 1024;
const KNOWLEDGE_IMPORT_MAX_TOTAL_SIZE = 200 * 1024 * 1024;

// Which Agent's knowledge base the page is viewing. Persisted like the memory
// page's selector so a refresh keeps the last choice. An Agent on "shared" mode
// resolves to the shared base on the backend, so this simply scopes the view.
let knowledgeAgentId = localStorage.getItem('cow_knowledge_agent') || '';

function viewingKnowledgeAgentId() {
    return knowledgeAgentId || activeAgentId || defaultAgentId;
}

// Append the viewed Agent to a knowledge URL. The global fetch wrapper only
// injects activeAgentId when no agent_id is present, so an explicit one wins.
function _kbUrl(path) {
    const joiner = path.includes('?') ? '&' : '?';
    return `${path}${joiner}agent_id=${encodeURIComponent(viewingKnowledgeAgentId())}`;
}

function renderKnowledgeAgentSelect() {
    const el = document.getElementById('knowledge-agent-select');
    if (!el) return;
    const current = viewingKnowledgeAgentId();
    const list = agentCatalog.length ? agentCatalog : enabledAgents();
    const options = list.map(a => ({ value: a.id, label: a.name || a.id, agent: a }));
    initDropdown(el, options, current, (value) => selectKnowledgeAgent(value), { withAvatar: true });
}

function selectKnowledgeAgent(agentId) {
    // Another Agent's base replaces the open document, edit and all.
    if (!knowledgeEditor.guard(() => selectKnowledgeAgent(agentId))) return;
    knowledgeAgentId = agentId;
    localStorage.setItem('cow_knowledge_agent', agentId);
    loadKnowledgeView();
}

// The knowledge page's half of the console's inline document editor. The
// memory and skill pages build theirs in views/doc-viewers.js; all three share
// the dirty tracking, the mtime baseline and the discard guard.
const knowledgeEditor = createDocEditor({
    body: () => document.getElementById('knowledge-viewer-body'),
    buttons: () => ({
        edit: document.getElementById('knowledge-btn-edit'),
        save: document.getElementById('knowledge-btn-save'),
        cancel: document.getElementById('knowledge-btn-cancel'),
    }),
    read: (doc) => knowledgeReadDoc(doc.path),
    write: (doc, content, mtime) => knowledgeWriteDoc(doc, content, mtime),
    render: (doc) => renderKnowledgeDoc(doc),
    // index.md and log.md are maintained by the Agent, and a page too large to
    // write back is refused up front rather than at save time.
    canEdit: (doc) => doc.editable,
    onState: (state) => docRenderTitle('knowledge-viewer-title', knowledgeEditor.current()?.title, state),
});

/** Read one knowledge page's raw Markdown. Throws so the editor can report it. */
async function knowledgeReadDoc(path) {
    const res = await fetch(_kbUrl(`/api/knowledge/read?path=${encodeURIComponent(path)}`));
    const data = await res.json();
    if (data.status !== 'success') throw new Error(data.message || 'read failed');
    return data;
}

/**
 * Save a knowledge page and let the backend reindex it.
 *
 * Translated into the shape createDocEditor expects: the string `conflict`
 * code it offers to overwrite, and the new mtime as the next baseline.
 */
async function knowledgeWriteDoc(doc, content, expectedMtime) {
    const res = await fetch('/api/knowledge/action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            action: 'update_document',
            payload: {path: doc.path, content: content, expected_mtime: expectedMtime},
            agent_id: viewingKnowledgeAgentId(),
        }),
    });
    const data = await res.json();
    if (data.status === 'success') _refreshKnowledgeTree();
    return {
        status: data.status,
        code: data.payload?.conflict ? 'conflict' : data.code,
        message: data.message,
        mtime: data.payload?.mtime,
    };
}

/**
 * Reload the tree and the stats line, leaving the viewer alone.
 *
 * A save may have rewritten the page's H1 — its title in the tree — and its
 * size, but the document on screen, or the text area still open over it after
 * Ctrl+S, must stay exactly where it is.
 */
async function _refreshKnowledgeTree() {
    try {
        const data = await fetch(_kbUrl('/api/knowledge/list')).then(r => r.json());
        if (data.status !== 'success') return;
        _knowledgeTreeData = data.tree || [];
        _knowledgeRootFiles = data.root_files || [];
        _renderKnowledgeStats(data.stats || {});
        renderKnowledgeTree(_knowledgeTreeData, _knowledgeRootFiles,
                            document.getElementById('knowledge-search')?.value || '');
        const doc = knowledgeEditor.current();
        const title = doc ? _findKnowledgeFileTitle(doc.path) : null;
        if (doc && title !== null) {
            doc.title = title;
            docRenderTitle('knowledge-viewer-title', title, {dirty: knowledgeEditor.isDirty()});
        }
    } catch (error) {
        /* The tree on screen is merely stale; the save itself went through. */
    }
}

function _renderKnowledgeStats(stats) {
    const size = stats.size || 0;
    const sizeStr = size < 1024 ? size + ' B' : (size / 1024).toFixed(1) + ' KB';
    document.getElementById('knowledge-stats').textContent = (stats.pages || 0) + ' pages · ' + sizeStr;
}

function loadKnowledgeView(targetPath) {
    // Reset to docs tab
    switchKnowledgeTab('docs');
    _knowledgeGraphLoaded = false;
    _knowledgeCurrentFile = null;
    // The tree about to be drawn decides which document is open, so no editor
    // state may survive into it. Callers that could lose an edit this way ask
    // first, through knowledgeEditor.guard().
    knowledgeEditor.forget();

    // Drop a deleted Agent selection so we never point at a ghost.
    if (knowledgeAgentId && agentCatalog.length && !agentCatalog.some(a => a.id === knowledgeAgentId)) {
        knowledgeAgentId = '';
        localStorage.removeItem('cow_knowledge_agent');
    }
    renderKnowledgeAgentSelect();

    fetch(_kbUrl('/api/knowledge/list')).then(r => r.json()).then(data => {
        if (data.status !== 'success') return;
        initKnowledgeImportDropZone();

        const emptyEl = document.getElementById('knowledge-empty');

        const tree = data.tree || [];
        const rootFiles = data.root_files || [];
        _knowledgeTreeData = tree;
        _knowledgeRootFiles = rootFiles;
        const stats = data.stats || {};
        const totalPages = stats.pages || 0;
        _renderKnowledgeStats(stats);

        _knowledgeHasPages = !(totalPages === 0 && tree.length === 0 && rootFiles.length === 0);
        if (!_knowledgeHasPages) {
            emptyEl.querySelector('p').textContent = t('knowledge_empty_hint');
            const guideEl = document.getElementById('knowledge-empty-guide');
            if (guideEl) guideEl.classList.remove('hidden');
        }
        // Reveal the panel for the tab that is selected *now*, not the docs
        // tab: a link to /knowledge/graph switches tabs while this request is
        // still in flight, and unhiding docs here stacked both panels.
        _applyKnowledgePanels();
        if (_knowledgeTab === 'resources') { initKnowledgeResources(); return; }
        if (!_knowledgeHasPages) return;

        renderKnowledgeTree(tree, rootFiles);

        // Prefer opening the just created/imported file; ensure its group is
        // expanded so the active item is visible in the tree.
        const targetTitle = targetPath ? _findKnowledgeFileTitle(targetPath) : null;
        if (targetTitle !== null) {
            _expandKnowledgeGroupFor(targetPath);
            openKnowledgeFile(targetPath, targetTitle);
            return;
        }

        // Auto-select the first file (desktop only)
        if (window.innerWidth >= 768) {
            const firstFile = rootFiles.length > 0 ? rootFiles[0] : null;
            const firstGroup = !firstFile ? tree.find(g => g.files && g.files.length > 0) : null;
            if (firstFile) {
                openKnowledgeFile(firstFile.name, firstFile.title);
            } else if (firstGroup) {
                const gf = firstGroup.files[0];
                openKnowledgeFile(firstGroup.dir + '/' + gf.name, gf.title);
            }
        } else {
            document.getElementById('knowledge-content-placeholder').classList.add('hidden');
            document.getElementById('knowledge-content-viewer').classList.add('hidden');
        }
    }).catch(() => {});
}

// Find a file's display title by its relative path within the knowledge tree.
// Returns the title, or null when the path is not present.
function _findKnowledgeFileTitle(path) {
    if (!path) return null;
    const rootHit = (_knowledgeRootFiles || []).find(f => f.name === path);
    if (rootHit) return rootHit.title || rootHit.name;
    const walk = (groups, parentPath) => {
        for (const group of groups || []) {
            const groupPath = parentPath ? `${parentPath}/${group.dir}` : group.dir;
            const hit = (group.files || []).find(f => `${groupPath}/${f.name}` === path);
            if (hit) return hit.title || hit.name;
            const childHit = walk(group.children, groupPath);
            if (childHit !== null) return childHit;
        }
        return null;
    };
    return walk(_knowledgeTreeData, '');
}

// Open every ancestor group of the given file path so it is visible.
function _expandKnowledgeGroupFor(path) {
    if (!path || !path.includes('/')) return;
    const target = document.querySelector(`.knowledge-tree-file[data-path="${CSS.escape(path)}"]`);
    let node = target ? target.closest('.knowledge-tree-group') : null;
    while (node) {
        node.classList.add('open');
        node = node.parentElement ? node.parentElement.closest('.knowledge-tree-group') : null;
    }
}

function renderKnowledgeTree(tree, rootFilesOrFilter, filter) {
    const container = document.getElementById('knowledge-tree');
    container.innerHTML = '';
    let rootFiles, lowerFilter;
    if (typeof rootFilesOrFilter === 'string') {
        rootFiles = _knowledgeRootFiles;
        lowerFilter = (rootFilesOrFilter || '').toLowerCase();
    } else {
        rootFiles = rootFilesOrFilter || _knowledgeRootFiles;
        lowerFilter = (filter || '').toLowerCase();
    }
    (rootFiles || []).forEach(f => {
        if (lowerFilter && !f.title.toLowerCase().includes(lowerFilter) && !f.name.toLowerCase().includes(lowerFilter)) return;
        const fbtn = document.createElement('button');
        fbtn.className = 'knowledge-tree-file' + (_knowledgeCurrentFile === f.name ? ' active' : '');
        fbtn.dataset.path = f.name;
        fbtn.innerHTML = `<i class="fas fa-file-lines text-[10px] text-slate-400"></i><span class="truncate">${escapeHtml(f.title)}</span>${_knowledgeFileActions(f.name)}`;
        fbtn.onclick = () => openKnowledgeFile(f.name, f.title);
        container.appendChild(fbtn);
    });
    _renderKnowledgeGroups(container, tree, '', lowerFilter, 0);
}

function _renderKnowledgeGroups(container, groups, parentPath, lowerFilter, depth) {
    const indent = depth * 12;
    groups.forEach(group => {
        const groupPath = parentPath ? parentPath + '/' + group.dir : group.dir;
        const files = (group.files || []).filter(f =>
            !lowerFilter || f.title.toLowerCase().includes(lowerFilter) || f.name.toLowerCase().includes(lowerFilter)
        );
        const children = group.children || [];
        const hasMatchingChildren = lowerFilter ? _hasFilterMatch(children, lowerFilter) : children.length > 0;
        if (files.length === 0 && !hasMatchingChildren && lowerFilter) return;

        const div = document.createElement('div');
        div.className = 'knowledge-tree-group open';

        const fileCount = _countFiles(group);
        const btn = document.createElement('button');
        btn.className = 'knowledge-tree-group-btn';
        btn.style.paddingLeft = (8 + indent) + 'px';
        btn.innerHTML = `<i class="fas fa-chevron-right chevron"></i><i class="fas fa-folder text-amber-400 text-[11px]"></i><span>${escapeHtml(group.dir)}</span><span class="ml-auto text-[10px] text-slate-400">${fileCount}</span>${_knowledgeCategoryActions(groupPath)}`;
        btn.onclick = () => div.classList.toggle('open');
        div.appendChild(btn);

        const items = document.createElement('div');
        items.className = 'knowledge-tree-group-items';
        files.forEach(f => {
            const fbtn = document.createElement('button');
            const fpath = groupPath + '/' + f.name;
            fbtn.className = 'knowledge-tree-file' + (_knowledgeCurrentFile === fpath ? ' active' : '');
            fbtn.dataset.path = fpath;
            fbtn.style.paddingLeft = (24 + indent) + 'px';
            fbtn.innerHTML = `<i class="fas fa-file-lines text-[10px] text-slate-400"></i><span class="truncate">${escapeHtml(f.title)}</span>${_knowledgeFileActions(fpath)}`;
            fbtn.onclick = () => openKnowledgeFile(fpath, f.title);
            items.appendChild(fbtn);
        });
        if (children.length > 0) {
            _renderKnowledgeGroups(items, children, groupPath, lowerFilter, depth + 1);
        }
        div.appendChild(items);
        container.appendChild(div);
    });
}

function _knowledgeActionButton(icon, title, handler) {
    const danger = icon === 'fa-trash' ? ' danger' : '';
    return `<span role="button" tabindex="0" title="${escapeHtml(title)}" onclick="event.stopPropagation();${handler}" class="knowledge-action${danger}"><i class="fas ${icon}"></i></span>`;
}

function _knowledgeFileActions(path) {
    if (path === 'index.md' || path === 'log.md') return '';
    const value = JSON.stringify(path).replace(/"/g, '&quot;');
    return `<span class="knowledge-actions">${_knowledgeActionButton('fa-arrow-right-arrow-left', '移动', `moveKnowledgeDocument(${value})`)}${_knowledgeActionButton('fa-trash', '删除', `deleteKnowledgeDocument(${value})`)}</span>`;
}

function _knowledgeCategoryActions(path) {
    const value = JSON.stringify(path).replace(/"/g, '&quot;');
    return `<span class="knowledge-actions">${_knowledgeActionButton('fa-pen', '重命名', `renameKnowledgeCategory(${value})`)}${_knowledgeActionButton('fa-trash', '删除', `deleteKnowledgeCategory(${value})`)}</span>`;
}

async function dispatchKnowledgeAction(action, payload, openPathResolver) {
    _setKnowledgeStatus(currentLang === 'zh' ? '处理中...' : 'Working...', false, true);
    try {
        const response = await fetch('/api/knowledge/action', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({action, payload, agent_id: viewingKnowledgeAgentId()}),
        });
        const result = await response.json();
        if (result.status !== 'success') {
            _setKnowledgeStatus(result.message || (currentLang === 'zh' ? '操作失败' : 'Operation failed'), true);
            loadKnowledgeView();
            return null;
        }
        _setKnowledgeStatus(_knowledgeResultMessage(action, result.payload), false);
        // Optionally auto-open the affected file after the tree refreshes.
        const openPath = openPathResolver ? openPathResolver(result.payload) : null;
        loadKnowledgeView(openPath || undefined);
        return result.payload;
    } catch (error) {
        _setKnowledgeStatus(currentLang === 'zh' ? '请求失败，请稍后重试' : 'Request failed, please try again', true);
        return null;
    }
}

function _setKnowledgeStatus(message, isError, persistent) {
    const el = document.getElementById('knowledge-action-status');
    el.textContent = message;
    el.className = `text-xs transition-opacity duration-200 ${isError ? 'text-red-500' : 'text-primary-500'}`;
    el.classList.remove('opacity-0');
    clearTimeout(el._hideTimer);
    if (!persistent) el._hideTimer = setTimeout(() => el.classList.add('opacity-0'), 3500);
}

function _knowledgeResultMessage(action, payload) {
    if (currentLang !== 'zh') {
        return action === 'create_category' ? 'Category created' :
            action === 'create_document' ? 'Document created' :
            action === 'rename_category' ? 'Category renamed' :
            action === 'delete_category' ? 'Category deleted' :
            action === 'import_documents' ? `${payload?.imported || 0} imported · ${payload?.skipped || 0} skipped · ${payload?.failed || 0} failed` :
            action === 'move_documents' ? `${payload?.moved || 0} document moved` :
            `${payload?.deleted || 0} document deleted`;
    }
    return action === 'create_category' ? '分类已创建' :
        action === 'create_document' ? '文档已创建' :
        action === 'rename_category' ? '分类已重命名' :
        action === 'delete_category' ? '分类已删除' :
        action === 'import_documents' ? `导入 ${payload?.imported || 0} 个，跳过 ${payload?.skipped || 0} 个，失败 ${payload?.failed || 0} 个` :
        action === 'move_documents' ? `已移动 ${payload?.moved || 0} 个文档` :
        `已删除 ${payload?.deleted || 0} 个文档`;
}

function _knowledgeCategoryPaths(groups, parent = '') {
    const paths = [];
    for (const group of groups || []) {
        const path = parent ? `${parent}/${group.dir}` : group.dir;
        paths.push(path, ..._knowledgeCategoryPaths(group.children || [], path));
    }
    return paths;
}

function openKnowledgeDialog(options) {
    const overlay = document.getElementById('knowledge-dialog-overlay');
    const card = document.getElementById('knowledge-dialog-card');
    const input = document.getElementById('knowledge-dialog-input');
    const select = document.getElementById('knowledge-dialog-select');
    const textarea = document.getElementById('knowledge-dialog-textarea');
    const documentForm = document.getElementById('knowledge-document-form');
    const documentFilename = document.getElementById('knowledge-document-filename');
    const documentContent = document.getElementById('knowledge-document-content');
    const templateBtn = document.getElementById('knowledge-document-template');
    const documentPathPreview = document.getElementById('knowledge-document-path-preview');
    const submit = document.getElementById('knowledge-dialog-submit');
    const cancel = document.getElementById('knowledge-dialog-cancel');
    document.getElementById('knowledge-dialog-title').textContent = options.title;
    document.getElementById('knowledge-dialog-subtitle').textContent = options.subtitle || '';
    document.getElementById('knowledge-dialog-label').textContent = options.label;
    document.getElementById('knowledge-dialog-hint').textContent = options.hint || '';
    document.getElementById('knowledge-dialog-error').classList.add('hidden');
    document.getElementById('knowledge-dialog-icon').className = `fas ${options.icon || 'fa-folder'} text-emerald-500`;
    card.classList.toggle('knowledge-document-dialog', options.type === 'document');
    input.classList.toggle('hidden', options.type === 'select' || options.type === 'textarea' || options.type === 'document');
    select.classList.toggle('hidden', options.type !== 'select');
    textarea.classList.toggle('hidden', options.type !== 'textarea');
    documentForm.classList.toggle('hidden', options.type !== 'document');
    input.value = options.value || '';
    textarea.value = options.value || '';
    documentFilename.value = options.filename || '';
    documentContent.value = options.content || '';
    document.getElementById('knowledge-document-category-label').textContent = currentLang === 'zh' ? '目标分类' : 'Destination category';
    documentPathPreview.textContent = options.category
        ? `knowledge/${options.category}/`
        : 'knowledge/';
    documentFilename.oninput = null;
    document.getElementById('knowledge-document-filename-label').textContent = currentLang === 'zh' ? '文件名' : 'Filename';
    document.getElementById('knowledge-document-content-label').textContent = currentLang === 'zh' ? 'Markdown 内容' : 'Markdown content';
    templateBtn.textContent = currentLang === 'zh' ? '插入模板' : 'Insert template';
    templateBtn.onclick = () => {
        if (documentContent.value.trim()) return;
        const title = (documentFilename.value || 'untitled').replace(/\.md$/i, '');
        documentContent.value = currentLang === 'zh'
            ? `# ${title}\n\n## 摘要\n\n\n## 关键点\n\n- \n\n## 参考\n\n`
            : `# ${title}\n\n## Summary\n\n\n## Key points\n\n- \n\n## References\n\n`;
        documentContent.focus();
    };
    if (options.type === 'select') {
        // Use the shared custom dropdown component instead of a native
        // <select> so the arrow / menu match the rest of the console.
        const ddOptions = (options.choices || []).map(value => ({ value, label: value }));
        initDropdown(select, ddOptions, (options.choices || [])[0] || '', null);
    }
    submit.textContent = currentLang === 'zh' ? '确定' : 'Confirm';
    cancel.textContent = currentLang === 'zh' ? '取消' : 'Cancel';
    submit.disabled = options.type === 'select' && !(options.choices || []).length;

    const close = () => overlay.classList.add('hidden');
    const submitAction = async () => {
        const rawValue = options.type === 'select' ? getDropdownValue(select) :
            (options.type === 'textarea' ? textarea.value :
            (options.type === 'document' ? {
                filename: documentFilename.value.trim(),
                content: documentContent.value,
            } : input.value));
        const value = options.type === 'textarea' || options.type === 'document' ? rawValue : rawValue.trim();
        const error = options.validate ? options.validate(value) : (!value ? (currentLang === 'zh' ? '此项不能为空' : 'This field is required') : '');
        if (error) {
            const errorEl = document.getElementById('knowledge-dialog-error');
            errorEl.textContent = error;
            errorEl.classList.remove('hidden');
            return;
        }
        submit.disabled = true;
        const ok = await options.onSubmit(value);
        submit.disabled = false;
        if (ok !== null) close();
    };
    submit.onclick = submitAction;
    cancel.onclick = close;
    overlay.onclick = event => { if (event.target === overlay) close(); };
    input.onkeydown = event => { if (event.key === 'Enter') submitAction(); };
    overlay.classList.remove('hidden');
    setTimeout(() => (options.type === 'select' ? select : (options.type === 'textarea' ? textarea : (options.type === 'document' ? documentFilename : input))).focus(), 0);
}

function closeKnowledgeNewMenu() {
    const list = document.getElementById('knowledge-new-menu-list');
    if (list) list.classList.add('hidden');
    document.removeEventListener('click', _knowledgeNewMenuOutside, true);
}

function _knowledgeNewMenuOutside(event) {
    const menu = document.getElementById('knowledge-new-menu');
    if (menu && !menu.contains(event.target)) closeKnowledgeNewMenu();
}

function toggleKnowledgeNewMenu(event) {
    if (event) event.stopPropagation();
    const list = document.getElementById('knowledge-new-menu-list');
    if (!list) return;
    const willOpen = list.classList.contains('hidden');
    list.classList.toggle('hidden');
    if (willOpen) {
        document.addEventListener('click', _knowledgeNewMenuOutside, true);
    } else {
        document.removeEventListener('click', _knowledgeNewMenuOutside, true);
    }
}

// Every one of these ends in loadKnowledgeView(), which redraws the tree and
// with it the viewer, so an open text area does not survive them. Asked here,
// before the action's own dialog, rather than after the user has already
// confirmed a deletion that cannot be called off.
function createKnowledgeCategory() {
    if (!knowledgeEditor.guard(createKnowledgeCategory)) return;
    openKnowledgeDialog({
        title: currentLang === 'zh' ? '新建分类' : 'New category',
        subtitle: currentLang === 'zh' ? '分类会创建为 knowledge/ 下的目录' : 'Creates a directory under knowledge/',
        label: currentLang === 'zh' ? '分类路径' : 'Category path',
        hint: currentLang === 'zh' ? '支持嵌套路径，例如 research/ai' : 'Nested paths are supported, e.g. research/ai',
        icon: 'fa-folder-plus',
        onSubmit: path => dispatchKnowledgeAction('create_category', {path}),
    });
}

function createKnowledgeDocument() {
    if (!knowledgeEditor.guard(createKnowledgeDocument)) return;
    const categories = _knowledgeCategoryPaths(_knowledgeTreeData);
    if (!categories.length) {
        _setKnowledgeStatus(currentLang === 'zh' ? '请先创建分类' : 'Create a category first', true);
        return;
    }
    openKnowledgeDialog({
        title: currentLang === 'zh' ? '新建文档' : 'New document',
        subtitle: currentLang === 'zh' ? '先选择分类，然后输入文件名' : 'Choose a category, then enter a filename',
        label: currentLang === 'zh' ? '目标分类' : 'Destination category',
        type: 'select',
        choices: categories,
        icon: 'fa-file-circle-plus',
        onSubmit: category => {
            openKnowledgeDocumentEditor(category);
            return null;
        },
    });
}

function openKnowledgeDocumentEditor(category) {
    openKnowledgeDialog({
        title: currentLang === 'zh' ? '新建文档' : 'New document',
        subtitle: currentLang === 'zh' ? `保存到 ${category}` : `Save to ${category}`,
        label: '',
        hint: currentLang === 'zh' ? '文件名可省略 .md 后缀；保存后会自动同步索引。' : 'The .md suffix is optional. Index sync runs after saving.',
        type: 'document',
        category,
        filename: '',
        content: '',
        icon: 'fa-file-circle-plus',
        validate: value => {
            if (!value.filename) return currentLang === 'zh' ? '文件名不能为空' : 'Filename is required';
            if (/\.[^.]+$/i.test(value.filename) && !/\.md$/i.test(value.filename)) {
                return currentLang === 'zh' ? '新建文档仅支持 .md 文件名' : 'New documents must be .md files';
            }
            if (!value.content.trim()) return currentLang === 'zh' ? '内容不能为空' : 'Content is required';
            if (new Blob([value.content]).size > KNOWLEDGE_IMPORT_MAX_FILE_SIZE) {
                return currentLang === 'zh' ? '内容不能超过 10MB' : 'Content cannot exceed 10MB';
            }
            return '';
        },
        onSubmit: value => {
            const safeName = value.filename.endsWith('.md') ? value.filename : `${value.filename}.md`;
            return dispatchKnowledgeAction('create_document', {
                path: `${category}/${safeName}`,
                content: value.content,
                overwrite: false,
            }, payload => payload?.path || `${category}/${safeName}`);
        },
    });
}

function selectKnowledgeImportFiles() {
    const input = document.getElementById('knowledge-import-input');
    input.value = '';
    input.onchange = () => {
        if (input.files && input.files.length) openKnowledgeImportDialog(Array.from(input.files));
    };
    input.click();
}

function openKnowledgeImportDialog(files) {
    if (!knowledgeEditor.guard(() => openKnowledgeImportDialog(files))) return;
    const validationError = validateKnowledgeImportFiles(files);
    if (validationError) {
        _setKnowledgeStatus(validationError, true);
        return;
    }
    const choices = _knowledgeCategoryPaths(_knowledgeTreeData);
    openKnowledgeDialog({
        title: currentLang === 'zh' ? '导入文档' : 'Import documents',
        subtitle: currentLang === 'zh' ? `已选择 ${files.length} 个文件` : `${files.length} file(s) selected`,
        label: currentLang === 'zh' ? '目标分类' : 'Destination category',
        hint: choices.length ? (currentLang === 'zh' ? '支持 Markdown、TXT、PDF 与 Word；都会转成 Markdown 文档' : 'Markdown, TXT, PDF and Word are supported; each becomes a Markdown page.') :
            (currentLang === 'zh' ? '请先创建一个分类' : 'Create a category first'),
        type: 'select',
        choices,
        icon: 'fa-file-arrow-up',
        onSubmit: target => importKnowledgeDocuments(files, target),
    });
}

async function importKnowledgeDocuments(files, targetCategory) {
    const validationError = validateKnowledgeImportFiles(files);
    if (validationError) {
        _setKnowledgeStatus(validationError, true);
        return null;
    }
    const supported = files.filter(file => /\.(md|txt|pdf|docx)$/i.test(file.name || ''));
    if (!supported.length) {
        _setKnowledgeStatus(currentLang === 'zh' ? '请选择 .md、.txt、.pdf 或 .docx 文件' : 'Choose .md, .txt, .pdf or .docx files', true);
        return null;
    }
    const formData = new FormData();
    formData.append('target_category', targetCategory);
    formData.append('conflict_strategy', 'rename');
    supported.forEach(file => formData.append('files', file, file.name));
    _setKnowledgeStatus(currentLang === 'zh' ? '正在导入...' : 'Importing...', false, true);
    try {
        const response = await fetch(_kbUrl('/api/knowledge/import'), { method: 'POST', body: formData });
        const result = await response.json();
        if (result.status !== 'success') {
            _setKnowledgeStatus(result.message || (currentLang === 'zh' ? '导入失败' : 'Import failed'), true);
            loadKnowledgeView();
            return null;
        }
        _setKnowledgeStatus(_knowledgeResultMessage('import_documents', result.payload), false);
        // Auto-open the first successfully imported document.
        const firstImported = (result.payload?.results || []).find(item => item.status === 'imported');
        loadKnowledgeView(firstImported ? firstImported.path : undefined);
        return result.payload;
    } catch (error) {
        _setKnowledgeStatus(currentLang === 'zh' ? '导入请求失败' : 'Import request failed', true);
        return null;
    }
}

function validateKnowledgeImportFiles(files) {
    if (!files || !files.length) return currentLang === 'zh' ? '请选择文件' : 'Choose files';
    if (files.length > KNOWLEDGE_IMPORT_MAX_FILES) {
        return currentLang === 'zh' ? `一次最多导入 ${KNOWLEDGE_IMPORT_MAX_FILES} 个文件` : `Import at most ${KNOWLEDGE_IMPORT_MAX_FILES} files at a time`;
    }
    let total = 0;
    for (const file of files) {
        total += file.size || 0;
        if ((file.size || 0) > KNOWLEDGE_IMPORT_MAX_FILE_SIZE) {
            return currentLang === 'zh' ? `${file.name} 超过 10MB` : `${file.name} exceeds 10MB`;
        }
    }
    if (total > KNOWLEDGE_IMPORT_MAX_TOTAL_SIZE) {
        return currentLang === 'zh' ? '单次导入总大小不能超过 200MB' : 'Total import size cannot exceed 200MB';
    }
    return '';
}

let _knowledgeImportDropReady = false;
function initKnowledgeImportDropZone() {
    if (_knowledgeImportDropReady) return;
    const panel = document.getElementById('knowledge-panel-docs');
    if (!panel) return;
    _knowledgeImportDropReady = true;
    ['dragenter', 'dragover'].forEach(name => {
        panel.addEventListener(name, event => {
            if (!event.dataTransfer || !event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            panel.classList.add('knowledge-import-drag-over');
        });
    });
    ['dragleave', 'drop'].forEach(name => {
        panel.addEventListener(name, event => {
            if (event.type === 'drop') {
                event.preventDefault();
                const files = Array.from(event.dataTransfer?.files || []);
                if (files.length) openKnowledgeImportDialog(files);
            }
            panel.classList.remove('knowledge-import-drag-over');
        });
    });
}

function renameKnowledgeCategory(path) {
    if (!knowledgeEditor.guard(() => renameKnowledgeCategory(path))) return;
    openKnowledgeDialog({
        title: currentLang === 'zh' ? '重命名分类' : 'Rename category',
        subtitle: path,
        label: currentLang === 'zh' ? '新的分类路径' : 'New category path',
        value: path,
        icon: 'fa-pen',
        validate: value => value === path ? (currentLang === 'zh' ? '请输入不同的分类路径' : 'Enter a different category path') : '',
        onSubmit: newPath => dispatchKnowledgeAction('rename_category', {path, new_path: newPath}),
    });
}

function deleteKnowledgeCategory(path) {
    if (!knowledgeEditor.guard(() => deleteKnowledgeCategory(path))) return;
    showConfirmDialog({
        title: '删除分类',
        message: `确认删除“${path}”及其中全部文档？`,
        okText: t('confirm_yes'),
        cancelText: t('confirm_cancel'),
        onConfirm: () => dispatchKnowledgeAction('delete_category', {path, confirm: true}),
    });
}

function deleteKnowledgeDocument(path) {
    if (!knowledgeEditor.guard(() => deleteKnowledgeDocument(path))) return;
    showConfirmDialog({
        title: '删除文档',
        message: `确认删除“${path}”？`,
        okText: t('confirm_yes'),
        cancelText: t('confirm_cancel'),
        onConfirm: () => dispatchKnowledgeAction('delete_documents', {paths: [path]}),
    });
}

function moveKnowledgeDocument(path) {
    if (!knowledgeEditor.guard(() => moveKnowledgeDocument(path))) return;
    const currentCategory = path.includes('/') ? path.split('/').slice(0, -1).join('/') : '';
    const choices = _knowledgeCategoryPaths(_knowledgeTreeData).filter(value => value !== currentCategory);
    openKnowledgeDialog({
        title: currentLang === 'zh' ? '移动文档' : 'Move document',
        subtitle: path,
        label: currentLang === 'zh' ? '目标分类' : 'Destination category',
        hint: choices.length ? '' : (currentLang === 'zh' ? '请先创建其他分类' : 'Create another category first'),
        type: 'select',
        choices,
        icon: 'fa-arrow-right-arrow-left',
        onSubmit: target => dispatchKnowledgeAction('move_documents', {paths: [path], target_category: target}),
    });
}

function _hasFilterMatch(groups, lowerFilter) {
    for (const g of groups) {
        for (const f of (g.files || [])) {
            if (f.title.toLowerCase().includes(lowerFilter) || f.name.toLowerCase().includes(lowerFilter)) return true;
        }
        if (_hasFilterMatch(g.children || [], lowerFilter)) return true;
    }
    return false;
}

function _countFiles(group) {
    let count = (group.files || []).length;
    for (const child of (group.children || [])) {
        count += _countFiles(child);
    }
    return count;
}

function filterKnowledgeTree(query) {
    renderKnowledgeTree(_knowledgeTreeData, _knowledgeRootFiles, query);
}

function resolveKnowledgePath(currentFilePath, relativeHref) {
    // currentFilePath: e.g. "concepts/mcp-protocol.md"
    // relativeHref: e.g. "../entities/openai.md"
    const parts = currentFilePath.split('/');
    parts.pop(); // remove filename, keep directory
    const segments = [...parts, ...relativeHref.split('/')];
    const resolved = [];
    for (const seg of segments) {
        if (seg === '..') resolved.pop();
        else if (seg !== '.' && seg !== '') resolved.push(seg);
    }
    return resolved.join('/');
}

function bindKnowledgeLinks(container, currentFilePath) {
    container.querySelectorAll('a').forEach(a => {
        const href = a.getAttribute('href');
        if (!href || !href.endsWith('.md')) return;
        // Skip absolute URLs
        if (/^https?:\/\//.test(href)) return;

        a.addEventListener('click', (e) => {
            e.preventDefault();
            const resolved = resolveKnowledgePath(currentFilePath, href);
            const linkTitle = a.textContent.trim() || resolved.replace(/\.md$/, '').split('/').pop();
            openKnowledgeFile(resolved, linkTitle);
        });
        a.style.cursor = 'pointer';
        a.classList.add('text-primary-500', 'hover:underline');
    });
}

// Rewrite <img> srcs that are relative to the knowledge doc's directory into
// /api/file URLs, mirroring bindKnowledgeLinks for links. Runs on rendered
// DOM, so markdown syntax quoted inside code blocks is never touched. The
// lightbox onclick that renderMarkdown attached reads this.src at click time,
// so rewriting src alone keeps zoom working.
function bindKnowledgeImages(container, baseDir) {
    if (!baseDir) return;
    container.querySelectorAll('img').forEach(img => {
        const src = img.getAttribute('src');
        // Remote / data / site-absolute srcs resolve on their own.
        if (!src || /^(?:[a-z][\w+.-]*:|\/)/i.test(src)) return;
        const combined = `${baseDir}/${src.split('?')[0]}`;
        const segments = [];
        for (const seg of combined.split('/')) {
            if (seg === '..') segments.pop();
            else if (seg !== '.' && seg !== '') segments.push(seg);
        }
        // baseDir is an absolute posix path, so restore the leading slash the
        // split() dropped — /api/file rejects non-absolute paths.
        const resolved = (combined.startsWith('/') ? '/' : '') + segments.join('/');
        img.src = '/api/file?path=' + encodeURIComponent(resolved);
    });
}

/** Draw a knowledge page read-only, with its links and images resolved. */
function renderKnowledgeDoc(doc) {
    const bodyEl = document.getElementById('knowledge-viewer-body');
    if (!bodyEl) return;
    bodyEl.innerHTML = renderMarkdown(doc.content || '');
    applyHighlighting(bodyEl);
    bindKnowledgeLinks(bodyEl, doc.path);
    bindKnowledgeImages(bodyEl, doc.dir);
}

function openKnowledgeFile(path, title) {
    // Another document is about to take the viewer over, text area included.
    if (!knowledgeEditor.guard(() => openKnowledgeFile(path, title))) return;
    _knowledgeCurrentFile = path;
    // Update active state in tree via data-path
    document.querySelectorAll('.knowledge-tree-file').forEach(el => {
        el.classList.toggle('active', el.dataset.path === path);
    });

    // Immediately hide placeholder
    document.getElementById('knowledge-content-placeholder').classList.add('hidden');

    knowledgeReadDoc(path).then(data => {
        document.getElementById('knowledge-viewer-path').textContent = path;
        document.getElementById('knowledge-content-viewer').classList.remove('hidden');
        _knowledgeDocMeta = data.meta || {};
        // index.md / log.md are the Agent's system pages, not a lesson: their
        // names must not become the resources tab's unit chip.
        _knowledgeDocMetaTitle = ['index.md', 'log.md'].includes(path) ? '' : (title || path);
        // Seed the resources tab even while hidden, so switching to it later
        // shows the document just opened rather than the previous one.
        initKnowledgeResources({ reset: true });
        knowledgeEditor.open({
            path: path,
            title: title,
            content: data.content || '',
            // Absolute dir of the page, for resolving its relative image srcs.
            dir: data.dir,
            editable: !!data.editable,
        });

        // Mobile: hide sidebar, show content
        if (window.innerWidth < 768) {
            document.getElementById('knowledge-sidebar').classList.add('hidden');
        }
    }).catch(error => {
        // The viewer is still showing whatever was open before the click, and
        // the tree has already moved its highlight: say why it did not follow.
        _setKnowledgeStatus(currentLang === 'zh' ? '文档加载失败' : 'Failed to load document', true);
    });
}

function knowledgeMobileBack() {
    if (!knowledgeEditor.guard(knowledgeMobileBack)) return;
    knowledgeEditor.forget();
    document.getElementById('knowledge-sidebar').classList.remove('hidden');
    document.getElementById('knowledge-content-viewer').classList.add('hidden');
}

function switchKnowledgeTab(tab) {
    // The graph tab hides the documents panel, text area and all.
    if (tab !== _knowledgeTab && !knowledgeEditor.guard(() => switchKnowledgeTab(tab))) return;
    document.querySelectorAll('.knowledge-tab').forEach(el => el.classList.remove('active'));
    document.getElementById('knowledge-tab-' + tab).classList.add('active');
    _knowledgeTab = tab;
    _applyKnowledgePanels();
    if (tab === 'resources') initKnowledgeResources();
    routeNoteTab('knowledge', tab);
}

// The one place the empty state and the two tab panels are shown or hidden.
// With no pages the empty state stands alone and both panels stay hidden
// whichever tab is selected; the tab switcher used to unhide its panel
// regardless, which put the search box and an empty tree under the "no pages
// yet" guide. The graph is fetched the first time its panel is actually shown.
function _applyKnowledgePanels() {
    const emptyEl = document.getElementById('knowledge-empty');
    const docsPanel = document.getElementById('knowledge-panel-docs');
    const graphPanel = document.getElementById('knowledge-panel-graph');
    const resourcesPanel = document.getElementById('knowledge-panel-resources');
    const showDocs = _knowledgeHasPages && _knowledgeTab === 'docs';
    const showGraph = _knowledgeHasPages && _knowledgeTab === 'graph';
    // The resources tab is useful with an empty library (it is the first thing
    // a new teacher opens), so it is not gated on the base having pages.
    const showResources = _knowledgeTab === 'resources';

    emptyEl.classList.toggle('hidden', _knowledgeHasPages || showResources);
    docsPanel.classList.toggle('hidden', !showDocs);
    graphPanel.classList.toggle('hidden', !showGraph);
    resourcesPanel.classList.toggle('hidden', !showResources);
    if (showGraph && !_knowledgeGraphLoaded) loadKnowledgeGraph();
}

let _d3LoadPromise = null;

function ensureD3Loaded() {
    if (window.d3) return Promise.resolve(window.d3);
    if (_d3LoadPromise) return _d3LoadPromise;
    _d3LoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/assets/vendor/d3/d3.min.js';
        script.async = true;
        script.onload = () => resolve(window.d3);
        script.onerror = () => reject(new Error('Failed to load d3'));
        document.head.appendChild(script);
    });
    return _d3LoadPromise;
}

function loadKnowledgeGraph() {
    _knowledgeGraphLoaded = true;
    const container = document.getElementById('knowledge-graph-container');
    container.innerHTML = '<div class="flex items-center justify-center h-full text-slate-400 text-sm"><i class="fas fa-spinner fa-spin mr-2"></i>Loading graph...</div>';

    Promise.all([
        ensureD3Loaded(),
        fetch(_kbUrl('/api/knowledge/graph')).then(r => r.json()),
    ]).then(([, data]) => {
        const nodes = data.nodes || [];
        const links = data.links || [];
        if (nodes.length === 0) {
            container.innerHTML = `<div class="flex flex-col items-center justify-center h-full text-slate-400"><i class="fas fa-diagram-project text-3xl mb-3 opacity-40"></i><p class="text-sm">${t('knowledge_empty_hint')}</p></div>`;
            return;
        }
        container.innerHTML = '';
        renderKnowledgeGraph(container, nodes, links);
    }).catch(() => {
        container.innerHTML = '<div class="flex items-center justify-center h-full text-slate-400 text-sm">Failed to load graph</div>';
    });
}

function renderKnowledgeGraph(container, nodes, links) {
    const width = container.clientWidth;
    const height = container.clientHeight || 600;

    // Order categories by node count so the dominant cluster gets the most
    // salient palette entry. Ties break by name to keep colors stable.
    const catCount = {};
    nodes.forEach(n => { catCount[n.category] = (catCount[n.category] || 0) + 1; });
    const categories = Object.keys(catCount).sort(
        (a, b) => catCount[b] - catCount[a] || a.localeCompare(b)
    );
    const colorScale = d3.scaleOrdinal(d3.schemeTableau10).domain(categories);

    // Connection count for sizing
    const connCount = {};
    nodes.forEach(n => connCount[n.id] = 0);
    links.forEach(l => {
        connCount[l.source] = (connCount[l.source] || 0) + 1;
        connCount[l.target] = (connCount[l.target] || 0) + 1;
    });

    const svg = d3.select(container)
        .append('svg')
        .attr('width', width)
        .attr('height', height);

    const g = svg.append('g');

    // Zoom with adaptive label visibility
    let currentZoomScale = 1;
    // Set once the graph is fitted to the viewport. Labels hide below it, so
    // zooming out past the default view still declutters.
    let fittedScale = 1;
    const zoom = d3.zoom()
        .scaleExtent([0.2, 5])
        .on('zoom', (event) => {
            g.attr('transform', event.transform);
            currentZoomScale = event.transform.k;
            updateLabelVisibility();
        });
    svg.call(zoom);

    function updateLabelVisibility() {
        if (!label) return;
        // Fitting a graph of any size into the panel lands well below scale 1,
        // so a fixed threshold would hide every label in the default view.
        // Compare against the fitted scale instead, and keep the text a
        // constant size on screen — inside the zoomed <g>, that means dividing
        // by the scale.
        if (currentZoomScale < fittedScale * 0.9) {
            label.attr('opacity', 0);
            return;
        }
        label.attr('opacity', 1)
            .attr('font-size', 10 / currentZoomScale)
            .attr('dx', d => getNodeRadius(d) + 4 / currentZoomScale)
            .attr('dy', 3 / currentZoomScale);
    }

    const simulation = d3.forceSimulation(nodes)
        .force('link', d3.forceLink(links).id(d => d.id).distance(90))
        .force('charge', d3.forceManyBody().strength(-180))
        .force('center', d3.forceCenter(width / 2, height / 2))
        .force('x', d3.forceX(width / 2).strength(0.06))
        .force('y', d3.forceY(height / 2).strength(0.06))
        .force('collision', d3.forceCollide().radius(d => getNodeRadius(d) + 30));

    function getNodeRadius(d) {
        return Math.max(5, Math.min(16, 5 + (connCount[d.id] || 0) * 2));
    }

    const link = g.append('g')
        .selectAll('line')
        .data(links)
        .join('line')
        .attr('stroke', '#94a3b8')
        .attr('stroke-opacity', 0.3)
        .attr('stroke-width', 1);

    const node = g.append('g')
        .selectAll('circle')
        .data(nodes)
        .join('circle')
        .attr('r', d => getNodeRadius(d))
        .attr('fill', d => colorScale(d.category))
        .attr('stroke', '#fff')
        .attr('stroke-width', 1.5)
        .style('cursor', 'pointer')
        .call(d3.drag()
            .on('start', (event, d) => { if (!event.active) simulation.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
            .on('drag', (event, d) => { d.fx = event.x; d.fy = event.y; })
            .on('end', (event, d) => { if (!event.active) simulation.alphaTarget(0); d.fx = null; d.fy = null; })
        );

    const label = g.append('g')
        .selectAll('text')
        .data(nodes)
        .join('text')
        .text(d => d.label.length > 15 ? d.label.slice(0, 14) + '…' : d.label)
        .attr('font-size', 9)
        .attr('dx', d => getNodeRadius(d) + 4)
        .attr('dy', 3)
        .attr('fill', '#64748b')
        .style('pointer-events', 'none');

    // Tooltip
    const tooltip = document.createElement('div');
    tooltip.className = 'knowledge-graph-tooltip';
    container.style.position = 'relative';
    container.appendChild(tooltip);

    node.on('mouseover', (event, d) => {
        tooltip.textContent = d.label + ' (' + d.category + ')';
        tooltip.style.opacity = '1';
        tooltip.style.left = (event.offsetX + 12) + 'px';
        tooltip.style.top = (event.offsetY - 8) + 'px';
        // Highlight connections
        link.attr('stroke-opacity', l => (l.source.id === d.id || l.target.id === d.id) ? 0.8 : 0.1);
        node.attr('opacity', n => n.id === d.id || links.some(l => (l.source.id === d.id && l.target.id === n.id) || (l.target.id === d.id && l.source.id === n.id)) ? 1 : 0.2);
        label.attr('opacity', n => n.id === d.id || links.some(l => (l.source.id === d.id && l.target.id === n.id) || (l.target.id === d.id && l.source.id === n.id)) ? 1 : 0.1);
    }).on('mousemove', (event) => {
        tooltip.style.left = (event.offsetX + 12) + 'px';
        tooltip.style.top = (event.offsetY - 8) + 'px';
    }).on('mouseout', () => {
        tooltip.style.opacity = '0';
        link.attr('stroke-opacity', 0.3);
        node.attr('opacity', 1);
        label.attr('opacity', 1);
    }).on('click', (event, d) => {
        // Switch to docs tab and open the file
        switchKnowledgeTab('docs');
        openKnowledgeFile(d.id, d.label);
    });

    simulation.on('tick', () => {
        link.attr('x1', d => d.source.x).attr('y1', d => d.source.y)
            .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
        node.attr('cx', d => d.x).attr('cy', d => d.y);
        label.attr('x', d => d.x).attr('y', d => d.y);
    });

    // Auto fit-to-view when simulation settles
    simulation.on('end', () => {
        const pad = 16;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        nodes.forEach(n => {
            if (n.x < x0) x0 = n.x;
            if (n.y < y0) y0 = n.y;
            if (n.x > x1) x1 = n.x;
            if (n.y > y1) y1 = n.y;
        });
        const bw = x1 - x0 + pad * 2;
        const bh = y1 - y0 + pad * 2;
        if (bw > 0 && bh > 0) {
            const scale = Math.min(width / bw, height / bh, 4);
            fittedScale = scale;
            const tx = width / 2 - (x0 + x1) / 2 * scale;
            const ty = height / 2 - (y0 + y1) / 2 * scale;
            svg.transition().duration(500).call(
                zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale)
            );
        }
    });

    // Legend
    const legendDiv = document.createElement('div');
    legendDiv.className = 'knowledge-graph-legend';
    categories.forEach(cat => {
        const item = document.createElement('span');
        item.className = 'knowledge-graph-legend-item';
        item.innerHTML = `<span class="knowledge-graph-legend-dot" style="background:${colorScale(cat)}"></span>${escapeHtml(cat)}`;
        legendDiv.appendChild(item);
    });
    container.appendChild(legendDiv);
}



// =====================================================================
// Knowledge — body/title search (server-side, grows beyond the tree filter)
// =====================================================================

function onKnowledgeSearchInput(value) {
    clearTimeout(_knowledgeSearchTimer);
    const query = (value || '').trim();
    if (!query) {
        _knowledgeSearchSeq++;
        document.getElementById('knowledge-search-results').classList.add('hidden');
        document.getElementById('knowledge-tree').classList.remove('hidden');
        return;
    }
    _knowledgeSearchTimer = setTimeout(() => searchKnowledgeDocs(query), 220);
}

async function searchKnowledgeDocs(query) {
    const seq = ++_knowledgeSearchSeq;
    const resultsEl = document.getElementById('knowledge-search-results');
    const treeEl = document.getElementById('knowledge-tree');
    treeEl.classList.add('hidden');
    resultsEl.classList.remove('hidden');
    resultsEl.innerHTML = `<p class="px-2 py-3 text-xs text-slate-400">${escapeHtml(t('knowledge_res_searching'))}</p>`;
    try {
        const data = await fetch(_kbUrl(
            `/api/knowledge/search?q=${encodeURIComponent(query)}&limit=20`
        )).then(r => r.json());
        if (seq !== _knowledgeSearchSeq) return;
        renderKnowledgeSearchResults(query, data.items || []);
    } catch (error) {
        if (seq !== _knowledgeSearchSeq) return;
        resultsEl.innerHTML = `<p class="px-2 py-3 text-xs text-red-500">${escapeHtml(t('knowledge_res_search_failed'))}</p>`;
    }
}

function renderKnowledgeSearchResults(query, items) {
    const resultsEl = document.getElementById('knowledge-search-results');
    if (!items.length) {
        resultsEl.innerHTML = `<p class="px-2 py-3 text-xs text-slate-400">${escapeHtml(t('knowledge_res_no_results'))}</p>`;
        return;
    }
    resultsEl.innerHTML = '';
    items.forEach(item => {
        const btn = document.createElement('button');
        btn.className = 'knowledge-search-result';
        const tags = [item.subject, item.grade, item.edition, item.unit].filter(Boolean)
            .map(escapeHtml).join(' · ');
        btn.innerHTML = `<span class="block text-xs font-medium text-slate-700 dark:text-slate-200 truncate">${escapeHtml(item.title || item.path)}</span>`
            + `<span class="block text-[10px] text-slate-400 dark:text-slate-500 truncate font-mono">${escapeHtml(item.path)}</span>`
            + (item.excerpt ? `<span class="block text-[11px] text-slate-500 dark:text-slate-400 knowledge-search-excerpt">${escapeHtml(item.excerpt)}</span>` : '')
            + (tags ? `<span class="block text-[10px] text-primary-500 truncate">${tags}</span>` : '');
        btn.onclick = () => {
            const input = document.getElementById('knowledge-search');
            if (input) input.value = '';
            onKnowledgeSearchInput('');
            openKnowledgeFile(item.path, item.title || item.path);
        };
        resultsEl.appendChild(btn);
    });
}

// =====================================================================
// Knowledge — resources tab
//
// Cards hand a search phrase to a third-party site in a new tab. Nothing here
// fetches, embeds or caches that site: the page keeps working offline because
// no third-party request is made while rendering.
// =====================================================================

const KNOWLEDGE_RES_RECENT_KEY = 'cow_kb_res_recent';
const KNOWLEDGE_RES_SKIP_KEY = 'cow_kb_res_confirm_skip';
const KNOWLEDGE_RES_LAST_KEY = 'cow_kb_res_last';

let _knowledgeResState = null;
let _knowledgeResPending = null;
let _knowledgeResKeywordTouched = false;

function _loadKnowledgeResLast() {
    try {
        return JSON.parse(localStorage.getItem(KNOWLEDGE_RES_LAST_KEY) || '{}') || {};
    } catch (error) {
        return {};
    }
}

function _loadKnowledgeResRecent() {
    try {
        const value = JSON.parse(localStorage.getItem(KNOWLEDGE_RES_RECENT_KEY) || '[]');
        return Array.isArray(value) ? value : [];
    } catch (error) {
        return [];
    }
}

function _saveKnowledgeResRecent(list) {
    try {
        localStorage.setItem(KNOWLEDGE_RES_RECENT_KEY, JSON.stringify(list.slice(0, 10)));
    } catch (error) {
        /* Storage may be full or disabled; the tab still works. */
    }
}

/** Seed the tab from the open document, then the last choice, then defaults. */
function initKnowledgeResources(options) {
    const reset = !!(options && options.reset);
    const last = _loadKnowledgeResLast();
    if (!_knowledgeResState || reset) {
        const meta = _knowledgeDocMeta || {};
        _knowledgeResState = {
            subject: meta.subject || last.subject || KNOWLEDGE_RES_DEFAULTS.subject,
            grade: meta.grade || last.grade || KNOWLEDGE_RES_DEFAULTS.grade,
            edition: meta.edition || last.edition || KNOWLEDGE_RES_DEFAULTS.edition,
            unit: meta.unit || '',
        };
        if (!meta.unit && _knowledgeDocMetaTitle) {
            // No explicit unit: the file name is the best weak match the
            // design allows (no new front-matter fields).
            _knowledgeResState.unit = _knowledgeDocMetaTitle.replace(/\.md$/i, '');
        }
        _knowledgeResKeywordTouched = false;
    }
    renderKnowledgeResources();
}

function _knowledgeResKeyword() {
    const input = document.getElementById('knowledge-res-keyword');
    if (input && _knowledgeResKeywordTouched) return input.value.trim();
    return knowledgeResKeyword(_knowledgeResState);
}

function renderKnowledgeResources() {
    const state = _knowledgeResState || {};
    const subjectEl = document.getElementById('knowledge-res-subject');
    if (!subjectEl) return;
    subjectEl.value = state.subject || '';
    document.getElementById('knowledge-res-grade').value = state.grade || '';
    document.getElementById('knowledge-res-edition').value = state.edition || '';
    document.getElementById('knowledge-res-unit').value = state.unit || '';
    document.getElementById('knowledge-res-keyword').value = knowledgeResKeyword(state);
    const docLabel = document.getElementById('knowledge-res-doc-label');
    if (docLabel) {
        docLabel.textContent = _knowledgeCurrentFile
            ? `${t('knowledge_res_current_doc')}${_knowledgeCurrentFile}`
            : t('knowledge_res_no_doc');
    }
    renderKnowledgeResCards();
    renderKnowledgeResRecent();
}

function _knowledgeResFieldChanged(field, value) {
    if (!_knowledgeResState) _knowledgeResState = {};
    _knowledgeResState[field] = (value || '').trim();
    _knowledgeResKeywordTouched = false;
    document.getElementById('knowledge-res-keyword').value = knowledgeResKeyword(_knowledgeResState);
    localStorage.setItem(KNOWLEDGE_RES_LAST_KEY, JSON.stringify({
        subject: _knowledgeResState.subject || '',
        grade: _knowledgeResState.grade || '',
        edition: _knowledgeResState.edition || '',
    }));
    renderKnowledgeResCards();
}

function renderKnowledgeResCards() {
    const container = document.getElementById('knowledge-res-cards');
    if (!container) return;
    const state = _knowledgeResState || {};
    const keyword = _knowledgeResKeyword();
    container.innerHTML = '';
    KNOWLEDGE_RES_SITES.forEach(site => {
        const card = document.createElement('div');
        card.className = 'knowledge-res-card';
        card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
                <h4 class="text-sm font-semibold text-slate-700 dark:text-slate-200">${escapeHtml(site.name)}</h4>
                <span class="knowledge-res-badge">${escapeHtml(t('knowledge_res_external'))}</span>
            </div>
            <p class="text-[11px] text-slate-400 dark:text-slate-500 mt-1">${escapeHtml(site.host)}</p>
            <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">${escapeHtml(t('knowledge_res_card_hint'))}</p>
            <div class="flex items-center gap-2 mt-3">
                <button class="flex-1 px-2.5 py-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 text-white text-xs font-medium cursor-pointer transition-colors"
                        onclick="openKnowledgeResSite('${site.id}')">${escapeHtml(t('knowledge_res_open'))}</button>
                <button class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer transition-colors"
                        onclick="copyKnowledgeResKeyword()">${escapeHtml(t('knowledge_res_copy_short'))}</button>
            </div>
            <p class="text-[10px] text-slate-400 dark:text-slate-500 mt-2">${escapeHtml(t('knowledge_res_provided').replace('{site}', site.name))}</p>`;
        container.appendChild(card);
    });
    const copyBtn = document.getElementById('knowledge-res-copy');
    if (copyBtn) copyBtn.title = keyword;
}

function renderKnowledgeResRecent() {
    const container = document.getElementById('knowledge-res-recent');
    if (!container) return;
    const recent = _loadKnowledgeResRecent();
    const clearBtn = document.getElementById('knowledge-res-recent-clear');
    if (clearBtn) clearBtn.classList.toggle('hidden', !recent.length);
    if (!recent.length) {
        container.innerHTML = `<p class="text-[11px] text-slate-400 dark:text-slate-500">${escapeHtml(t('knowledge_res_recent_empty'))}</p>`;
        return;
    }
    container.innerHTML = '';
    knowledgeResGroupRecent(recent).forEach(group => {
        const section = document.createElement('div');
        section.innerHTML = `<p class="text-[10px] font-medium text-slate-400 dark:text-slate-500 mb-1">${escapeHtml(group.subject)}</p>`;
        group.items.forEach(item => {
            const site = KNOWLEDGE_RES_SITES.find(s => s.id === item.site);
            const btn = document.createElement('button');
            btn.className = 'knowledge-res-recent-item';
            btn.innerHTML = `<span class="truncate">${escapeHtml(item.keyword)}</span>`
                + `<span class="text-[10px] text-slate-400 flex-shrink-0 ml-2">${escapeHtml(site ? site.name : item.site)}</span>`;
            btn.onclick = () => reopenKnowledgeResRecent(item);
            section.appendChild(btn);
        });
        container.appendChild(section);
    });
}

function clearKnowledgeResRecent() {
    _saveKnowledgeResRecent([]);
    renderKnowledgeResRecent();
}

function _knowledgeResSiteUrl(siteId, keyword, subject) {
    const site = KNOWLEDGE_RES_SITES.find(s => s.id === siteId);
    if (!site) return '';
    const state = _knowledgeResState || {};
    const forSite = knowledgeResKeywordForSite(siteId, keyword, state.edition);
    return knowledgeResUrl(siteId, forSite, subject || state.subject);
}

function openKnowledgeResSite(siteId) {
    const keyword = _knowledgeResKeyword();
    if (!keyword) {
        _setKnowledgeStatus(t('knowledge_res_keyword_required'), true);
        return;
    }
    const url = _knowledgeResSiteUrl(siteId, keyword, (_knowledgeResState || {}).subject);
    if (!url) return;
    _knowledgeResPending = { site: siteId, keyword, url, subject: (_knowledgeResState || {}).subject || '' };
    if (localStorage.getItem(KNOWLEDGE_RES_SKIP_KEY) === '1') {
        _knowledgeResOpenPending();
        return;
    }
    const overlay = document.getElementById('knowledge-res-confirm');
    const text = document.getElementById('knowledge-res-confirm-text');
    const site = KNOWLEDGE_RES_SITES.find(s => s.id === siteId);
    if (text) {
        text.textContent = t('knowledge_res_leave_msg').replace('{site}', site ? site.name : siteId);
    }
    const skip = document.getElementById('knowledge-res-confirm-skip');
    if (skip) skip.checked = false;
    overlay.classList.remove('hidden');
}

function closeKnowledgeResConfirm() {
    const overlay = document.getElementById('knowledge-res-confirm');
    if (overlay) overlay.classList.add('hidden');
    _knowledgeResPending = null;
}

function confirmKnowledgeResOpen() {
    const skip = document.getElementById('knowledge-res-confirm-skip');
    if (skip && skip.checked) {
        try { localStorage.setItem(KNOWLEDGE_RES_SKIP_KEY, '1'); } catch (error) { /* ignore */ }
    }
    _knowledgeResOpenPending();
}

function _knowledgeResOpenPending() {
    const pending = _knowledgeResPending;
    if (!pending) return;
    try {
        window.open(pending.url, '_blank', 'noopener');
    } catch (error) {
        /* Popup blocked; the copy button is the documented fallback. */
    }
    _saveKnowledgeResRecent(knowledgeResPushRecent(_loadKnowledgeResRecent(), {
        site: pending.site,
        keyword: pending.keyword,
        subject: pending.subject,
        at: Date.now(),
    }));
    renderKnowledgeResRecent();
    closeKnowledgeResConfirm();
}

function reopenKnowledgeResRecent(item) {
    if (!item || !item.site) return;
    if (!_knowledgeResState) _knowledgeResState = {};
    if (item.subject) _knowledgeResState.subject = item.subject;
    _knowledgeResKeywordTouched = true;
    document.getElementById('knowledge-res-keyword').value = item.keyword || '';
    renderKnowledgeResCards();
    openKnowledgeResSite(item.site);
}

function copyKnowledgeResKeyword() {
    const keyword = _knowledgeResKeyword();
    if (!keyword) {
        _setKnowledgeStatus(t('knowledge_res_keyword_required'), true);
        return;
    }
    const done = () => _setKnowledgeStatus(t('knowledge_res_copied'), false);
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(keyword).then(done).catch(() => _fallbackKnowledgeResCopy(keyword, done));
    } else {
        _fallbackKnowledgeResCopy(keyword, done);
    }
}

function _fallbackKnowledgeResCopy(keyword, done) {
    const area = document.createElement('textarea');
    area.value = keyword;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); done(); } catch (error) { /* ignore */ }
    document.body.removeChild(area);
}

// Field wiring. Scripts are deferred, so the panel exists by the time this runs.
(function bindKnowledgeResources() {
    const fields = {
        'knowledge-res-subject': 'subject',
        'knowledge-res-grade': 'grade',
        'knowledge-res-edition': 'edition',
        'knowledge-res-unit': 'unit',
    };
    Object.keys(fields).forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => _knowledgeResFieldChanged(fields[id], el.value));
    });
    const keywordEl = document.getElementById('knowledge-res-keyword');
    if (keywordEl) {
        keywordEl.addEventListener('input', () => {
            _knowledgeResKeywordTouched = true;
            renderKnowledgeResCards();
        });
    }
})();
