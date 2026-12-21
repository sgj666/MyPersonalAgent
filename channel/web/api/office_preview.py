"""Turn .docx / .pptx files into self-contained HTML for the preview panel.

Standard library only (zipfile + ElementTree): the preview server has no office
dependency, and both the web console and the Electron client load the same
signed /preview URL inside a sandboxed iframe. Every document string is escaped
and the only embedded resources are bytes read out of the document's own zip.
"""

import base64
import html
import os
import posixpath
import re
import threading
import xml.etree.ElementTree as ET
import zipfile
from collections import OrderedDict

MAX_PREVIEW_BYTES = 50 * 1024 * 1024
CACHE_LIMIT = 8

SUPPORTED_OFFICE_EXTS = {".docx", ".pptx"}
LEGACY_OFFICE_EXTS = {".doc", ".ppt"}

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

_IMAGE_MIMES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
}
_SAFE_LINK_RE = re.compile(r"^(https?://|mailto:)", re.I)
_HEX_COLOR_RE = re.compile(r"^[0-9a-fA-F]{6}$")

_cache = OrderedDict()
_cache_lock = threading.Lock()


class OfficePreviewError(Exception):
    """A user-presentable reason the document could not be rendered."""


def office_preview_kind(path):
    """'docx' / 'pptx' for supported files, else None."""
    ext = os.path.splitext(path)[1].lower()
    if ext in SUPPORTED_OFFICE_EXTS:
        return ext[1:]
    return None


def is_office_preview_path(path):
    return office_preview_kind(path) is not None or os.path.splitext(path)[1].lower() in LEGACY_OFFICE_EXTS


def render_office_preview(path):
    """Render ``path`` as an HTML document (bytes). Never raises for bad input."""
    ext = os.path.splitext(path)[1].lower()
    if ext in LEGACY_OFFICE_EXTS:
        return error_page(
            "旧版 .doc/.ppt 暂不支持内嵌预览，请另存为 .docx/.pptx 后重试或下载查看",
            title="暂不支持预览",
        ).encode("utf-8")
    if ext not in SUPPORTED_OFFICE_EXTS:
        return error_page("该文件不是可预览的 Word/PowerPoint 文档").encode("utf-8")
    try:
        st = os.stat(path)
    except OSError:
        return error_page("文件不存在或已被移动").encode("utf-8")
    if not os.path.isfile(path):
        return error_page("文件不存在或已被移动").encode("utf-8")
    if st.st_size > MAX_PREVIEW_BYTES:
        return error_page("文件过大（超过 50MB），无法内嵌预览，请下载后查看").encode("utf-8")

    key = (os.path.realpath(path), st.st_mtime_ns, st.st_size)
    with _cache_lock:
        cached = _cache.get(key)
        if cached is not None:
            _cache.move_to_end(key)
            return cached
    try:
        with zipfile.ZipFile(path) as zf:
            if ext == ".docx":
                body = _docx_html(zf)
            else:
                body = _pptx_html(zf)
        out = body.encode("utf-8")
    except OfficePreviewError as e:
        return error_page(str(e)).encode("utf-8")
    except (zipfile.BadZipFile, zipfile.LargeZipFile):
        return error_page("文件已损坏、不是有效的 Office 文档，或已加密，无法预览").encode("utf-8")
    except RuntimeError:
        # zipfile raises RuntimeError for an encrypted member.
        return error_page("文档已加密，暂不支持内嵌预览，请下载后查看").encode("utf-8")
    except Exception:
        return error_page("文档解析失败，可能已损坏，请下载后查看").encode("utf-8")
    with _cache_lock:
        _cache[key] = out
        _cache.move_to_end(key)
        while len(_cache) > CACHE_LIMIT:
            _cache.popitem(last=False)
    return out


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------

def _esc(value):
    return html.escape(str(value or ""), quote=True)


def _safe_color(value):
    value = (value or "").lstrip("#")
    return f"#{value}" if _HEX_COLOR_RE.match(value) else None


def _xml(zf, member):
    try:
        raw = zf.read(member)
    except KeyError:
        return None
    try:
        return ET.fromstring(raw)
    except ET.ParseError:
        return None


def _rels(zf, rels_member, base_dir):
    """rId -> (is_external, target_or_member)."""
    root = _xml(zf, rels_member)
    out = {}
    if root is None:
        return out
    for rel in root:
        rid = rel.get("Id")
        target = rel.get("Target") or ""
        if not rid or not target:
            continue
        external = (rel.get("TargetMode") or "").lower() == "external"
        if external:
            out[rid] = (True, target)
        else:
            if target.startswith("/"):
                member = posixpath.normpath(target).lstrip("/")
            else:
                member = posixpath.normpath(posixpath.join(base_dir, target))
            out[rid] = (False, member)
    return out


def _data_uri(zf, member):
    member = (member or "").lstrip("/")
    ext = posixpath.splitext(member)[1].lower()
    mime = _IMAGE_MIMES.get(ext)
    if not mime:
        return None
    try:
        raw = zf.read(member)
    except KeyError:
        return None
    if not raw:
        return None
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def _page(title, body, css):
    return (
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
        f"<title>{_esc(title)}</title><style>{css}</style></head>"
        f"<body>{body}</body></html>"
    )


