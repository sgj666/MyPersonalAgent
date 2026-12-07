import json
import os
import re
from unittest.mock import patch

from channel.web.api import classroom as api
from channel.web.api.classroom import ClassroomRecordHandler


def _call(workspace, payload):
    raw = json.dumps(payload, ensure_ascii=False).encode()
    with patch.object(api, "_require_auth") as auth, \
         patch.object(api.web, "header"), \
         patch.object(api.web, "data", return_value=raw), \
         patch.object(api, "_get_workspace_root", return_value=str(workspace)), \
         patch.object(api, "_index", return_value=1) as index:
        response = json.loads(ClassroomRecordHandler().POST())
        auth.assert_called_once()
    return response, index


def _deck(workspace):
    page = workspace / "artifacts" / "教学工具" / "deck" / "unit-3" / "unit-3.html"
    page.parent.mkdir(parents=True)
    page.write_text("<section class=\"slide\" data-slide=\"1\"></section>", encoding="utf-8")
    return page


def test_ending_a_class_writes_one_html_record_and_indexes_it(tmp_path):
    page = _deck(tmp_path)
    response, index = _call(tmp_path, {
        "path": str(page), "title": "Unit 3 周末计划", "pages": 12, "page": 4,
        "session_id": "s-1", "started_at": "2026-12-05T08:00:00",
        "ended_at": "2026-12-05T08:40:00",
    })

    assert response["status"] == "success", response
    record = response["record"]
    assert record["rel"].startswith("artifacts/课堂/2026-12-05/")
    assert record["rel"].endswith(".html")
    written = tmp_path / record["rel"]
    assert written.is_file()
    html = written.read_text(encoding="utf-8")
    assert "Unit 3 周末计划" in html
    assert "共 12 页，讲到第 4 页" in html
    assert "40 分钟" in html

    # One row in the ordinary artifact index; the classroom keeps no table.
    (path, session_id, agent_id), _ = index.call_args
    assert path == written
    assert session_id == "s-1"
    assert response["indexed"] is True


def test_a_record_without_a_session_still_lands_under_a_stable_id(tmp_path):
    page = _deck(tmp_path)
    response, index = _call(tmp_path, {"path": str(page), "title": "课堂", "pages": 1, "page": 1,
                                       "ended_at": "2026-12-06T10:00:00"})
    assert response["status"] == "success"
    assert index.call_args.args[1] == "classroom-2026-12-06"


def test_a_page_outside_the_workspace_is_refused(tmp_path):
    outside = tmp_path.parent / "someone-else.html"
    outside.write_text("<p>x</p>", encoding="utf-8")
    try:
        response, index = _call(tmp_path, {"path": str(outside)})
        assert response["code"] == "bad_request"
        assert "超出" in response["message"]
        assert not index.called
    finally:
        outside.unlink()


def test_only_html_outputs_can_be_played(tmp_path):
    pptx = tmp_path / "artifacts" / "deck.pptx"
    pptx.parent.mkdir(parents=True)
    pptx.write_bytes(b"x")
    response, _ = _call(tmp_path, {"path": str(pptx)})
    assert response["code"] == "bad_request"
    assert "HTML" in response["message"]


def test_a_missing_page_is_not_found(tmp_path):
    response, _ = _call(tmp_path, {"path": str(tmp_path / "gone.html")})
    assert response["code"] == "not_found"


def test_the_title_is_escaped_into_the_record(tmp_path):
    page = _deck(tmp_path)
    response, _ = _call(tmp_path, {"path": str(page), "title": "<script>alert(1)</script>"})
    html = (tmp_path / response["record"]["rel"]).read_text(encoding="utf-8")
    assert "<script>alert(1)</script>" not in html
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html


def test_a_backwards_window_of_time_still_records(tmp_path):
    page = _deck(tmp_path)
    response, _ = _call(tmp_path, {
        "path": str(page), "title": "课堂",
        "started_at": "2026-12-05T09:00:00", "ended_at": "2026-12-05T08:00:00",
    })
    assert response["status"] == "success"
    assert response["record"]["duration"] == "1 小时 0 分钟"


# ---------------------------------------------------------------------------
# Wiring. The classroom view is a page of the console, so it has to be in the
# router's path table, the sidebar's vocabulary and the server's route list.
# ---------------------------------------------------------------------------

