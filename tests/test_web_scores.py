# encoding:utf-8
"""Wiring for the web console's Scores page (desktop ScoresPage parity).

Pins the pieces that silently drift: the desktop-shaped template, the report
endpoint, the filter/sort/absent interactions, and the three-language labels.
"""

import os
import re

from channel.web.core import template

WEB = os.path.join(os.path.dirname(__file__), "..", "channel", "web")
STATIC = os.path.join(WEB, "static")


def _read(rel):
    with open(os.path.join(STATIC, rel), encoding="utf-8") as f:
        return f.read()


def test_scores_page_matches_the_desktop_layout_contract():
    html = _read("../templates/views/scores.html")
    js = _read("js/views/scores.js")

    # Top filter bar + card head instead of the old left exam sidebar.
    assert 'id="scores-new"' in html
    assert 'id="scores-main"' in html
    assert 'id="exam-dialog"' in html
    assert 'id="exam-items-box"' in html
    assert 'id="scores-ai-btn"' in html
    assert 'id="scores-ai-layer"' in html
    assert 'data-i18n="tw_sc_classes"' in html
    assert 'tw-acad-split' not in html
    assert 'scores-exam-list' not in html

    # Filters, sorting, live rank, absences, paste, exam editing and the AI report.
    for marker in (
        "twScPickExam", "twScSelectClass", "twScToggleSubject", "twScToggleSort",
        "twScRankByStudent", "twScToggleAbsent", "twScGridPaste", "twScSaveScores",
        "twScGenerateReport", "twScOpenExamDialog", "twScDeleteExam",
        "/api/teaching/exam/report", "/api/teaching/scores/", "/api/teaching/exams",
    ):
        assert marker in js, marker
    assert "/api/teaching/analysis" not in js
    assert "renderMarkdown" in js


def test_scores_script_loads_after_the_shared_academics_helpers():
    page = template.render("chat.html")
    scripts = re.findall(r'<script defer src="/assets/(js/[^"?]+)', page)
    assert scripts.index("js/views/classes.js") < scripts.index("js/views/scores.js")
    assert 'id="view-scores"' in page


def test_scores_labels_exist_in_all_three_languages():
    i18n = _read("js/core/i18n.js")
    source = _read("js/views/scores.js") + _read("../templates/views/scores.html")
    keys = sorted(set(re.findall(r"tw_(?:sc|an)_[a-z0-9_]+", source)))
    assert "tw_sc_sort_hint" in keys and "tw_an_ai_title" in keys
    for key in keys:
        assert len(re.findall(r"\b" + re.escape(key) + r":", i18n)) == 3, key
