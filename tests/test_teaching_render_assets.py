"""Rendering floor: formulas, diagrams, pinyin and the editable deck.

Everything here runs offline; the pages carry their own KaTeX/mermaid bundles
instead of asking a CDN. The browser-side proof (a headless print) lives
outside pytest; these tests pin the contract the pages are built on.
"""
import zipfile

import pytest
from pptx import Presentation

from agent.teaching.render import assets, pinyin
from agent.teaching.render.dictation_html import render_dictation_html
from agent.teaching.render.deck_html import render_deck_html
from agent.teaching.render.render import render_draft


def deck_spec(formula=False, slides=1):
    body = ['$x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}$', '水 $\\ce{H2O}$'] if formula else ['读图，说周末计划']
    pages = [{'id': 'cover', 'layout': 'cover', 'title': '周末计划'}]
    for number in range(slides):
        pages.append({'id': f'b{number}', 'layout': 'bullets',
                      'title': f'第{number + 2}页', 'bullets': body})
    return {'version': 1, 'theme': 'lecture', 'meta': {'title': '公式课'}, 'slides': pages}


def dictation_draft(ruby):
    return {'meta': {'title': '第五课 词语', 'book': '语文', 'unit': '第三单元', 'ruby': ruby},
            'words': [
                {'word': 'bank', 'senses': [{'pos': 'n.', 'meaning': '银行；河岸'}],
                 'pinyin': {'银行': 'yín háng'}},
                {'word': 'weekend', 'senses': [{'pos': 'n.', 'meaning': '周末计划'}]},
            ]}


def test_a_formula_page_carries_katex_offline():
    html = render_deck_html(deck_spec(formula=True))['html']
    # Fonts travel inside the page: a file:// PDF cannot fetch /assets/vendor.
    assert 'data:font/woff2;base64,' in html
    assert 'katex.renderToString' in html
    assert '\\ce{H2O}' in html
    assert 'dataset.mathDone' in html
    assert '<script src="http' not in html
    assert '<link' not in html


def test_a_page_without_math_stays_plain():
    html = render_deck_html(deck_spec(formula=False))['html']
    assert 'katex' not in html
    assert assets.page_assets({'meta': {'title': '读课文'}}) == ''


def test_mermaid_is_vendored_for_markdown_and_pdf_not_for_slides():
    # Slides are structured shapes, never fenced Markdown: the 3.5 MB bundle
    # must not ride along on them.
    structured = {'meta': {'title': '流程'}, 'slides': [{'bullets': ['```mermaid\ngraph TD; A-->B;\n```']}]}
    assert assets.page_assets(structured) == ''
    assert 'globalThis["mermaid"]' in assets.mermaid_js()
    assert 'language-mermaid' in assets.MERMAID_JS and 'dataset.mermaidDone' in assets.MERMAID_JS
    assert '<script src="http' not in assets.mermaid_js()


class FakePage:
    """The Playwright calls `_prepare` makes, without a browser."""

    def __init__(self, math_done=False):
        self.math_done = math_done
        self.styles, self.scripts, self.javascript = [], [], []
        self.waited = False

    def evaluate(self, script, *args):
        if 'dataset.mathDone !==' in script:
            return not self.math_done
        if 'dataset.mermaidDone !==' in script:
            return True
        if 'Boolean(window.mermaid)' in script:
            return False
        if 'document.fonts' in script:
            self.waited = True
            return None
        self.javascript.append(script)
        return None

    def add_style_tag(self, content):
        self.styles.append(content)

    def add_script_tag(self, content):
        self.scripts.append(content)

    def wait_for_function(self, script, timeout=0):
        self.waited = True


def test_pdf_export_injects_math_when_the_page_lacks_it():
    from channel.web.api.export import _prepare

    page = FakePage(math_done=False)
    _prepare(page)
    assert page.styles and 'data:font/woff2;base64,' in page.styles[0]
    assert 'renderToString' in page.scripts[0] and 'KaTeX' in page.styles[0]
    assert any('mermaid_nm' in script or 'globalThis["mermaid"]' in script for script in page.scripts)
    assert any('dataset.mermaidDone' in script for script in page.javascript)
    assert any('dataset.mathDone' in script for script in page.javascript)


def test_pdf_export_leaves_a_prepared_page_alone():
    from channel.web.api.export import _prepare

    page = FakePage(math_done=True)
    _prepare(page)
    assert page.styles == []
    assert 'data:font/woff2' not in ''.join(page.scripts)
    assert page.waited


def test_ruby_marks_readings_and_the_page_keeps_its_layout_when_hidden():
    on = render_dictation_html(dictation_draft(True))['html']
    off = render_dictation_html(dictation_draft(False))['html']
    assert '<ruby>银<rt>yín</rt></ruby><ruby>行<rt>háng</rt></ruby>' in on
    assert 'ruby-on' in on and 'id="ruby-toggle"' in on
    # Hidden readings must keep their box: visibility, never display:none.
    assert 'body.ruby-off rt{visibility:hidden}' in on
    assert '<ruby>银<rt>' not in off and '<ruby>周<rt>' not in off
    assert 'class="ruby-on' not in off and 'id="ruby-toggle"' not in off
    assert 'class="kind-dictation mode-zh">' in off
    # Both print sheets hold the same rows; turning pinyin off cannot reflow them.
    assert on.count('<li>') == off.count('<li>') == 2
    assert on.count('class="ans"') == off.count('class="ans"')


@pytest.mark.skipif(not pinyin.available(), reason='pypinyin is not installed')
def test_the_vocabulary_list_wins_over_the_dictionary():
    glossary = {'银行': 'yín háng', '行': 'xíng'}
    assert '<ruby>行<rt>háng</rt></ruby>' in pinyin.ruby_text('银行', glossary)
    assert '<ruby>行<rt>xíng</rt></ruby>' in pinyin.ruby_text('行走', glossary)
    assert '<ruby>周<rt>zhōu</rt></ruby>' in pinyin.ruby_text('周末')


def test_the_render_endpoint_writes_an_editable_deck(tmp_path):
    draft = deck_spec(slides=7)
    result = render_draft('deck', draft, workspace=str(tmp_path))
    pptx = next(f for f in result['files'] if f['format'] == 'pptx')
    assert pptx['pages'] >= 8
    with zipfile.ZipFile(pptx['path']) as archive:
        names = archive.namelist()
        slides = sorted(n for n in names if n.startswith('ppt/slides/slide') and n.endswith('.xml'))
        assert len(slides) >= 8
        xml = archive.read('ppt/slides/slide2.xml').decode()
        # Text lives in real DrawingML runs, not a screenshot of the slide.
        assert '<a:t>' in xml and '读图' in xml
        assert '<p:pic>' not in xml
    prs = Presentation(pptx['path'])
    assert len(prs.slides) >= 8
    texts = [shape.text for slide in prs.slides for shape in slide.shapes if shape.has_text_frame]
    assert any('读图' in text for text in texts)
