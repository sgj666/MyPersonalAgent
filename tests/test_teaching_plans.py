"""Weekly teaching plans: store, API, review-week generation and cascades."""

import json
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from agent.teaching import TeachingStore
from channel.web.api import teaching as teaching_api
from channel.web.api.teaching import (
    TeachingClassesHandler,
    TeachingPlanCarryOverHandler,
    TeachingPlanCopyWeekHandler,
    TeachingPlanFromTimetableHandler,
    TeachingPlanLessonMoveHandler,
    TeachingPlanLessonsHandler,
    TeachingPlansHandler,
    TeachingPlanReviewWeekHandler,
    TeachingPlanWeekHandler,
    TeachingProgressHandler,
    TeachingTimetableHandler,
)

WEEK = "2026-12-21"  # Monday
NEXT_WEEK = "2026-12-28"


def _store(tmp_path, name="teaching"):
    return TeachingStore(tmp_path / name)


def _class(store, name="七(1)班"):
    return store.create_class(name=name, grade="七年级", subject="英语")


def _call(handler, method, workspace, *, payload=None, query=None, args=()):
    raw = b"" if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    with patch.object(teaching_api, "_require_auth"), \
         patch.object(teaching_api.web, "header"), \
         patch.object(teaching_api.web, "data", return_value=raw), \
         patch.object(teaching_api.web, "input",
                      return_value=SimpleNamespace(**(query or {}))), \
         patch.object(teaching_api, "_get_workspace_root",
                      return_value=str(workspace)):
        return json.loads(getattr(handler(), method)(*args))


def test_plan_crud_week_uniqueness_and_validation(tmp_path):
    store = _store(tmp_path)
    klass = _class(store)

    first = store.upsert_plan(klass["id"], WEEK, week_type="normal", theme="Unit 8")
    again = store.upsert_plan(klass["id"], WEEK, week_type="review", goals="巩固")
    assert again["id"] == first["id"]
    assert again["week_type"] == "review"
    assert again["theme"] == "Unit 8"  # omitted fields are kept
    assert len(store.list_plans(class_id=klass["id"])) == 1

    # Any day in the week snaps to that week's Monday.
    tuesday = store.upsert_plan(klass["id"], "2026-12-22", notes="周二算同一周")
    assert tuesday["week_start"] == WEEK
    assert len(store.list_plans(class_id=klass["id"])) == 1

    with pytest.raises(ValueError):
        store.upsert_plan(klass["id"], WEEK, week_type="holiday")
    with pytest.raises(ValueError):
        store.upsert_plan(klass["id"], "2026-02-30")
    with pytest.raises(HealthError := ValueError):
        store.upsert_plan(klass["id"], WEEK, colour="red")
    with pytest.raises(KeyError):
        store.upsert_plan("missing", WEEK)

    lesson = store.add_lesson(
        {"day": 1, "period": 2, "time_label": "08:50–09:30",
         "kind": "review", "topic": "Unit 8 复习", "objectives": "梳理词汇"},
        class_id=klass["id"], week_start=WEEK,
    )
    assert lesson["status"] == "planned"
    assert store.update_lesson(lesson["id"], status="done")["status"] == "done"
    moved = store.move_lesson(lesson["id"], 3, 4, "10:00–10:40")
    assert (moved["day"], moved["period"], moved["time_label"]) == (3, 4, "10:00–10:40")

    with pytest.raises(ValueError):
        store.add_lesson({"day": 1, "topic": ""}, class_id=klass["id"], week_start=WEEK)
    with pytest.raises(ValueError):
        store.add_lesson({"day": 8, "topic": "x"}, class_id=klass["id"], week_start=WEEK)
    with pytest.raises(ValueError):
        store.update_lesson(lesson["id"], day=0)
    with pytest.raises(ValueError):
        store.update_lesson(lesson["id"], kind="lecture")
    with pytest.raises(KeyError):
        store.update_lesson("missing", status="done")

    assert store.delete_lesson(lesson["id"]) is True
    with pytest.raises(KeyError):
        store.delete_lesson(lesson["id"])
    assert store.delete_plan(first["id"]) is True
    with pytest.raises(KeyError):
        store.delete_plan(first["id"])


