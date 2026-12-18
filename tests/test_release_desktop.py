"""Release-manifest invariants for scripts/release_desktop.py.

The publisher must never upload a feed that names a missing file, a stale
sha512, or an artifact from an unpacked app tree. These tests exercise those
guards with small synthetic artifacts -- no COS credentials, no real build.
"""

import base64
import hashlib
import importlib.util
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPT = REPO_ROOT / "scripts" / "release_desktop.py"

spec = importlib.util.spec_from_file_location("release_desktop", SCRIPT)
release_desktop = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = release_desktop
spec.loader.exec_module(release_desktop)


def _sha512(path: Path) -> str:
    digest = hashlib.sha512(path.read_bytes()).digest()
    return base64.b64encode(digest).decode("ascii")


def _manifest(version: str, *files: Path, path: Path | None = None) -> dict:
    entries = [
        {"url": f.name, "sha512": _sha512(f), "size": f.stat().st_size} for f in files
    ]
    data = {"version": version, "files": entries}
    chosen = path or files[0]
    data["path"] = chosen.name
    data["sha512"] = _sha512(chosen)
    return data


def _write(path: Path, payload: bytes = b"x") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(payload)
    return path


def test_prepare_validates_single_arm64_mac_feed(tmp_path):
    root = tmp_path / "artifacts"
    arm_zip = _write(root / "mac-arm64" / "CowAgent-2.5.11-arm64.zip", b"arm")
    arm_dmg = _write(root / "mac-arm64" / "CowAgent-2.5.11-arm64.dmg", b"armdmg")
    (root / "mac-arm64" / "latest-mac.yml").write_text(
        yaml.safe_dump(_manifest("2.5.11", arm_zip, arm_dmg)), encoding="utf-8"
    )
    # A leftover installer from a previous version must not be published.
    stale = _write(root / "mac-arm64" / "CowAgent-2.5.9-arm64.zip", b"old")

    release = release_desktop.prepare_release(
        [root], "2.5.11", {"mac"}, tmp_path / "stage"
    )

    assert stale.name not in release.files
    assert set(release.files) - {"latest-mac.yml"} == {arm_zip.name, arm_dmg.name}
    assert release.version == "2.5.11"
    merged = yaml.safe_load((tmp_path / "stage" / "latest-mac.yml").read_text())
    urls = {entry["url"] for entry in merged["files"]}
    assert urls == {arm_zip.name, arm_dmg.name}
    assert release.upload_order[-1] == "latest-mac.yml"
    assert "latest-mac.yml" not in release.upload_order[:-1]


def test_single_arm64_manifest_is_a_valid_mac_feed(tmp_path):
    artifact = _write(tmp_path / "CowAgent-2.5.11-arm64.zip", b"zip")
    manifest = _manifest("2.5.11", artifact)

    merged = release_desktop.merge_mac_manifests([manifest])

    assert merged["version"] == "2.5.11"
    assert merged["files"] == manifest["files"]
    release_desktop.validate_manifest(
        merged, tmp_path / "latest-mac.yml", {artifact.name: artifact}, "2.5.11"
    )


def test_release_workflow_builds_only_mac_arm64():
    workflow = (REPO_ROOT / ".github" / "workflows" / "release.yml").read_text()
    assert "macOS arm64" in workflow
    assert "macOS x64" not in workflow
    assert "macos-15-intel" not in workflow


def test_prepare_rejects_sha512_mismatch(tmp_path):
    root = tmp_path / "release"
    artifact = _write(root / "CowAgent-Setup-2.5.11-x64.exe", b"payload")
    data = _manifest("2.5.11", artifact)
    data["files"][0]["sha512"] = "not-the-real-hash"
    (root / "latest.yml").write_text(yaml.safe_dump(data), encoding="utf-8")

    with pytest.raises(release_desktop.ReleaseError, match="sha512 mismatch"):
        release_desktop.prepare_release([root], "2.5.11", {"win"}, tmp_path / "stage")


def test_prepare_rejects_version_drift(tmp_path):
    root = tmp_path / "release"
    artifact = _write(root / "CowAgent-Setup-2.5.11-x64.exe", b"payload")
    (root / "latest.yml").write_text(
        yaml.safe_dump(_manifest("2.5.10", artifact)), encoding="utf-8"
    )

    with pytest.raises(release_desktop.ReleaseError, match="describes version 2.5.10"):
        release_desktop.prepare_release([root], "2.5.11", {"win"}, tmp_path / "stage")