def error_page(message, title="无法预览"):
    css = """
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;padding:24px;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
background:#f8fafc;color:#334155}
.box{max-width:440px;text-align:center;background:#fff;border:1px solid #e2e8f0;border-radius:12px;
padding:28px 26px;box-shadow:0 4px 18px rgba(15,23,42,.06)}
.icon{font-size:28px;line-height:1;margin-bottom:10px;color:#94a3b8}
h1{font-size:16px;margin:0 0 8px;color:#0f172a}
p{margin:0;font-size:13.5px;line-height:1.7;word-break:break-word}
"""
    body = (
        "<div class=\"box\"><div class=\"icon\">&#128196;</div>"
        f"<h1>{_esc(title)}</h1><p>{_esc(message)}</p></div>"
    )
    return _page(title, body, css)


# ---------------------------------------------------------------------------
# DOCX
# ---------------------------------------------------------------------------

_DOCX_CSS = """
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#eef1f5;color:#1f2937;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
.doc-page{max-width:800px;margin:24px auto;background:#fff;padding:clamp(24px,5vw,56px);
box-shadow:0 1px 4px rgba(15,23,42,.08),0 10px 28px rgba(15,23,42,.06);border-radius:4px;
line-height:1.78;font-size:15px;overflow-wrap:anywhere;word-break:break-word}
@media (max-width:640px){body{background:#fff}.doc-page{margin:0;border-radius:0;padding:20px 18px}}
h1,h2,h3,h4,h5,h6{color:#111827;line-height:1.35;margin:1.15em 0 .5em;font-weight:700}
h1{font-size:1.9em;border-bottom:1px solid #e5e7eb;padding-bottom:.25em}
h2{font-size:1.5em}h3{font-size:1.25em}h4{font-size:1.1em}h5{font-size:1em}h6{font-size:.92em;color:#4b5563}
p{margin:.55em 0}
ul,ol{margin:.55em 0;padding-left:1.9em}
li{margin:.22em 0}
a{color:#2563eb;text-decoration:underline;text-underline-offset:2px}
.doc-img{max-width:100%;height:auto;display:block;margin:10px auto}
.doc-table-wrap{max-width:100%;overflow-x:auto;margin:12px 0}
.doc-table{border-collapse:collapse;width:100%;font-size:.94em}
.doc-table td{border:1px solid #cbd5e1;padding:6px 10px;vertical-align:top;min-width:36px}
.doc-table tr:nth-child(even) td{background:#f8fafc}
.doc-em{font-style:italic}.doc-u{text-decoration:underline}.doc-s{text-decoration:line-through}
"""

_ALIGN_MAP = {
    "left": "left", "start": "left", "center": "center",
    "right": "right", "end": "right", "both": "justify", "distribute": "justify",
}


def _docx_heading_levels(zf):
    root = _xml(zf, "word/styles.xml")
    levels = {}
    if root is None:
        return levels
    for style in root.findall(W + "style"):
        sid = style.get(W + "styleId")
        if not sid:
            continue
        name_el = style.find(W + "name")
        name = (name_el.get(W + "val") if name_el is not None else "") or ""
        level = None
        m = re.search(r"(?:heading|标题|標題)\s*([1-6])", name, re.I)
        if not m:
            m = re.match(r"^(?:heading|标题|標題)([1-6])$", sid.strip(), re.I)
        if m:
            level = int(m.group(1))
        else:
            outline = style.find(f"{W}pPr/{W}outlineLvl")
            if outline is not None:
                try:
                    val = int(outline.get(W + "val"))
                    if 0 <= val <= 5:
                        level = val + 1
                except (TypeError, ValueError):
                    pass
        if level:
            levels[sid] = level
    return levels


def _docx_style_numbering(zf):
    """styleId -> (numId, ilvl) for styles such as List Number / List Bullet."""
    root = _xml(zf, "word/styles.xml")
    out = {}
    if root is None:
        return out
    for style in root.findall(W + "style"):
        sid = style.get(W + "styleId")
        num_pr = style.find(f"{W}pPr/{W}numPr")
        if not sid or num_pr is None:
            continue
        num_id_el = num_pr.find(W + "numId")
        ilvl_el = num_pr.find(W + "ilvl")
        num_id = num_id_el.get(W + "val") if num_id_el is not None else None
        if num_id and num_id != "0":
            out[sid] = (num_id, ilvl_el.get(W + "val") if ilvl_el is not None else "0")
    return out


