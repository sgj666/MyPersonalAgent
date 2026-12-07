"""The plan tool's four master-teacher deliverables, and the prompt for one.

The teacher picks an output type (教学设计 / 说课稿 / 公开课全案 / 评课建议); the
skill owns the structure and the references are read on demand, so the prompt
carries the parameters, the methodology entry point and the curriculum file,
not a second copy of the skill's outline.

This module is the Python-side source of truth. The two page implementations
build the same prompt offline in the browser:

- ``channel/web/static/js/views/teaching.js`` (``twTeachBuildPrompt('plan')``)
- ``desktop/src/renderer/src/pages/teaching/prompts.ts`` (``planOutlinePrompt``
  and ``planDraftPrompt``)

``tests/test_master_teacher_prompt.py`` fails when the three drift apart.
"""

from __future__ import annotations

import os
from typing import Dict

SKILL_NAME = "master-teacher"
SKILL_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "skills",
    "master-teacher",
)

#: Shown when the form left a field empty; the skill asks instead of inventing.
MISSING = "未填写"

DEFAULT_OUTPUT_TYPE = "teaching_design"

#: Ordered four; ``id`` is the form value, ``label`` what the teacher sees.
OUTPUT_TYPES = (
    {
        "id": "teaching_design",
        "label": "教学设计",
        "section": "完整教学设计",
        "method": (
            "以「名师匹配 → 主张落地」为主线：按 references/index/_catalog.md 与学科索引"
            "选 1–2 位名师，把其策略写进教学过程的设计意图。"
        ),
        "curriculum": "「核心素养」与「课程内容」的内容要求，教学目标逐条对应课标条目。",
    },
    {
        "id": "lesson_talk",
        "label": "说课稿",
        "section": "说课稿",
        "method": (
            "用名师主张解释教学选择：说教材、说学情、说教法、说过程各段都要落到"
            "所选名师的方法上，不写教学法综述。"
        ),
        "curriculum": "「课程性质（与理念）」与「核心素养」，作为说教材、说学情与说目标的依据。",
    },
    {
        "id": "open_class",
        "label": "公开课全案",
        "section": "公开课全案",
        "method": (
            "优先 references/masters/ 下的 ★★★ 深度卡片（没有则用学科索引 ★★），"
            "按 references/fusion_engine.md 把课标与名师做法合成亮点设计。"
        ),
        "curriculum": "「核心素养」「教学建议」与「评价建议」，评价量表从评价建议拆出可观察的表现水平。",
    },
    {
        "id": "review_advice",
        "label": "评课建议",
        "section": "评课建议",
        "method": (
            "以 references/masters/课程论/崔允漷.md 的课堂观察框架为评课主线，"
            "再对照学科索引里的名师主张给替代策略。"
        ),
        "curriculum": "「教学建议」与「评价建议」，每条亮点、问题与改进建议都落到具体条目。",
    },
)

OUTPUT_TYPE_BY_ID: Dict[str, dict] = {item["id"]: item for item in OUTPUT_TYPES}
OUTPUT_TYPE_LABELS = tuple(item["label"] for item in OUTPUT_TYPES)


def output_type(value: str) -> dict:
    """The type record for a form value; a clear error when it is unknown."""
    item = OUTPUT_TYPE_BY_ID.get((value or DEFAULT_OUTPUT_TYPE).strip())
    if item is None:
        raise ValueError(
            "输出类型请改用 " + " / ".join(f"{i['id']}（{i['label']}）" for i in OUTPUT_TYPES)
        )
    return item


def _field(value: str) -> str:
    text = (value or "").strip()
    return text or MISSING


def plan_prompt(values: Dict[str, str]) -> str:
    """The plan page's prompt: parameters, type contract entry, reading rules."""
    params = {key: str(values.get(key) or "") for key in (
        "stage", "subject", "book", "unit", "lesson_type", "hours", "goal")
    }
    item = output_type(values.get("output_type", ""))
    subject = params["subject"].strip()
    subject_dir = subject or "<学科>"
    hours = params["hours"].strip()
    hours_line = f"{hours} 课时" if hours else MISSING

    return "\n".join([
        f"请使用 skill「{SKILL_NAME}」生成{item['label']}（Markdown），"
        f"结构、篇幅与自检按该技能第 2 节的「{item['section']}」。",
        f"输出类型：{item['label']}",
        f"学段：{_field(params['stage'])}",
        f"学科：{_field(params['subject'])}",
        f"教材版本：{_field(params['book'])}",
        f"单元 / 课题：{_field(params['unit'])}",
        f"课型：{_field(params['lesson_type'])}",
        f"课时：{hours_line}",
        f"教学目标：{_field(params['goal'])}",
        "",
        f"方法论：{item['method']}",
        f"课标：references/curriculum/{subject_dir}.md 的{item['curriculum']}"
        f"（高中学科先看同目录的「高中{subject_dir}.md」，没有再退回本文件）",
        f"按需读取：先读 SKILL.md，再按它的两级检索读 references/index/_catalog.md 与 "
        f"references/index/{subject_dir}.md；不要一次加载全部课标与索引。",
        "信息不全：缺失项按 SKILL.md 第 3 节追问（最多 2–3 个问题），不要编造；能推断的按默认值并在开头说明假设。",
        "离线：不要联网检索；资料不足时按 SKILL.md 第 7 节标注来源等级。",
    ])


__all__ = [
    "DEFAULT_OUTPUT_TYPE",
    "MISSING",
    "OUTPUT_TYPES",
    "OUTPUT_TYPE_BY_ID",
    "OUTPUT_TYPE_LABELS",
    "SKILL_DIR",
    "SKILL_NAME",
    "output_type",
    "plan_prompt",
]