def test_week_query_and_multi_week_range(tmp_path):
    store = _store(tmp_path)
    klass = _class(store)
    store.save_timetable(
        periods=[{"index": 1, "start": "08:00", "end": "08:40"},
                 {"index": 2, "start": "08:50", "end": "09:30"}],
        slots=[
            {"class_id": klass["id"], "weekday": 1, "period": 2,
             "subject": "英语", "kind": "regular", "mine": True},
            {"class_id": klass["id"], "weekday": 3, "period": 1,
             "subject": "英语", "kind": "regular", "mine": True},
            {"class_id": klass["id"], "weekday": 2, "period": 1,
             "subject": "英语", "kind": "regular", "mine": False},
        ],
        overrides=[],
    )
    store.upsert_plan(klass["id"], "2026-12-14", theme="上周")
    store.upsert_plan(klass["id"], WEEK, theme="本周")
    store.upsert_plan(klass["id"], "2027-01-11", theme="更远")

    range_plans = store.list_plans(class_id=klass["id"], from_week=WEEK, weeks=3)
    assert [plan["theme"] for plan in range_plans] == ["本周"]

    week = store.get_plan_week(klass["id"], "2026-12-23")
    assert week["week_start"] == WEEK
    assert week["week_end"] == "2026-12-27"
    assert week["plan"]["theme"] == "本周"
    assert [(slot["day"], slot["period"]) for slot in week["slots"]] == [(1, 2), (3, 1)]
    assert week["slots"][0]["time_label"] == "08:50–09:30"
    assert week["slots"][0]["date"] == "2026-12-21"

    # Persistence: a second store object sees everything.
    reloaded = TeachingStore(tmp_path / "teaching")
    assert reloaded.get_plan_week(klass["id"], WEEK)["plan"]["theme"] == "本周"


def test_copy_week_skips_or_overwrites_and_resets_status(tmp_path):
    store = _store(tmp_path)
    klass = _class(store)
    plan = store.upsert_plan(klass["id"], WEEK, week_type="review", theme="复习周",
                             goals="查漏补缺", notes="带学案")
    lesson = store.add_lesson(
        {"day": 1, "period": 1, "time_label": "08:00–08:40",
         "kind": "review", "topic": "一般现在时", "homework": "练习册 P20"},
        class_id=klass["id"], week_start=WEEK,
    )
    store.update_lesson(lesson["id"], status="done")

    copied = store.copy_week(klass["id"], WEEK, NEXT_WEEK)
    assert copied["skipped"] is False
    assert copied["copied"] == 1
    target = copied["plan"]
    assert target["id"] != plan["id"]
    assert target["week_start"] == NEXT_WEEK
    assert (target["week_type"], target["theme"], target["goals"]) == (
        "review", "复习周", "查漏补缺")
    assert target["lessons"][0]["id"] != lesson["id"]
    assert target["lessons"][0]["topic"] == "一般现在时"
    assert target["lessons"][0]["status"] == "planned"

    store.update_plan(target["id"], theme="改过的下周")
    skipped = store.copy_week(klass["id"], WEEK, NEXT_WEEK)
    assert skipped["skipped"] is True
    assert skipped["plan"]["theme"] == "改过的下周"

    overwritten = store.copy_week(klass["id"], WEEK, NEXT_WEEK, overwrite=True)
    assert overwritten["skipped"] is False
    assert overwritten["plan"]["theme"] == "复习周"
    assert len(store.list_plans(class_id=klass["id"])) == 2

    with pytest.raises(KeyError):
        store.copy_week(klass["id"], "2026-11-30", NEXT_WEEK)
    with pytest.raises(ValueError):
        store.copy_week(klass["id"], WEEK, WEEK)
    with pytest.raises(ValueError):
        store.copy_week(klass["id"], WEEK, NEXT_WEEK, overwrite="yes")


