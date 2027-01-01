"""Teaching endpoints under ``/api/teaching/*``.

Every handler resolves the caller's workspace first and then talks to
``TeachingStore``; no path, agent id or tenant id ever reaches the store from
the client. The store validates and raises, this module only maps those
refusals onto the console's error shape:

    {"status": "error", "code": "bad_request" | "not_found", "message": ...}

Response payloads are the documents themselves (``classes``, ``students``,
``items``, ``exams`` ...), so a client can replace its local state with the
answer instead of merging by hand.
"""

import functools
import json
import os
from urllib.parse import quote

import web

from agent.teaching import TeachingStore
from agent.teaching.profile import greeting as teaching_greeting
from agent.teaching.profile import sync_user_md
from agent.teaching.store import PROFILE_FIELDS
from channel.web.core._common import (
    _build_preview_url,
    _get_workspace_root,
    _request_agent_id,
    _require_auth,
)
from common.log import logger

_ADDRESSING = {"id", "agent_id", "agent", "session_id"}


def _store(agent_id=None) -> TeachingStore:
    workspace = _get_workspace_root(agent_id=agent_id)
    return TeachingStore(os.path.join(workspace, "teaching"))


def _json(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False)


def _ok(**payload) -> str:
    return _json({"status": "success", **payload})


def _fail(code: str, message: str) -> str:
    return _json({"status": "error", "code": code, "message": message})


def _body() -> dict:
    """The JSON request body; an empty body is an empty object."""
    raw = web.data()
    if not raw:
        return {}
    body = json.loads(raw)
    if not isinstance(body, dict):
        raise ValueError("request body must be a JSON object")
    return body


def _id(body: dict) -> str:
    value = body.get("id")
    if not isinstance(value, str) or not value.strip():
        raise ValueError("id is required")
    return value.strip()


def _payload(body: dict, allowed) -> dict:
    """The store's fields from a body, refusing anything else.

    A typo (``fullScore`` for ``full_score``) would otherwise be dropped and
    the call would look like it worked. Addressing keys are allowed alongside.
    """
    unknown = set(body) - set(allowed) - _ADDRESSING
    if unknown:
        raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
    return {key: body[key] for key in allowed if key in body}


def _require(fields: dict, *keys) -> None:
    """Refuse a create body that omits an essential field, by name."""
    for key in keys:
        if key not in fields:
            raise ValueError(f"{key} is required")


def _require_classes(fields: dict) -> None:
    if "class_ids" not in fields and "class_id" not in fields:
        raise ValueError("class_ids is required")


def _auto_sync(store, agent_id=None, session_id=None) -> None:
    """Re-align the scheduler's teaching tasks after a change; never fail the save."""
    try:
        from agent.teaching.reminders import auto_sync

        auto_sync(store, agent_id=agent_id, receiver=session_id or None)
    except Exception as e:
        logger.warning(f"[WebChannel] Teaching reminder sync skipped: {e}")


def _endpoint(method):
    """Authenticate, set the JSON header, map store refusals to the error shape."""
    @functools.wraps(method)
    def wrapper(self, *args):
        _require_auth()
        web.header('Content-Type', 'application/json; charset=utf-8')
        # Live teaching data (greeting, today, settings) must never be replayed
        # from the browser cache.
        web.header('Cache-Control', 'no-store')
        try:
            return method(self, *args)
        except KeyError as e:
            key = e.args[0] if e.args else ""
            return _fail("not_found", f"not found: {key}")
        except (ValueError, TypeError) as e:
            return _fail("bad_request", str(e))
        except Exception as e:
            logger.error(f"[WebChannel] Teaching {method.__name__} error: {e}")
            return _fail("bad_request", str(e))
    return wrapper


class TeachingClassesHandler:
    """GET / POST / PATCH / DELETE ``/api/teaching/classes``."""

    @_endpoint
    def GET(self):
        params = web.input(agent_id='')
        store = _store(_request_agent_id(params))
        return _ok(classes=store.list_classes())

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        fields = _payload(body, ("name", "grade", "subject", "room"))
        _require(fields, "name")
        # "class" is a reserved word in Python but the natural JSON key.
        return _json({"status": "success", "class": store.create_class(**fields)})

    @_endpoint
    def PATCH(self):
        body = _body()
        store = _store(_request_agent_id(body))
        class_id = _id(body)
        fields = _payload(body, ("name", "grade", "subject", "room"))
        return _json({"status": "success", "class": store.update_class(class_id, **fields)})

    @_endpoint
    def DELETE(self):
        body = _body()
        store = _store(_request_agent_id(body))
        class_id = _id(body)
        result = store.delete_class(class_id)
        return _ok(deleted=True, class_id=class_id, removed=result["removed"])