def test_prepare_rejects_missing_expected_platform(tmp_path):
    root = tmp_path / "release"
    artifact = _write(root / "CowAgent-2.5.11-arm64.zip", b"zip")
    (root / "latest-mac.yml").write_text(
        yaml.safe_dump(_manifest("2.5.11", artifact)), encoding="utf-8"
    )

    with pytest.raises(release_desktop.ReleaseError, match="Windows feed"):
        release_desktop.prepare_release([root], "2.5.11", {"win", "mac"}, tmp_path / "stage")


def test_collect_skips_unpacked_app_trees(tmp_path):
    root = tmp_path / "release"
    _write(root / "win-unpacked" / "CowAgent.exe")
    _write(root / "mac-arm64" / "CowAgent.app" / "Contents" / "Resources" / "x.zip")
    wanted = _write(root / "CowAgent-Setup-2.5.11-x64.exe")

    files, mac_manifests = release_desktop.collect_files([root])

    assert set(files) == {wanted.name}
    assert mac_manifests == []


GITHUB_FEED = "https://github.com/sgj666/MyPersonalAgent/releases/latest/download/"


def test_desktop_publish_config_points_at_github_release():
    import json

    package = json.loads((REPO_ROOT / "desktop" / "package.json").read_text())
    publish = package["build"]["publish"]
    assert publish["provider"] == "github"
    assert (publish["owner"], publish["repo"]) == ("sgj666", "MyPersonalAgent")
    assert publish["releaseType"] == "release"

    # Both builders must publish to the same GitHub feed; no COS origin may
    # survive in the mac config or in the flavor staging path.
    for relative in ("electron-builder.js", "electron-builder.win.js"):
        js = (REPO_ROOT / "desktop" / relative).read_text()
        assert "provider: 'github'" in js, relative
        assert "cos-publish-config" not in js, relative
        assert "myqcloud" not in js, relative

    flavor = json.loads(
        (REPO_ROOT / "desktop" / "flavors" / "teacher-workbench" / "app-config.json").read_text()
    )
    # China-facing builds cannot reach github.com directly; the mirror is tried
    # first and direct GitHub stays as the last-resort fallback (see updater.ts
    # failover list).
    assert flavor["updateFeedUrl"] == ["https://gh-proxy.com/" + GITHUB_FEED, GITHUB_FEED]

    flavor_js = (REPO_ROOT / "desktop" / "scripts" / "apply-flavor.mjs").read_text()
    assert "myqcloud" not in flavor_js
    assert "COW_COS_PUBLIC_BASE_URL" not in flavor_js


def test_release_workflows_publish_both_platforms_to_github():
    release = (REPO_ROOT / ".github" / "workflows" / "release.yml").read_text()
    # The COS job is gone; the only publisher is publish-existing.yml.
    assert "publish-cos" not in release
    assert "publish_cos" not in release
    assert "publish-existing.yml" in release
    assert "cowagent-mac-arm64" not in release  # staging lives in the publisher

    publish = (REPO_ROOT / ".github" / "workflows" / "publish-existing.yml").read_text()
    assert "cowagent-win-x64" in publish
    assert "cowagent-mac-arm64" in publish
    # Mac assets: dmg for manual install, zip for Squirrel.Mac, merged feed.
    assert "*.dmg" in publish
    assert "*.zip" in publish
    assert "merge_mac_manifests" in publish
    assert "latest-mac.yml" in publish
    # Unsinged mac: the release notes must say installs are manual.
    assert "未签名" in publish


def test_builder_and_flavor_scripts_parse():
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    for relative in (
        "desktop/electron-builder.js",
        "desktop/electron-builder.win.js",
        "desktop/scripts/apply-flavor.mjs",
        "desktop/scripts/cos-publish-config.js",
    ):
        result = subprocess.run(
            [node, "--check", str(REPO_ROOT / relative)],
            capture_output=True,
            text=True,
        )
        assert result.returncode == 0, f"{relative}: {result.stderr}"