def _docx_numbering(zf):
    """(numId, ilvl) -> 'bullet' | 'decimal'."""
    root = _xml(zf, "word/numbering.xml")
    if root is None:
        return {}
    abstract = {}
    for an in root.findall(W + "abstractNum"):
        aid = an.get(W + "abstractNumId")
        lvls = {}
        for lvl in an.findall(W + "lvl"):
            ilvl = lvl.get(W + "ilvl") or "0"
            fmt_el = lvl.find(W + "numFmt")
            lvls[ilvl] = (fmt_el.get(W + "val") if fmt_el is not None else "bullet") or "bullet"
        if aid is not None:
            abstract[aid] = lvls
    out = {}
    for num in root.findall(W + "num"):
        nid = num.get(W + "numId")
        abs_el = num.find(W + "abstractNumId")
        if nid is None or abs_el is None:
            continue
        for ilvl, fmt in (abstract.get(abs_el.get(W + "val")) or {}).items():
            if fmt == "bullet":
                out[(nid, ilvl)] = "bullet"
            elif fmt != "none":
                out[(nid, ilvl)] = "decimal"
    return out


def _docx_run(run, ctx):
    rpr = run.find(W + "rPr")
    bold = italic = underline = strike = False
    color = None
    size_cqw = None
    vert = None
    if rpr is not None:
        b = rpr.find(W + "b")
        bold = b is not None and (b.get(W + "val") or "true").lower() not in ("0", "false", "off")
        i = rpr.find(W + "i")
        italic = i is not None and (i.get(W + "val") or "true").lower() not in ("0", "false", "off")
        u = rpr.find(W + "u")
        underline = u is not None and (u.get(W + "val") or "single").lower() != "none"
        s = rpr.find(W + "strike")
        ds = rpr.find(W + "dstrike")
        strike = (s is not None or ds is not None) and (
            (s if s is not None else ds).get(W + "val") or "true"
        ).lower() not in ("0", "false", "off")
        color_el = rpr.find(W + "color")
        if color_el is not None:
            color = _safe_color(color_el.get(W + "val"))
        sz_el = rpr.find(W + "sz")
        if sz_el is not None:
            try:
                # half-points -> pt -> px scaled against the 800px reading column
                half = float(sz_el.get(W + "val"))
                if 8 <= half <= 400:
                    size_cqw = None
                    size_px = half / 2 * 4 / 3
                    color_size = round(size_px, 1)
                    size_cqw = color_size
            except (TypeError, ValueError):
                size_cqw = None
        va = rpr.find(W + "vertAlign")
        if va is not None:
            vert = va.get(W + "val")

    pieces = []
    for child in run:
        tag = child.tag
        if tag == W + "t":
            pieces.append(_esc(child.text))
        elif tag == W + "tab":
            pieces.append("&emsp;")
        elif tag in (W + "br", W + "cr"):
            pieces.append("<br>")
        elif tag == W + "noBreakHyphen":
            pieces.append("-")
        elif tag == W + "drawing":
            img = _docx_drawing(child, ctx)
            if img:
                pieces.append(img)
    content = "".join(pieces)
    if not content:
        return ""
    if content.startswith("<img"):
        return content
    styles = []
    if color:
        styles.append(f"color:{color}")
    if size_cqw:
        styles.append(f"font-size:{size_cqw}px")
    if styles:
        content = f'<span style="{";".join(styles)}">{content}</span>'
    if underline:
        content = f'<span class="doc-u">{content}</span>'
    if strike:
        content = f'<span class="doc-s">{content}</span>'
    if italic:
        content = f"<em>{content}</em>"
    if bold:
        content = f"<strong>{content}</strong>"
    if vert == "superscript":
        content = f"<sup>{content}</sup>"
    elif vert == "subscript":
        content = f"<sub>{content}</sub>"
    return content


def _docx_drawing(drawing, ctx):
    for blip in drawing.iter(A + "blip"):
        rid = blip.get(R + "embed") or blip.get(R + "link")
        rel = ctx["rels"].get(rid)
        if not rel or rel[0]:
            continue
        uri = _data_uri(ctx["zf"], rel[1])
        if uri:
            return f'<img class="doc-img" src="{uri}" alt="">'
    return ""


def _docx_inline(container, ctx):
    out = []
    for child in container:
        tag = child.tag
        if tag == W + "r":
            out.append(_docx_run(child, ctx))
        elif tag == W + "hyperlink":
            inner = _docx_inline(child, ctx)
            rel = ctx["rels"].get(child.get(R + "id"))
            if rel and rel[0] and _SAFE_LINK_RE.match(rel[1]):
                out.append(f'<a href="{_esc(rel[1])}" target="_blank" rel="noopener noreferrer">{inner}</a>')
            else:
                out.append(inner)
        elif tag == W + "sdt":
            content = child.find(W + "sdtContent")
            if content is not None:
                out.append(_docx_inline(content, ctx))
        elif tag in (W + "fldSimple", W + "ins", W + "smartTag", W + "customXml"):
            out.append(_docx_inline(child, ctx))
    return "".join(out)


