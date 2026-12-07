"""KaTeX/mhchem and mermaid, inlined into self-contained teaching pages.

A generated page is opened twice: from its ``file://`` path for the server's
PDF export, and inside the console's sandboxed preview iframe. Neither can
reach ``/assets/vendor`` — the first has no HTTP origin, the second runs in an
opaque one — so the bundle is inlined into the page itself. Pages without
math embed nothing.

The console's Markdown renderer uses the same vendored files over HTTP; see
``channel/web/static/js/core/markdown.js``.
"""
import base64
import re
from functools import lru_cache
from pathlib import Path

from common.log import logger

VENDOR = Path(__file__).resolve().parents[3] / 'channel/web/static/vendor'
KATEX = VENDOR / 'katex'
MERMAID = VENDOR / 'mermaid'

#: A page is only asked to carry the ~700 KB math bundle when it has math in it.
MATH_RE = re.compile(
    r'(?<!\\)\$\$[^$]+\$\$'
    r'|(?<!\\)\$(?![\s$])[^$\n]+?(?<![\s\\])\$'
    r'|\\\(|\\\[|\\ce\{|\\pu\{'
)
_FONT_SRC = re.compile(
    r'src:url\(fonts/([^)]+)\.woff2\) format\("woff2"\),'
    r'url\(fonts/[^)]+\.woff\) format\("woff"\),'
    r'url\(fonts/[^)]+\.ttf\) format\("truetype"\)'
)


def _read(path):
    return Path(path).read_text(encoding='utf-8')


def _module_js(path):
    """Bundle text safe to place inside a ``<script>`` element."""
    return _read(path).replace('</script', '<\\/script')


@lru_cache(maxsize=1)
def katex_css() -> str:
    """KaTeX's stylesheet with every woff2 font inlined as a data URI.

    An inlined stylesheet resolves ``url(fonts/…)`` against the page's own
    directory, where no fonts exist; base64 keeps the math glyphs available
    from ``file://`` too. woff2 is the only format the console targets, so the
    woff/ttf fallbacks are dropped rather than shipped.
    """
    css = _read(KATEX / 'katex.min.css')

    def inline_font(match):
        name = match.group(1)
        data = base64.b64encode((KATEX / 'fonts' / f'{name}.woff2').read_bytes()).decode('ascii')
        return f'src:url(data:font/woff2;base64,{data}) format("woff2")'

    return _FONT_SRC.sub(inline_font, css)


@lru_cache(maxsize=1)
def katex_js() -> str:
    return _module_js(KATEX / 'katex.min.js')


@lru_cache(maxsize=1)
def mhchem_js() -> str:
    return _module_js(KATEX / 'contrib/mhchem.min.js')


@lru_cache(maxsize=1)
def mermaid_js() -> str:
    return _module_js(MERMAID / 'mermaid.min.js')