def test_from_timetable_fills_only_own_slots_without_clearing_content(tmp_path):
    store = _store(tmp_path)
    klass = _class(store)
    other = _class(store, "七(2)班")
    store.save_timetable(
        periods=[{"index": 1, "start": "08:00", "end": "08:40"},
                 {"index": 2, "start": "08:50", "end": "09:30"}],
        slots=[
            {"class_id": klass["id"], "weekday": 1, "period": 1, "mine": True},
            {"class_id": klass["id"], "weekday": 2, "period": 2, "mine": True},
            {"class_id": klass["id"], "weekday": 3, "period": 1, "mine": False},
            {"class_id": other["id"], "weekday": 1, "period": 2, "mine": True},
        ],
        overrides=[{"date": "2026-12-22", "period": 2, "class_id": klass["id"],
                    "state": "cancelled"}],
    )
    existing = store.add_lesson(
        {"day": 1, "period": 1, "time_label": "08:00–08:40", "topic": "已备好的课"},
        class_id=klass["id"], week_start=WEEK,
    )

    result = store.from_timetable(klass["id"], WEEK)
    assert result["slots"] == 1
    assert result["added"] == 0
    assert result["skipped"] == 1
    assert [item["id"] for item in result["plan"]["lessons"]] == [existing["id"]]

    # Remove the cancellation and add another slot: only empty positions fill.
    timetable = store.get_timetable()
    timetable["overrides"] = []
    store.save_timetable(**timetable)
    result = store.from_timetable(klass["id"], WEEK)
    assert result["added"] == 1
    assert result["skipped"] == 1
    lessons = result["plan"]["lessons"]
    assert [item["topic"] for item in lessons] == ["已备好的课", ""]
    assert lessons[1]["day"] == 2 and lessons[1]["period"] == 2
    assert lessons[1]["time_label"] == "08:50–09:30"
    assert lessons[1]["kind"] == "new"


def test_review_week_distributes_all_scope_and_fills_slots(tmp_path):
    store = _store(tmp_path)
    klass = _class(store)
    store.save_timetable(
        periods=[{"index": 1, "start": "08:00", "end": "08:40"},
                 {"index": 2, "start": "08:50", "end": "09:30"}],
        slots=[
            {"class_id": klass["id"], "weekday": 1, "period": 1, "mine": True},
            {"class_id": klass["id"], "weekday": 2, "period": 2, "mine": True},
            {"class_id": klass["id"], "weekday": 4, "period": 1, "mine": True},
        ],
    )
    scope = ["Unit 5 词汇", "Unit 5 语法", "Unit 6 阅读", "Unit 6 写作", "Unit 7 听力"]
    result = store.review_week(klass["id"], WEEK, scope, count=4, duration=40,
                               intensity="standard", kind="review")
    plan = result["plan"]
    lessons = plan["lessons"]
    assert plan["week_type"] == "review"
    assert len(lessons) == 4
    assert all(lesson["kind"] == "review" for lesson in lessons)
    assert all(lesson["status"] == "planned" for lesson in lessons)
    # Timetable slots are used first, then synthetic lessons fill the rest.
    assert [(item["day"], item["period"]) for item in lessons[:3]] == [
        (1, 1), (2, 2), (4, 1)]
    assert lessons[3]["period"] is None
    assert lessons[3]["time_label"].startswith("第 ")

    covered = []
    for lesson in lessons:
        label = lesson["topic"].removeprefix("复习：")
        items = label.split("、")
        assert items and all(items)
        assert len(items) == len(set(items))  # no repeats inside one lesson
        assert lesson["objectives"] and lesson["key_points"]
        assert lesson["activities"] and lesson["homework"]
        minutes = [int(part.split("（")[1].split("分钟")[0])
                   for part in lesson["activities"].split(" → ")]
        assert sum(minutes) == 40
        covered.extend(items)
    assert sorted(covered) == sorted(scope)
    counts = [len(lesson["topic"].removeprefix("复习：").split("、")) for lesson in lessons]
    assert max(counts) - min(counts) <= 1

    # More lessons than scope items still covers everything, cycling evenly.
    small = store.review_week(klass["id"], NEXT_WEEK, ["现在进行时"], count=3)
    assert len(small["lessons"]) == 3
    assert all("现在进行时" in item["topic"] for item in small["lessons"])

    # A second identical call is deterministic apart from ids.
    again = store.review_week(klass["id"], WEEK, scope, count=4, duration=40,
                              intensity="standard", kind="review")
    assert [item["topic"] for item in again["lessons"]] == [item["topic"] for item in lessons]
    assert [item["activities"] for item in again["lessons"]] == [
        item["activities"] for item in lessons]

    with pytest.raises(ValueError):
        store.review_week(klass["id"], WEEK, [], count=4)
    with pytest.raises(ValueError):
        store.review_week(klass["id"], WEEK, scope, count=0)
    with pytest.raises(ValueError):
        store.review_week(klass["id"], WEEK, scope, count=4, intensity="extreme")