def test_cos_target_uses_fork_defaults(monkeypatch):
    for name in (
        "COW_COS_BUCKET",
        "COW_COS_REGION",
        "COW_COS_PUBLIC_BASE_URL",
        "COW_COS_KEY_PREFIX",
    ):
        monkeypatch.delenv(name, raising=False)

    target = release_desktop.load_cos_target()

    assert target.bucket == "agent-1544885328"
    assert target.region == "ap-beijing"
    assert target.host == "agent-1544885328.cos.ap-beijing.myqcloud.com"
    assert target.public_url("latest.yml") == (
        "https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/latest.yml"
    )
    assert os.environ.get("COW_COS_BUCKET") is None  # default, not env mutation

    # Only the dormant COS helper still knows the origin; no live build path
    # (electron-builder.js, apply-flavor.mjs) may bake it in.
    js = (REPO_ROOT / "desktop" / "scripts" / "cos-publish-config.js").read_text()
    assert "DORMANT" in js
    assert "https://agent-1544885328.cos.ap-beijing.myqcloud.com" in js


def test_cos_target_env_overrides_defaults(monkeypatch):
    monkeypatch.setenv("COW_COS_BUCKET", "other-1250000000")
    monkeypatch.setenv("COW_COS_REGION", "ap-guangzhou")
    monkeypatch.setenv(
        "COW_COS_PUBLIC_BASE_URL", "https://cdn.example.com/"
    )

    target = release_desktop.load_cos_target()

    assert target.host == "other-1250000000.cos.ap-guangzhou.myqcloud.com"
    assert target.public_url("latest-mac.yml") == (
        "https://cdn.example.com/desktop/latest-mac.yml"
    )


def test_cos_target_builds_encoded_key_and_public_url():
    target = release_desktop.CosTarget(
        bucket="bucket-1250000000",
        region="ap-guangzhou",
        public_base="https://cdn.example.com/",
        prefix="desktop",
    )
    assert target.host == "bucket-1250000000.cos.ap-guangzhou.myqcloud.com"
    assert target.object_path("CowAgent 1.zip") == "/desktop/CowAgent%201.zip"
    assert target.public_url("latest.yml") == "https://cdn.example.com/desktop/latest.yml"


def test_cos_authorization_matches_the_service_signature_vector():
    """Pin the whole header against a known-good COS signature.

    The signing key is HMAC(SecretKey, KeyTime) as a *hex string*; using the raw
    digest instead still produces a plausible-looking header, so only an exact
    comparison catches that regression (it cost a whole failed release).
    """
    auth = release_desktop.cos_authorization(
        "AKIDtest",
        "testsecret",
        "PUT",
        "/desktop/x.exe",
        {
            "host": "example-1250000000.cos.ap-beijing.myqcloud.com",
            "content-type": "application/octet-stream",
            "x-cos-acl": "public-read",
        },
        now=1700000000,
    )
    assert auth == (
        "q-sign-algorithm=sha1&q-ak=AKIDtest"
        "&q-sign-time=1700000000;1700003600&q-key-time=1700000000;1700003600"
        "&q-header-list=content-type;host;x-cos-acl&q-url-param-list="
        "&q-signature=2d6694bba70470bd59a45077e8f3814f4cdbd8c5"
    )


def test_cos_authorization_covers_sorted_headers():
    auth = release_desktop.cos_authorization(
        "AKIDtest",
        "SECRETtest",
        "PUT",
        "/desktop/latest.yml",
        {"content-type": "application/octet-stream", "host": "bucket.cos.ap-guangzhou.myqcloud.com"},
        now=1700000000,
    )
    assert auth.startswith("q-sign-algorithm=sha1&q-ak=AKIDtest")
    assert "q-sign-time=1700000000;1700003600" in auth
    assert "q-header-list=content-type;host" in auth
    assert "q-url-param-list=&" in auth


def test_cos_authorization_normalizes_header_case_and_order():
    lower = release_desktop.cos_authorization(
        "AKIDtest",
        "SECRETtest",
        "PUT",
        "/desktop/latest.yml",
        {
            "host": "bucket.cos.ap-guangzhou.myqcloud.com",
            "x-cos-acl": "public-read",
            "Content-Type": "application/octet-stream",
        },
        now=1700000000,
    )
    upper = release_desktop.cos_authorization(
        "AKIDtest",
        "SECRETtest",
        "PUT",
        "/desktop/latest.yml",
        {
            "Host": "bucket.cos.ap-guangzhou.myqcloud.com",
            "X-Cos-ACL": "public-read",
            "content-type": "application/octet-stream",
        },
        now=1700000000,
    )
    assert "q-header-list=content-type;host;x-cos-acl" in lower
    assert lower == upper


class _FakeResponse:
    status = 200

    def read(self, _size: int = -1) -> bytes:
        return b""


