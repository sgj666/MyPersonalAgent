"""Startup copies builtin skills into a workspace without replacing local ones."""

from app import _copy_missing_builtin_skills


def _skill(root, name, body="shipped\n"):
    skill_dir = root / name
    skill_dir.mkdir(parents=True)
    (skill_dir / "SKILL.md").write_text(body, encoding="utf-8")
    return skill_dir


def test_missing_builtin_skill_is_copied(tmp_path):
    _skill(tmp_path / "builtin", "lesson-plan")
    custom = tmp_path / "custom"
    custom.mkdir()

    assert _copy_missing_builtin_skills(str(tmp_path / "builtin"), str(custom)) == 1
    assert (custom / "lesson-plan" / "SKILL.md").read_text(encoding="utf-8") == "shipped\n"


def test_local_skill_with_builtin_name_is_kept(tmp_path):
    _skill(tmp_path / "builtin", "lesson-plan", body="new version\n")
    local = _skill(tmp_path / "custom", "lesson-plan", body="edited by the teacher\n")
    (local / "notes.md").write_text("extra file\n", encoding="utf-8")

    assert _copy_missing_builtin_skills(str(tmp_path / "builtin"), str(tmp_path / "custom")) == 0
    assert (local / "SKILL.md").read_text(encoding="utf-8") == "edited by the teacher\n"
    assert (local / "notes.md").read_text(encoding="utf-8") == "extra file\n"


def test_non_skill_entries_are_ignored(tmp_path):
    builtin = tmp_path / "builtin"
    (builtin / "not-a-skill").mkdir(parents=True)
    (builtin / "._lesson-plan").write_text("AppleDouble noise", encoding="utf-8")
    custom = tmp_path / "custom"
    custom.mkdir()

    assert _copy_missing_builtin_skills(str(builtin), str(custom)) == 0
    assert list(custom.iterdir()) == []
