"""Search index and metadata for the knowledge base.

The Markdown files stay the source of truth: these cover the sidecar SQLite
cache (Chinese substring search, rebuild), the per-page ``.meta.json`` tags the
resources tab seeds from, and the two endpoints that expose them.
"""

import json
import sqlite3
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


from agent.knowledge.service import KnowledgeService


class FakeStorage:
    def __init__(self):
        self.deleted = []

    def delete_by_path(self, path):
        self.deleted.append(path)


class FakeMemoryManager:
    def __init__(self):
        self.storage = FakeStorage()

    def mark_dirty(self):
        pass

    async def sync(self):
        pass


def service(tmp_path):
    (tmp_path / "knowledge").mkdir()
    return KnowledgeService(str(tmp_path), FakeMemoryManager())


def test_chinese_search_matches_title_and_body(tmp_path):
    svc = service(tmp_path)
    svc.create_document(
        "数学/一次函数.md",
        "# 一次函数\n\n人教版八年级上册。正比例函数与一次函数的图像。\n",
    )
    svc.create_document("语文/春.md", "# 春\n\n朱自清散文，背诵全文。\n")

    by_title = svc.search_documents("一次函数")
    assert by_title["total"] == 1
    hit = by_title["items"][0]
    assert hit["path"] == "数学/一次函数.md"
    assert hit["title"] == "一次函数"
    assert hit["score"] > 0
    assert "人教版" in hit["excerpt"]

    by_body = svc.search_documents("朱自清")
    assert [item["path"] for item in by_body["items"]] == ["语文/春.md"]

    assert svc.search_documents("不存在的词")["items"] == []


def test_search_is_limited_and_scoped_by_metadata(tmp_path):
    svc = service(tmp_path)
    svc.create_document("a/甲.md", "# 甲\n\n同一主题\n", meta={"subject": "数学"})
    svc.create_document("b/乙.md", "# 乙\n\n同一主题\n", meta={"subject": "语文"})

    assert len(svc.search_documents("同一主题")["items"]) == 2
    scoped = svc.search_documents("同一主题", subject="数学")
    assert [item["path"] for item in scoped["items"]] == ["a/甲.md"]
    assert len(svc.search_documents("同一主题", limit=1)["items"]) == 1


def test_index_rebuilds_from_files_after_database_is_deleted(tmp_path):
    svc = service(tmp_path)
    svc.create_document("notes/教案.md", "# 教案\n\n反比例函数\n")
    db_path = Path(svc._index_db_path())
    assert db_path.exists()

    db_path.unlink()
    result = svc.search_documents("反比例")
    assert [item["path"] for item in result["items"]] == ["notes/教案.md"]


def test_rebuild_keeps_metadata_written_beside_the_page(tmp_path):
    svc = service(tmp_path)
    svc.create_document(
        "教材/分数.md",
        "# 分数\n\n分数的意义与性质\n",
        meta={"subject": "数学", "grade": "五年级", "edition": "人教版", "unit": "分数"},
    )
    meta_file = tmp_path / "knowledge" / "教材" / ".分数.meta.json"
    assert meta_file.exists()
    assert json.loads(meta_file.read_text(encoding="utf-8"))["unit"] == "分数"

    svc.rebuild_search_index()

    hit = svc.search_documents("分数")["items"][0]
    assert hit["subject"] == "数学"
    assert hit["edition"] == "人教版"
    assert svc.get_metadata("教材/分数.md")["grade"] == "五年级"


def test_metadata_is_read_write_and_moves_with_the_document(tmp_path):
    svc = service(tmp_path)
    svc.create_document("数学/函数.md", "# 函数\n\n一次函数\n")

    written = svc.update_metadata("数学/函数.md", {
        "subject": "数学", "grade": "八年级", "edition": "人教版", "unit": "一次函数",
        "ignored": "drop me",
    })
    assert set(written) == {"subject", "grade", "edition", "unit"}
    assert svc.read_file("数学/函数.md")["meta"]["unit"] == "一次函数"

    svc.create_category("代数")
    svc.move_documents(["数学/函数.md"], "代数")
    assert svc.get_metadata("代数/函数.md")["unit"] == "一次函数"
    assert not (tmp_path / "knowledge" / "数学" / ".函数.meta.json").exists()

    svc.delete_documents(["代数/函数.md"])
    assert not (tmp_path / "knowledge" / "代数" / ".函数.meta.json").exists()
    assert svc.search_documents("一次函数")["items"] == []


