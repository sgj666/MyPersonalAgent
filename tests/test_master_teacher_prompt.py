"""The plan page's four master-teacher deliverables, from form to prompt.

The Python prompt is the reference; the browser and the desktop page build the
same text offline. These tests pin the type table, the parameter pass-through,
the missing-field behaviour, and the web builder itself (via node) so the three
copies cannot drift apart silently.
"""

import json
import os
import re
import shutil
import subprocess

import pytest

from agent.teaching import master_teacher as mt

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_JS = os.path.join(REPO_ROOT, "channel", "web", "static", "js", "views", "teaching.js")
TEACHING_HTML = os.path.join(REPO_ROOT, "channel", "web", "templates", "views", "teaching.html")
DESKTOP_TS = os.path.join(
    REPO_ROOT, "desktop", "src", "renderer", "src", "pages", "teaching", "prompts.ts"
)
PLAN_TOOL = os.path.join(
    REPO_ROOT, "desktop", "src", "renderer", "src", "pages", "teaching", "PlanTool.tsx"
)

FORM = {
    "stage": "初中",
    "subject": "英语",
    "book": "人教新版",
    "unit": "Unit 3 My weekend plan",
    "lesson_type": "读写课",
    "hours": "2",
    "goal": "能运用 be going to 描述周末计划，并读懂同主题短文。",
    "output_type": "teaching_design",
}

NODE = shutil.which("node")

# Run teaching.js in a bare context with just the plan form, then print the
# prompt its own builder produces. Node only; CI's pytest job has no node and
# skips this, the static checks below still run everywhere.
WEB_BUILDER_SCRIPT = r"""
const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync(process.argv[1], 'utf8');
const fields = JSON.parse(process.argv[2]);
const form = {
  querySelectorAll: () => Object.keys(fields).map((name) => ({ name, value: fields[name] })),
};
const document = { getElementById: (id) => (id === 'teach-form-plan' ? form : null) };
const ctx = { document, URLSearchParams, console, location: { search: '', hash: '' } };
vm.createContext(ctx);
vm.runInContext(src, ctx);
process.stdout.write(vm.runInContext('twTeachBuildPrompt("plan")', ctx));
"""


def _read(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read()


@pytest.mark.parametrize("item", mt.OUTPUT_TYPES, ids=lambda item: item["id"])
def test_each_type_prompt_carries_its_method_and_curriculum(item):
    prompt = mt.plan_prompt({**FORM, "output_type": item["id"]})

    assert "skill「master-teacher」" in prompt
    assert f"输出类型：{item['label']}" in prompt
    assert f"第 2 节的「{item['section']}」" in prompt
    assert item["method"] in prompt
    assert item["curriculum"] in prompt
    assert "references/curriculum/英语.md" in prompt
    assert "references/index/英语.md" in prompt
    assert "references/index/_catalog.md" in prompt
    for other in mt.OUTPUT_TYPES:
        if other["id"] == item["id"]:
            continue
        assert other["method"] not in prompt
        assert other["curriculum"] not in prompt


def test_the_four_types_are_exactly_the_page_values():
    assert mt.OUTPUT_TYPE_LABELS == ("教学设计", "说课稿", "公开课全案", "评课建议")
    assert mt.DEFAULT_OUTPUT_TYPE == "teaching_design"


def test_form_values_are_passed_through_verbatim():
    values = {
        **FORM,
        "stage": "高中",
        "subject": "数学",
        "book": "人教A版",
        "unit": "函数的单调性",
        "lesson_type": "新授课",
        "hours": "1",
        "goal": "能判断并证明函数在给定区间上的单调性。",
        "output_type": "open_class",
    }
    prompt = mt.plan_prompt(values)

    for key, value in values.items():
        if key != "output_type":
            assert value in prompt, key
    assert "references/curriculum/数学.md" in prompt
    assert "高中数学.md" in prompt
    assert "references/index/数学.md" in prompt


def test_missing_fields_are_marked_for_the_skill_to_ask():
    prompt = mt.plan_prompt({"output_type": "lesson_talk"})

    assert prompt.count(mt.MISSING) >= 7
    assert "references/curriculum/<学科>.md" in prompt
    assert "质疑" not in prompt
    assert "追问" in prompt
    assert "不要编造" in prompt


def test_unknown_output_type_is_rejected_with_the_allowed_values():
    with pytest.raises(ValueError) as excinfo:
        mt.plan_prompt({**FORM, "output_type": "slides"})

    for item in mt.OUTPUT_TYPES:
        assert item["id"] in str(excinfo.value)


def test_web_plan_form_offers_the_four_types():
    html = _read(TEACHING_HTML)
    form = html.split('id="teach-form-plan"', 1)[1].split("</form>", 1)[0]

    assert 'name="output_type"' in form
    for item in mt.OUTPUT_TYPES:
        assert f'value="{item["id"]}"' in form
    assert 'value="teaching_design" selected' in form
    # Every field the page sends is one the prompt builder reads, so the form
    # and the pass-through test cannot drift apart.
    assert set(re.findall(r'name="([^"]+)"', form)) == set(FORM)


@pytest.mark.parametrize("item", mt.OUTPUT_TYPES, ids=lambda item: item["id"])
def test_web_builder_table_matches_python(item):
    source = _read(WEB_JS)

    for field in ("id", "label", "section", "method", "curriculum"):
        assert item[field] in source, f"{field} of {item['id']} missing from teaching.js"


def test_desktop_prompt_table_matches_python():
    source = _read(DESKTOP_TS)

    assert "output_type: string" in source
    for item in mt.OUTPUT_TYPES:
        assert f"id: '{item['id']}'" in source
        for field in ("label", "section", "method", "curriculum"):
            assert item[field] in source, f"{field} of {item['id']} missing from prompts.ts"

    tool = _read(PLAN_TOOL)
    assert "PLAN_OUTPUT_TYPES" in tool
    assert "twt_output_type" in tool
    assert "output_type" in tool


@pytest.mark.skipif(NODE is None, reason="node is needed to run the page's own builder")
@pytest.mark.parametrize("item", mt.OUTPUT_TYPES, ids=lambda item: item["id"])
def test_web_builder_produces_exactly_the_python_prompt(item):
    fields = {**FORM, "output_type": item["id"]}
    prompt = _run_web_builder(fields)
    assert prompt == mt.plan_prompt(fields)


@pytest.mark.skipif(NODE is None, reason="node is needed to run the page's own builder")
def test_web_builder_marks_missing_fields_like_python():
    fields = {"output_type": "review_advice"}
    assert _run_web_builder(fields) == mt.plan_prompt(fields)


def _run_web_builder(fields):
    proc = subprocess.run(
        [NODE, "-e", WEB_BUILDER_SCRIPT, WEB_JS, json.dumps(fields, ensure_ascii=False)],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert proc.returncode == 0, proc.stderr
    return proc.stdout
