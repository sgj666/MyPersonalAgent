"""Export an HTML artifact to PDF, on the server.

The desktop client does this with Electron's printToPDF, which a browser cannot
call. The generated pages already carry a dedicated ``@media print`` sheet and
bake their mode into ``<body class>`` (``kind-translation``/``kind-dictation``,
``mode-zh``/``mode-en``), so rendering through Chromium's **print** media
reproduces exactly the worksheet the desktop prints — no second layout to keep
in sync.

The image already ships Playwright with the headless shell (see
``docker/Dockerfile.latest``: ``INSTALL_BROWSER=true``), so this costs no new
dependency.
"""

import json
import os
import threading

import web

from agent.teaching.render import assets
from channel.web.api.files import _is_path_allowed
from channel.web.core._common import _require_auth
from common.log import logger

#: Only pages carry a print sheet; a .md/.json would print as raw text.
RENDERABLE_SUFFIXES = (".html", ".htm")

#: One page at a time per process. Each render launches Chromium (~1.5s cold,
#: ~2MB RSS per page); the console is used by one teacher at a time, and a
#: serialised queue keeps a double-click from starting two browsers.
_render_lock = threading.Lock()

#: The print sheet hides answers until this class is on <body> (see
#: agent/teaching/render/dictation_html.py); the console toggles it with JS.
_ANSWERS_CLASS = "answers-on"


def _pdf_name(file_path: str) -> str:
    return os.path.splitext(os.path.basename(file_path))[0] + ".pdf"


def _prepare(page) -> None:
    """Give the page its formula and diagram renderers, then wait for them.

    A page the renderer generated already carries its bundles and has set the
    ``mathDone`` marker. A hand-written or older page has neither, so the same
    vendored files are injected here: the PDF then matches what a browser
    shows, instead of printing ``$x^2$`` as text.
    """
    if page.evaluate("() => document.documentElement.dataset.mathDone !== '1'"):
        page.add_style_tag(content=assets.katex_css())
        page.add_script_tag(content=assets.katex_js())
        page.add_script_tag(content=assets.mhchem_js())
        page.evaluate(assets.MATH_JS)
    wants_mermaid = page.evaluate(
        "() => document.documentElement.dataset.mermaidDone !== '1' && "
        "document.querySelector('.mermaid, pre > code[class*=\"language-mermaid\"]') !== null"
    )
    if wants_mermaid:
        if not page.evaluate("() => Boolean(window.mermaid)"):
            page.add_script_tag(content=assets.mermaid_js())
        page.evaluate(assets.MERMAID_JS)
        page.wait_for_function(
            "() => ['1', 'failed'].includes(document.documentElement.dataset.mermaidDone)",
            timeout=10_000,
        )
    # The KaTeX faces are loaded by CSS; printing before they arrive shifts
    # every formula.
    page.evaluate("async () => { if (document.fonts && document.fonts.ready) await document.fonts.ready; }")


def _render(file_path: str, with_answers: bool) -> bytes:
    from playwright.sync_api import sync_playwright

    url = "file://" + file_path
    with sync_playwright() as p:
        # --no-sandbox: the container runs as uid 999 with no user namespaces.
        browser = p.chromium.launch(args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            page = browser.new_page()
            page.goto(url, wait_until="load", timeout=30_000)
            if with_answers:
                page.evaluate(
                    "cls => document.body.classList.add(cls)", _ANSWERS_CLASS
                )
            _prepare(page)
            # pdf() renders with print media, which is the sheet the page defines
            # for paper; print_background keeps the tinted word cards.
            return page.pdf(
                format="A4",
                print_background=True,
                margin={"top": "12mm", "bottom": "12mm", "left": "10mm", "right": "10mm"},
            )
        finally:
            browser.close()


class ExportPdfHandler:
    """GET /api/export/pdf?path=<abs path>[&answers=1] -> the page as a PDF."""

    def GET(self):
        _require_auth()
        try:
            params = web.input(path="", answers="0")
            file_path = str(params.path or "")
            if not file_path or not os.path.isabs(file_path):
                raise web.badrequest()
            file_path = os.path.realpath(file_path)
            if not _is_path_allowed(file_path) or not os.path.isfile(file_path):
                raise web.notfound()
            if not file_path.lower().endswith(RENDERABLE_SUFFIXES):
                web.header("Content-Type", "application/json; charset=utf-8")
                return json.dumps(
                    {"status": "error", "message": "only .html pages can be exported"}
                )

            with_answers = str(params.answers).lower() in ("1", "true", "yes")
            with _render_lock:
                pdf = _render(file_path, with_answers)

            from urllib.parse import quote

            web.header("Content-Type", "application/pdf")
            web.header(
                "Content-Disposition",
                f"attachment; filename*=UTF-8''{quote(_pdf_name(file_path))}",
            )
            web.header("Cache-Control", "no-store")
            return pdf
        except web.HTTPError:
            raise
        except Exception as e:
            logger.error(f"[WebChannel] PDF export failed: {e}")
            web.header("Content-Type", "application/json; charset=utf-8")
            return json.dumps({"status": "error", "message": str(e)})