#: Renders ``$…$``, ``$$…$$``, ``\(…\)``, ``\[…\]`` and bare ``\ce{…}`` /
#: ``\pu{…}`` in text nodes, then marks the document done for the PDF export.
#: Plain text is escaped here, so the inserted HTML is built by this script and
#: never taken from the page.
MATH_JS = r"""
(function () {
  var doc = document.documentElement;
  if (doc.dataset.mathDone === '1' || !window.katex) return;
  var SKIP = {SCRIPT: 1, STYLE: 1, TEXTAREA: 1, PRE: 1, CODE: 1, OPTION: 1, NOSCRIPT: 1};
  function skippable(node) {
    for (var el = node.parentNode; el && el.nodeType === 1; el = el.parentNode) {
      if (SKIP[el.tagName]) return true;
      if (el.classList && el.classList.contains('no-math')) return true;
    }
    return false;
  }
  function esc(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function render(tex, display) {
    try {
      return window.katex.renderToString(tex, {
        displayMode: display, throwOnError: false, strict: false, trust: false,
      });
    } catch (e) {
      return null;
    }
  }
  function balanced(text, start) {
    // text[start] is '{'; returns the index of its matching '}' or -1.
    var depth = 0;
    for (var i = start; i < text.length; i++) {
      if (text[i] === '\\') { i++; continue; }
      if (text[i] === '{') depth++;
      else if (text[i] === '}') { depth--; if (!depth) return i; }
    }
    return -1;
  }
  function matchAt(src, i) {
    var rest = src.slice(i);
    var m;
    if (rest.indexOf('$$') === 0) {
      var close = src.indexOf('$$', i + 2);
      if (close > i + 2) {
        var html = render(src.slice(i + 2, close), true);
        if (html) return {html: html, end: close + 2};
      }
      return null;
    }
    if (rest.indexOf('\\(') === 0) {
      var closeParen = src.indexOf('\\)', i + 2);
      if (closeParen > i + 2) {
        var h1 = render(src.slice(i + 2, closeParen), false);
        if (h1) return {html: h1, end: closeParen + 2};
      }
      return null;
    }
    if (rest.indexOf('\\[') === 0) {
      var closeBracket = src.indexOf('\\]', i + 2);
      if (closeBracket > i + 2) {
        var h2 = render(src.slice(i + 2, closeBracket), true);
        if (h2) return {html: h2, end: closeBracket + 2};
      }
      return null;
    }
    if (rest.indexOf('\\ce{') === 0 || rest.indexOf('\\pu{') === 0) {
      if (i > 0 && src[i - 1] === '\\') return null;
      var brace = balanced(src, i + 3);
      if (brace < 0) return null;
      var tex = src.slice(i, brace + 1);
      var h3 = render(tex, false);
      if (h3) return {html: h3, end: brace + 1};
      return null;
    }
    if (src.charCodeAt(i) === 0x24 && src.charAt(i + 1) !== '$') {
      // A lone $ inside a currency amount ("US$ 5") is text, not math.
      if (!src.charAt(i + 1) || /\s/.test(src.charAt(i + 1))) return null;
      for (var j = i + 1; j < src.length; j++) {
        if (src[j] === '\\') { j++; continue; }
        if (src[j] === '$') {
          if (/\s/.test(src.charAt(j - 1))) return null;
          var h4 = render(src.slice(i + 1, j), false);
          if (h4) return {html: h4, end: j + 1};
          return null;
        }
        if (src[j] === '\n') return null;
      }
      return null;
    }
    return null;
  }
  function walk(node) {
    var textNodes = [];
    var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
    var text;
    while ((text = walker.nextNode())) {
      if (text.nodeValue && !skippable(text)) textNodes.push(text);
    }
    textNodes.forEach(function (item) {
      var src = item.nodeValue;
      var out = '', i = 0, changed = false;
      while (i < src.length) {
        var found = matchAt(src, i);
        if (!found) { out += esc(src[i]); i++; continue; }
        out += found.html;
        i = found.end;
        changed = true;
      }
      if (!changed) return;
      var span = document.createElement('span');
      span.className = 'math-rendered';
      span.innerHTML = out;
      if (item.parentNode) item.parentNode.replaceChild(span, item);
    });
  }
  try {
    walk(document.body || document.documentElement);
  } catch (e) {
    // A malformed formula must not blank the page; the raw text stays.
    if (window.console) console.warn('math render skipped:', e);
  }
  doc.dataset.mathDone = '1';
})();
"""

#: Turns fenced mermaid code blocks into diagrams, marks the document done.
MERMAID_JS = r"""
(function () {
  var doc = document.documentElement;
  if (doc.dataset.mermaidDone === '1' || !window.mermaid) return;
  doc.dataset.mermaidDone = 'pending';
  var blocks = [];
  document.querySelectorAll('pre > code[class*="language-mermaid"]').forEach(function (code) {
    var host = document.createElement('div');
    host.className = 'mermaid';
    host.textContent = code.textContent;
    if (code.parentNode && code.parentNode.parentNode) {
      code.parentNode.parentNode.replaceChild(host, code.parentNode);
    }
    blocks.push(host);
  });
  document.querySelectorAll('.mermaid').forEach(function (el) {
    if (blocks.indexOf(el) === -1) blocks.push(el);
  });
  if (!blocks.length) { doc.dataset.mermaidDone = '1'; return; }
  try {
    window.mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'default', suppressErrorRendering: true,
    });
    Promise.resolve(window.mermaid.run({nodes: blocks})).catch(function () {
      doc.dataset.mermaidDone = 'failed';
    }).then(function () {
      if (doc.dataset.mermaidDone === 'pending') doc.dataset.mermaidDone = '1';
    });
  } catch (e) {
    doc.dataset.mermaidDone = 'failed';
  }
})();
"""


def enabled_math(texts) -> bool:
    return any(isinstance(text, str) and MATH_RE.search(text) for text in texts)


def _strings(value):
    """Every string in a draft, for the math scan."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _strings(item)


def page_assets(draft) -> str:
    """The ``<style>``/``<script>`` block a page needs for its own content.

    Returns ``''`` for a page without math, so ordinary worksheets stay
    byte-for-byte what they were. Diagrams only exist in Markdown and in HTML
    artifacts, where the console and the PDF export inject the mermaid bundle
    themselves (see ``channel/web/api/export.py``).
    """
    if not enabled_math(_strings(draft)):
        return ''
    parts = []
    try:
        parts.append(f'<style>{katex_css()}</style>')
        parts.append(f'<script>{katex_js()}</script>')
        parts.append(f'<script>{mhchem_js()}</script>')
        parts.append(f'<script>{MATH_JS}</script>')
    except OSError as e:
        # A source checkout without the vendored files must still render the
        # worksheet; it simply shows the formulas as written.
        logger.warning(f'[TeachingRender] vendored assets unavailable: {e}')
        return ''
    return ''.join(parts)
