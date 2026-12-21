"""docx/pptx -> self-contained HTML preview: conversion, safety and routing."""

import base64
import io
import zipfile
from urllib.parse import urlencode

import pytest

web = pytest.importorskip("web")

from agent.protocol.artifact import classify_kind, is_previewable  # noqa: E402
from channel.web.api import files, office_preview  # noqa: E402
from channel.web.core import _common  # noqa: E402
from config import conf  # noqa: E402

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"


def _write_zip(path, members):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in members.items():
            zf.writestr(name, data)
    path.write_bytes(buf.getvalue())
    return path


def _make_docx(path):
    document = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="{W_NS}" xmlns:r="{R_NS}" xmlns:a="{A_NS}"
 xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
 xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
 <w:body>
  <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
    <w:r><w:t>数学教案</w:t></w:r></w:p>
  <w:p><w:pPr><w:jc w:val="center"/></w:pPr>
    <w:r><w:rPr><w:b/><w:i/><w:u w:val="single"/><w:strike/><w:color w:val="FF0000"/></w:rPr>
      <w:t>重点公式</w:t></w:r>
    <w:r><w:t xml:space="preserve"> 与换行</w:t><w:br/><w:t>&lt;script&gt;alert(1)&lt;/script&gt;</w:t></w:r>
  </w:p>
  <w:p><w:r><w:t>危险链接</w:t></w:r>
    <w:hyperlink r:id="rId3"><w:r><w:t>点这里</w:t></w:r></w:hyperlink>
    <w:hyperlink r:id="rId2"><w:r><w:t>外部链接</w:t></w:r></w:hyperlink>
  </w:p>
  <w:p><w:pPr><w:pStyle w:val="ListNumber"/></w:pPr>
    <w:r><w:t>样式步骤</w:t></w:r></w:p>
  <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
    <w:r><w:t>项目一</w:t></w:r></w:p>
  <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
    <w:r><w:t>项目二</w:t></w:r></w:p>
  <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>
    <w:r><w:t>步骤一</w:t></w:r></w:p>
  <w:tbl>
    <w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>合并表头</w:t></w:r></w:p></w:tc></w:tr>
    <w:tr><w:tc><w:p><w:r><w:t>左格</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>右格</w:t></w:r></w:p></w:tc></w:tr>
  </w:tbl>
  <w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic>
    <pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill>
  </pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
 </w:body>
</w:document>"""
    rels = f"""<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="{REL_NS}">
 <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
 <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"/>
 <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>
</Relationships>"""
    styles = f"""<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="{W_NS}">
 <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
 <w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
 <w:style w:type="paragraph" w:styleId="ListNumber"><w:name w:val="List Number"/>
  <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr></w:style>
</w:styles>"""
    numbering = f"""<?xml version="1.0" encoding="UTF-8"?>
<w:numbering xmlns:w="{W_NS}">
 <w:abstractNum w:abstractNumId="10">
  <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>
 </w:abstractNum>
 <w:abstractNum w:abstractNumId="20">
  <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
 </w:abstractNum>
 <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
 <w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>
</w:numbering>"""
    return _write_zip(path, {
        "word/document.xml": document,
        "word/_rels/document.xml.rels": rels,
        "word/styles.xml": styles,
        "word/numbering.xml": numbering,
        "word/media/image1.png": PNG_1X1,
    })


def _sp_text(text, box, *, sz="2400", bold=False, color=None, align=None, bullet=False):
    off_x, off_y, ext_cx, ext_cy = box
    bold_attr = ' b="1"' if bold else ''
    rpr = f'<a:rPr lang="zh-CN" sz="{sz}"{bold_attr}>'
    if color:
        rpr += f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
    rpr += "</a:rPr>"
    algn = f' algn="{align}"' if align else ""
    bu = "<a:buChar char=\"•\"/>" if bullet else ""
    return f"""<p:sp>
 <p:nvSpPr><p:cNvPr id="2" name="TextBox"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
 <p:spPr><a:xfrm><a:off x="{off_x}" y="{off_y}"/><a:ext cx="{ext_cx}" cy="{ext_cy}"/></a:xfrm></p:spPr>
 <p:txBody><a:bodyPr anchor="t"/><a:lstStyle/>
  <a:p><a:pPr{algn}>{bu}</a:pPr><a:r>{rpr}<a:t>{text}</a:t></a:r></a:p>
 </p:txBody>