WEB = os.path.join(os.path.dirname(__file__), "..", "channel", "web")


def _read(rel):
    with open(os.path.join(WEB, rel), encoding="utf-8") as f:
        return f.read()


def test_the_classroom_route_reaches_the_console_and_the_api():
    from channel.web.api.classroom import CLASSROOM_URLS
    from channel.web.web_channel import URLS

    assert ("/api/classroom/record", "ClassroomRecordHandler") in CLASSROOM_URLS
    assert "/api/classroom/record" in URLS
    assert "classroom" in re.search(r"'/\(\?:([a-z|]+)\)'", _read("web_channel.py")).group(1)

    router = _read("static/js/core/router.js")
    assert re.search(r"classroom:\s*'classroom'", router)
    assert "classroom:" in re.search(r"const VIEW_META = \{(.*?)\n\};", _read("static/js/core/nav.js"), re.S).group(1)

    shell = _read("chat.html")
    assert "templates/views/classroom.html" in shell
    assert "js/views/classroom.js" in shell
    assert "css/classroom.css" in shell


def test_the_classroom_menu_entry_sits_at_the_end_of_the_teach_group():
    menu = _read("static/js/core/menu.js")
    block = re.search(r"const MENU_DEFAULT = \[(.*?)\n\];", menu, re.S).group(1)
    teach = re.search(r"id: 'teach',\s*views: \[([^\]]*)\]", block).group(1)
    assert re.findall(r"'([^']+)'", teach)[-1] == "classroom"
    assert re.search(r"classroom:\s*\{ icon:", menu)


# ---------------------------------------------------------------------------
# Annotations: one .excalidraw document per page, saved live and copied beside
# the finished record together with its PNG preview.
# ---------------------------------------------------------------------------

# 1×1 transparent PNG; the smallest real image keeps the non-empty assertion
# honest instead of accepting a signature-only blob.
PNG_1X1 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _scene(*elements):
    return {"type": "excalidraw", "version": 2, "source": "test", "elements": list(elements)}


def _stroke(element_id="s1"):
    return {
        "id": element_id, "type": "freedraw", "x": 10, "y": 20, "width": 40, "height": 30,
        "angle": 0, "strokeColor": "#e03131", "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 3, "strokeStyle": "solid", "roughness": 1,
        "opacity": 100, "groupIds": [], "frameId": None, "roundness": None, "seed": 7,
        "version": 1, "versionNonce": 7, "isDeleted": False, "boundElements": None,
        "updated": 1, "link": None, "locked": False, "points": [[0, 0], [40, 30]],
        "pressures": [0.5, 0.5], "simulatePressure": True, "lastCommittedPoint": None,
    }


def _annotation_post(workspace, payload):
    raw = json.dumps(payload, ensure_ascii=False).encode()
    with patch.object(api, "_require_auth"), \
         patch.object(api.web, "header"), \
         patch.object(api.web, "data", return_value=raw), \
         patch.object(api, "_get_workspace_root", return_value=str(workspace)):
        return json.loads(api.ClassroomAnnotationHandler().POST())


def _annotation_get(workspace, params, agent_id=""):
    with patch.object(api, "_require_auth"), \
         patch.object(api.web, "header"), \
         patch.object(api.web, "input", return_value=params), \
         patch.object(api, "_get_workspace_root", return_value=str(workspace)):
        return json.loads(api.ClassroomAnnotationHandler().GET())


def test_an_annotation_saves_and_reads_back_as_excalidraw_json(tmp_path):
    page = _deck(tmp_path)
    scene = _scene(_stroke())
    saved = _annotation_post(tmp_path, {
        "path": str(page), "title": "Unit 3 周末计划", "page": 2, "scene": scene,
    })
    assert saved["status"] == "success", saved
    assert saved["rel"] == "artifacts/课堂/Unit-3-周末计划/page-02.excalidraw"
    written = tmp_path / saved["rel"]
    assert json.loads(written.read_text(encoding="utf-8")) == scene

    loaded = _annotation_get(tmp_path, {
        "path": str(page), "title": "Unit 3 周末计划", "page": "2",
    })
    assert loaded["status"] == "success"
    assert loaded["exists"] is True
    assert loaded["scene"] == scene

    blank = _annotation_get(tmp_path, {
        "path": str(page), "title": "Unit 3 周末计划", "page": "3",
    })
    assert blank["exists"] is False
    assert blank["scene"] is None


