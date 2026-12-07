"""Pinyin annotations for the Chinese text on teaching sheets.

The teacher's vocabulary list is the authority: a reading it gives (``行`` as
``xíng`` in 行走) wins over the dictionary. Everything else falls back to
pypinyin, which carries its own phrase dictionary for common polyphones. A
character with no reading stays plain text — a guessed ``rt`` would teach the
wrong sound, which is worse than no annotation.
"""
import re
from html import escape

HAN_RE = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]')


def has_han(text) -> bool:
    return isinstance(text, str) and bool(HAN_RE.search(text))


def _lazy_pinyin():
    try:
        from pypinyin import Style, lazy_pinyin
    except ImportError:  # pragma: no cover - requirements.txt carries pypinyin
        return None
    return lambda text: lazy_pinyin(text, style=Style.TONE)


def available() -> bool:
    return _lazy_pinyin() is not None


def normalize_glossary(value) -> dict:
    """``{phrase: reading}`` from a draft field; malformed rows are dropped."""
    if not isinstance(value, dict):
        return {}
    glossary = {}
    for phrase, reading in value.items():
        if not isinstance(phrase, str) or not has_han(phrase):
            continue
        if not isinstance(reading, str) or not reading.strip():
            continue
        glossary[phrase.strip()] = ' '.join(reading.replace('·', ' ').split())
    return glossary


def _ruby(char: str, reading: str) -> str:
    return f'<ruby>{escape(char)}<rt>{escape(reading)}</rt></ruby>'


def ruby_text(text, glossary=None) -> str:
    """``汉字`` as ``<ruby>汉<rt>hàn</rt></ruby>``, other text escaped as-is.

    ``glossary`` is checked longest-phrase-first at every position, so 银行
    can be read ``yín háng`` while 行走 gets ``xíng``.
    """
    if not isinstance(text, str) or not text:
        return ''
    glossary = normalize_glossary(glossary)
    phrases = sorted(glossary, key=len, reverse=True)
    pinyin = _lazy_pinyin()
    pieces = []  # (plain text | (char, reading)) in source order
    i = 0
    while i < len(text):
        phrase = next((p for p in phrases if text.startswith(p, i)), '')
        if phrase:
            readings = glossary[phrase].split()
            if len(readings) == len(phrase):
                pieces.extend(zip(phrase, readings))
            else:
                pieces.append((phrase, glossary[phrase]))
            i += len(phrase)
            continue
        if HAN_RE.match(text[i]):
            run = [text[i]]
            i += 1
            while i < len(text) and HAN_RE.match(text[i]) and not any(text.startswith(p, i) for p in phrases):
                run.append(text[i])
                i += 1
            syllables = pinyin(''.join(run)) if pinyin else []
            if len(syllables) == len(run) and all(syllables):
                pieces.extend(zip(run, syllables))
            else:
                for char in run:
                    pieces.append((char, ''))
            continue
        pieces.append(text[i])
        i += 1
    out = []
    for piece in pieces:
        if isinstance(piece, tuple):
            char, reading = piece
            out.append(_ruby(char, reading) if reading else escape(char))
        else:
            out.append(escape(piece))
    return ''.join(out)