class TeachingStudentsHandler:
    """GET / POST ``/api/teaching/students``.

    POST takes one student (``class_id`` + name/学号 fields) or a batch:
    ``{"class_id": ..., "students": [...]}``. Batch rows may use the console's
    pasted headers (姓名/学号/性别/标签/备注) or the store's field names, and are
    upserted by 学号: an existing 学号 is updated, everything else imported.
    """

    @_endpoint
    def GET(self):
        params = web.input(class_id='', agent_id='')
        store = _store(_request_agent_id(params))
        class_id = (params.class_id or '').strip() or None
        return _ok(students=store.list_students(class_id=class_id))

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        rows = body.get("students")
        if rows is None:
            fields = _payload(
                body, ("class_id", "no", "name", "gender", "tags", "note"))
            rows = [fields]
        elif isinstance(rows, list):
            extra = set(body) - {"class_id", "students"} - _ADDRESSING
            if extra:
                raise ValueError(f"unknown field(s): {', '.join(sorted(extra))}")
        else:
            raise ValueError("students must be a list")
        report = store.import_students(body.get("class_id"), rows)
        return _ok(**report)


class TeachingStudentHandler:
    """PATCH / DELETE ``/api/teaching/students/<id>``."""

    @_endpoint
    def PATCH(self, student_id):
        body = _body()
        store = _store(_request_agent_id(body))
        fields = _payload(body, ("class_id", "no", "name", "gender", "tags", "note"))
        return _ok(student=store.update_student(student_id, **fields))

    @_endpoint
    def DELETE(self, student_id):
        body = _body()
        store = _store(_request_agent_id(body))
        store.delete_student(student_id)
        return _ok(deleted=True, id=student_id)


class TeachingTimetableHandler:
    """GET / PUT ``/api/teaching/timetable`` (the whole table)."""

    @_endpoint
    def GET(self):
        params = web.input(agent_id='')
        store = _store(_request_agent_id(params))
        return _ok(**store.get_timetable())

    @_endpoint
    def PUT(self):
        body = _body()
        agent_id = _request_agent_id(body)
        store = _store(agent_id)
        fields = _payload(body, ("periods", "slots", "overrides", "period_map"))
        saved = store.save_timetable(**fields)
        _auto_sync(store, agent_id, body.get("session_id"))
        return _ok(**saved)


class TeachingTimetableInsertHandler:
    """POST ``/api/teaching/timetable/insert``: add a period or a break anywhere.

    Both clients need the same two operations and both need the renumbering that
    comes with a period insert (slots and overrides point at period numbers), so
    it lives here rather than in each client's copy of the table.
    """

    @_endpoint
    def POST(self):
        body = _body()
        agent_id = _request_agent_id(body)
        store = _store(agent_id)
        fields = _payload(body, ("after", "kind", "name", "start", "end"))
        _require(fields, "after")
        doc = store.insert_timetable_row(**fields)
        _auto_sync(store, agent_id, body.get("session_id"))
        return _ok(**doc)


class TeachingProgressHandler:
    """GET / POST / PATCH / DELETE ``/api/teaching/progress``."""

    @_endpoint
    def GET(self):
        params = web.input(class_id='', agent_id='')
        store = _store(_request_agent_id(params))
        class_id = (params.class_id or '').strip() or None
        return _ok(items=store.list_progress(class_id=class_id))

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        fields = _payload(
            body, ("class_id", "topic", "planned_periods", "taught_periods", "order"))
        _require(fields, "class_id", "topic")
        return _ok(item=store.create_progress(**fields))

    @_endpoint
    def PATCH(self):
        body = _body()
        store = _store(_request_agent_id(body))
        item_id = _id(body)
        fields = _payload(
            body, ("class_id", "topic", "planned_periods", "taught_periods", "order"))
        return _ok(item=store.update_progress(item_id, **fields))

    @_endpoint
    def DELETE(self):
        body = _body()
        store = _store(_request_agent_id(body))
        item_id = _id(body)
        store.delete_progress(item_id)
        return _ok(deleted=True, id=item_id)