def test_carry_over_moves_unfinished_lessons_once(tmp_path):
    store = _store(tmp_path)
    klass = _class(store)
    plan = store.upsert_plan(klass["id"], WEEK, week_type="normal", theme="普通周")
    done = store.add_lesson({"day": 1, "topic": "已讲完"}, class_id=klass["id"], week_start=WEEK)
    pending = store.add_lesson({"day": 2, "topic": "未讲完"}, class_id=klass["id"], week_start=WEEK)
    marked = store.add_lesson({"day": 3, "topic": "已标顺延"}, class_id=klass["id"], week_start=WEEK)
    store.update_lesson(done["id"], status="done")
    store.update_lesson(marked["id"], status="carried")

    result = store.carry_over(klass["id"], WEEK, NEXT_WEEK)
    assert result["carried"] == 2
    target = result["to_plan"]
    assert [item["topic"] for item in target["lessons"]] == ["未讲完", "已标顺延"]
    assert all(item["status"] == "planned" for item in target["lessons"])
    statuses = {item["id"]: item["status"]
                for item in result["from_plan"]["lessons"]}
    assert statuses[done["id"]] == "done"
    assert statuses[pending["id"]] == "carried"
    assert statuses[marked["id"]] == "carried"

    # Running it again does not duplicate the target lessons.
    again = store.carry_over(klass["id"], WEEK, NEXT_WEEK)
    assert again["carried"] == 0
    assert len(again["to_plan"]["lessons"]) == 2
    assert plan["id"] != target["id"]


def test_delete_class_cascades_plans_and_keeps_other_class(tmp_path):
    store = _store(tmp_path)
    gone = _class(store, "一班")
    kept = _class(store, "二班")
    store.upsert_plan(gone["id"], WEEK, theme="gone")
    store.upsert_plan(gone["id"], NEXT_WEEK, theme="gone2")
    store.upsert_plan(kept["id"], WEEK, theme="kept")

    result = store.delete_class(gone["id"])
    assert result["removed"]["plans"] == 2
    assert [(plan["class_id"], plan["theme"]) for plan in store.list_plans()] == [
        (kept["id"], "kept")]

    saved = json.loads((tmp_path / "teaching" / "plans.json").read_text())
    assert [plan["class_id"] for plan in saved["plans"]] == [kept["id"]]