</p:sp>"""


def _make_pptx(path):
    cx, cy = 12192000, 6858000
    pres = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="{P_NS}" xmlns:r="{R_NS}" xmlns:a="{A_NS}">
 <p:sldIdLst>
  <p:sldId id="256" r:id="rId2"/>
  <p:sldId id="257" r:id="rId1"/>
 </p:sldIdLst>
 <p:sldSz cx="{cx}" cy="{cy}"/>
</p:presentation>"""
    pres_rels = f"""<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="{REL_NS}">
 <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
 <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>"""

    slide1 = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="{P_NS}" xmlns:a="{A_NS}" xmlns:r="{R_NS}">
 <p:cSld>
  <p:bg><p:bgPr><a:solidFill><a:srgbClr val="F0F4FF"/></a:solidFill></p:bgPr></p:bg>
  <p:spTree>
   <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
   <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm></p:grpSpPr>
   {_sp_text("第一页 &lt;script&gt;alert(1)&lt;/script&gt;", (457200, 457200, 10000000, 1100000), sz="3200", bold=True, color="1E40AF", align="ctr")}
   {_sp_text("要点一", (457200, 2000000, 6000000, 900000), bullet=True)}
   <p:pic>
    <p:nvPicPr><p:cNvPr id="3" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
    <p:blipFill><a:blip r:embed="rId2"/></p:blipFill>
    <p:spPr><a:xfrm><a:off x="7000000" y="1900000"/><a:ext cx="4000000" cy="3000000"/></a:xfrm></p:spPr>
   </p:pic>
  </p:spTree>
 </p:cSld>
</p:sld>"""
    slide1_rels = f"""<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="{REL_NS}">
 <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
</Relationships>"""
    slide2 = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="{P_NS}" xmlns:a="{A_NS}" xmlns:r="{R_NS}">
 <p:cSld><p:spTree>
   <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
   <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm></p:grpSpPr>
   {_sp_text("第二页", (457200, 457200, 8000000, 1100000), sz="2800", color="111827")}
   <p:graphicFrame>
    <p:nvGraphicFramePr><p:cNvPr id="4" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm><a:off x="457200" y="1800000"/><a:ext cx="7000000" cy="1600000"/></p:xfrm>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
     <a:tbl>
      <a:tr><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>表头甲</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>表头乙</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
     </a:tbl>
    </a:graphicData></a:graphic>
   </p:graphicFrame>
  </p:spTree></p:cSld>
</p:sld>"""
    return _write_zip(path, {
        "ppt/presentation.xml": pres,
        "ppt/_rels/presentation.xml.rels": pres_rels,
        "ppt/slides/slide1.xml": slide1,
        "ppt/slides/_rels/slide1.xml.rels": slide1_rels,
        "ppt/slides/slide2.xml": slide2,
        "ppt/media/image1.png": PNG_1X1,
    })


@pytest.fixture(autouse=True)
def _clear_cache():
    office_preview._cache.clear()
    yield
    office_preview._cache.clear()


def test_docx_renders_structure_links_table_and_image(tmp_path):
    path = _make_docx(tmp_path / "lesson.docx")
    out = office_preview.render_office_preview(path).decode("utf-8")
    assert "<h1>数学教案</h1>" in out
    assert "<strong>" in out and "<em>" in out
    assert "doc-u" in out and "doc-s" in out
    assert "color:#FF0000" in out
    assert "text-align:center" in out
    assert "<br>" in out
    assert "<ul><li>" in out and "<ol><li>" in out
    assert "项目一" in out and "步骤一" in out and "<li>样式步骤</li>" in out
    assert '<td colspan="2">' in out and "合并表头" in out and "左格" in out
    assert 'href="https://example.com/a?b=1&amp;c=2"' in out
    assert 'href="javascript:' not in out and "点这里" in out
    assert "data:image/png;base64," in out
    assert "<script>alert(1)</script>" not in out
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in out


def test_pptx_renders_slide_order_size_text_image_table_and_background(tmp_path):
    path = _make_pptx(tmp_path / "deck.pptx")
    out = office_preview.render_office_preview(path).decode("utf-8")
    assert out.count('class="slide"') == 2
    assert "aspect-ratio:12192000 / 6858000" in out
    # sldIdLst points at slide2 first.
    assert out.index("第二页") < out.index("第一页")
    assert 'slide-num">1 / 2' in out and 'slide-num">2 / 2' in out
    assert "background-color:#F0F4FF" in out
    assert "color:#1E40AF" in out
    assert "font-size:" in out and "cqw" in out
    assert "<strong>" in out
    assert "• " in out and "要点一" in out
    assert "data:image/png;base64," in out
    assert "left:57.415%" in out  # picture x offset scaled to slide width
    assert "表头甲" in out and "slide-table" in out
    assert "<script>alert(1)</script>" not in out
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in out


def test_legacy_corrupt_and_oversized_are_friendly_pages(tmp_path, monkeypatch):
    doc = tmp_path / "old.doc"
    doc.write_bytes(b"\xd0\xcf\x11\xe0legacy")
    out = office_preview.render_office_preview(doc).decode("utf-8")
    assert "旧版 .doc/.ppt 暂不支持内嵌预览" in out and "另存为 .docx/.pptx" in out

    ppt = tmp_path / "old.ppt"
    ppt.write_bytes(b"legacy")
    assert "旧版 .doc/.ppt" in office_preview.render_office_preview(ppt).decode("utf-8")

    broken = tmp_path / "broken.pptx"
    broken.write_bytes(b"this is not a zip")
    out = office_preview.render_office_preview(broken).decode("utf-8")
    assert "无法预览" in out
    assert "损坏" in out or "加密" in out

    good = _make_docx(tmp_path / "big.docx")
    monkeypatch.setattr(office_preview, "MAX_PREVIEW_BYTES", 10)
    out = office_preview.render_office_preview(good).decode("utf-8")
    assert "文件过大" in out