class TeachingHomeworkHandler:
    """GET / POST / PATCH / DELETE ``/api/teaching/homework``."""

    @_endpoint
    def GET(self):
        params = web.input(class_id='', agent_id='')
        store = _store(_request_agent_id(params))
        class_id = (params.class_id or '').strip() or None
        return _ok(items=store.list_homework(class_id=class_id),
                   records=store.all_homework_records())

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        fields = _payload(body, ("class_ids", "class_id", "title", "kind", "due"))
        _require_classes(fields)
        _require(fields, "title", "kind", "due")
        return _ok(item=store.create_homework(**fields))

    @_endpoint
    def PATCH(self):
        body = _body()
        store = _store(_request_agent_id(body))
        homework_id = _id(body)
        fields = _payload(body, ("class_ids", "class_id", "title", "kind", "due"))
        return _ok(item=store.update_homework(homework_id, **fields))

    @_endpoint
    def DELETE(self):
        body = _body()
        store = _store(_request_agent_id(body))
        homework_id = _id(body)
        store.delete_homework(homework_id)
        return _ok(deleted=True, id=homework_id)


class TeachingHomeworkRecordsHandler:
    """PUT ``/api/teaching/homework/<id>/records`` -- the whole state block."""

    @_endpoint
    def PUT(self, homework_id):
        body = _body()
        store = _store(_request_agent_id(body))
        records = body.get("records")
        if records is None:
            records = {key: value for key, value in body.items()
                       if key not in _ADDRESSING}
        return _ok(homework_id=homework_id,
                   records=store.save_homework_records(homework_id, records))


class TeachingExamsHandler:
    """GET / POST / PATCH / DELETE ``/api/teaching/exams``."""

    @_endpoint
    def GET(self):
        params = web.input(class_id='', agent_id='')
        store = _store(_request_agent_id(params))
        class_id = (params.class_id or '').strip() or None
        return _ok(exams=store.list_exams(class_id=class_id))

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        fields = _payload(
            body, ("name", "class_ids", "class_id", "subject", "full_score", "date", "items"))
        _require_classes(fields)
        _require(fields, "name", "full_score", "date")
        return _ok(exam=store.create_exam(**fields))

    @_endpoint
    def PATCH(self):
        body = _body()
        store = _store(_request_agent_id(body))
        exam_id = _id(body)
        fields = _payload(
            body, ("name", "class_ids", "class_id", "subject", "full_score", "date", "items"))
        return _ok(exam=store.update_exam(exam_id, **fields))

    @_endpoint
    def DELETE(self):
        body = _body()
        store = _store(_request_agent_id(body))
        exam_id = _id(body)
        store.delete_exam(exam_id)
        return _ok(deleted=True, id=exam_id)


class TeachingScoresHandler:
    """GET / PUT ``/api/teaching/scores/<exam_id>``.

    GET exists beside the PUT so the entry grid can reopen a paper it saved:
    the analysis report has totals, not the per-item marks a re-submit would
    otherwise overwrite with nulls.
    """

    @_endpoint
    def GET(self, exam_id):
        params = web.input(agent_id='')
        store = _store(_request_agent_id(params))
        return _ok(exam_id=exam_id, scores=store.get_scores(exam_id))

    @_endpoint
    def PUT(self, exam_id):
        body = _body()
        store = _store(_request_agent_id(body))
        scores = body.get("scores")
        if scores is None:
            scores = {key: value for key, value in body.items()
                      if key not in _ADDRESSING}
        return _ok(exam_id=exam_id, scores=store.save_scores(exam_id, scores))


class TeachingAnalysisHandler:
    """GET ``/api/teaching/analysis?exam_id=&class_id=``."""

    @_endpoint
    def GET(self):
        params = web.input(exam_id='', class_id='', agent_id='')
        store = _store(_request_agent_id(params))
        exam_id = (params.exam_id or '').strip()
        if not exam_id:
            raise ValueError("exam_id is required")
        class_id = (params.class_id or '').strip() or None
        return _ok(**store.analysis(exam_id, class_id=class_id))


class TeachingReportHandler:
    """GET/POST ``/api/teaching/exam/report?exam_id=`` -- the AI 成绩分析.

    GET returns the stored report (``report: null`` when none was generated);
    POST regenerates it from the exam's current scores and stores the result.
    """

    @_endpoint
    def GET(self):
        params = web.input(exam_id='', agent_id='')
        exam_id = (params.exam_id or '').strip()
        if not exam_id:
            raise ValueError("exam_id is required")
        store = _store(_request_agent_id(params))
        from agent.teaching import report as teaching_report

        return _ok(report=teaching_report.load(store, exam_id))

    @_endpoint
    def POST(self):
        body = _body()
        exam_id = str(body.get("exam_id") or "").strip()
        if not exam_id:
            raise ValueError("exam_id is required")
        store = _store(_request_agent_id(body))
        from agent.teaching import report as teaching_report

        return _ok(report=teaching_report.generate(store, exam_id))