def test_import_documents_applies_metadata(tmp_path):
    svc = service(tmp_path)
    result = svc.import_documents("教材", [{
        "filename": "比例.md",
        "content": "# 比例\n\n比例的基本性质\n",
    }], meta={"subject": "数学", "grade": "六年级"})
    assert result["imported"] == 1

    hit = svc.search_documents("比例")["items"][0]
    assert hit["path"] == "教材/比例.md"
    assert hit["subject"] == "数学"
    assert hit["grade"] == "六年级"


def test_index_skips_system_files_and_dot_directories(tmp_path):
    svc = service(tmp_path)
    (tmp_path / "knowledge" / "index.md").write_text("# 知识库目录\n\n目录索引\n", encoding="utf-8")
    (tmp_path / "knowledge" / "log.md").write_text("# 日志\n\n日志索引\n", encoding="utf-8")
    hidden = tmp_path / "knowledge" / ".private"
    hidden.mkdir()
    (hidden / "secret.md").write_text("# 秘密\n\n隐藏目录\n", encoding="utf-8")

    svc.rebuild_search_index()
    assert svc.search_documents("目录索引")["items"] == []
    assert svc.search_documents("隐藏目录")["items"] == []


def test_schema_mismatch_rebuilds_instead_of_reusing_rows(tmp_path):
    svc = service(tmp_path)
    svc.create_document("a/一.md", "# 一\n\n第一版内容\n")
    conn = sqlite3.connect(svc._index_db_path())
    with conn:
        conn.execute("UPDATE info SET value='0' WHERE key='version'")
    conn.close()

    assert [i["path"] for i in svc.search_documents("第一版")["items"]] == ["a/一.md"]


def test_search_handler_returns_items(tmp_path):
    from channel.web.api.knowledge import KnowledgeSearchHandler

    payload = {"items": [{"path": "a.md", "title": "A", "excerpt": "...", "score": 3}],
               "total": 1}
    with patch("channel.web.api.knowledge._require_auth"), \
         patch("channel.web.api.knowledge.web.header"), \
         patch("channel.web.api.knowledge.web.input",
               return_value=SimpleNamespace(agent_id="", q="函数", subject="",
                                            grade="", limit="20")), \
         patch("channel.web.api.knowledge._get_workspace_root", return_value=str(tmp_path)), \
         patch("agent.knowledge.service.KnowledgeService.search_documents",
               return_value=payload) as search:
        response = json.loads(KnowledgeSearchHandler().GET())

    assert response["status"] == "success"
    assert response["items"][0]["path"] == "a.md"
    search.assert_called_once_with("函数", limit=20, subject="", grade="")


def test_meta_handler_reads_and_writes(tmp_path):
    from channel.web.api.knowledge import KnowledgeMetaHandler

    with patch("channel.web.api.knowledge._require_auth"), \
         patch("channel.web.api.knowledge.web.header"), \
         patch("channel.web.api.knowledge.web.input",
               return_value=SimpleNamespace(path="a.md", agent_id="")), \
         patch("channel.web.api.knowledge._get_workspace_root", return_value=str(tmp_path)), \
         patch("agent.knowledge.service.KnowledgeService.get_metadata",
               return_value={"subject": "数学"}):
        read = json.loads(KnowledgeMetaHandler().GET())

    assert read == {"status": "success", "path": "a.md", "meta": {"subject": "数学"}}

    body = {"path": "a.md", "meta": {"subject": "数学", "grade": "八年级"}}
    with patch("channel.web.api.knowledge._require_auth"), \
         patch("channel.web.api.knowledge.web.header"), \
         patch("channel.web.api.knowledge.web.data", return_value=json.dumps(body).encode()), \
         patch("channel.web.api.knowledge._get_workspace_root", return_value=str(tmp_path)), \
         patch("agent.knowledge.service.KnowledgeService.update_metadata",
               return_value={"subject": "数学", "grade": "八年级"}) as update:
        written = json.loads(KnowledgeMetaHandler().POST())

    assert written["meta"]["grade"] == "八年级"
    update.assert_called_once_with("a.md", {"subject": "数学", "grade": "八年级"})