def test_plans_api_round_trip_isolation_and_errors(tmp_path):
    workspace = tmp_path / "ws"
    other_workspace = tmp_path / "other"

    klass = _call(TeachingClassesHandler, "POST", workspace,
                  payload={"name": "七(1)班", "subject": "英语"})["class"]
    other_class = _call(TeachingClassesHandler, "POST", other_workspace,
                        payload={"name": "别的租户班"})["class"]

    _call(TeachingTimetableHandler, "PUT", workspace, payload={
        "periods": [{"index": 1, "start": "08:00", "end": "08:40"}],
        "slots": [{"class_id": klass["id"], "weekday": 1, "period": 1,
                   "subject": "英语", "kind": "regular", "mine": True}],
        "overrides": [],
    })
    _call(TeachingProgressHandler, "POST", workspace, payload={
        "class_id": klass["id"], "topic": "Unit 6", "planned_periods": 2,
        "taught_periods": 1,
    })

    saved = _call(TeachingPlansHandler, "POST", workspace, payload={
        "class_id": klass["id"], "week_start": WEEK, "week_type": "normal",
        "theme": "Unit 6",
    })
    assert saved["status"] == "success"
    plan_id = saved["plan"]["id"]

    patched = _call(TeachingPlansHandler, "PATCH", workspace, payload={
        "class_id": klass["id"], "week_start": WEEK, "week_type": "review",
        "goals": "复习",
    })
    assert patched["plan"]["id"] == plan_id
    assert patched["plan"]["week_type"] == "review"

    week = _call(TeachingPlanWeekHandler, "GET", workspace,
                 query={"class_id": klass["id"], "week_start": WEEK, "agent_id": ""})
    assert week["plan"]["id"] == plan_id
    assert week["slots"][0]["time_label"] == "08:00–08:40"
    assert week["progress"][0]["topic"] == "Unit 6"

    lesson = _call(TeachingPlanLessonsHandler, "POST", workspace, payload={
        "class_id": klass["id"], "week_start": WEEK, "day": 1, "period": 1,
        "time_label": "08:00–08:40", "kind": "new", "topic": "Unit 6 阅读",
    })["lesson"]
    moved = _call(TeachingPlanLessonMoveHandler, "POST", workspace, payload={
        "id": lesson["id"], "day": 2, "period": None, "time_label": "第 1 课时",
    })["lesson"]
    assert (moved["day"], moved["period"]) == (2, None)
    updated = _call(TeachingPlanLessonsHandler, "PATCH", workspace, payload={
        "id": lesson["id"], "status": "done",
    })["lesson"]
    assert updated["status"] == "done"
    assert _call(TeachingPlanLessonsHandler, "DELETE", workspace,
                 payload={"id": lesson["id"]})["deleted"] is True

    filled = _call(TeachingPlanFromTimetableHandler, "POST", workspace, payload={
        "class_id": klass["id"], "week_start": WEEK,
    })
    assert filled["added"] == 1

    review = _call(TeachingPlanReviewWeekHandler, "POST", workspace, payload={
        "class_id": klass["id"], "week_start": NEXT_WEEK,
        "topics": ["Unit 5", "Unit 6"], "count": 3, "duration": 40,
        "intensity": "light",
    })
    assert review["plan"]["week_type"] == "review"
    assert len(review["lessons"]) == 3

    copied = _call(TeachingPlanCopyWeekHandler, "POST", workspace, payload={
        "class_id": klass["id"], "from_week": NEXT_WEEK, "to_week": "2027-01-04",
    })
    assert copied["copied"] == 3

    carried = _call(TeachingPlanCarryOverHandler, "POST", workspace, payload={
        "class_id": klass["id"], "from_week": NEXT_WEEK, "to_week": "2027-01-11",
    })
    assert carried["carried"] == 3

    listing = _call(TeachingPlansHandler, "GET", workspace, query={
        "class_id": klass["id"], "from": WEEK, "weeks": "4", "agent_id": "",
    })
    assert [plan["week_start"] for plan in listing["plans"]] == [
        WEEK, NEXT_WEEK, "2027-01-04", "2027-01-11"]

    # Tenant isolation: another workspace sees none of these classes or plans.
    assert _call(TeachingPlansHandler, "GET", other_workspace,
                 query={"class_id": klass["id"], "agent_id": ""})["code"] == "not_found"
    assert _call(TeachingPlanWeekHandler, "GET", other_workspace,
                 query={"class_id": klass["id"], "week_start": WEEK,
                        "agent_id": ""})["code"] == "not_found"
    assert _call(TeachingPlansHandler, "GET", other_workspace,
                 query={"agent_id": ""})["plans"] == []
    assert other_class["id"] != klass["id"]

    # Validation and missing records keep the console error shape.
    missing = _call(TeachingPlansHandler, "POST", workspace,
                    payload={"class_id": klass["id"]})
    assert missing["code"] == "bad_request"
    unknown = _call(TeachingPlansHandler, "POST", workspace,
                    payload={"class_id": klass["id"], "week_start": WEEK, "colour": "red"})
    assert unknown["code"] == "bad_request"
    bad_lesson = _call(TeachingPlanLessonsHandler, "POST", workspace, payload={
        "class_id": klass["id"], "week_start": WEEK, "day": 1, "topic": "",
    })
    assert bad_lesson["code"] == "bad_request"
    bad_review = _call(TeachingPlanReviewWeekHandler, "POST", workspace, payload={
        "class_id": klass["id"], "week_start": WEEK, "topics": [], "count": 4,
    })
    assert bad_review["code"] == "bad_request"
    assert _call(TeachingPlansHandler, "DELETE", workspace,
                 payload={"class_id": klass["id"], "week_start": "2030-01-07"})["code"] == "not_found"
    assert _call(TeachingPlansHandler, "DELETE", workspace,
                 payload={"id": plan_id})["deleted"] is True