class _FakeConnection:
    instances: list["_FakeConnection"] = []

    def __init__(self, host: str, timeout: int | None = None):
        self.host = host
        self.timeout = timeout
        self.method = ""
        self.path = ""
        self.headers: list[tuple[str, str]] = []
        self.body = b""
        self.closed = False
        _FakeConnection.instances.append(self)

    def putrequest(self, method: str, path: str, **kwargs) -> None:
        self.method = method
        self.path = path

    def putheader(self, name: str, value: str) -> None:
        self.headers.append((name, value))

    def endheaders(self) -> None:
        pass

    def send(self, chunk: bytes) -> None:
        self.body += chunk

    def getresponse(self) -> _FakeResponse:
        return _FakeResponse()

    def close(self) -> None:
        self.closed = True


def test_upload_file_sets_and_signs_public_read_acl(tmp_path, monkeypatch):
    artifact = _write(tmp_path / "CowAgent-Setup-2.5.11-x64.exe", b"payload")
    monkeypatch.setattr(release_desktop.http.client, "HTTPSConnection", _FakeConnection)
    _FakeConnection.instances.clear()
    target = release_desktop.CosTarget(
        bucket="agent-1544885328",
        region="ap-beijing",
        public_base="https://agent-1544885328.cos.ap-beijing.myqcloud.com",
    )

    release_desktop.upload_file(
        target, artifact, artifact.name, "AKIDtest", "SECRETtest"
    )

    (conn,) = _FakeConnection.instances
    headers = {name.lower(): value for name, value in conn.headers}
    assert conn.method == "PUT"
    assert conn.path == "/desktop/CowAgent-Setup-2.5.11-x64.exe"
    assert headers["x-cos-acl"] == "public-read"
    assert headers["content-type"] == "application/octet-stream"
    assert int(headers["content-length"]) == artifact.stat().st_size
    # The ACL must be signed, not merely sent: COS rejects unsigned x-cos-*.
    authorization = headers["authorization"]
    assert "q-header-list=content-type;host;x-cos-acl" in authorization
    assert conn.body == b"payload"
    assert conn.closed is True


def _stub_build(monkeypatch, tmp_path, platform: str) -> list[tuple[list[str], dict[str, str] | None]]:
    """Run build() with every subprocess stubbed, returning (cmd, env) pairs.

    Nothing is built: releases must be reproducible without a desktop toolchain.
    """
    calls: list[tuple[list[str], dict[str, str] | None]] = []
    monkeypatch.setattr(
        release_desktop, "run", lambda cmd, cwd, env=None: calls.append((cmd, env))
    )
    monkeypatch.setattr(
        release_desktop, "_read_env", lambda *names: "https://cdn.example.com"
    )
    monkeypatch.setattr(release_desktop, "BACKEND_DIR", tmp_path / "cowagent-backend")
    (tmp_path / "cowagent-backend").mkdir()
    release_desktop.build(platform, ["arm64"], None, stamp=False)
    return calls


def _builder_call(calls):
    (match,) = [cmd for cmd, _ in calls if "electron-builder/cli.js" in " ".join(cmd)]
    env = next(env for cmd, env in calls if cmd is match)
    return match, env


def test_mac_build_forces_unsigned(tmp_path, monkeypatch):
    # A local dev machine often has an Apple Development cert and CSC_* set;
    # neither may reach electron-builder, or the dmg is signed (2.5.11 was).
    monkeypatch.setenv("CSC_LINK", "/tmp/developer-id.p12")
    monkeypatch.setenv("CSC_KEY_PASSWORD", "secret")
    monkeypatch.setenv("CSC_NAME", "Apple Development: Someone")
    calls = _stub_build(monkeypatch, tmp_path, "mac")

    cmd, env = _builder_call(calls)
    assert "--mac" in cmd
    assert env is not None
    assert env["CSC_IDENTITY_AUTO_DISCOVERY"] == "false"
    assert "CSC_LINK" not in env
    assert "CSC_KEY_PASSWORD" not in env
    assert "CSC_NAME" not in env


def test_win_build_keeps_the_inherited_signature_environment(tmp_path, monkeypatch):
    calls = _stub_build(monkeypatch, tmp_path, "win")

    cmd, env = _builder_call(calls)
    assert "--win" in cmd
    # None means subprocess inherits os.environ; Windows signs via SIGNTOOL_*.
    assert env is None
    assert release_desktop.builder_env("win") is None