def _docx_paragraph(p, ctx, in_table=False):
    ppr = p.find(W + "pPr")
    style_id = None
    align = None
    list_info = None
    heading = None
    if ppr is not None:
        style_el = ppr.find(W + "pStyle")
        if style_el is not None:
            style_id = style_el.get(W + "val")
        jc = ppr.find(W + "jc")
        if jc is not None:
            align = _ALIGN_MAP.get(jc.get(W + "val") or "")
        num_pr = ppr.find(W + "numPr")
        num_id = ilvl = None
        if num_pr is not None:
            num_id_el = num_pr.find(W + "numId")
            ilvl_el = num_pr.find(W + "ilvl")
            num_id = num_id_el.get(W + "val") if num_id_el is not None else None
            ilvl = ilvl_el.get(W + "val") if ilvl_el is not None else "0"
        elif style_id and style_id in ctx["style_numbering"]:
            num_id, ilvl = ctx["style_numbering"][style_id]
        if num_id and num_id != "0" and not in_table:
            kind = ctx["numbering"].get((num_id, ilvl or "0"), "bullet")
            list_info = "ul" if kind == "bullet" else "ol"
        if not heading:
            heading = ctx["headings"].get(style_id)
            if heading is None:
                outline = ppr.find(W + "outlineLvl")
                if outline is not None:
                    try:
                        val = int(outline.get(W + "val"))
                        if 0 <= val <= 5:
                            heading = val + 1
                    except (TypeError, ValueError):
                        pass
    inner = _docx_inline(p, ctx)
    style = f' style="text-align:{align}"' if align else ""
    if heading:
        return {"list": list_info, "html": f"<h{heading}{style}>{inner}</h{heading}>"}
    return {"list": list_info, "html": f"<p{style}>{inner}</p>"}


def _docx_blocks(container, ctx, in_table=False):
    out = []
    pending_tag = None
    pending_items = []

    def flush_list():
        nonlocal pending_tag, pending_items
        if pending_tag:
            out.append(f"<{pending_tag}>{''.join(pending_items)}</{pending_tag}>")
        pending_tag = None
        pending_items = []

    def visit(node):
        nonlocal pending_tag, pending_items
        for child in node:
            tag = child.tag
            if tag == W + "p":
                para = _docx_paragraph(child, ctx, in_table=in_table)
                if para["list"]:
                    if pending_tag != para["list"]:
                        flush_list()
                        pending_tag = para["list"]
                    inner = re.sub(r"^<(?:p|h[1-6])[^>]*>(.*)</(?:p|h[1-6])>$", r"\1", para["html"], flags=re.S)
                    pending_items.append(f"<li>{inner}</li>")
                else:
                    flush_list()
                    out.append(para["html"])
            elif tag == W + "tbl":
                flush_list()
                out.append(_docx_table(child, ctx))
            elif tag == W + "sdt":
                content = child.find(W + "sdtContent")
                if content is not None:
                    visit(content)
            elif tag in (W + "customXml", W + "ins"):
                visit(child)

    visit(container)
    flush_list()
    return "".join(out)


def _docx_table(tbl, ctx):
    rows = []
    for tr in tbl.findall(W + "tr"):
        cells = []
        for tc in tr.findall(W + "tc"):
            tcpr = tc.find(W + "tcPr")
            colspan = 1
            vmerge = None
            if tcpr is not None:
                gs = tcpr.find(W + "gridSpan")
                if gs is not None:
                    try:
                        colspan = max(1, min(int(gs.get(W + "val")), 50))
                    except (TypeError, ValueError):
                        colspan = 1
                vm = tcpr.find(W + "vMerge")
                if vm is not None:
                    vmerge = vm.get(W + "val") or "continue"
            if vmerge == "continue":
                continue
            cells.append(f'<td colspan="{colspan}">{_docx_blocks(tc, ctx, in_table=True)}</td>')
        rows.append(f"<tr>{''.join(cells)}</tr>")
    return f'<div class="doc-table-wrap"><table class="doc-table">{"".join(rows)}</table></div>'


def _docx_html(zf):
    root = _xml(zf, "word/document.xml")
    if root is None:
        raise OfficePreviewError("Word 文档缺少正文内容，无法预览")
    body = root.find(W + "body")
    if body is None:
        raise OfficePreviewError("Word 文档缺少正文内容，无法预览")
    ctx = {
        "zf": zf,
        "rels": _rels(zf, "word/_rels/document.xml.rels", "word"),
        "headings": _docx_heading_levels(zf),
        "numbering": _docx_numbering(zf),
        "style_numbering": _docx_style_numbering(zf),
    }
    content = _docx_blocks(body, ctx)
    if not content.strip():
        content = '<p style="color:#94a3b8">（文档内容为空）</p>'
    title = "Word 文档"
    return _page(title, f'<article class="doc-page">{content}</article>', _DOCX_CSS)


# ---------------------------------------------------------------------------
# PPTX
# ---------------------------------------------------------------------------

