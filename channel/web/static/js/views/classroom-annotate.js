/* Classroom annotation for the browser console.
 *
 * The console is vanilla JS with no React runtime. @excalidraw/excalidraw
 * 0.18 ships only an ESM bundle that needs React and ~13MB of CJK fonts, so
 * embedding it would break the 8MB/no-CDN rule. This layer is the documented
 * fallback: pen / arrow / eraser / undo / clear / PNG export on one canvas,
 * persisted as a standard `.excalidraw` document per page.
 *
 * Loaded after classroom.js and driven through window.ClassroomAnnotator. */

(function () {
    'use strict';

    var PAGE_W = 1280;
    var PAGE_H = 720;
    var COLORS = ['#e03131', '#1c7ed6', '#2f9e44', '#f08c00', '#6741d9'];
    var SAVE_DELAY = 800;

    var state = null;

    function _label(key, fallback) {
        return typeof t === 'function' ? t(key) || fallback : fallback;
    }

    function _target() {
        return typeof clsTarget !== 'undefined' && clsTarget && clsTarget.url ? clsTarget : null;
    }

    function _currentPage() {
        return (typeof clsPage === 'number' ? clsPage : 0) + 1;
    }

    function _status(text, isError) {
        if (typeof _clsStatus === 'function') _clsStatus(text, isError);
    }

    function _agentId() {
        return typeof activeAgentId === 'string' ? activeAgentId : '';
    }

    function _clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function _newId() {
        return 'anno-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    }

    /* ---- geometry ------------------------------------------------------ */

    function _distance(p, a, b) {
        var dx = b.x - a.x;
        var dy = b.y - a.y;
        if (!dx && !dy) return Math.hypot(p.x - a.x, p.y - a.y);
        var t0 = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
        t0 = Math.max(0, Math.min(1, t0));
        return Math.hypot(p.x - (a.x + t0 * dx), p.y - (a.y + t0 * dy));
    }

    function hitShape(shape, point, radius) {
        var points = shape.points || [];
        if (!points.length) return false;
        if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y) <= radius;
        for (var i = 1; i < points.length; i++) {
            if (_distance(point, points[i - 1], points[i]) <= radius) return true;
        }
        return false;
    }

    /* ---- Excalidraw document <-> canvas shapes ------------------------- */

    function sceneFromShapes(shapes, foreign) {
        var elements = (shapes || []).map(function (shape) {
            var points = shape.points || [];
            var xs = points.map(function (p) { return p.x; });
            var ys = points.map(function (p) { return p.y; });
            var x = xs.length ? Math.min.apply(null, xs) : 0;
            var y = ys.length ? Math.min.apply(null, ys) : 0;
            var width = xs.length ? Math.max.apply(null, xs) - x : 1;
            var height = ys.length ? Math.max.apply(null, ys) - y : 1;
            var arrow = shape.tool === 'arrow';
            return {
                id: shape.id,
                type: arrow ? 'arrow' : 'freedraw',
                x: x,
                y: y,
                width: Math.max(1, width),
                height: Math.max(1, height),
                angle: 0,
                strokeColor: shape.color,
                backgroundColor: 'transparent',
                fillStyle: 'solid',
                strokeWidth: shape.width || 3,
                strokeStyle: 'solid',
                roughness: 1,
                opacity: 100,
                groupIds: [],
                frameId: null,
                roundness: null,
                seed: shape.seed || 1,
                version: 1,
                versionNonce: shape.seed || 1,
                isDeleted: false,
                boundElements: null,
                updated: Date.now(),
                link: null,
                locked: false,
                points: points.map(function (p) { return [p.x - x, p.y - y]; }),
                pressures: arrow ? [] : points.map(function () { return 0.5; }),
                simulatePressure: !arrow,
                lastCommittedPoint: null,
                customData: { tool: shape.tool },
                startBinding: arrow ? null : undefined,
                endBinding: arrow ? null : undefined,
                startArrowhead: arrow ? null : undefined,
                endArrowhead: arrow ? 'arrow' : undefined
            };
        });
        return {
            type: 'excalidraw',
            version: 2,
            source: 'cowagent-classroom-canvas',
            elements: elements.concat(foreign || []),
            appState: { viewBackgroundColor: 'transparent' }
        };
    }

    function shapesFromScene(scene) {
        var shapes = [];
        var foreign = [];
        var elements = scene && Array.isArray(scene.elements) ? scene.elements : [];
        elements.forEach(function (el) {
            if (!el || el.isDeleted) return;
            var raw = Array.isArray(el.points) ? el.points : [];
            var points = raw.filter(Array.isArray).map(function (p) {
                return { x: (Number(p[0]) || 0) + (Number(el.x) || 0), y: (Number(p[1]) || 0) + (Number(el.y) || 0) };
            });
            if ((el.type === 'freedraw' || el.type === 'arrow' || el.type === 'line') && points.length) {
                shapes.push({
                    id: el.id || _newId(),
                    tool: el.type === 'freedraw' ? 'pen' : 'arrow',
                    color: el.strokeColor || COLORS[0],
                    width: Number(el.strokeWidth) || 3,
                    points: points,
                    seed: Number(el.seed) || 1
                });
            } else {
                foreign.push(el);
            }
        });
        return { shapes: shapes, foreign: foreign };
    }

    function sceneHasMarks(scene) {
        return !!scene && Array.isArray(scene.elements) && scene.elements.some(function (el) {
            return el && !el.isDeleted;
        });
    }

    /* ---- canvas -------------------------------------------------------- */

    function _point(evt, canvas) {
        var rect = canvas.getBoundingClientRect();
        return {
            x: (evt.clientX - rect.left) * PAGE_W / (rect.width || PAGE_W),
            y: (evt.clientY - rect.top) * PAGE_H / (rect.height || PAGE_H)
        };
    }

    function _paint() {
        if (!state || !state.ctx) return;
        var ctx = state.ctx;
        ctx.clearRect(0, 0, PAGE_W, PAGE_H);
        state.shapes.forEach(function (shape) {
            var points = shape.points;
            if (!points.length) return;
            ctx.save();
            ctx.strokeStyle = shape.color;
            ctx.lineWidth = shape.width || 3;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(points[0].x, points[0].y);
            for (var i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
            ctx.stroke();
            if (shape.tool === 'arrow' && points.length > 1) {
                var end = points[points.length - 1];
                var prev = points[points.length - 2];
                var angle = Math.atan2(end.y - prev.y, end.x - prev.x);
                var size = 16 + (shape.width || 3) * 2;
                ctx.beginPath();
                ctx.moveTo(end.x, end.y);
                ctx.lineTo(end.x - size * Math.cos(angle - Math.PI / 6), end.y - size * Math.sin(angle - Math.PI / 6));
                ctx.moveTo(end.x, end.y);
                ctx.lineTo(end.x - size * Math.cos(angle + Math.PI / 6), end.y - size * Math.sin(angle + Math.PI / 6));
                ctx.stroke();
            }
            ctx.restore();
        });
    }

    function _syncTools() {
        if (!state || !state.layer) return;
        state.layer.querySelectorAll('[data-tool]').forEach(function (btn) {
            btn.classList.toggle('is-on', btn.getAttribute('data-tool') === state.tool);
        });
        state.layer.querySelectorAll('[data-color]').forEach(function (btn) {
            btn.classList.toggle('is-on', btn.getAttribute('data-color') === state.color);
        });
        state.canvas.style.cursor = state.tool === 'eraser' ? 'cell' : 'crosshair';
    }

    function _snapshot() {
        state.history.push(_clone(state.shapes));
        if (state.history.length > 40) state.history.shift();
    }

    function _scheduleSave() {
        if (!state) return;
        state.dirty = true;
        clearTimeout(state.timer);
        state.timer = setTimeout(function () { flush(); }, SAVE_DELAY);
    }

    function _saveScene(page) {
        if (!state) return;
        var scene = sceneFromShapes(state.shapes, state.foreign);
        state.scenes[page] = scene;
    }

    function _applyScene(raw) {
        var parsed = shapesFromScene(raw);
        state.shapes = parsed.shapes;
        state.foreign = parsed.foreign;
        state.history = [];
        _paint();
    }

    function _loadSaved() {
        var target = _target();
        if (!target || !state) return;
        var page = state.page;
        state.loaded = true;
        var q = new URLSearchParams({ path: target.path, page: String(page), title: target.title || '' });
        if (_agentId()) q.set('agent_id', _agentId());
        fetch('/api/classroom/annotation?' + q.toString())
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!state || state.page !== page || state.touched) return;
                if (data.status === 'success' && data.exists) _applyScene(data.scene);
            })
            .catch(function () { /* no saved scene: keep the blank page */ });
    }

    function _pointerDown(evt) {
        if (!state || !state.active || evt.button !== 0) return;
        evt.preventDefault();
        state.touched = true;
        var point = _point(evt, state.canvas);
        if (state.tool === 'eraser') {
            state.erasing = true;
            state.erased = false;
            _eraseAt(point);
            return;
        }
        state.snapshot = _clone(state.shapes);
        var shape = {
            id: _newId(),
            tool: state.tool,
            color: state.color,
            width: 3,
            points: [point],
            seed: Math.floor(Math.random() * 1000000)
        };
        state.shapes.push(shape);
        state.drawing = shape;
        state.canvas.setPointerCapture && state.canvas.setPointerCapture(evt.pointerId);
        _paint();
    }

    function _pointerMove(evt) {
        if (!state || !state.active) return;
        if (!state.drawing && !state.erasing) return;
        evt.preventDefault();
        var point = _point(evt, state.canvas);
        if (state.erasing) {
            _eraseAt(point);
            return;
        }
        var shape = state.drawing;
        var last = shape.points[shape.points.length - 1];
        if (shape.tool === 'pen') {
            if (Math.hypot(point.x - last.x, point.y - last.y) < 1.5) return;
            shape.points.push(point);
        } else if (shape.points.length < 2) {
            shape.points.push(point);
        } else {
            shape.points[shape.points.length - 1] = point;
        }
        _paint();
    }

    function _pointerUp(evt) {
        if (!state || !state.active) return;
        evt.preventDefault();
        if (state.erasing) {
            state.erasing = false;
            if (state.erased) _scheduleSave();
            return;
        }
        var shape = state.drawing;
        state.drawing = null;
        if (!shape) return;
        if (shape.points.length < 2) {
            state.shapes = state.shapes.filter(function (s) { return s !== shape; });
            _paint();
            return;
        }
        state.history.push(state.snapshot || []);
        if (state.history.length > 40) state.history.shift();
        state.snapshot = null;
        _paint();
        _scheduleSave();
    }

    function _eraseAt(point) {
        var kept = [];
        var removed = false;
        state.shapes.forEach(function (shape) {
            if (hitShape(shape, point, 10)) {
                removed = true;
            } else {
                kept.push(shape);
            }
        });
        if (!removed) return;
        if (!state.erased) {
            _snapshot();
            state.erased = true;
        }
        state.shapes = kept;
        _paint();
    }

    /* ---- persistence / export ----------------------------------------- */

    function flush() {
        if (!state || !state.dirty) return Promise.resolve();
        var target = _target();
        if (!target) return Promise.resolve();
        state.dirty = false;
        var page = state.page;
        _saveScene(page);
        return fetch('/api/classroom/annotation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                path: target.path,
                title: target.title || '',
                page: page,
                scene: state.scenes[page],
                agent_id: _agentId()
            })
        })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (data.status !== 'success') _status(data.message || '批注保存失败', true);
            })
            .catch(function () {
                if (state && state.page === page) state.dirty = true;
            });
    }

    function exportPng() {
        if (!state || !state.canvas) return null;
        var url = state.canvas.toDataURL('image/png');
        var link = document.createElement('a');
        link.href = url;
        link.download = '课堂批注-第' + state.page + '页.png';
        document.body.appendChild(link);
        link.click();
        link.remove();
        return url;
    }

    function collect() {
        if (!state) return { annotations: [], preview_png: null };
        _saveScene(state.page);
        var annotations = [];
        Object.keys(state.scenes)
            .map(Number)
            .sort(function (a, b) { return a - b; })
            .forEach(function (page) {
                var scene = state.scenes[page];
                if (!sceneHasMarks(scene)) return;
                annotations.push({ page: page, scene: scene });
            });
        var png = state.canvas && sceneHasMarks(state.scenes[state.page])
            ? state.canvas.toDataURL('image/png')
            : null;
        if (png) {
            var current = annotations.filter(function (row) { return row.page === state.page; })[0];
            if (current) current.png = png;
        }
        return { annotations: annotations, preview_png: png };
    }

    /* ---- layer lifecycle ---------------------------------------------- */

    function _buildLayer() {
        var viewport = document.getElementById('cls-viewport');
        if (!viewport) return false;
        var layer = document.createElement('div');
        layer.className = 'cls-anno-layer';
        layer.id = 'cls-anno-layer';
        var canvas = document.createElement('canvas');
        canvas.className = 'cls-anno-canvas';
        canvas.width = PAGE_W;
        canvas.height = PAGE_H;
        var tools = document.createElement('div');
        tools.className = 'cls-anno-tools';
        tools.setAttribute('role', 'toolbar');
        tools.innerHTML =
            '<button type="button" data-tool="pen" title="画笔"><i class="fas fa-pen"></i></button>' +
            '<button type="button" data-tool="arrow" title="箭头"><i class="fas fa-arrow-up-right"></i></button>' +
            '<button type="button" data-tool="eraser" title="橡皮"><i class="fas fa-eraser"></i></button>' +
            '<span class="cls-anno-sep"></span>' +
            COLORS.map(function (c) {
                return '<button type="button" class="cls-anno-color" data-color="' + c + '" title="颜色" style="--anno-color:' + c + '"></button>';
            }).join('') +
            '<span class="cls-anno-sep"></span>' +
            '<button type="button" data-act="undo" title="撤销"><i class="fas fa-rotate-left"></i></button>' +
            '<button type="button" data-act="clear" title="清空"><i class="fas fa-trash-can"></i></button>' +
            '<button type="button" data-act="export" title="导出 PNG"><i class="fas fa-download"></i></button>' +
            '<button type="button" class="cls-anno-done" data-act="close" title="完成">' + _label('cls_annotate_done', '完成') + '</button>';

        layer.appendChild(canvas);
        layer.appendChild(tools);
        viewport.appendChild(layer);

        state.layer = layer;
        state.canvas = canvas;
        state.ctx = canvas.getContext('2d');

        layer.querySelectorAll('[data-tool]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.tool = btn.getAttribute('data-tool');
                _syncTools();
            });
        });
        layer.querySelectorAll('[data-color]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.color = btn.getAttribute('data-color');
                state.tool = state.tool === 'eraser' ? 'pen' : state.tool;
                _syncTools();
            });
        });
        layer.querySelector('[data-act="undo"]').addEventListener('click', function () {
            var previous = state.history.pop();
            if (!previous) return;
            state.shapes = previous;
            _paint();
            _scheduleSave();
        });
        layer.querySelector('[data-act="clear"]').addEventListener('click', function () {
            if (!state.shapes.length) return;
            _snapshot();
            state.shapes = [];
            _paint();
            _scheduleSave();
        });
        layer.querySelector('[data-act="export"]').addEventListener('click', exportPng);
        layer.querySelector('[data-act="close"]').addEventListener('click', close);

        canvas.addEventListener('pointerdown', _pointerDown);
        canvas.addEventListener('pointermove', _pointerMove);
        canvas.addEventListener('pointerup', _pointerUp);
        canvas.addEventListener('pointercancel', _pointerUp);
        canvas.addEventListener('pointerleave', function (evt) {
            if (state && state.drawing) _pointerUp(evt);
        });
        return true;
    }

    function _ensure() {
        if (!state) {
            state = {
                active: false,
                page: _currentPage(),
                tool: 'pen',
                color: COLORS[0],
                shapes: [],
                foreign: [],
                scenes: {},
                history: [],
                layer: null,
                canvas: null,
                ctx: null,
                timer: null,
                dirty: false,
                drawing: null,
                erasing: false,
                erased: false,
                snapshot: null,
                touched: false,
                loaded: false
            };
        }
        if (!state.layer && !_buildLayer()) return false;
        return true;
    }

    function _button(active) {
        var btn = document.getElementById('cls-annotate');
        if (!btn) return;
        btn.classList.toggle('is-on', !!active);
        var span = btn.querySelector('span');
        if (span) span.textContent = active ? _label('cls_play_mode', '播放模式') : _label('cls_annotate', '批注');
    }

    function open() {
        if (!_target() || (typeof clsEnded !== 'undefined' && clsEnded)) return;
        if (!_ensure()) return;
        state.active = true;
        state.page = _currentPage();
        state.layer.classList.remove('hidden');
        _button(true);
        _syncTools();
        _paint();
        if (!state.loaded && !state.touched) _loadSaved();
        _status(_label('cls_annotate_hint', '圈画、写字或加箭头'));
    }

    function close() {
        if (!state) return;
        if (state.active) {
            _saveScene(state.page);
            flush();
        }
        state.active = false;
        state.drawing = null;
        state.erasing = false;
        if (state.layer) state.layer.classList.add('hidden');
        _button(false);
        _status('');
    }

    function toggle() {
        if (state && state.active) close();
        else open();
    }

    /** A different deck/view: forget every page and hide the layer. */
    function reset() {
        if (state) {
            clearTimeout(state.timer);
            if (state.layer && state.layer.parentNode) state.layer.parentNode.removeChild(state.layer);
        }
        state = null;
        _button(false);
    }

    /** Page changed in the classroom pager. */
    function pageChanged() {
        if (!state) return;
        if (state.active) {
            _saveScene(state.page);
            flush();
        }
        state.page = _currentPage();
        state.shapes = [];
        state.foreign = [];
        state.history = [];
        state.touched = false;
        state.loaded = false;
        state.drawing = null;
        _paint();
        if (state.active) _loadSaved();
    }

    window.ClassroomAnnotator = {
        toggle: toggle,
        open: open,
        close: close,
        reset: reset,
        pageChanged: pageChanged,
        collect: collect,
        exportPng: exportPng,
        isActive: function () { return !!(state && state.active); },
        // Pure helpers used by the DOM test.
        _test: {
            sceneFromShapes: sceneFromShapes,
            shapesFromScene: shapesFromScene,
            hitShape: hitShape,
            sceneHasMarks: sceneHasMarks
        }
    };
})();
