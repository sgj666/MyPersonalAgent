"""``/api/classroom``: a class period played from an artifact.

The classroom view plays a rendered page (a deck's HTML, a dictation sheet)
and, when the teacher ends the period, writes one record to the workspace.
There is no classroom table: the record is an ordinary HTML artifact under
``artifacts/课堂/`` and goes through the same artifact index as every other
output (``agent/memory/conversation_store.record_artifacts``), so the 产出 page,
its preview and its download all work without new plumbing.

The lesson plan's design (§4.2) sketched workspace/classroom/*.json sessions.
Only the record is needed for the first batch: playback state lives in the
page, and one file per finished period is what a teacher looks at afterwards.
"""

import json
import os
import re
from datetime import datetime
from html import escape
from pathlib import Path

import web

from channel.web.core._common import _get_workspace_root, _request_agent_id, _require_auth
from common.atomic_write import write_text_atomic
from common.log import logger

TITLE_MAX = 120
PATH_MAX = 2048
PAGE_MAX = 400


def _fail(code: str, message: str) -> str:
    return json.dumps({"status": "error", "code": code, "message": message}, ensure_ascii=False)


def _body() -> dict:
    raw = web.data()
    if not raw:
        return {}
    body = json.loads(raw)
    if not isinstance(body, dict):
        raise ValueError("request body must be a JSON object")
    return body


def _title(raw) -> str:
    return " ".join(str(raw or "").split())[:TITLE_MAX]


def _number(value, label: str, default: int) -> int:
    if value in (None, ""):
        return default
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label}请填写整数") from None
    return number


def _source_file(workspace: str, raw) -> Path:
    """The played page: an existing HTML file inside this Agent's workspace."""
    if not isinstance(raw, str) or not raw.strip() or len(raw) > PATH_MAX:
        raise ValueError("path 请填写课件或听写单的绝对路径")
    root = Path(workspace).resolve()
    path = Path(os.path.expanduser(raw)).resolve()
    if root != path and root not in path.parents:
        raise ValueError("path 超出当前工作区，请从自己的产出里选择")
    if path.suffix.lower() not in (".html", ".htm"):
        raise ValueError("课堂只播放 HTML 产物")
    if not path.is_file():
        raise KeyError(raw)
    return path


def _moment(raw, default: datetime) -> datetime:
    if isinstance(raw, str) and raw.strip():
        try:
            value = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        except ValueError:
            raise ValueError("时间请使用 ISO 格式") from None
        if value.tzinfo is not None:
            value = value.astimezone().replace(tzinfo=None)
        return value
    return default


def _duration(start: datetime, end: datetime) -> str:
    seconds = max(0, int((end - start).total_seconds()))
    if seconds < 60:
        return "不到 1 分钟"
    minutes, hours = seconds // 60, seconds // 3600
    if hours:
        return f"{hours} 小时 {minutes % 60} 分钟"
    return f"{minutes} 分钟"


def _slug(text: str) -> str:
    slug = re.sub(r"[^\w\-\u4e00-\u9fff]+", "-", text).strip("-_")[:60]
    return slug or "class"


def _target(root: Path, rel: str) -> Path:
    target = (root / rel).resolve()
    if root != target and root not in target.parents:
        raise ValueError("记录路径超出 workspace")
    target.parent.mkdir(parents=True, exist_ok=True)
    return target