_PPTX_CSS = """
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#eef1f5;color:#1f2937;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
.deck{max-width:1180px;margin:0 auto;padding:22px 20px 32px}
.slide-wrap{position:relative;margin:0 auto 26px}
.slide{position:relative;width:100%;background:#fff;border-radius:10px;overflow:hidden;
box-shadow:0 1px 3px rgba(15,23,42,.12),0 10px 26px rgba(15,23,42,.10);
container-type:inline-size;font-size:18px;font-size:1.875cqw;line-height:1.3}
.slide-num{position:absolute;right:6px;bottom:-18px;font-size:11px;color:#94a3b8;letter-spacing:.02em}
.slide-text{position:absolute;display:flex;flex-direction:column;overflow:hidden;white-space:pre-wrap;
word-break:break-word;overflow-wrap:anywhere}
.slide-text p,.slide-text .sp{display:block}
.slide-text p{margin:0 0 .18em}
.slide-img{position:absolute;object-fit:contain}
.slide-table{position:absolute;border-collapse:collapse;table-layout:fixed;overflow:hidden}
.slide-table td{border:1px solid #cbd5e1;padding:4px 6px;vertical-align:top;overflow:hidden;word-break:break-word}
.slide-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:1.6cqw}
@media (max-width:640px){.deck{padding:12px 10px 24px}.slide-wrap{margin-bottom:22px}}
"""

_DEFAULT_THEME = {
    "dk1": "#000000", "lt1": "#ffffff", "dk2": "#1f2937", "lt2": "#f3f4f6",
    "tx1": "#000000", "bg1": "#ffffff", "tx2": "#1f2937", "bg2": "#f3f4f6",
    "accent1": "#2563eb", "accent2": "#dc2626", "accent3": "#059669",
    "accent4": "#d97706", "accent5": "#7c3aed", "accent6": "#0891b2",
    "hlink": "#2563eb", "folHlink": "#7c3aed",
}

_ALIGN_PPT = {"l": "left", "ctr": "center", "r": "right", "just": "justify", "dist": "justify"}


def _pptx_theme(zf):
    theme = dict(_DEFAULT_THEME)
    root = _xml(zf, "ppt/theme/theme1.xml")
    if root is None:
        return theme
    scheme = root.find(f".//{A}clrScheme")
    if scheme is None:
        return theme
    for child in scheme:
        local = child.tag.split("}")[-1]
        srgb = child.find(A + "srgbClr")
        if srgb is not None:
            color = _safe_color(srgb.get("val"))
        else:
            sys_clr = child.find(A + "sysClr")
            color = _safe_color(sys_clr.get("lastClr")) if sys_clr is not None else None
        if color:
            theme[local] = color
    theme["tx1"] = theme.get("dk1", "#000000")
    theme["bg1"] = theme.get("lt1", "#ffffff")
    theme["tx2"] = theme.get("dk2", "#1f2937")
    theme["bg2"] = theme.get("lt2", "#f3f4f6")
    return theme


def _pptx_color(parent, theme):
    if parent is None:
        return None
    srgb = parent.find(A + "srgbClr")
    if srgb is not None:
        return _safe_color(srgb.get("val"))
    scheme = parent.find(A + "schemeClr")
    if scheme is not None:
        return theme.get(scheme.get("val") or "")
    sys_clr = parent.find(A + "sysClr")
    if sys_clr is not None:
        return _safe_color(sys_clr.get("lastClr"))
    return None


def _pptx_xfrm_box(el, cx, cy):
    """(left, top, width, height) as percentages, or None."""
    sp_pr = el.find(P + "spPr")
    xfrm = sp_pr.find(A + "xfrm") if sp_pr is not None else None
    if xfrm is None:
        xfrm = el.find(P + "xfrm")
    if xfrm is None:
        return None
    off = xfrm.find(A + "off")
    ext = xfrm.find(A + "ext")
    if off is None or ext is None or cx <= 0 or cy <= 0:
        return None
    try:
        x = float(off.get("x") or 0)
        y = float(off.get("y") or 0)
        w = float(ext.get("cx") or 0)
        h = float(ext.get("cy") or 0)
    except (TypeError, ValueError):
        return None
    if w <= 0 or h <= 0:
        return None
    return (x / cx * 100, y / cy * 100, w / cx * 100, h / cy * 100)


def _box_style(box):
    if not box:
        return ""
    left, top, width, height = box
    return (
        f"left:{left:.3f}%;top:{top:.3f}%;width:{width:.3f}%;height:{height:.3f}%;"
    )


def _pptx_run_html(run, theme, cx):
    rpr = run.find(A + "rPr")
    text_el = run.find(A + "t")
    text = _esc(text_el.text if text_el is not None else "")
    if not text:
        return "", False
    styles = []
    bold = italic = underline = False
    color = None
    if rpr is not None:
        bold = (rpr.get("b") or "0").lower() in ("1", "true")
        italic = (rpr.get("i") or "0").lower() in ("1", "true")
        underline = (rpr.get("u") or "none").lower() not in ("none", "0", "false")
        sz = rpr.get("sz")
        if sz:
            try:
                # hundredths of a point, sized relative to slide width so the
                # whole card scales down on narrow screens.
                pt = float(sz) / 100
                if 4 <= pt <= 400 and cx > 0:
                    cqw = pt * 12700 * 100 / cx
                    styles.append(f"font-size:{cqw:.3f}cqw")
            except (TypeError, ValueError):
                pass
        color = _pptx_color(rpr.find(A + "solidFill"), theme)
        if color:
            styles.append(f"color:{color}")
        fill_el = rpr.find(A + "highlight")
        if fill_el is not None:
            hl = _pptx_color(fill_el, theme)
            if hl:
                styles.append(f"background:{hl}")
    if styles:
        text = f'<span style="{";".join(styles)}">{text}</span>'
    if underline:
        text = f"<u>{text}</u>"
    if italic:
        text = f"<em>{text}</em>"
    if bold:
        text = f"<strong>{text}</strong>"
    return text, True


