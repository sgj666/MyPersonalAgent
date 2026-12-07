"""``/api/classroom``: a class period played from an artifact.

The classroom view plays a rendered page (a deck's HTML, a dictation sheet)
and, when the teacher ends the period, writes one record to the workspace.
There is no classroom table: the record is an ordinary HTML artifact under
``artifacts/课堂/`` and goes through the same artifact index as every other
output (``agent/memory/conversation_store.record_artifacts``), so the 产出 page,
its preview and its download all work without new plumbing.

Annotation is one `.excalidraw` document per page: it autosaves to
``artifacts/课堂/<slug>/page-<n>.excalidraw`` while the teacher draws, and a
finished period copies those documents (plus the composited PNG preview) next
to its record. Still no classroom table — every file goes through the ordinary
artifact index.
"""

import base64
import binascii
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
SCENE_MAX = 16 * 1024 * 1024
PNG_MAX = 8 * 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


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


def _annotation_path(root: Path, title: str, page: int, suffix: str) -> Path:
    return _target(root, f"artifacts/课堂/{_slug(title)}/page-{page:02d}{suffix}")


def _scene(raw):
    """The Excalidraw document as stored: validate it, return (data, json text).

    Accepts either the object the clients send or its JSON string, because a
    saved ``.excalidraw`` file is exactly that text.
    """
    if isinstance(raw, (str, bytes)):
        try:
            raw = json.loads(raw.decode("utf-8") if isinstance(raw, bytes) else raw)
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("批注数据不是有效的 JSON") from None
    if not isinstance(raw, dict):
        raise ValueError("批注数据必须是 Excalidraw JSON 对象")
    elements = raw.get("elements")
    if not isinstance(elements, list):
        raise ValueError("批注数据缺少 elements 数组")
    if len(elements) > 5000:
        raise ValueError("单页批注元素过多")
    text = json.dumps(raw, ensure_ascii=False, separators=(",", ":"))
    if len(text.encode("utf-8")) > SCENE_MAX:
        raise ValueError("批注数据超过 16MB")
    return raw, text


def _png(raw) -> bytes | None:
    """Decode the preview PNG a client sends: a ``data:image/png;base64,`` URL."""
    if raw in (None, ""):
        return None
    if not isinstance(raw, str):
        raise ValueError("preview_png 必须是 PNG data URL")
    header, _, payload = raw.partition(",")
    if not payload or ";base64" not in header or "image/png" not in header:
        raise ValueError("preview_png 必须是 PNG data URL")
    try:
        data = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("preview_png 不是有效的 base64") from None
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError("preview_png 不是 PNG 图片")
    if len(data) > PNG_MAX:
        raise ValueError("preview_png 超过 8MB")
    return data


def _annotation_sidecar(root: Path, rel_stem: str, page: int, scene_text: str,
                        png: bytes | None) -> list[Path]:
    """Write one page beside the record: ``<stem>-p<n>.excalidraw`` (+ ``.png``)."""
    written = []
    scene_path = _target(root, f"{rel_stem}-p{page}.excalidraw")
    write_text_atomic(scene_path, scene_text)
    written.append(scene_path)
    if png:
        png_path = _target(root, f"{rel_stem}-p{page}.png")
        png_path.write_bytes(png)
        written.append(png_path)
    return written


