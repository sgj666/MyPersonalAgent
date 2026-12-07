"""Contract tests for the five teacher skills shipped under skills/."""

import os
import re

import pytest

from agent.skills.frontmatter import parse_frontmatter, strip_frontmatter
from agent.skills.loader import SkillLoader

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILLS_DIR = os.path.join(REPO_ROOT, "skills")

CJK = re.compile(r"[\u4e00-\u9fff]")

# Keys the loader and the skill format actually understand; anything else is a
# typo the loader would silently ignore.
ALLOWED_FRONTMATTER_KEYS = {
    "name",
    "description",
    "license",
    "metadata",
    "disable-model-invocation",
    "user-invocable",
}

# skill name -> text that must appear in the body, so a rewrite cannot quietly
# drop the output path or the shape the page renders (see
# docs/plans/teaching-tools-implementation.md §2/§3: the skills emit JSON
# drafts, the backend renders the .pptx / .html).
REQUIRED_TEXT = {
    "lesson-plan": ["knowledge/教案/"],
    "courseware-ppt": ["artifacts/教学工具/deck/", "svg_output", "ppt-master", "viewBox"],
    "homework-card": ["artifacts/教学工具/card/", "advanced", "summary"],
    "homework-summary": ["weak_points", "summary"],
    "teaching-advice": ["facts", "actions"],
    "teaching-plan": ["weeks", "artifacts/教学工具/plan/"],
    "master-teacher": [
        "references/index/_catalog.md",
        "references/curriculum/",
        "references/masters/",
        "knowledge/教案/",
    ],
    "close-reading-page": ["websites/"],
    "word-dictation": ["artifacts/教学工具/dictation/", "words", "senses", "meaning", "example"],
}

# Rendering moved out of the skills (the backend owns it), so a skill that
# still tells the model to build the deck itself has drifted from the contract.
FORBIDDEN_TEXT = {
    "courseware-ppt": ["from agent.tools.pptx import build_deck", "build_deck("],
    "homework-card": ["html2canvas"],
    # The workbench runs offline and renders its own files: no live retrieval,
    # no Node docx pipeline.
    "master-teacher": ["动态检索", "docx", "WebSearch"],
}


def _skill_path(name):
    return os.path.join(SKILLS_DIR, name, "SKILL.md")


@pytest.mark.parametrize("name", sorted(REQUIRED_TEXT))
def test_frontmatter_parses_with_repo_loader(name):
    path = _skill_path(name)
    with open(path, encoding="utf-8") as handle:
        content = handle.read()

    frontmatter = parse_frontmatter(content)
    assert set(frontmatter) <= ALLOWED_FRONTMATTER_KEYS
    assert set(frontmatter) >= {"name", "description"}
    assert frontmatter["name"] == name
    assert isinstance(frontmatter["description"], str)
    assert frontmatter["description"].strip()

    result = SkillLoader().load_skills_from_dir(os.path.join(SKILLS_DIR, name), "custom")
    assert result.diagnostics == []
    assert [skill.name for skill in result.skills] == [name]
    assert result.skills[0].description == frontmatter["description"]


@pytest.mark.parametrize("name", sorted(REQUIRED_TEXT))
def test_instructions_are_chinese_and_keep_the_contract(name):
    with open(_skill_path(name), encoding="utf-8") as handle:
        content = handle.read()

    body = strip_frontmatter(content)
    assert CJK.search(body), "instructions must be written in Chinese"

    for expected in REQUIRED_TEXT[name]:
        assert expected in body, f"{name} must mention {expected!r}"

    for forbidden in FORBIDDEN_TEXT.get(name, []):
        assert forbidden not in body, (
            f"{name} must not carry the old pipeline ({forbidden!r}): rendering is "
            "the backend's job, per docs/plans/teaching-tools-implementation.md"
        )

    # The SVG namespace is the one http:// string a deck skill legitimately
    # needs; every other URL would mean the deck reaches the network.
    offline = body.replace("http://www.w3.org/2000/svg", "")
    assert "http://" not in offline and "https://" not in offline, (
        f"{name} must stay offline: no network URLs"
    )


def test_courseware_ppt_documents_the_renderer_contract():
    with open(_skill_path("courseware-ppt"), encoding="utf-8") as handle:
        body = strip_frontmatter(handle.read())

    # The exporter's hard limits and the ppt-master route are what the model
    # must respect, so they belong in the skill, not only in an error message.
    assert "1280×720" in body or "1280x720" in body
    assert "quick-generate" in body
    assert "svg_quality_checker.py" in body
    for theme in ("lecture", "activity", "review"):
        assert theme in body
    assert ".pptx" in body


def test_python_pptx_is_a_required_dependency():
    with open(os.path.join(REPO_ROOT, "requirements.txt"), encoding="utf-8") as handle:
        lines = [line.strip() for line in handle if line.strip()]

    assert any(
        line.startswith("python-pptx>=") and line.split(">=")[1].strip()
        for line in lines
    )