def _pptx_text_body(tx_body, theme, cx, default_cqw=None):
    if tx_body is None:
        return ""
    out = []
    ordered_index = 0
    for para in tx_body.findall(A + "p"):
        ppr = para.find(A + "pPr")
        styles = []
        bullet = None
        if ppr is not None:
            algn = ppr.get("algn")
            if algn in _ALIGN_PPT:
                styles.append(f"text-align:{_ALIGN_PPT[algn]}")
            lvl = ppr.get("lvl")
            if lvl:
                try:
                    styles.append(f"margin-left:{max(0, int(lvl)) * 1.4:.1f}em")
                except ValueError:
                    pass
            if ppr.find(A + "buNone") is not None:
                bullet = False
            elif ppr.find(A + "buAutoNum") is not None:
                bullet = "num"
            elif ppr.find(A + "buChar") is not None or ppr.find(A + "buBlip") is not None:
                bullet = "bullet"
            spc = ppr.get("spcBef")
            if spc is not None:
                pass
        runs = []
        has_text = False
        for child in para:
            if child.tag in (A + "r", A + "fld"):
                html_run, nonempty = _pptx_run_html(child, theme, cx)
                if nonempty:
                    has_text = True
                runs.append(html_run)
            elif child.tag == A + "br":
                runs.append("<br>")
                has_text = True
            elif child.tag == A + "tab":
                runs.append("&emsp;")
        inner = "".join(runs)
        if not has_text and inner == "":
            out.append('<p style="min-height:.7em">&nbsp;</p>')
            continue
        prefix = ""
        if bullet is True or bullet == "bullet":
            prefix = "• "
        elif bullet == "num":
            ordered_index += 1
            prefix = f"{ordered_index}. "
        else:
            ordered_index = 0
        style = f' style="{";".join(styles)}"' if styles else ""
        out.append(f"<p{style}>{prefix}{inner}</p>")
    return "".join(out)


def _pptx_shape_box(shape, cx, cy, layout_boxes, order):
    box = _pptx_xfrm_box(shape, cx, cy)
    if box:
        return box
    ph = shape.find(f"{P}nvSpPr/{P}nvPr/{P}ph")
    if ph is None:
        ph = shape.find(f"{P}nvPicPr/{P}nvPr/{P}ph")
    if ph is not None:
        idx = ph.get("idx")
        ptype = ph.get("type")
        box = layout_boxes.get(("idx", idx)) if idx is not None else None
        if box is None and ptype:
            box = layout_boxes.get(("type", ptype))
        if box is None and idx is None and ptype is None:
            box = layout_boxes.get(("type", "body"))
        if box:
            return box
    # No geometry to inherit: lay the shape out in reading order so text is not
    # piled at 0,0.
    top = 6 + (order % 8) * 11
    return (6, top, 88, 10)


def _pptx_placeholder_boxes(zf, slide_member, slide_rels):
    """Positions inherited from the slide layout, keyed by placeholder idx/type."""
    layout_member = None
    for external, target in slide_rels.values():
        if not external and "slideLayout" in target:
            layout_member = target
            break
    if not layout_member:
        return {}
    root = _xml(zf, layout_member)
    if root is None:
        return {}
    boxes = {}
    for sp in root.iter(P + "sp"):
        ph = sp.find(f"{P}nvSpPr/{P}nvPr/{P}ph")
        if ph is None:
            continue
        # Layout coordinates need the real slide size; keep raw EMU for now.
        sp_pr = sp.find(P + "spPr")
        xfrm = sp_pr.find(A + "xfrm") if sp_pr is not None else None
        if xfrm is None:
            continue
        off = xfrm.find(A + "off")
        ext = xfrm.find(A + "ext")
        if off is None or ext is None:
            continue
        try:
            raw = (float(off.get("x") or 0), float(off.get("y") or 0),
                   float(ext.get("cx") or 0), float(ext.get("cy") or 0))
        except (TypeError, ValueError):
            continue
        idx = ph.get("idx")
        ptype = ph.get("type")
        if idx is not None:
            boxes[("idx", idx)] = raw
        if ptype:
            boxes[("type", ptype)] = raw
        if idx is None and ptype is None:
            boxes[("type", "body")] = raw
    return boxes


def _layout_box_to_pct(box, cx, cy):
    if not box or cx <= 0 or cy <= 0:
        return None
    x, y, w, h = box
    if w <= 0 or h <= 0:
        return None
    return (x / cx * 100, y / cy * 100, w / cx * 100, h / cy * 100)