def test_preview_is_cached_and_rebuilt_when_file_changes(tmp_path):
    path = _make_docx(tmp_path / "cached.docx")
    first = office_preview.render_office_preview(path)
    assert office_preview.render_office_preview(path) is first
    with zipfile.ZipFile(path) as zf:
        members = {n: zf.read(n) for n in zf.namelist()}
    members["word/document.xml"] = members["word/document.xml"].replace("数学教案".encode(), "更新教案".encode())
    _write_zip(path, members)
    second = office_preview.render_office_preview(path)
    assert second is not first
    assert "更新教案" in second.decode("utf-8")


def _preview_app(tmp_path, monkeypatch):
    monkeypatch.setattr(_common, "_PREVIEW_SECRET", b"test-office-preview-secret")
    monkeypatch.setitem(conf(), "web_password", "")
    monkeypatch.setitem(conf(), "web_file_serve_root", str(tmp_path))
    app = web.application(("/preview/(.*)", "PreviewHandler"), vars(files))
    return app


def test_preview_handler_returns_html_with_csp_for_docx_and_pptx(tmp_path, monkeypatch):
    app = _preview_app(tmp_path, monkeypatch)
    docx = _make_docx(tmp_path / "a.docx")
    pptx = _make_pptx(tmp_path / "b.pptx")
    for path, expected in ((docx, "数学教案"), (pptx, "第一页"),):
        res = app.request(_common._build_preview_url(str(path)))
        assert res.status == "200 OK"
        assert res.headers["Content-Type"] == "text/html; charset=utf-8"
        assert res.headers["Content-Security-Policy"] == (
            "sandbox allow-scripts allow-popups allow-forms allow-modals"
        )
        assert res.headers["Cache-Control"] == "no-cache"
        assert res.headers["X-Content-Type-Options"] == "nosniff"
        assert expected in res.data.decode("utf-8")


def test_preview_handler_uppercase_extension_and_legacy_and_corrupt(tmp_path, monkeypatch):
    app = _preview_app(tmp_path, monkeypatch)
    upper = _make_docx(tmp_path / "UPPER.DOCX")
    res = app.request(_common._build_preview_url(str(upper)))
    assert res.status == "200 OK" and "数学教案" in res.data.decode("utf-8")

    old = tmp_path / "old.ppt"
    old.write_bytes(b"legacy ppt")
    res = app.request(_common._build_preview_url(str(old)))
    assert res.status == "200 OK"
    assert res.headers["Content-Type"] == "text/html; charset=utf-8"
    assert "旧版 .doc/.ppt 暂不支持内嵌预览" in res.data.decode("utf-8")

    broken = tmp_path / "broken.docx"
    broken.write_bytes(b"not a zip")
    res = app.request(_common._build_preview_url(str(broken)))
    assert res.status == "200 OK"
    assert "无法预览" in res.data.decode("utf-8")


def test_preview_handler_leaves_other_types_and_download_unchanged(tmp_path, monkeypatch):
    app = _preview_app(tmp_path, monkeypatch)
    txt = tmp_path / "note.txt"
    txt.write_bytes(b"plain text <script>nope</script>")
    res = app.request(_common._build_preview_url(str(txt)))
    assert res.status == "200 OK"
    assert res.headers["Content-Type"] == "text/plain"
    assert res.data == b"plain text <script>nope</script>"

    xlsx = tmp_path / "sheet.xlsx"
    xlsx.write_bytes(b"PK\x03\x04not-converted")
    res = app.request(_common._build_preview_url(str(xlsx)))
    assert res.status == "200 OK"
    assert res.headers["Content-Type"] != "text/html; charset=utf-8"
    assert res.data == b"PK\x03\x04not-converted"

    # /api/file still serves the raw docx bytes.
    docx = _make_docx(tmp_path / "raw.docx")
    file_app = web.application(("/api/file", "FileServeHandler"), vars(files))
    monkeypatch.setattr(files, "_require_auth", lambda: None)
    raw = file_app.request("/api/file?" + urlencode({"path": str(docx)}))
    assert raw.status == "200 OK"
    assert raw.data == docx.read_bytes()


def test_office_previewability_is_extension_aware():
    assert classify_kind("a.docx") == "office"
    assert is_previewable("office", "a.docx")
    assert is_previewable("office", "a.PPTX")
    assert not is_previewable("office", "a.doc")
    assert not is_previewable("office", "a.ppt")
    assert not is_previewable("office", "a.xlsx")
    assert not is_previewable("office")
    assert is_previewable("html")