def test_annotation_json_accepts_the_saved_text_again(tmp_path):
    page = _deck(tmp_path)
    scene = _scene(_stroke())
    text = json.dumps(scene, ensure_ascii=False)
    saved = _annotation_post(tmp_path, {
        "path": str(page), "page": 1, "scene": text,
    })
    assert saved["status"] == "success"
    assert (tmp_path / saved["rel"]).is_file()


def test_a_finished_record_carries_the_annotation_files_and_preview(tmp_path):
    page = _deck(tmp_path)
    scene = _scene(_stroke())
    response, index = _call(tmp_path, {
        "path": str(page), "title": "课堂", "pages": 4, "page": 2,
        "ended_at": "2026-12-07T10:00:00",
        "annotations": [{
            "page": 2, "scene": scene, "png": "data:image/png;base64," + PNG_1X1,
        }],
    })
    assert response["status"] == "success", response
    assert response["record"]["annotations"] == [
        response["record"]["rel"].replace(".html", "-p2.excalidraw"),
        response["record"]["rel"].replace(".html", "-p2.png"),
    ]

    scene_file = tmp_path / response["record"]["annotations"][0]
    png_file = tmp_path / response["record"]["annotations"][1]
    assert json.loads(scene_file.read_text(encoding="utf-8")) == scene
    png = png_file.read_bytes()
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    assert len(png) > 8

    html = (tmp_path / response["record"]["rel"]).read_text(encoding="utf-8")
    assert "共 1 页批注" in html
    assert "data:image/png;base64," + PNG_1X1 in html

    extras = index.call_args.kwargs["extras"]
    stem = response["record"]["rel"].rsplit(".", 1)[0].split("/")[-1]
    assert [p.name for p in extras] == [f"{stem}-p2.excalidraw", f"{stem}-p2.png"]


def test_annotations_without_marks_or_png_are_not_written(tmp_path):
    page = _deck(tmp_path)
    response, _ = _call(tmp_path, {
        "path": str(page), "title": "课堂", "pages": 1, "page": 1,
        "ended_at": "2026-12-07T10:00:00",
        "annotations": [{"page": 1, "scene": _scene()}],
    })
    assert response["status"] == "success"
    assert response["record"]["annotations"] == []
    assert not any((tmp_path / "artifacts" / "课堂" / "2026-12-07").glob("*.excalidraw"))


def test_a_preview_that_is_not_a_png_is_refused(tmp_path):
    page = _deck(tmp_path)
    response = _annotation_post(tmp_path, {
        "path": str(page), "page": 1, "scene": _scene(_stroke()),
        "png": "data:image/png;base64,aGVsbG8=",
    })
    assert response["status"] == "error"
    assert "PNG" in response["message"]
    assert not list((tmp_path / "artifacts").rglob("*.excalidraw"))


def test_an_annotation_for_a_page_outside_the_workspace_is_refused(tmp_path):
    outside = tmp_path.parent / "other-deck.html"
    outside.write_text("<p>x</p>", encoding="utf-8")
    try:
        response = _annotation_post(tmp_path, {
            "path": str(outside), "page": 1, "scene": _scene(_stroke()),
        })
        assert response["code"] == "bad_request"
        assert "超出" in response["message"]
    finally:
        outside.unlink()


def test_the_duplicate_annotation_page_is_refused(tmp_path):
    page = _deck(tmp_path)
    response, _ = _call(tmp_path, {
        "path": str(page), "title": "课堂", "pages": 2, "page": 1,
        "annotations": [
            {"page": 1, "scene": _scene(_stroke("a"))},
            {"page": 1, "scene": _scene(_stroke("b"))},
        ],
    })
    assert response["code"] == "bad_request"
    assert "重复" in response["message"]


def test_the_annotation_route_is_registered():
    from channel.web.api.classroom import CLASSROOM_URLS
    from channel.web.web_channel import URLS

    assert ("/api/classroom/annotation", "ClassroomAnnotationHandler") in CLASSROOM_URLS
    assert "/api/classroom/annotation" in URLS