class TeachingTodayHandler:
    """GET ``/api/teaching/today?date=YYYY-MM-DD``."""

    @_endpoint
    def GET(self):
        params = web.input(date='', agent_id='')
        agent_id = _request_agent_id(params)
        store = _store(agent_id)
        day = (params.date or '').strip() or None
        return _ok(**store.today(day, agent_id=agent_id))


class TeachingSettingsHandler:
    """GET / PUT ``/api/teaching/settings``.

    PUT accepts the settings object either flattened (the file's own shape) or
    under a ``settings`` key; a group that is omitted keeps its stored value.
    """

    @_endpoint
    def GET(self):
        params = web.input(agent_id='')
        store = _store(_request_agent_id(params))
        return _ok(**store.get_settings())

    @_endpoint
    def PUT(self):
        body = _body()
        agent_id = _request_agent_id(body)
        store = _store(agent_id)
        raw = body.get("settings")
        if raw is None:
            raw = {key: value for key, value in body.items()
                   if key not in _ADDRESSING}
        if not isinstance(raw, dict):
            raise ValueError("settings must be an object")
        saved = store.save_settings(**raw)
        _auto_sync(store, agent_id, body.get("session_id"))
        return _ok(**saved)


class TeachingRemindersSyncHandler:
    """POST ``/api/teaching/reminders/sync`` -- rebuild the ``[teaching]`` tasks."""

    @_endpoint
    def POST(self):
        body = _body()
        extra = set(body) - _ADDRESSING - {"receiver"}
        if extra:
            raise ValueError(f"unknown field(s): {', '.join(sorted(extra))}")
        agent_id = _request_agent_id(body)
        store = _store(agent_id)
        receiver = body.get("session_id") or body.get("receiver") or None
        from agent.teaching.reminders import sync

        return _ok(**sync(store, agent_id=agent_id, receiver=receiver))


class TeachingRemindersPreviewHandler:
    """GET ``/api/teaching/reminders/preview`` -- digest and next lesson text."""

    @_endpoint
    def GET(self):
        params = web.input(agent_id='')
        agent_id = _request_agent_id(params)
        store = _store(agent_id)
        from agent.teaching.reminders import preview

        return _ok(**preview(store, agent_id=agent_id))


class TeachingProfileHandler:
    """GET / PUT ``/api/teaching/profile`` -- the teacher's own identity.

    A save also mirrors the profile into the workspace's ``USER.md``, so the
    model sees the name, subjects and classes without an extra turn. The mirror
    is reported beside the profile: the profile itself is stored even when the
    file cannot be written.
    """

    @_endpoint
    def GET(self):
        params = web.input(agent_id='')
        store = _store(_request_agent_id(params))
        return _ok(**store.get_profile())

    @_endpoint
    def PUT(self):
        body = _body()
        store = _store(_request_agent_id(body))
        fields = _payload(body, PROFILE_FIELDS)
        saved = store.save_profile(**fields)
        mirror = sync_user_md(store, saved)
        return _ok(**saved, synced=mirror["synced"], path=mirror["path"])


class TeachingSuggestionsHandler:
    """GET ``/api/teaching/suggestions?page=...`` -- the AI drawer's prompts.

    Three short starting questions for one page, fitted to that page's data and
    cached for the day. An unknown or missing page is a client mistake and
    answers with the console's ``bad_request`` shape.
    """

    @_endpoint
    def GET(self):
        params = web.input(page='', agent_id='')
        agent_id = _request_agent_id(params)
        page = (params.page or '').strip()
        if not page:
            raise ValueError("page is required")
        store = _store(agent_id)
        from agent.teaching.suggestions import suggest

        return _ok(**suggest(store, page, agent_id=agent_id))


class TeachingGreetingHandler:
    """GET ``/api/teaching/greeting[?refresh=1]`` -- the home hero's lines.

    The motto is cached per day; ``refresh`` asks for a new one and replaces the
    cache. A model failure still answers 200 with the deterministic sentence
    for the date, because a blank hero is worse than a plain one.
    """

    @_endpoint
    def GET(self):
        params = web.input(agent_id='', refresh='')
        agent_id = _request_agent_id(params)
        store = _store(agent_id)
        refresh = (getattr(params, "refresh", "") or '').strip().lower() in ("1", "true", "yes", "on")
        return _ok(**teaching_greeting(store, refresh=refresh))


def _file_urls(files: list) -> None:
    """Where a browser finds each rendered file: inline and as a download.

    The paths are server-side absolute; the console cannot build the preview
    token for a directory itself, so both URLs travel with the file.
    """
    for item in files:
        path = item.get("path") or ""
        try:
            version = int(os.stat(path).st_mtime)
        except OSError:
            version = 0
        item["file_name"] = os.path.basename(path)
        item["raw_url"] = f"/api/file?path={quote(path)}&v={version}" if path else ""
        item["preview_url"] = _build_preview_url(path) if item.get("format") != "pptx" else ""


