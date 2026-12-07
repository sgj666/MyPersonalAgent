"""A deck draft built from the courseware form, for the web console.

The web console's 课件 tab used to hand the form to chat and hope a Skill
wrote a deck. It now renders: ``/api/teaching/render`` accepts the form's
contents (``source``) and this module turns them into the same v1 deck draft
the desktop writes — no model call, no second renderer.

Without an outline the draft is a teaching skeleton: cover, agenda, the
template's classroom moves, summary and end. With an outline ("标题 | 要点；
要点", one line per page) those pages replace the skeleton, so a teacher who
already has the words gets them on the slides.
"""

import re

#: Form label -> theme name (agent/tools/pptx/themes.py).
THEMES = {
    "讲授": "lecture", "活动": "activity", "复习": "review",
    "lecture": "lecture", "activity": "activity", "review": "review",
    "warm": "warm", "mint": "mint",
}

#: Fewest pages that still holds a cover, one content page, a summary and an end.
MIN_PAGES = 5
MAX_PAGES = 40
MAX_OUTLINE_PAGES = MAX_PAGES - 4
BULLET_MAX = 60

#: The teaching moves each section carries when the outline does not say.
SECTIONS = (
    ("导入与热身", ("看图或视频导入，激活已知", "提出本课的驱动问题", "明确本课学习目标")),
    ("新知呈现", ("呈现核心词汇与句式", "结合语境讲解用法", "板书本课关键结构")),
    ("操练与巩固", ("跟读、替换与模仿练习", "两人或小组对话操练", "当堂检测并及时纠错")),
    ("拓展与表达", ("创设真实情境任务", "分层任务：基础 / 提升 / 挑战", "展示并互评")),
    ("小结与评价", ("归纳本课要点", "学生自评与互评", "布置分层作业")),
)


def _clean(value, limit=None) -> str:
    text = " ".join(str(value or "").split())
    return text[:limit] if limit else text


def _bullets(raw) -> list:
    """Split one outline line's points; each point is one short bullet."""
    points = []
    for part in re.split(r"[；;、]", str(raw or "")):
        point = _clean(part, BULLET_MAX)
        if point:
            points.append(point)
    return points[:6]


def _outline_pages(raw) -> list:
    pages = []
    for line in str(raw or "").splitlines():
        line = line.strip()
        if not line:
            continue
        title, _, rest = line.partition("|")
        title = _clean(title, 60)
        if not title:
            continue
        pages.append((title, _bullets(rest)))
        if len(pages) >= MAX_OUTLINE_PAGES:
            break
    return pages


def _content_slide(number: int, title: str, bullets: list) -> dict:
    return {
        "id": f"content-{number}",
        "layout": "bullets",
        "title": title,
        "bullets": bullets or ["结合教材内容补充页内要点"],
    }


def courseware_draft(source) -> dict:
    """A validated-by-shape v1 deck from the courseware form's fields."""
    if not isinstance(source, dict):
        raise ValueError("source 请改为 JSON 对象")
    unit = _clean(source.get("unit"), 80)
    if not unit:
        raise ValueError("单元 / 课题请填写")
    try:
        pages = int(source.get("pages") or source.get("slides") or 15)
    except (TypeError, ValueError):
        raise ValueError("页数请填写整数") from None
    pages = max(MIN_PAGES, min(MAX_PAGES, pages))
    theme = THEMES.get(_clean(source.get("template")), "lecture")

    outline = _outline_pages(source.get("outline"))
    content_count = pages - 4  # cover, agenda, summary, end
    content = []
    for number in range(content_count):
        if number < len(outline):
            title, bullets = outline[number]
            content.append(_content_slide(number + 1, title, bullets))
            continue
        section, moves = SECTIONS[(number - len(outline)) % len(SECTIONS)]
        round_no = (number - len(outline)) // len(SECTIONS) + 1
        label = section if round_no == 1 else f"{section}（{round_no}）"
        content.append(_content_slide(number + 1, label, list(moves)))

    agenda = [slide["title"] for slide in content[:6]]
    slides = [
        {"id": "cover", "layout": "cover", "title": unit,
         "subtitle": f"{_clean(source.get('subject'))} · 课堂课件".strip(" ·") or "课堂课件"},
        {"id": "agenda", "layout": "agenda", "title": "本课安排", "bullets": agenda},
    ]
    slides.extend(content)
    slides.append({"id": "summary", "layout": "summary", "title": "课堂小结",
                   "bullets": ["回顾本课核心内容", "完成当堂检测", "记录需要复习的地方"]})
    slides.append({"id": "end", "layout": "end", "title": "谢谢",
                   "subtitle": unit})

    meta = {"title": unit[:80], "unit": unit}
    for key in ("stage", "subject", "book", "lesson_type"):
        value = _clean(source.get(key), 40)
        if value:
            meta[key] = value
    return {"version": 1, "theme": theme, "meta": meta, "slides": slides}
