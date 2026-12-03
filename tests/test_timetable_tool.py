"""The ``timetable`` tool: the console's own rules, for a chat-driven edit.

It exists because editing ``timetable.json`` by hand is how a model invents a
class id or rewrites the whole week; these tests pin the operations it promises.
"""

import pytest

from agent.teaching.store import TeachingStore
from agent.tools import TimetableTool


@pytest.fixture
def tool(tmp_path):
    store = TeachingStore(tmp_path / "teaching")
    store.create_class("九(1)班", subject="英语")
    store.save_timetable(periods=[{"index": 1, "start": "08:00", "end": "08:45"},
                                  {"index": 2, "start": "08:55", "end": "09:40"}])
    return TimetableTool({"workspace_root": str(tmp_path)}), store


def test_read_describes_the_table(tool):
    t, _ = tool
    result = t.execute({"action": "read"})
    assert result.status == "success"
    assert len(result.result["periods"]) == 2
    assert result.result["classes"][0]["name"] == "九(1)班"


def test_set_slot_by_name_is_weekly(tool):
    t, store = tool
    result = t.execute({"action": "set_slot", "weekday": 3, "period": 1, "class_name": "九(1)班"})
    assert result.status == "success"
    slots = store.get_timetable()["slots"]
    assert [(s["weekday"], s["period"], s["class_id"]) for s in slots] == [(3, 1, slots[0]["class_id"])]
    # 科目跟着班级走
    assert slots[0]["subject"] == "英语"


def test_research_needs_no_class(tool):
    t, store = tool
    result = t.execute({"action": "set_slot", "weekday": 4, "period": 2, "kind": "research"})
    assert result.status == "success"
    slot = store.get_timetable()["slots"][0]
    assert slot["kind"] == "research" and slot["class_id"] == ""


def test_a_lesson_kind_still_needs_a_class(tool):
    t, _ = tool
    result = t.execute({"action": "set_slot", "weekday": 4, "period": 2})
    assert result.status == "fail" or result.status == "error"
    assert "班级" in str(result.result)


def test_unknown_period_and_class_are_refused(tool):
    t, store = tool
    bad_period = t.execute({"action": "set_slot", "weekday": 1, "period": 9, "class_name": "九(1)班"})
    assert "没有第 9 节" in str(bad_period.result)
    bad_class = t.execute({"action": "set_slot", "weekday": 1, "period": 1, "class_name": "九(9)班"})
    assert "没有叫「九(9)班」的班级" in str(bad_class.result)
    assert store.get_timetable()["slots"] == []


def test_override_touches_one_day_only(tool):
    t, store = tool
    t.execute({"action": "set_slot", "weekday": 3, "period": 1, "class_name": "九(1)班"})
    result = t.execute({"action": "set_override", "date": "2026-12-09", "period": 1,
                        "kind": "duty", "state": "cancelled"})
    assert result.status == "success"
    table = store.get_timetable()
    # 固定课不受影响
    assert [s["weekday"] for s in table["slots"]] == [3]
    assert table["overrides"][0]["date"] == "2026-12-09"
    assert table["overrides"][0]["state"] == "cancelled"


def test_clear_operations_report_a_miss(tool):
    t, _ = tool
    assert "本来就没有" in str(t.execute({"action": "clear_slot", "weekday": 2, "period": 1}).result)
    assert "本来就没有" in str(
        t.execute({"action": "clear_override", "date": "2026-12-09", "period": 1}).result)