class TeachingRenderHandler:
    """POST /api/teaching/render; both input and output stay in this agent.

    A request carries one of three sources: the deck/dictation draft itself,
    the workspace path of a saved draft, or — for the web console's 课件 form —
    the form's fields, which ``channel/web/api/courseware.py`` turns into a
    deck. The last one is what makes the browser generate real files instead
    of only writing a prompt into chat.
    """

    @_endpoint
    def POST(self):
        from agent.teaching.render.render import render_draft, workspace_path

        body = _body()
        workspace = _get_workspace_root(agent_id=_request_agent_id(body))
        kind = body.get("kind")
        draft = body.get("draft")
        built = None
        if draft is None:
            source = body.get("source")
            if source is not None:
                if kind != "deck":
                    raise ValueError("source 只用于 deck 课件")
                from channel.web.api.courseware import courseware_draft

                built = draft = courseware_draft(source)
            else:
                path = workspace_path(workspace, body.get("draft_path"))
                if not path.is_file():
                    raise KeyError(body.get("draft_path"))
                draft = json.loads(path.read_text(encoding="utf-8"))
        tts = body.get("tts", True)
        if not isinstance(tts, bool):
            raise ValueError('tts 请使用 true 或 false')
        result = render_draft(
            kind, draft, out_name=body.get("out_name"),
            formats=body.get("formats"), a4=body.get("a4", False), workspace=workspace,
            tts=tts,
        )
        _file_urls(result["files"])
        if built is not None:
            result["draft"] = built
        return _ok(**result)


class TeachingDraftHandler:
    """GET/PUT /api/teaching/draft; save the editable source atomically."""

    @_endpoint
    def PUT(self):
        from common.atomic_write import write_json_atomic
        from agent.teaching.render.render import draft_location, validate_draft

        body = _body()
        workspace = _get_workspace_root(agent_id=_request_agent_id(body))
        draft = validate_draft(body.get("kind"), body.get("draft"))
        path, rel = draft_location(workspace, body.get("kind"), body.get("slug"))
        path.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(path, draft)
        return _ok(path=rel)

    @_endpoint
    def GET(self):
        from agent.teaching.render.render import draft_location

        params = web.input(kind='', slug='', agent_id='')
        workspace = _get_workspace_root(agent_id=_request_agent_id(params))
        path, rel = draft_location(workspace, params.kind, params.slug)
        if not path.is_file():
            raise KeyError(rel)
        return _ok(draft=json.loads(path.read_text(encoding="utf-8")), path=rel)


class TeachingDraftsHandler:
    """GET /api/teaching/drafts; newest source documents in this agent only."""

    @_endpoint
    def GET(self):
        from datetime import datetime, timezone
        from agent.teaching.render.render import KINDS, workspace_path

        params = web.input(kind='', limit='10', agent_id='')
        if params.kind not in KINDS:
            raise ValueError('kind 请改为 deck/card/dictation/plan/advice')
        try:
            limit = int(params.limit)
        except (ValueError, TypeError):
            raise ValueError('limit 请填写 1–100 的整数')
        if not 1 <= limit <= 100:
            raise ValueError('limit 请填写 1–100 的整数')
        workspace = _get_workspace_root(agent_id=_request_agent_id(params))
        directory = workspace_path(workspace, f'artifacts/教学工具/{params.kind}')
        items = []
        for candidate in directory.glob('*.json'):
            rel = candidate.relative_to(os.path.realpath(workspace)).as_posix()
            try:
                path = workspace_path(workspace, rel)
                draft = json.loads(path.read_text(encoding='utf-8'))
                meta = draft.get('meta', {})
                if not isinstance(meta, dict):
                    continue
                stat = path.stat()
            except (ValueError, OSError, AttributeError):
                continue
            items.append({'slug': candidate.stem, 'title': meta.get('title', candidate.stem),
                          'when': datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
                          'path': rel, 'class_ids': meta.get('class_ids', [])})
        items.sort(key=lambda item: item['when'], reverse=True)
        return _ok(items=items[:limit])


# ---------------------------------------------------------------------------
# Weekly teaching plans (/api/teaching/plans/*)
# ---------------------------------------------------------------------------

_PLAN_FIELDS = ("week_type", "theme", "goals", "notes")
_LESSON_FIELDS = (
    "day", "period", "time_label", "kind", "topic", "objectives",
    "key_points", "activities", "homework", "resources", "status", "order",
)


