"""The web console's 课件 form: form fields in, a real .pptx and HTML out.

The browser does not build the deck JSON itself; ``/api/teaching/render``
accepts the form's ``source`` and ``channel/web/api/courseware.py`` turns it
into the same v1 draft the desktop writes. These tests pin the draft's shape
and the handler branch that selects it.
"""

import json
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from channel.web.api import teaching as api
from channel.web.api.courseware import MAX_PAGES, MIN_PAGES, courseware_draft


def _render(workspace, payload):
    raw = json.dumps(payload, ensure_ascii=False).encode()
    with patch.object(api, "_require_auth"), patch.object(api.web, "header"), \
         patch.object(api.web, "data", return_value=raw), \
         patch.object(api.web, "input", return_value=SimpleNamespace(agent_id="")), \
         patch.object(api, "_get_workspace_root", return_value=str(workspace)):
        return json.loads(api.TeachingRenderHandler().POST())


def test_an_outline_line_becomes_one_page():
    draft = courseware_draft({
        "unit": "Unit 3 My weekend plan",
        "template": "活动",
        "pages": 6,
        "outline": "周末计划 | be going to 结构；时间状语\n听力练习 | 抓住关键信息；完成表格",
    })
    assert draft["version"] == 1
    assert draft["theme"] == "activity"
    assert draft["meta"]["title"] == "Unit 3 My weekend plan"
    assert len(draft["slides"]) == 6
    assert [s["layout"] for s in draft["slides"]][:2] == ["cover", "agenda"]
    assert draft["slides"][2]["title"] == "周末计划"
    assert draft["slides"][2]["bullets"] == ["be going to 结构", "时间状语"]
    assert draft["slides"][3]["title"] == "听力练习"
    assert draft["slides"][-1]["layout"] == "end"


def test_without_an_outline_the_template_supplies_the_teaching_moves():
    draft = courseware_draft({"unit": "分数乘法", "pages": 9})
    assert len(draft["slides"]) == 9
    content = draft["slides"][2:-2]
    assert content[0]["title"] == "导入与热身"
    assert any(bullet.startswith("看图") for bullet in content[0]["bullets"])
    # The agenda names at most six pages, and every bullet is short enough for
    # one line.
    assert 1 <= len(draft["slides"][1]["bullets"]) <= 6
    assert all(len(bullet) <= 60 for slide in content for bullet in slide["bullets"])


@pytest.mark.parametrize("asked, expected", [(1, MIN_PAGES), (5, 5), (15, 15), (99, MAX_PAGES)])
def test_the_page_count_is_clamped(asked, expected):
    assert len(courseware_draft({"unit": "课题", "pages": asked})["slides"]) == expected


def test_the_theme_follows_the_template_label():
    assert courseware_draft({"unit": "课题", "template": "复习"})["theme"] == "review"
    assert courseware_draft({"unit": "课题", "template": "讲授"})["theme"] == "lecture"
    assert courseware_draft({"unit": "课题", "template": "nonsense"})["theme"] == "lecture"


def test_a_unit_is_required():
    with pytest.raises(ValueError, match="单元"):
        courseware_draft({"unit": "  ", "pages": 8})


def test_the_render_endpoint_accepts_the_courseware_form(tmp_path):
    response = _render(tmp_path, {
        "kind": "deck",
        "source": {"unit": "Unit 3", "template": "讲授", "pages": 6},
        "formats": ["pptx", "html"],
    })
    assert response["status"] == "success", response
    files = {item["format"]: item for item in response["files"]}
    assert set(files) == {"pptx", "html"}
    assert files["pptx"]["path"].endswith(".pptx")
    assert files["pptx"]["preview_url"] == ""
    assert files["pptx"]["raw_url"].startswith("/api/file?path=")
    assert files["html"]["preview_url"].startswith("/preview/")
    assert files["html"]["file_name"].endswith(".html")
    assert all(item["pages"] == 6 for item in response["files"])
    assert (tmp_path / files["pptx"]["rel"]).is_file()
    # The draft travels back so the page can name the deck without a second read.
    assert response["draft"]["meta"]["title"] == "Unit 3"


def test_source_is_only_for_decks(tmp_path):
    response = _render(tmp_path, {"kind": "card", "source": {"unit": "Unit 3"}})
    assert response["code"] == "bad_request"
    assert "source" in response["message"]


def test_a_form_without_a_unit_is_refused(tmp_path):
    response = _render(tmp_path, {"kind": "deck", "source": {"unit": ""}})
    assert response["code"] == "bad_request"
