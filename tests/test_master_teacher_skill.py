"""The vendored master-teacher skill: provenance, layout and the offline rules.

``test_teaching_skills.py`` covers the frontmatter/loader contract shared with
the other teaching skills; this file pins what is specific to this import: the
MIT licence and source note, the reference tree the prompts point at, the
progressive-reading budget, and that nothing in the skill reaches the network.
"""

import os
import re

from agent.skills.frontmatter import parse_frontmatter, strip_frontmatter
from agent.skills.loader import SkillLoader

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL_DIR = os.path.join(REPO_ROOT, "skills", "master-teacher")
SKILL_MD = os.path.join(SKILL_DIR, "SKILL.md")
REFERENCES = os.path.join(SKILL_DIR, "references")

UPSTREAM = "https://github.com/liqinling1994-cloud/master-teacher"
UPSTREAM_COMMIT = "39dbfdee740b7130c746a09c7a064df894a90587"


def _markdown_files(*parts):
    root = os.path.join(REFERENCES, *parts)
    return sorted(name for name in os.listdir(root) if name.endswith(".md"))


def test_license_is_the_upstream_mit_text():
    with open(os.path.join(SKILL_DIR, "LICENSE"), encoding="utf-8") as handle:
        licence = handle.read()

    assert licence.startswith("MIT License")
    assert "Copyright (c) 2026 秦岭" in licence
    assert "THE SOFTWARE IS PROVIDED" in licence


def test_source_note_names_the_repository_licence_and_commit():
    with open(os.path.join(SKILL_DIR, "NOTICE"), encoding="utf-8") as handle:
        source = handle.read()

    assert UPSTREAM in source
    assert "MIT" in source
    assert UPSTREAM_COMMIT in source
    # The upstream SKILL.md said "Proprietary" while its LICENSE and manifest
    # say MIT; the note has to keep that open for legal review.
    assert "Proprietary" in source


def test_frontmatter_declares_the_mit_licence_and_upstream_version():
    with open(SKILL_MD, encoding="utf-8") as handle:
        frontmatter = parse_frontmatter(handle.read())

    assert frontmatter["name"] == "master-teacher"
    assert frontmatter["license"] == "MIT"
    assert frontmatter["metadata"]["version"].startswith("5.4.0")
    assert UPSTREAM_COMMIT[:7] in frontmatter["metadata"]["upstream"]


def test_loader_sees_exactly_one_skill_in_the_directory():
    result = SkillLoader().load_skills_from_dir(SKILL_DIR, "custom")

    assert result.diagnostics == []
    assert [skill.name for skill in result.skills] == ["master-teacher"]
    assert os.path.realpath(result.skills[0].base_dir) == os.path.realpath(SKILL_DIR)


def test_reference_tree_holds_the_documented_counts():
    assert len(_markdown_files("curriculum")) == 15
    assert len(_markdown_files("index")) == 15
    masters = [
        name
        for _, _, files in os.walk(os.path.join(REFERENCES, "masters"))
        for name in files
        if name.endswith(".md")
    ]
    assert len(masters) == 26
    assert os.path.isfile(os.path.join(REFERENCES, "fusion_engine.md"))
    assert os.path.isfile(os.path.join(REFERENCES, "index", "_catalog.md"))
    assert os.path.isfile(os.path.join(REFERENCES, "index", "_reverse_index.md"))


def test_skill_offers_the_four_workbench_deliverables():
    body = strip_frontmatter(open(SKILL_MD, encoding="utf-8").read())

    assert "| 教学设计 |" in body
    assert "| 说课稿 |" in body
    assert "| 公开课全案 |" in body
    assert "| 评课建议 |" in body
    # Structure details belong to the skill, not the page prompts.
    assert "说教材 → 说学情" in body
    assert "评价量表" in body and "时间轴" in body


def test_progressive_reading_budget_is_written_down():
    body = strip_frontmatter(open(SKILL_MD, encoding="utf-8").read())

    assert "渐进读取" in body
    assert "1 份学科索引" in body and "1 份课标" in body and "2 张深度卡片" in body
    assert "不要一次读完" in body or "禁止一次读完" in body


def test_missing_parameters_are_asked_instead_of_invented():
    body = strip_frontmatter(open(SKILL_MD, encoding="utf-8").read())

    assert "最多 3 个问题" in body
    assert "能推断的" in body and "绝不追问" in body
    assert "追问" in body


def test_skill_only_cites_local_reference_paths():
    body = strip_frontmatter(open(SKILL_MD, encoding="utf-8").read())

    assert "references/index/_catalog.md" in body
    assert "references/curriculum/" in body
    assert "references/masters/" in body
    assert "references/fusion_engine.md" in body
    assert not re.search(r"https?://", body), "the skill body must not carry network URLs"


def test_reference_files_stay_offline():
    offenders = []
    for root, _, files in os.walk(REFERENCES):
        for name in files:
            if not name.endswith(".md"):
                continue
            path = os.path.join(root, name)
            with open(path, encoding="utf-8") as handle:
                if re.search(r"https?://", handle.read()):
                    offenders.append(os.path.relpath(path, SKILL_DIR))

    assert offenders == [], f"references must not carry network URLs: {offenders}"