def _require_plan_keys(body: dict, *keys) -> None:
    for key in keys:
        value = body.get(key)
        if value is None or (isinstance(value, str) and not value.strip()):
            raise ValueError(f"{key} is required")


def _plan_for_week(store, class_id: str, week_start: str):
    return store.get_plan_week(class_id, week_start).get("plan")


class TeachingPlansHandler:
    """GET / POST / PATCH / DELETE ``/api/teaching/plans`` (week documents)."""

    @_endpoint
    def GET(self):
        params = web.input(class_id='', class_ids='', **{'from': ''}, weeks='', agent_id='')
        store = _store(_request_agent_id(params))
        weeks = None
        raw_weeks = (getattr(params, 'weeks', '') or '').strip()
        if raw_weeks:
            try:
                weeks = int(raw_weeks)
            except ValueError:
                raise ValueError("weeks 必须是正整数") from None
        raw_ids = (getattr(params, 'class_ids', '') or '').strip()
        class_ids = ([part.strip() for part in raw_ids.split(',') if part.strip()]
                     if raw_ids else None)
        plans = store.list_plans(
            class_id=((getattr(params, 'class_id', '') or '').strip() or None)
            if class_ids is None else None,
            from_week=(getattr(params, 'from', '') or '').strip() or None,
            weeks=weeks,
            class_ids=class_ids,
        )
        return _ok(plans=plans)

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        _require_plan_keys(body, "class_id", "week_start")
        unknown = set(body) - set(_PLAN_FIELDS) - _ADDRESSING - {"class_id", "week_start"}
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        fields = {key: body[key] for key in _PLAN_FIELDS if key in body}
        plan = store.upsert_plan(body["class_id"], body["week_start"], **fields)
        return _ok(plan=plan)

    @_endpoint
    def PATCH(self):
        body = _body()
        store = _store(_request_agent_id(body))
        unknown = set(body) - set(_PLAN_FIELDS) - _ADDRESSING - {"class_id", "week_start"}
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        fields = {key: body[key] for key in _PLAN_FIELDS if key in body}
        if body.get("id"):
            plan = store.update_plan(body["id"], **fields)
        else:
            _require_plan_keys(body, "class_id", "week_start")
            plan = store.upsert_plan(body["class_id"], body["week_start"], **fields)
        return _ok(plan=plan)

    @_endpoint
    def DELETE(self):
        body = _body()
        store = _store(_request_agent_id(body))
        plan_id = body.get("id")
        if not plan_id:
            _require_plan_keys(body, "class_id", "week_start")
            plan = _plan_for_week(store, body["class_id"], body["week_start"])
            if plan is None:
                raise KeyError(body["week_start"])
            plan_id = plan["id"]
        store.delete_plan(plan_id)
        return _ok(deleted=True, id=plan_id)


class TeachingPlanWeekHandler:
    """GET ``/api/teaching/plans/week?class_id=&week_start=``.

    Returns the week plan (or null), the Monday–Sunday bounds, the class's
    timetable slots for that week (the suggestion used by "从课表生成") and its
    progress topics (the picker used by the review-week dialog).
    """

    @_endpoint
    def GET(self):
        params = web.input(class_id='', week_start='', agent_id='')
        store = _store(_request_agent_id(params))
        class_id = (getattr(params, 'class_id', '') or '').strip()
        if not class_id:
            raise ValueError("class_id 不能为空")
        if not (getattr(params, 'week_start', '') or '').strip():
            raise ValueError("week_start 不能为空")
        week = store.get_plan_week(class_id, params.week_start)
        progress = store.list_progress(class_id=class_id)
        return _ok(**week, progress=progress)


class TeachingPlanGroupHandler:
    """GET ``/api/teaching/plans/group?class_ids=&week_start=``.

    Several classes' week plans at once, with the baseline plan (first
    non-empty class, else the first selected class) and which classes differ
    or are empty. The multi-class planner uses it to show the shared week.
    """

    @_endpoint
    def GET(self):
        params = web.input(class_ids='', class_id='', week_start='', agent_id='')
        store = _store(_request_agent_id(params))
        raw = (getattr(params, 'class_ids', '') or '').strip()
        if raw:
            class_ids = [part.strip() for part in raw.split(',') if part.strip()]
        else:
            class_ids = (getattr(params, 'class_id', '') or '').strip()
        if not class_ids:
            raise ValueError("class_ids 不能为空")
        if not (getattr(params, 'week_start', '') or '').strip():
            raise ValueError("week_start 不能为空")
        return _ok(**store.get_plan_group(class_ids, params.week_start))