def _record_html(*, title: str, source: Path, root: Path, pages: int, page: int,
                 start: datetime, end: datetime, class_id: str,
                 annotations: int = 0, preview_png: bytes | None = None) -> str:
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
    if annotations:
        rows.append(("批注", f"共 {annotations} 页批注，已随记录保存为 .excalidraw"))
    body = "".join(
        f'<tr><th>{escape(label)}</th><td>{escape(value)}</td></tr>' for label, value in rows
    )
    preview = ""
    if preview_png:
        encoded = base64.b64encode(preview_png).decode("ascii")
        preview = (
            '<h2 class="anno-title">批注预览</h2>'
            f'<img class="anno" src="data:image/png;base64,{encoded}" alt="底图与批注合成预览">'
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
  h2.anno-title{{margin:28px 0 10px;font-size:15px;color:#7a7168;font-weight:500}}
  img.anno{{display:block;width:100%;height:auto;border:1px solid #ece6dc;border-radius:10px}}
  footer{{margin-top:24px;color:#9a9188;font-size:12px}}
</style>
</head>
<body>
<main>
  <h1>{escape(title)}</h1>
  <p class="lede">课堂记录 · 青禾教师工作台</p>
  <table>{body}</table>
  {preview}
  <footer>由课堂视图在退出时自动记录，可删除或重命名。</footer>
</main>
</body>
</html>
"""


def _index(record: Path, session_id: str, agent_id, extras=()):
    """Put the record (and its annotation sidecars) in the artifact index.

    A failure is reported by the caller, not fatal: the files are already on
    disk and the teacher can still open them.
    """
    from agent.memory import get_conversation_store
    from agent.protocol.artifact import classify_kind
    from agent.registry import get_agent_registry

    profile = get_agent_registry().get(agent_id or None, require_enabled=False)
    store = get_conversation_store(getattr(profile, "workspace", "") or str(record.parent))
    items = [{"path": str(record), "kind": "html", "size": record.stat().st_size,
              "source": "classroom"}]
    for extra in extras:
        items.append({
            "path": str(extra),
            "kind": classify_kind(str(extra)),
            "size": extra.stat().st_size,
            "source": "classroom-annotation",
        })
    return store.record_artifacts(session_id, items)


def _annotation_pages(raw, pages: int) -> list[tuple[int, dict, str, bytes | None]]:
    """Validate the per-page annotation payloads sent with the record."""
    if raw in (None, ""):
        return []
    if not isinstance(raw, list):
        raise ValueError("annotations 必须是数组")
    if len(raw) > pages:
        raise ValueError("批注页数多于课堂页数")
    result, seen = [], set()
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("每条批注必须包含 page 与 scene")
        page = max(1, min(pages, _number(item.get("page"), "批注页码", 1)))
        if page in seen:
            raise ValueError(f"第 {page} 页批注重复")
        seen.add(page)
        scene, text = _scene(item.get("scene"))
        png = _png(item.get("png"))
        marked = any(
            isinstance(el, dict) and not el.get("isDeleted")
            for el in scene.get("elements") or []
        )
        if not marked and not png:
            continue
        result.append((page, scene, text, png))
    result.sort(key=lambda row: row[0])
    return result


class ClassroomRecordHandler:
    """POST ``/api/classroom/record`` with the played page and its annotations.

    Writes ``artifacts/课堂/<day>/<title>-<time>.html`` plus one
    ``-p<n>.excalidraw`` (and PNG preview) beside it for every annotated page,
    then indexes all of them so the 产出 page lists them like any other output.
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
            rel_stem = f"artifacts/课堂/{day}/{slug}-{stamp}"
            record = _target(root, f"{rel_stem}.html")

            annotations = _annotation_pages(body.get("annotations"), pages)
            sidecars: list[Path] = []
            for annotation_page, _scene_data, scene_text, png in annotations:
                sidecars.extend(_annotation_sidecar(
                    root, rel_stem, annotation_page, scene_text, png,
                ))
            preview = next(
                (png for _p, _s, _t, png in annotations if png and len(png) <= 4 * 1024 * 1024),
                None,
            )
            write_text_atomic(record, _record_html(
                title=title, source=source, root=root, pages=pages, page=page,
                start=start, end=end, class_id=class_id,
                annotations=len(annotations), preview_png=preview,
            ))

            session_id = str(body.get("session_id") or "").strip() or f"classroom-{day}"
            indexed = 0
            try:
                indexed = _index(record, session_id, agent_id, extras=sidecars)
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
                    "annotations": [p.relative_to(root).as_posix() for p in sidecars],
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


class ClassroomAnnotationHandler:
    """GET/POST ``/api/classroom/annotation``: one page's live annotation.

    The classroom keeps the canvas it is drawing on in
    ``artifacts/课堂/<title-slug>/page-<n>.excalidraw`` so reopening the deck
    restores the teacher's marks, and the same file is what the finished
    record copies beside itself. ``GET`` returns ``{exists, scene}`` rather
    than 404: a page with no annotation yet is the normal case.
    """

    def GET(self):
        _require_auth()
        web.header("Content-Type", "application/json; charset=utf-8")
        try:
            params = web.input(path="", title="", page="", agent_id="")
            agent_id = _request_agent_id(params)
            workspace = _get_workspace_root(agent_id=agent_id)
            root = Path(workspace).resolve()
            source = _source_file(workspace, params.get("path"))
            title = _title(params.get("title")) or source.stem
            page = max(1, min(PAGE_MAX, _number(params.get("page"), "页码", 1)))
            scene_path = _annotation_path(root, title, page, ".excalidraw")
            png_path = _annotation_path(root, title, page, ".png")
            scene = None
            if scene_path.is_file():
                if scene_path.stat().st_size > SCENE_MAX:
                    raise ValueError("批注文件超过 16MB")
                scene = json.loads(scene_path.read_text(encoding="utf-8"))
            return json.dumps({
                "status": "success",
                "exists": scene is not None,
                "scene": scene,
                "page": page,
                "png": png_path.is_file(),
                "rel": (scene_path.relative_to(root).as_posix()
                        if scene_path.is_file() else ""),
            }, ensure_ascii=False)
        except KeyError as e:
            return _fail("not_found", f"not found: {e.args[0] if e.args else ''}")
        except (ValueError, TypeError) as e:
            return _fail("bad_request", str(e))
        except Exception as e:
            logger.error(f"[WebChannel] Classroom annotation read error: {e}")
            return _fail("bad_request", str(e))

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
            page = max(1, min(PAGE_MAX, _number(body.get("page"), "页码", 1)))
            _scene_data, scene_text = _scene(body.get("scene"))
            png = _png(body.get("png"))

            scene_path = _annotation_path(root, title, page, ".excalidraw")
            write_text_atomic(scene_path, scene_text)
            png_path = _annotation_path(root, title, page, ".png")
            if png:
                png_path.write_bytes(png)
            elif png_path.is_file():
                # A new scene without a preview must not leave the old image
                # next to it pretending to show the current marks.
                png_path.unlink(missing_ok=True)

            return json.dumps({
                "status": "success",
                "page": page,
                "rel": scene_path.relative_to(root).as_posix(),
                "png": png is not None,
            }, ensure_ascii=False)
        except KeyError as e:
            return _fail("not_found", f"not found: {e.args[0] if e.args else ''}")
        except (ValueError, TypeError) as e:
            return _fail("bad_request", str(e))
        except Exception as e:
            logger.error(f"[WebChannel] Classroom annotation save error: {e}")
            return _fail("bad_request", str(e))


CLASSROOM_URLS = (
    ("/api/classroom/record", "ClassroomRecordHandler"),
    ("/api/classroom/annotation", "ClassroomAnnotationHandler"),
)

__all__ = ["ClassroomRecordHandler", "ClassroomAnnotationHandler", "CLASSROOM_URLS"]
