"""The ``timetable`` Agent tool: read and edit the teacher's weekly timetable.

Why this exists: the timetable lives in ``teaching/timetable.json`` as two
related lists (weekly ``slots`` and per-date ``overrides``), and asking a model
to edit that file by hand — with ids, period indices and a class table it has to
look up first — is how a "改一下周三的课表" request ends up rewriting the whole
file or inventing a class id. This tool exposes the four operations the console
itself performs, validates them against the same store code, and answers with a
readable summary so a follow-up turn does not need to re-read the file.
"""

from __future__ import annotations

from typing import List, Optional

from agent.teaching.store import (CLASSLESS_KINDS, TIMETABLE_KINDS, OVERRIDE_STATES,
                                  TeachingStore)
from agent.tools.base_tool import BaseTool, ToolResult
from common.log import logger

WEEKDAY_NAMES = {1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六", 7: "周日"}

KIND_NAMES = {
    "regular": "正课",
    "morning": "早读",
    "tutor": "辅导",
    "evening": "晚自习",
    "after_school": "课后服务",
    "research": "教研",
    "duty": "值班",
}


class TimetableTool(BaseTool):
    name: str = "timetable"
    description: str = (
        "教师课表工具：读课表、改某一节课、给某一天调课/停课、增加或删除节次。\n"
        "课表分两层，别说混：\n"
        "- **固定课表**（每周都一样的部分，按 周几+第几节 存）——「以后每周三都这样」用它\n"
        "- **当天调整**（只影响某一天，按 日期+第几节 存）——「明天第三节停课/换成 X 班」用它\n"
        "用户说「以后」「每周」「固定」→ slot；说「明天」「这周五」「调课」「停课」→ override。\n"
        "用法（action 必填）：\n"
        "- read：读完整课表（含节次时间、固定课、当天调整、班级列表），改之前先读一次\n"
        "- set_slot：改/加固定课，需要 weekday(1-7)、period(节次序号)、class_id 或 class_name、"
        "可选 subject/kind/mine\n"
        "- clear_slot：删掉固定课，需要 weekday、period\n"
        "- set_override：给某一天改课，需要 date(YYYY-MM-DD)、period、class_id 或 class_name、"
        "可选 subject/kind；state='cancelled' 表示停课\n"
        "- clear_override：撤销某一天的调整，需要 date、period\n"
        "kind：regular 正课 / morning 早读 / tutor 辅导 / evening 晚自习 / after_school 课后服务 / "
        "research 教研 / duty 值班。后两种（教研、值班）不绑定班级，class_id 留空。\n"
        "节次序号来自 read 返回的 periods；不要自己编，也不要改 id。"
    )
    params: dict = {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["read", "set_slot", "clear_slot", "set_override", "clear_override"],
                "description": "操作类型",
            },
            "weekday": {"type": "integer", "description": "周几，1=周一 … 7=周日（固定课用）"},
            "period": {"type": "integer", "description": "第几节（用 read 返回的 period 序号）"},
            "date": {"type": "string", "description": "日期 YYYY-MM-DD（当天调整用）"},
            "class_id": {"type": "string", "description": "班级 id（用 read 返回的 classes）"},
            "class_name": {
                "type": "string",
                "description": "班级名，如「九(1)班」；不知道 id 时用它，工具会自己查",
            },
            "subject": {"type": "string", "description": "科目，留空则沿用班级的科目"},
            "kind": {
                "type": "string",
                "enum": list(TIMETABLE_KINDS),
                "description": "课程类型，默认 regular",
            },
            "state": {
                "type": "string",
                "enum": list(OVERRIDE_STATES),
                "description": "当天调整的状态：changed 改课 / cancelled 停课",
            },
            "mine": {"type": "boolean", "description": "是否我自己的课（默认 true）"},
        },
        "required": ["action"],
    }

    def __init__(self, config: Optional[dict] = None):
        super().__init__()
        self.config = config or {}

    def _store(self) -> TeachingStore:
        root = self.config.get("workspace_root")
        if root:
            import os

            return TeachingStore(os.path.join(os.fspath(root), "teaching"))
        return TeachingStore()

    # --- helpers ---------------------------------------------------------

    @staticmethod
    def _resolve_class(store: TeachingStore, params: dict) -> str:
        """The class id from ``class_id`` or a name lookup; "" for class-less kinds."""
        class_id = str(params.get("class_id") or "").strip()
        if class_id:
            return class_id
        name = str(params.get("class_name") or "").strip()
        if not name:
            return ""
        classes = store.list_classes()
        for item in classes:
            if item["name"].strip() == name or item["name"].replace(" ", "") == name.replace(" ", ""):
                return item["id"]
        known = "、".join(item["name"] for item in classes) or "（还没有班级）"
        raise ValueError(f"没有叫「{name}」的班级；现有：{known}")

    @staticmethod
    def _period_label(store: TeachingStore, period: int) -> str:
        for row in store.get_timetable()["periods"]:
            if int(row["index"]) == int(period):
                return f"第{period}节 {row.get('start', '')}-{row.get('end', '')}".strip()
        periods = [int(row["index"]) for row in store.get_timetable()["periods"]]
        raise ValueError(f"没有第 {period} 节；现有节次：{periods or '（课表还没有节次）'}")

    @staticmethod
    def _describe(store: TeachingStore) -> dict:
        table = store.get_timetable()
        classes = {item["id"]: item["name"] for item in store.list_classes()}
        slots: List[dict] = []
        for slot in sorted(table["slots"], key=lambda s: (s["weekday"], s["period"])):
            slots.append({
                "weekday": slot["weekday"],
                "day": WEEKDAY_NAMES.get(slot["weekday"], str(slot["weekday"])),
                "period": slot["period"],
                "class": classes.get(slot["class_id"], ""),
                "class_id": slot["class_id"],
                "kind": slot["kind"],
                "kind_name": KIND_NAMES.get(slot["kind"], slot["kind"]),
                "subject": slot.get("subject", ""),
                "mine": slot.get("mine", True),
            })
        overrides: List[dict] = []
        for item in sorted(table["overrides"], key=lambda o: (o["date"], o["period"])):
            overrides.append({
                "date": item["date"],
                "period": item["period"],
                "class": classes.get(item["class_id"], ""),
                "class_id": item["class_id"],
                "kind": item["kind"],
                "subject": item.get("subject", ""),
                "state": item["state"],
            })
        return {
            "periods": [
                {"period": row["index"], "start": row.get("start", ""), "end": row.get("end", ""),
                 "kind": row.get("kind", "period")}
                for row in table["periods"]
            ],
            "classes": [{"id": item["id"], "name": item["name"], "subject": item.get("subject", "")}
                        for item in store.list_classes()],
            "slots": slots,
            "overrides": overrides,
            "classless_kinds": list(CLASSLESS_KINDS),
        }

    # --- the tool --------------------------------------------------------

    def execute(self, params: dict) -> ToolResult:
        action = params.get("action")
        store = self._store()
        try:
            if action == "read":
                data = self._describe(store)
                return ToolResult.success({
                    "message": (f"课表：{len(data['periods'])} 个节次、{len(data['slots'])} 节固定课、"
                                f"{len(data['overrides'])} 条当天调整、{len(data['classes'])} 个班级"),
                    **data,
                })

            if action == "set_slot":
                weekday = int(params.get("weekday") or 0)
                period = int(params.get("period") or 0)
                if not 1 <= weekday <= 7:
                    return ToolResult.fail("错误: weekday 需要 1-7（周一=1）")
                self._period_label(store, period)
                kind = str(params.get("kind") or "regular")
                if kind not in TIMETABLE_KINDS:
                    return ToolResult.fail(f"错误: kind 只能是 {list(TIMETABLE_KINDS)}")
                class_id = self._resolve_class(store, params)
                if not class_id and kind not in CLASSLESS_KINDS:
                    return ToolResult.fail("错误: 这类课程需要班级（class_id 或 class_name）")
                table = store.get_timetable()
                slots = [dict(slot) for slot in table["slots"]]
                existing = next((s for s in slots if s["weekday"] == weekday and s["period"] == period), None)
                subject = str(params.get("subject") or "").strip()
                if not subject:
                    subject = next((c["subject"] for c in store.list_classes() if c["id"] == class_id), "")
                fields = {
                    "class_id": class_id,
                    "weekday": weekday,
                    "period": period,
                    "subject": subject,
                    "kind": kind,
                    "mine": bool(params.get("mine", True if existing is None else existing.get("mine", True))),
                }
                if existing:
                    existing.update(fields)
                else:
                    slots.append({**fields, "id": f"slot-{weekday}-{period}"})
                store.save_timetable(slots=slots)
                data = self._describe(store)
                slot = next((s for s in data["slots"]
                             if s["weekday"] == weekday and s["period"] == period), None)
                who = (slot or {}).get("class") or KIND_NAMES.get(kind, kind)
                return ToolResult.success({
                    "message": (f"已把 {WEEKDAY_NAMES[weekday]} 第{period}节设为 {who}"
                                f"（{KIND_NAMES.get(kind, kind)}，每周固定）"),
                    "slot": slot,
                })

            if action == "clear_slot":
                weekday = int(params.get("weekday") or 0)
                period = int(params.get("period") or 0)
                if not 1 <= weekday <= 7:
                    return ToolResult.fail("错误: weekday 需要 1-7（周一=1）")
                table = store.get_timetable()
                kept = [dict(s) for s in table["slots"]
                        if not (s["weekday"] == weekday and s["period"] == period)]
                if len(kept) == len(table["slots"]):
                    return ToolResult.fail(f"错误: {WEEKDAY_NAMES[weekday]}第{period}节本来就没有固定课")
                store.save_timetable(slots=kept)
                return ToolResult.success({
                    "message": f"已清空{WEEKDAY_NAMES[weekday]}第{period}节的固定课"})

            if action == "set_override":
                date = str(params.get("date") or "").strip()
                if not date:
                    return ToolResult.fail("错误: set_override 需要 date（YYYY-MM-DD）")
                period = int(params.get("period") or 0)
                self._period_label(store, period)
                kind = str(params.get("kind") or "regular")
                if kind not in TIMETABLE_KINDS:
                    return ToolResult.fail(f"错误: kind 只能是 {list(TIMETABLE_KINDS)}")
                state = str(params.get("state") or "changed")
                if state not in OVERRIDE_STATES:
                    return ToolResult.fail(f"错误: state 只能是 {list(OVERRIDE_STATES)}")
                class_id = self._resolve_class(store, params)
                if not class_id and kind not in CLASSLESS_KINDS:
                    return ToolResult.fail("错误: 这类课程需要班级（class_id 或 class_name）")
                subject = str(params.get("subject") or "").strip()
                table = store.get_timetable()
                overrides = [dict(item) for item in table["overrides"]
                             if not (item["date"] == date and item["period"] == period)]
                overrides.append({
                    "date": date, "period": period, "class_id": class_id,
                    "subject": subject, "kind": kind, "state": state,
                })
                store.save_timetable(overrides=overrides)
                verb = "停课" if state == "cancelled" else "调整"
                return ToolResult.success({"message": f"已把 {date} 第{period}节{verb}（只影响这一天）"})

            if action == "clear_override":
                date = str(params.get("date") or "").strip()
                period = int(params.get("period") or 0)
                if not date:
                    return ToolResult.fail("错误: clear_override 需要 date（YYYY-MM-DD）")
                table = store.get_timetable()
                kept = [dict(item) for item in table["overrides"]
                        if not (item["date"] == date and item["period"] == period)]
                if len(kept) == len(table["overrides"]):
                    return ToolResult.fail(f"错误: {date} 第{period}节本来就没有调整")
                store.save_timetable(overrides=kept)
                return ToolResult.success({"message": f"已撤销 {date} 第{period}节的调整"})

            return ToolResult.fail(f"未知操作: {action}")
        except KeyError as e:
            return ToolResult.fail(f"错误: 找不到 {e.args[0] if e.args else ''}")
        except ValueError as e:
            return ToolResult.fail(f"错误: {e}")
        except Exception as e:
            logger.error(f"[TimetableTool] Error: {e}")
            return ToolResult.fail(f"操作失败: {e}")