class TeachingPlanApplyHandler:
    """POST ``/api/teaching/plans/apply`` -- write one week to several classes.

    Each class keeps its own plan document and lesson ids; the lessons list
    replaces that week's lessons in every selected class.
    """

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        unknown = set(body) - set(_PLAN_FIELDS) - {
            "class_ids", "week_start", "lessons"} - _ADDRESSING
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        if "class_ids" not in body:
            raise ValueError("class_ids is required")
        _require_plan_keys(body, "week_start")
        if "lessons" not in body:
            raise ValueError("lessons is required")
        fields = {key: body[key] for key in _PLAN_FIELDS if key in body}
        result = store.apply_plan(
            body["class_ids"], body["week_start"],
            lessons=body.get("lessons"), **fields)
        return _ok(**result)


class TeachingPlanLessonsHandler:
    """POST / PATCH / DELETE ``/api/teaching/plans/lessons``."""

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        unknown = set(body) - set(_LESSON_FIELDS) - _ADDRESSING - {
            "class_id", "week_start", "plan_id"}
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        lesson_fields = {key: body[key] for key in _LESSON_FIELDS if key in body}
        if not body.get("plan_id"):
            _require_plan_keys(body, "class_id", "week_start")
        lesson = store.add_lesson(
            lesson_fields,
            plan_id=body.get("plan_id"),
            class_id=body.get("class_id"),
            week_start=body.get("week_start"),
        )
        return _ok(lesson=lesson)

    @_endpoint
    def PATCH(self):
        body = _body()
        store = _store(_request_agent_id(body))
        unknown = set(body) - set(_LESSON_FIELDS) - _ADDRESSING - {
            "class_id", "week_start", "plan_id"}
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        lesson_fields = {key: body[key] for key in _LESSON_FIELDS if key in body}
        lesson = store.update_lesson(_id(body), **lesson_fields)
        return _ok(lesson=lesson)

    @_endpoint
    def DELETE(self):
        params = web.input(id='', agent_id='')
        body = _body()
        lesson_id = body.get("id") or getattr(params, 'id', '')
        if not lesson_id:
            raise ValueError("id 不能为空")
        store = _store(_request_agent_id(body if body else params))
        store.delete_lesson(lesson_id)
        return _ok(deleted=True, id=lesson_id)


class TeachingPlanLessonMoveHandler:
    """POST ``/api/teaching/plans/lessons/move`` -- day/period/time label."""

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        unknown = set(body) - {"id", "day", "period", "time_label"} - _ADDRESSING
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        lesson_id = _id(body)
        if "day" not in body:
            raise ValueError("day 不能为空")
        lesson = store.move_lesson(
            lesson_id, body.get("day"), body.get("period"),
            body.get("time_label") if "time_label" in body else None,
        )
        return _ok(lesson=lesson)


class TeachingPlanCopyWeekHandler:
    """POST ``/api/teaching/plans/copy-week`` -- copy one week onto another."""

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        _require_plan_keys(body, "class_id", "from_week", "to_week")
        unknown = set(body) - {
            "class_id", "from_week", "to_week", "overwrite", "overwrite_existing",
        } - _ADDRESSING
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        overwrite = body.get("overwrite",
                             body.get("overwrite_existing", False))
        result = store.copy_week(body["class_id"], body["from_week"],
                                 body["to_week"], overwrite=overwrite)
        return _ok(**result)


class TeachingPlanFromTimetableHandler:
    """POST ``/api/teaching/plans/from-timetable`` -- fill this week's slots."""

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        _require_plan_keys(body, "class_id", "week_start")
        unknown = set(body) - {"class_id", "week_start"} - _ADDRESSING
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        return _ok(**store.from_timetable(body["class_id"], body["week_start"]))


class TeachingPlanReviewWeekHandler:
    """POST ``/api/teaching/plans/review-week`` -- deterministic review plan."""

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        _require_plan_keys(body, "class_id", "week_start")
        unknown = set(body) - {
            "class_id", "week_start", "topics", "units", "count", "duration",
            "intensity", "kind", "keep_existing",
        } - _ADDRESSING
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        topics = body.get("topics")
        if topics is None:
            topics = body.get("units")
        result = store.review_week(
            body["class_id"], body["week_start"], topics,
            count=body.get("count", 4),
            duration=body.get("duration", 40),
            intensity=body.get("intensity", "standard"),
            kind=body.get("kind", "review"),
            keep_existing=body.get("keep_existing", False),
        )
        return _ok(**result)


