# encoding:utf-8
"""Wiring for the teaching plan page's AI assistant drawer.

The drawer reuses the console chat session/stream endpoints under a fixed
``ai-plans`` session, so the checks here pin the pieces that silently stop
working when files move: the session id, the page data paths in the prompt,
the script order and the three-language labels.
"""

import os
import re

from channel.web.core import template

WEB = os.path.join(os.path.dirname(__file__), "..", "channel", "web")
STATIC = os.path.join(WEB, "static")


def _read(rel):
    with open(os.path.join(STATIC, rel), encoding="utf-8") as f:
        return f.read()


def test_web_channel_keeps_its_channel_type_when_booted_directly():
    # app.py stamps web via channel_factory, but scripts/teacher_dev_server.py
    # and tests construct WebChannel directly; without this the ai-plans
    # session is written with channel_type='' and never shows in the session
    # list, which only lists web sessions.
    from channel.web.core.channel import WebChannel

    assert WebChannel.__wrapped__.channel_type == "web"


def test_plans_ai_uses_the_existing_chat_endpoints_and_page_files():
    js = _read("js/views/plans-ai.js")
    assert "TW_PL_AI_SESSION = 'ai-plans'" in js
    for name in ("plans.json", "progress.json", "timetable.json", "classes.json"):
        assert "teaching/" + name in js, name
    for endpoint in ("/api/history?", "/message'", "/stream?", "/cancel'"):
        assert endpoint in js, endpoint
    assert "twPlAiBuildPrompt" in js
    assert "先读这些文件拿到真实数据" in js


def test_plans_page_has_ai_entry_and_drawer_and_script_order():
    page = template.render("chat.html")
    assert 'id="plan-ai-btn"' in page
    assert 'id="plan-ai-drawer"' in page
    scripts = re.findall(r'<script defer src="/assets/(js/[^"?]+)', page)
    assert scripts.index("js/views/plans.js") < scripts.index("js/views/plans-ai.js")


def test_plans_ai_labels_exist_in_all_three_languages():
    i18n = _read("js/core/i18n.js")
    keys = re.findall(r"tw_pl_ai_([a-z0-9_]+):", i18n)
    # zh, zh-Hant and en each define the full set.
    unique = set(keys)
    assert "assistant" in unique and "error" in unique and "retry" in unique
    for key in unique:
        assert keys.count(key) == 3, key