def _record_html(*, title: str, source: Path, root: Path, pages: int, page: int,
                 start: datetime, end: datetime, class_id: str) -> str:
    try:
        source_rel = source.relative_to(root).as_posix()
    except ValueError:
        source_rel = str(source)
    rows = [
        ("课题", title),
        ("课件", source_rel),
        ("开始", start.strftime("%Y-%m-%d %H:%M")),
        ("结束", end.strftime("%Y-%m-%d %H:%M")),
        ("时长", _duration(start, end)),
        ("页数", f"共 {pages} 页，讲到第 {page} 页" if pages > 1 else "单页"),
    ]
    if class_id:
        rows.insert(1, ("班级", class_id))
    body = "".join(
        f'<tr><th>{escape(label)}</th><td>{escape(value)}</td></tr>' for label, value in rows
    )
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} · 课堂记录</title>
<style>
  body{{margin:0;padding:40px 24px;background:#f5f2ec;color:#2f2a24;
       font:15px/1.6 "PingFang SC","Microsoft YaHei","WenQuanYi Zen Hei",sans-serif}}
  main{{max-width:720px;margin:0 auto;background:#fff;border:1px solid #e3ddd2;
        border-radius:16px;padding:28px 32px}}
  h1{{margin:0 0 4px;font-size:22px}}
  p.lede{{margin:0 0 24px;color:#7a7168;font-size:13px}}
  table{{border-collapse:collapse;width:100%}}
  th,td{{text-align:left;padding:10px 12px;border-top:1px solid #ece6dc;vertical-align:top}}
  th{{width:88px;color:#7a7168;font-weight:500}}
  footer{{margin-top:24px;color:#9a9188;font-size:12px}}
</style>
</head>
<body>
<main>
  <h1>{escape(title)}</h1>
  <p class="lede">课堂记录 · 青禾教师工作台</p>
  <table>{body}</table>
  <footer>由课堂视图在退出时自动记录，可删除或重命名。</footer>
</main>
</body>
</html>
"""


def _index(record: Path, session_id: str, agent_id):
    """Put the record in the artifact index; a failure is reported, not fatal."""
    from agent.memory import get_conversation_store
    from agent.registry import get_agent_registry

    profile = get_agent_registry().get(agent_id or None, require_enabled=False)
    store = get_conversation_store(getattr(profile, "workspace", "") or str(record.parent))
    return store.record_artifacts(
        session_id,
        [{"path": str(record), "kind": "html", "size": record.stat().st_size,
          "source": "classroom"}],
    )


class ClassroomRecordHandler:
    """POST /api/classroom/record {path, title, pages, page, started_at, ended_at}.

    Writes ``artifacts/课堂/<day>/<title>-<time>.html`` inside the caller's
    workspace, and indexes it so the 产出 page lists it like any other output.
    ``session_id`` attributes the record to the conversation it was made in;
    without one the record still lands (under a stable per-day id) rather than
    silently disappearing.
    """

    def POST(self):
        _require_auth()
        web.header("Content-Type", "application/json; charset=utf-8")
        try:
            body = _body()
            agent_id = _request_agent_id(body)
            workspace = _get_workspace_root(agent_id=agent_id)
            root = Path(workspace).resolve()
            source = _source_file(workspace, body.get("path"))
            title = _title(body.get("title")) or source.stem
            pages = max(1, min(PAGE_MAX, _number(body.get("pages"), "页数", 1)))
            page = max(1, min(pages, _number(body.get("page"), "页码", 1)))
            end = _moment(body.get("ended_at"), datetime.now())
            start = _moment(body.get("started_at"), end)
            if start > end:
                start, end = end, start
            class_id = _title(body.get("class_id"))

            day = end.strftime("%Y-%m-%d")
            stamp = end.strftime("%H%M%S")
            slug = _slug(title)
            rel = f"artifacts/课堂/{day}/{slug}-{stamp}.html"
            record = _target(root, rel)
            write_text_atomic(record, _record_html(
                title=title, source=source, root=root, pages=pages, page=page,
                start=start, end=end, class_id=class_id,
            ))

            session_id = str(body.get("session_id") or "").strip() or f"classroom-{day}"
            indexed = 0
            try:
                indexed = _index(record, session_id, agent_id)
            except Exception as e:
                logger.warning(f"[WebChannel] Classroom record index skipped: {e}")

            return json.dumps({
                "status": "success",
                "record": {
                    "path": str(record),
                    "rel": record.relative_to(root).as_posix(),
                    "title": title,
                    "pages": pages,
                    "page": page,
                    "duration": _duration(start, end),
                },
                "indexed": bool(indexed),
            }, ensure_ascii=False)
        except KeyError as e:
            return _fail("not_found", f"not found: {e.args[0] if e.args else ''}")
        except (ValueError, TypeError) as e:
            return _fail("bad_request", str(e))
        except Exception as e:
            logger.error(f"[WebChannel] Classroom record error: {e}")
            return _fail("bad_request", str(e))


CLASSROOM_URLS = (
    ("/api/classroom/record", "ClassroomRecordHandler"),
)

__all__ = ["ClassroomRecordHandler", "CLASSROOM_URLS"]
