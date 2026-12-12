# encoding:utf-8
"""The welcome screen's nine suggestion cards.

Copy lives in i18n.js (three languages) and is filled from the teacher's
profile by chat/example-cards.js. Nothing fails at build time here: a key
missing from one language just shows its English text, and a half-filled line
would ship a literal ``{class}`` to the teacher. Both are checked here.
"""

import json
import os
import re
import shutil
import subprocess

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "..", "channel", "web")
I18N = os.path.join(WEB, "static", "js", "core", "i18n.js")
CARDS = os.path.join(WEB, "static", "js", "chat", "example-cards.js")

CARD_KEYS = (
    "example_lesson",
    "example_deck",
    "example_homework",
    "example_dictation",
    "example_talk",
    "example_textbook",
    "example_today",
    "example_scores",
    "example_class",
)

#: Cards whose generic line is replaced by a profile-aware one.
FILLED_KEYS = (
    "example_lesson",
    "example_homework",
    "example_dictation",
    "example_talk",
    "example_textbook",
    "example_scores",
    "example_class",
)

_ENTRY = re.compile(r'(example_[a-z_]+):\s*(?:\'((?:[^\'\\]|\\.)*)\'|"((?:[^"\\]|\\.)*)")')
_LANG = re.compile(r"^    (zh|'zh-Hant'|en): \{", re.MULTILINE)


def _example_tables():
    """``{lang: {key: value}}`` for the three language blocks in i18n.js."""
    with open(I18N, encoding="utf-8") as f:
        source = f.read()
    starts = [(m.start(), m.group(1).strip("'")) for m in _LANG.finditer(source)]
    assert [name for _, name in starts] == ["zh", "zh-Hant", "en"]
    bounds = [(starts[i][0], starts[i + 1][0]) for i in range(len(starts) - 1)]
    bounds.append((starts[-1][0], len(source)))
    tables = {}
    for (name, (begin, end)) in zip([n for _, n in starts], bounds):
        tables[name] = {m.group(1): (m.group(2) or m.group(3)).replace("\\'", "'")
                        for m in _ENTRY.finditer(source, begin, end)}
    return tables


def test_every_card_key_exists_in_all_three_languages():
    tables = _example_tables()
    for key in CARD_KEYS:
        for suffix in ("_title", "_text"):
            name = key + suffix
            for lang, table in tables.items():
                assert name in table, f"{lang} is missing {name}"

    for key in FILLED_KEYS:
        name = key + "_text_filled"
        for lang, table in tables.items():
            assert name in table, f"{lang} is missing {name}"


def test_three_languages_share_one_example_key_set():
    tables = _example_tables()
    expected = set(tables["zh"])
    assert expected, "no example_* keys parsed"
    for lang in ("zh-Hant", "en"):
        assert set(tables[lang]) == expected, (
            sorted(set(tables[lang]) ^ expected))


def test_generic_copy_names_no_grade_class_or_unit():
    """The fallback is what a teacher without a profile sees, so it must not
    claim a grade, a class or a textbook unit that may not be theirs."""
    tables = _example_tables()
    for lang, table in tables.items():
        for key in CARD_KEYS:
            generic = table[key + "_text"]
            for banned in ("七年级", "七（1）", "Grade 7", "Class 1", "Unit 3"):
                assert banned not in generic, f"{lang} {key}: {generic}"


def test_filled_lines_only_name_tokens_the_page_provides():
    known = {"subject", "class", "textbook", "name"}
    tables = _example_tables()
    for lang, table in tables.items():
        for key in FILLED_KEYS:
            tokens = set(re.findall(r"\{(\w+)\}", table[key + "_text_filled"]))
            assert tokens <= known, f"{lang} {key}: {sorted(tokens - known)}"


def _node():
    return shutil.which("node")


def test_the_card_script_parses():
    node = _node()
    if not node:
        pytest.skip("node is not installed")
    for path in (CARDS,
                 os.path.join(WEB, "static", "js", "chat", "new-chat.js"),
                 os.path.join(WEB, "static", "js", "chat", "composer-input.js")):
        subprocess.run([node, "--check", path], check=True)


_NODE_PROBE = r"""
const vm = require('vm');
const fs = require('fs');
const source = fs.readFileSync(process.argv[1], 'utf8');
const table = JSON.parse(process.argv[2]);
const context = {
  console,
  t: key => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key),
  escapeHtml: value => String(value),
  Event: function Event() {},
  fetch: () => Promise.reject(new Error('offline in tests')),
  document: { getElementById: () => null, addEventListener: () => {} },
};
vm.createContext(context);
vm.runInContext(source, context);
const run = expression => vm.runInContext(expression, context);
const zh = table;
const full = run(`exampleVarsFromProfile(${JSON.stringify({
    name: '孙老师',
    subjects: ['英语'],
    classes: ['七（1）班'],
    textbook: '人教版七年级上册',
})})`);
if (full.subject !== '英语' || full['class'] !== '七（1）班') { throw new Error('vars: ' + JSON.stringify(full)); }

const generic = run(`exampleCardText('example_scores')`);
if (generic !== zh.example_scores_text) { throw new Error('no-profile text: ' + generic); }

run(`exampleProfileVars = exampleVarsFromProfile(${JSON.stringify({
    name: '孙老师',
    subjects: ['英语'],
    classes: ['七（1）班'],
    textbook: '人教版七年级上册',
})})`);
const filled = run(`exampleCardText('example_scores')`);
const expected = zh.example_scores_text_filled
  .replace('{class}', '七（1）班').replace('{subject}', '英语');
if (filled !== expected) { throw new Error('filled text: ' + filled); }
if (/\{[a-z]+\}/.test(filled)) { throw new Error('unfilled token: ' + filled); }

const html = run(`exampleCardsHTML()`);
if (html.split('class="example-card').length - 1 !== 9) { throw new Error('not 9 cards'); }
if (!html.includes('data-send="' + expected + '"')) { throw new Error('send text not filled'); }

// A profile missing any token a line names falls back whole, never half-filled.
run(`exampleProfileVars = exampleVarsFromProfile(${JSON.stringify({subjects: ['英语']})})`);
const partial = run(`exampleCardText('example_scores')`);
if (partial !== zh.example_scores_text) { throw new Error('partial text: ' + partial); }

// No template (a language that has not translated it) means the key comes back.
run(`exampleProfileVars = {}`);
const missing = run(`exampleCardText('example_nope')`);
if (missing !== 'example_nope_text') { throw new Error('missing key: ' + missing); }
console.log('ok');
"""


def test_copy_is_filled_from_the_profile_and_falls_back_without_one():
    node = _node()
    if not node:
        pytest.skip("node is not installed")
    zh = _example_tables()["zh"]
    proc = subprocess.run(
        [node, "-e", _NODE_PROBE, CARDS, json.dumps(zh, ensure_ascii=False)],
        cwd=os.path.join(HERE, ".."),
        capture_output=True, text=True, timeout=60)
    assert proc.returncode == 0, proc.stderr or proc.stdout
    assert proc.stdout.strip().endswith("ok")