def _pptx_slide_children(tree, tag):
    for child in tree:
        yield child


def _pptx_picture(pic, ctx, box):
    blip = None
    for candidate in (pic.find(f"{P}blipFill/{A}blip"), pic.find(A + "blipFill/" + A + "blip")):
        if candidate is not None:
            blip = candidate
            break
    if blip is None:
        blip = pic.find(".//" + A + "blip")
    if blip is None:
        return ""
    rid = blip.get(R + "embed") or blip.get(R + "link")
    rel = ctx["slide_rels"].get(rid)
    if not rel or rel[0]:
        return ""
    uri = _data_uri(ctx["zf"], rel[1])
    if not uri:
        return ""
    if box:
        style = _box_style(box)
        return f'<img class="slide-img" src="{uri}" alt="" style="{style}">'
    return f'<img class="slide-img" src="{uri}" alt="" style="position:static;max-width:100%;max-height:100%;display:block;margin:auto">'


def _pptx_sp(sp, ctx, slide_tree, order):
    box = _pptx_shape_box(sp, ctx["cx"], ctx["cy"], ctx["layout_boxes"], order)
    styles = [_box_style(box)]
    sp_pr = sp.find(P + "spPr")
    if sp_pr is not None:
        fill = sp_pr.find(A + "solidFill")
        if fill is not None:
            color = _pptx_color(fill, ctx["theme"])
            if color:
                styles.append(f"background:{color}")
        grad = sp_pr.find(A + "gradFill")
        if grad is not None:
            gs_lst = grad.find(A + "gsLst")
            stops = []
            if gs_lst is not None:
                for gs in gs_lst.findall(A + "gs")[:4]:
                    color = _pptx_color(gs, ctx["theme"])
                    if color:
                        try:
                            pos = float(gs.get("pos") or 0) / 1000
                        except ValueError:
                            pos = 0
                        stops.append(f"{color} {pos:.0f}%")
            if stops:
                styles.append(f"background:linear-gradient(135deg,{','.join(stops)})")
        ln = sp_pr.find(A + "ln")
        if ln is not None:
            line_color = _pptx_color(ln.find(A + "solidFill"), ctx["theme"])
            if line_color:
                styles.append(f"border:1px solid {line_color}")
        if sp_pr.find(A + "noFill") is not None:
            pass
    else:
        styles = [s for s in styles if s]
    styles = [s for s in styles if s]
    tx_body = sp.find(P + "txBody")
    if tx_body is not None:
        body_pr = tx_body.find(A + "bodyPr")
        anchor = body_pr.get("anchor") if body_pr is not None else None
        justify = {"t": "flex-start", "ctr": "center", "b": "flex-end"}.get(anchor or "t", "flex-start")
        styles.append(f"justify-content:{justify}")
        inner = _pptx_text_body(tx_body, ctx["theme"], ctx["cx"])
        if inner.strip():
            return f'<div class="slide-text" style="{";".join(styles)}">{inner}</div>'
    # Shape without text: still draw its fill as a plain box.
    if any(s.startswith("background") for s in styles):
        return f'<div class="slide-text" style="{";".join(styles)}"></div>'
    return ""


def _pptx_table(frame, ctx, box):
    tbl = frame.find(f".//{A}tbl")
    if tbl is None:
        return ""
    rows_html = []
    for tr in tbl.findall(A + "tr"):
        cells = []
        for tc in tr.findall(A + "tc"):
            if tc.get("hMerge") in ("1", "true") or tc.get("vMerge") in ("1", "true"):
                continue
            colspan = 1
            try:
                colspan = max(1, min(int(tc.get("gridSpan") or 1), 50))
            except ValueError:
                colspan = 1
            fill_el = tc.find(A + "tcPr")
            fill_style = ""
            if fill_el is not None:
                color = _pptx_color(fill_el.find(A + "solidFill"), ctx["theme"])
                if color:
                    fill_style = f' style="background:{color}"'
            inner = _pptx_text_body(tc.find(A + "txBody"), ctx["theme"], ctx["cx"])
            cells.append(f'<td colspan="{colspan}"{fill_style}>{inner}</td>')
        rows_html.append(f"<tr>{''.join(cells)}</tr>")
    if not rows_html:
        return ""
    style = _box_style(box)
    return f'<table class="slide-table" style="{style}font-size:1.35cqw">{"".join(rows_html)}</table>'


def _pptx_slide_background(c_sld, ctx):
    bg = c_sld.find(P + "bg")
    styles = []
    if bg is not None:
        bg_pr = bg.find(P + "bgPr")
        if bg_pr is not None:
            solid = bg_pr.find(A + "solidFill")
            if solid is not None:
                color = _pptx_color(solid, ctx["theme"])
                if color:
                    styles.append(f"background-color:{color}")
            blip_fill = bg_pr.find(A + "blipFill")
            if blip_fill is not None:
                blip = blip_fill.find(A + "blip")
                if blip is not None:
                    rel = ctx["slide_rels"].get(blip.get(R + "embed") or blip.get(R + "link"))
                    if rel and not rel[0]:
                        uri = _data_uri(ctx["zf"], rel[1])
                        if uri:
                            styles.append(f"background-image:url('{uri}');background-size:cover;background-position:center")
        bg_ref = bg.find(P + "bgRef")
        if bg_ref is not None:
            color = _pptx_color(bg_ref, ctx["theme"])
            if color:
                styles.append(f"background-color:{color}")
    return ";".join(styles) or "background-color:#ffffff"