class TeachingPlanCarryOverHandler:
    """POST ``/api/teaching/plans/carry-over`` -- move unfinished lessons on."""

    @_endpoint
    def POST(self):
        body = _body()
        store = _store(_request_agent_id(body))
        _require_plan_keys(body, "class_id", "from_week", "to_week")
        unknown = set(body) - {"class_id", "from_week", "to_week"} - _ADDRESSING
        if unknown:
            raise ValueError(f"unknown field(s): {', '.join(sorted(unknown))}")
        return _ok(**store.carry_over(
            body["class_id"], body["from_week"], body["to_week"]))


#: Splice into ``URLS``; the coordinator owns that wiring.
TEACHING_URLS = (
    ('/api/teaching/render', 'TeachingRenderHandler'),
    ('/api/teaching/draft', 'TeachingDraftHandler'),
    ('/api/teaching/drafts', 'TeachingDraftsHandler'),
    ('/api/teaching/classes', 'TeachingClassesHandler'),
    ('/api/teaching/students', 'TeachingStudentsHandler'),
    ('/api/teaching/students/([^/]+)', 'TeachingStudentHandler'),
    ('/api/teaching/timetable', 'TeachingTimetableHandler'),
    ('/api/teaching/timetable/insert', 'TeachingTimetableInsertHandler'),
    ('/api/teaching/progress', 'TeachingProgressHandler'),
    ('/api/teaching/plans', 'TeachingPlansHandler'),
    ('/api/teaching/plans/week', 'TeachingPlanWeekHandler'),
    ('/api/teaching/plans/group', 'TeachingPlanGroupHandler'),
    ('/api/teaching/plans/apply', 'TeachingPlanApplyHandler'),
    ('/api/teaching/plans/lessons/move', 'TeachingPlanLessonMoveHandler'),
    ('/api/teaching/plans/lessons', 'TeachingPlanLessonsHandler'),
    ('/api/teaching/plans/copy-week', 'TeachingPlanCopyWeekHandler'),
    ('/api/teaching/plans/from-timetable', 'TeachingPlanFromTimetableHandler'),
    ('/api/teaching/plans/review-week', 'TeachingPlanReviewWeekHandler'),
    ('/api/teaching/plans/carry-over', 'TeachingPlanCarryOverHandler'),
    ('/api/teaching/homework', 'TeachingHomeworkHandler'),
    ('/api/teaching/homework/([^/]+)/records', 'TeachingHomeworkRecordsHandler'),
    ('/api/teaching/exams', 'TeachingExamsHandler'),
    ('/api/teaching/scores/([^/]+)', 'TeachingScoresHandler'),
    ('/api/teaching/analysis', 'TeachingAnalysisHandler'),
    ('/api/teaching/exam/report', 'TeachingReportHandler'),
    ('/api/teaching/today', 'TeachingTodayHandler'),
    ('/api/teaching/settings', 'TeachingSettingsHandler'),
    ('/api/teaching/profile', 'TeachingProfileHandler'),
    ('/api/teaching/suggestions', 'TeachingSuggestionsHandler'),
    ('/api/teaching/greeting', 'TeachingGreetingHandler'),
    ('/api/teaching/reminders/sync', 'TeachingRemindersSyncHandler'),
    ('/api/teaching/reminders/preview', 'TeachingRemindersPreviewHandler'),
)

__all__ = [
    "TeachingRenderHandler",
    "TeachingDraftHandler",
    "TeachingDraftsHandler",
    "TeachingAnalysisHandler",
    "TeachingClassesHandler",
    "TeachingExamsHandler",
    "TeachingGreetingHandler",
    "TeachingHomeworkHandler",
    "TeachingHomeworkRecordsHandler",
    "TeachingPlanApplyHandler",
    "TeachingPlanCarryOverHandler",
    "TeachingPlanCopyWeekHandler",
    "TeachingPlanGroupHandler",
    "TeachingPlanFromTimetableHandler",
    "TeachingPlanLessonMoveHandler",
    "TeachingPlanLessonsHandler",
    "TeachingPlansHandler",
    "TeachingPlanReviewWeekHandler",
    "TeachingPlanWeekHandler",
    "TeachingProfileHandler",
    "TeachingProgressHandler",
    "TeachingReportHandler",
    "TeachingRemindersPreviewHandler",
    "TeachingRemindersSyncHandler",
    "TeachingScoresHandler",
    "TeachingSettingsHandler",
    "TeachingStudentHandler",
    "TeachingStudentsHandler",
    "TeachingSuggestionsHandler",
    "TeachingTimetableHandler",
    "TeachingTodayHandler",
    "TEACHING_URLS",
]