def _pptx_render_slide(zf, member, index, total, cx, cy, theme):
    root = _xml(zf, member)
    if root is None:
        return (
            '<div class="slide-wrap"><div class="slide" style="aspect-ratio:1 / 1;background:#fff">'
            '<div class="slide-empty">（此页无法解析）</div></div>'
            f'<div class="slide-num">{index} / {total}</div></div>'
        )
    rels_member = posixpath.join(posixpath.dirname(member), "_rels", posixpath.basename(member) + ".rels")
    slide_rels = _rels(zf, rels_member, posixpath.dirname(member))
    ctx = {
        "zf": zf, "cx": cx, "cy": cy, "theme": theme,
        "slide_rels": slide_rels,
        "layout_boxes": {},
    }
    raw_layout = _pptx_placeholder_boxes(zf, member, slide_rels)
    ctx["layout_boxes"] = {}
    for key, raw_box in raw_layout.items():
        pct = _layout_box_to_pct(raw_box, cx, cy)
        if pct:
            ctx["layout_boxes"][key] = pct

    c_sld = root.find(P + "cSld")
    if c_sld is None:
        c_sld = root.find(f"{P}cSld")
    shapes_html = []
    if c_sld is not None:
        tree = c_sld.find(P + "spTree")
        order = 0
        if tree is not None:
            stack = list(tree)
            while stack:
                el = stack.pop(0)
                tag = el.tag
                if tag == P + "sp":
                    html_part = _pptx_sp(el, ctx, tree, order)
                    order += 1
                    if html_part:
                        shapes_html.append(html_part)
                elif tag == P + "pic":
                    box = _pptx_shape_box(el, cx, cy, ctx["layout_boxes"], order)
                    order += 1
                    html_part = _pptx_picture(el, ctx, box)
                    if html_part:
                        shapes_html.append(html_part)
                elif tag == P + "graphicFrame":
                    box = _pptx_shape_box(el, cx, cy, ctx["layout_boxes"], order)
                    order += 1
                    html_part = _pptx_table(el, ctx, box)
                    if html_part:
                        shapes_html.append(html_part)
                elif tag == P + "grpSp":
                    stack[0:0] = list(el)
    bg_style = _pptx_slide_background(c_sld, ctx) if c_sld is not None else "background-color:#ffffff"
    if not shapes_html:
        shapes_html.append('<div class="slide-empty">（空白页）</div>')
    aspect = f"{cx} / {cy}"
    return (
        '<div class="slide-wrap">'
        f'<div class="slide" style="aspect-ratio:{aspect};{_esc(bg_style)}">{"".join(shapes_html)}</div>'
        f'<div class="slide-num">{index} / {total}</div>'
        "</div>"
    )


def _pptx_html(zf):
    pres = _xml(zf, "ppt/presentation.xml")
    if pres is None:
        raise OfficePreviewError("PowerPoint 文档缺少演示文稿结构，无法预览")
    sld_sz = pres.find(P + "sldSz")
    try:
        cx = int(sld_sz.get("cx")) if sld_sz is not None else 12192000
        cy = int(sld_sz.get("cy")) if sld_sz is not None else 6858000
    except (TypeError, ValueError):
        cx, cy = 12192000, 6858000
    if cx <= 0 or cy <= 0:
        cx, cy = 12192000, 6858000

    pres_rels = _rels(zf, "ppt/_rels/presentation.xml.rels", "ppt")
    slides = []
    sld_id_lst = pres.find(P + "sldIdLst")
    if sld_id_lst is not None:
        for sld in sld_id_lst.findall(P + "sldId"):
            rel = pres_rels.get(sld.get(R + "id"))
            if rel and not rel[0] and rel[1].endswith(".xml"):
                slides.append(rel[1])
    if not slides:
        # Fall back to numeric slide order if the id list is missing.
        names = [n for n in zf.namelist() if re.match(r"^ppt/slides/slide\d+\.xml$", n)]
        slides = sorted(names, key=lambda n: int(re.search(r"(\d+)\.xml$", n).group(1)))

    theme = _pptx_theme(zf)
    total = len(slides)
    if total == 0:
        body = '<div class="deck"><div class="box">演示文稿中没有幻灯片</div></div>'
        return _page("PowerPoint 演示文稿", body, _PPTX_CSS)
    cards = [
        _pptx_render_slide(zf, member, i + 1, total, cx, cy, theme)
        for i, member in enumerate(slides)
    ]
    return _page("PowerPoint 演示文稿", f'<main class="deck">{"".join(cards)}</main>', _PPTX_CSS)
