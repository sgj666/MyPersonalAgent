#!/usr/bin/env python3
"""Build and validate the desktop installers; optionally publish them to COS.

DORMANT: the desktop release now publishes to this repo's GitHub Releases
(publish-existing.yml, provider github for both platforms). The COS upload half
below is kept for a possible future migration only — the Tencent Cloud account
is in arrears and every COS request returns 451, so nothing in CI calls it.
The build/validate half (prepare_release, validate_manifest,
merge_mac_manifests) is still used by the release workflows.

The COS feed, when it was live, was a set of static objects in a public-read
bucket:

    <COW_COS_PUBLIC_BASE_URL>/desktop/latest.yml        Windows feed
    <COW_COS_PUBLIC_BASE_URL>/desktop/latest-mac.yml    macOS feed
    <COW_COS_PUBLIC_BASE_URL>/desktop/<installer files>
    <COW_COS_PUBLIC_BASE_URL>/desktop/<installer files>.blockmap

electron-builder writes the latest*.yml manifests (generic provider; it never
uploads them). This script is the missing "generic publisher": it validates
every sha512/size against the real files (merging macOS manifests if more than
one is present), uploads artifacts first and manifests last, then reads
everything back anonymously to prove the feed is downloadable.

The fork's bucket (agent-1544885328, ap-beijing) and its public origin are
built-in defaults; COW_COS_BUCKET / COW_COS_REGION / COW_COS_PUBLIC_BASE_URL
override them. Only the Tencent Cloud AK/SK are required.

Usage (release from an existing electron-builder output):

    TENCENTCLOUD_SECRET_ID=... TENCENTCLOUD_SECRET_KEY=... \
    python3 scripts/release_desktop.py --version 2.5.11 --expect win,mac

Build locally first, then publish what was built:

    python3 scripts/release_desktop.py --version 2.5.11 \
        --stamp-version --build mac --expect mac

Validate only, no upload (works without credentials):

    python3 scripts/release_desktop.py --version 2.5.11 --no-upload

CI builds every platform on its own runner and downloads the artifacts into a
single directory tree; repeat --dir to add roots, e.g.
``--dir artifacts/win --dir artifacts/mac``. Basenames must be unique.

No third-party uploader is required: COS request signing is implemented here
with the standard library (signature v5). PyYAML is used to read/write the
manifests and is already a desktop build requirement.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import http.client
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover - environment check
    yaml = None

REPO_ROOT = Path(__file__).resolve().parents[1]
DESKTOP_DIR = REPO_ROOT / "desktop"
DEFAULT_OUTPUT = DESKTOP_DIR / "release"
BACKEND_DIR = DESKTOP_DIR / "build" / "dist" / "cowagent-backend"

# Deployment defaults for this fork. Every value can still be overridden by the
# environment (see load_cos_target); the defaults are here so a release only
# needs the Tencent Cloud AK/SK.
DEFAULT_COS_BUCKET = "agent-1544885328"
DEFAULT_COS_REGION = "ap-beijing"
DEFAULT_COS_PUBLIC_BASE_URL = "https://agent-1544885328.cos.ap-beijing.myqcloud.com"

FEED_DIR_NAME = "desktop"
CANONICAL_FEEDS = ("latest.yml", "latest-mac.yml", "latest-linux.yml")
ARTIFACT_SUFFIXES = (".exe", ".dmg", ".zip")
BLOCKMAP_SUFFIX = ".blockmap"
IGNORED_NAMES = {"builder-debug.yml", "builder-effective-config.yaml"}

# macOS installers from this fork are unsigned and un-notarized by design (see
# docs/desktop-release.md). .github/workflows/release.yml pins the same
# variable so electron-builder never hunts for a certificate on the runner; a
# local build otherwise auto-discovers the developer's Apple Development cert
# and signs the app with it (2.5.11 shipped that way).
UNSIGNED_MAC_ENV = {"CSC_IDENTITY_AUTO_DISCOVERY": "false"}
# An explicitly supplied certificate wins over auto-discovery, so drop these
# from the inherited environment as well.
MAC_SIGNING_ENV_VARS = ("CSC_LINK", "CSC_KEY_PASSWORD", "CSC_NAME", "CSC_IDENTITY")


class ReleaseError(RuntimeError):
    """A release invariant failed; the message is meant for the operator."""


@dataclass
class PreparedRelease:
    version: str
    files: dict[str, Path] = field(default_factory=dict)
    manifests: dict[str, Path] = field(default_factory=dict)
    # Files uploaded to COS, artifacts first, manifests last.
    upload_order: list[str] = field(default_factory=list)


# --------------------------------------------------------------------------
# Manifests
# --------------------------------------------------------------------------


def _require_yaml() -> None:
    if yaml is None:
        raise ReleaseError(
            "PyYAML is required to read latest*.yml manifests. "
            "Install it with: python3 -m pip install 'PyYAML>=6.0'"
        )


def load_manifest(path: Path) -> dict:
    _require_yaml()
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001 - report the file, not a traceback
        raise ReleaseError(f"cannot parse {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise ReleaseError(f"{path} is not a YAML mapping")
    if not data.get("version"):
        raise ReleaseError(f"{path} has no version")
    if not isinstance(data.get("files"), list) or not data["files"]:
        raise ReleaseError(f"{path} has no files list")
    return data


def write_manifest(data: dict, path: Path) -> None:
    _require_yaml()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        yaml.safe_dump(data, sort_keys=False, allow_unicode=True),
        encoding="utf-8",
    )


def merge_mac_manifests(items: list[dict]) -> dict:
    """Normalize latest-mac.yml, merging extra per-arch feeds if present.

    The current pipeline builds only macOS arm64, so this is usually a
    one-element pass-through. Legacy runs that produced two per-arch manifests
    still merge into the single feed the client reads.
    """
    if not items:
        raise ReleaseError("no macOS manifests to merge")
    versions = {str(m.get("version")) for m in items}
    if len(versions) != 1:
        raise ReleaseError(
            "macOS manifests disagree on version: " + ", ".join(sorted(versions))
        )
    # Prefer a manifest whose top-level path is the auto-update zip: older
    # electron-updater builds fall back to that field.
    base = next(
        (m for m in items if str(m.get("path", "")).endswith(".zip")), items[0]
    )
    merged = dict(base)
    files: list[dict] = []
    seen: set[str] = set()
    for manifest in items:
        for entry in manifest.get("files") or []:
            url = entry.get("url")
            if not url or url in seen:
                continue
            seen.add(url)
            files.append(entry)
    merged["files"] = files
    return merged


# --------------------------------------------------------------------------
# Local files
# --------------------------------------------------------------------------


def sha512_b64(path: Path) -> str:
    digest = hashlib.sha512()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return base64.b64encode(digest.digest()).decode("ascii")


def _is_release_file(name: str) -> bool:
    if name in IGNORED_NAMES:
        return False
    return (
        name.endswith(ARTIFACT_SUFFIXES)
        or name.endswith(BLOCKMAP_SUFFIX)
        or name in CANONICAL_FEEDS
    )


def _release_candidates(root: Path):
    """Yield files at most two levels below ``root``.

    electron-builder writes installers at the output root; CI's
    download-artifact nests them one directory deeper. Anything deeper is an
    unpacked app tree (``mac-arm64/``, ``win-unpacked/``) and must never be
    uploaded — it contains unrelated .zip/.exe payloads.
    """
    for entry in sorted(root.iterdir()):
        if entry.is_file():
            yield entry
        elif entry.is_dir() and not entry.name.endswith("-unpacked"):
            for child in sorted(entry.iterdir()):
                if child.is_file():
                    yield child


def collect_files(roots: list[Path]) -> tuple[dict[str, Path], list[Path]]:
    """Flatten release files from every root, refusing duplicate basenames.

    ``latest-mac.yml`` is the exception: every macOS arch legitimately emits one,
    so all copies are returned separately for merging instead of being treated
    as a collision. Artifacts and the Windows feed must be unique.
    """
    found: dict[str, Path] = {}
    mac_manifests: list[Path] = []
    duplicates: dict[str, list[Path]] = {}
    for root in roots:
        if not root.is_dir():
            raise ReleaseError(f"release directory does not exist: {root}")
        for path in _release_candidates(root):
            if not _is_release_file(path.name):
                continue
            if path.name == "latest-mac.yml":
                if path.resolve() not in {p.resolve() for p in mac_manifests}:
                    mac_manifests.append(path)
                continue
            previous = found.get(path.name)
            if previous is not None:
                duplicates.setdefault(path.name, [previous]).append(path)
            else:
                found[path.name] = path
    if duplicates:
        lines = [f"  {name}: {', '.join(map(str, paths))}" for name, paths in duplicates.items()]
        raise ReleaseError(
            "more than one build produced the same file name:\n" + "\n".join(lines)
        )
    return found, mac_manifests


def validate_manifest(
    manifest: dict, manifest_path: Path, files: dict[str, Path], version: str
) -> None:
    manifest_version = str(manifest.get("version"))
    if manifest_version != version:
        raise ReleaseError(
            f"{manifest_path} describes version {manifest_version}, expected {version}"
        )
    entries = list(manifest.get("files") or [])
    # Some electron-builder versions also carry a top-level path/sha512.
    top_path = manifest.get("path")
    if top_path and not any(e.get("url") == top_path for e in entries):
        entries.append(
            {
                "url": top_path,
                "sha512": manifest.get("sha512"),
                "size": manifest.get("size"),
            }
        )
    if not entries:
        raise ReleaseError(f"{manifest_path} lists no files")
    for entry in entries:
        url = str(entry.get("url") or "")
        if not url:
            raise ReleaseError(f"{manifest_path} has an entry without url")
        if Path(url).name != url:
            raise ReleaseError(f"{manifest_path}: entry url is not a file name: {url}")
        local = files.get(url)
        if local is None:
            raise ReleaseError(f"{manifest_path} references missing file: {url}")
        expected_sha = entry.get("sha512")
        if not expected_sha:
            raise ReleaseError(f"{manifest_path}: {url} has no sha512")
        actual_sha = sha512_b64(local)
        if actual_sha != expected_sha:
            raise ReleaseError(
                f"sha512 mismatch for {url}: manifest {expected_sha}, file {actual_sha}"
            )
        expected_size = entry.get("size")
        if expected_size is not None and int(expected_size) != local.stat().st_size:
            raise ReleaseError(
                f"size mismatch for {url}: manifest {expected_size}, "
                f"file {local.stat().st_size}"
            )


def prepare_release(
    roots: list[Path], version: str | None, expect: set[str], staging: Path
) -> PreparedRelease:
    files, raw_mac_manifests = collect_files(roots)

    manifests: dict[str, Path] = {}
    resolved_version = version

    windows = files.get("latest.yml")
    if windows is not None:
        data = load_manifest(windows)
        resolved_version = resolved_version or str(data["version"])
        manifests["latest.yml"] = windows

    if raw_mac_manifests:
        mac_docs = [load_manifest(path) for path in raw_mac_manifests]
        for doc in mac_docs:
            resolved_version = resolved_version or str(doc["version"])
        # A single manifest also goes through merge so all validate uniformly.
        merged = merge_mac_manifests(mac_docs)
        target = staging / "latest-mac.yml"
        write_manifest(merged, target)
        manifests["latest-mac.yml"] = target
    else:
        linux = files.get("latest-linux.yml")
        if linux is not None:
            data = load_manifest(linux)
            resolved_version = resolved_version or str(data["version"])
            manifests["latest-linux.yml"] = linux

    if not manifests:
        raise ReleaseError(
            "no latest*.yml manifest found. electron-builder only writes them "
            "when publish is configured (generic) and the build did not use "
            "--publish never without a publish config."
        )
    if not resolved_version:
        raise ReleaseError("cannot determine release version; pass --version")

    for platform_name in expect:
        if platform_name == "win" and "latest.yml" not in manifests:
            raise ReleaseError("expected a Windows feed (latest.yml) but none was found")
        if platform_name == "mac" and "latest-mac.yml" not in manifests:
            raise ReleaseError(
                "expected a macOS feed (latest-mac.yml) but none was found"
            )

    referenced: set[str] = set()
    for name, manifest_path in manifests.items():
        manifest = load_manifest(manifest_path)
        validate_manifest(manifest, manifest_path, files, resolved_version)
        referenced.update(str(entry["url"]) for entry in manifest["files"])
        if manifest.get("path"):
            referenced.add(str(manifest["path"]))
    # Only the files the feed actually names, plus their differential-update
    # blockmaps, are published. A local release/ directory may still hold
    # installers from earlier versions; they must not be uploaded by accident.
    allowed = referenced | {url + BLOCKMAP_SUFFIX for url in referenced}

    release = PreparedRelease(version=resolved_version)
    release.manifests = manifests
    for name, path in files.items():
        if name in CANONICAL_FEEDS or name not in allowed:
            continue
        release.files[name] = path
    # Keep the staging copy as the canonical local path too.
    release.files.update(
        {name: path for name, path in manifests.items() if path.is_relative_to(staging)}
    )

    # Upload artifacts first, manifests last: a client must never see a feed
    # that points at objects that are not there yet.
    artifact_names = (set(release.files) | set(manifests)) - set(manifests)
    release.upload_order = sorted(artifact_names) + sorted(manifests)
    return release


# --------------------------------------------------------------------------
# COS (Tencent Cloud Object Storage) upload without third-party dependencies
# --------------------------------------------------------------------------


def _quote(value: str) -> str:
    return urllib.parse.quote(value, safe="-_.~")


def _sha1_hex(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8")).hexdigest()


def cos_authorization(
    secret_id: str, secret_key: str, method: str, path: str, headers: dict[str, str], now: int | None = None
) -> str:
    """Build a COS signature-v5 Authorization header.

    ``headers`` must include every header whose value the signature covers
    (at minimum ``host``). Keys are case-insensitive.
    """
    now = int(time.time()) if now is None else int(now)
    key_time = f"{now};{now + 3600}"
    # COS derives the signing key as the *hex digest* of HMAC(SecretKey, KeyTime)
    # and then HMACs the string-to-sign with that hex string as the key. Using
    # the raw 20-byte digest instead makes every request fail with
    # SignatureDoesNotMatch.
    sign_key = hmac.new(
        secret_key.encode("utf-8"), key_time.encode("utf-8"), hashlib.sha1
    ).hexdigest()

    normalized = {key.lower(): str(value) for key, value in headers.items()}
    header_list = ";".join(sorted(normalized))
    http_headers = "&".join(
        f"{_quote(key)}={_quote(value)}" for key, value in sorted(normalized.items())
    )
    # ``path`` is already percent-encoded by CosTarget.object_path(); the
    # signature and the request line must use the exact same bytes.
    http_string = f"{method.lower()}\n{path}\n\n{http_headers}\n"
    string_to_sign = f"sha1\n{key_time}\n{_sha1_hex(http_string)}\n"
    signature = hmac.new(
        sign_key.encode("utf-8"), string_to_sign.encode("utf-8"), hashlib.sha1
    ).hexdigest()
    return (
        "q-sign-algorithm=sha1"
        f"&q-ak={_quote(secret_id)}"
        f"&q-sign-time={key_time}"
        f"&q-key-time={key_time}"
        f"&q-header-list={header_list}"
        "&q-url-param-list="
        f"&q-signature={signature}"
    )


@dataclass
class CosTarget:
    bucket: str
    region: str
    public_base: str
    prefix: str = FEED_DIR_NAME

    @property
    def host(self) -> str:
        return f"{self.bucket}.cos.{self.region}.myqcloud.com"

    def key(self, name: str) -> str:
        prefix = self.prefix.strip("/")
        return f"{prefix}/{name}" if prefix else name

    def object_path(self, name: str) -> str:
        return "/" + "/".join(_quote(part) for part in self.key(name).split("/"))

    def public_url(self, name: str) -> str:
        base = self.public_base.rstrip("/")
        return f"{base}/{self.key(name)}"


def _read_env(*names: str) -> str:
    for name in names:
        value = os.environ.get(name, "").strip()
        if value:
            return value
    return ""


def load_cos_target() -> CosTarget:
    """Resolve the COS destination: explicit environment, else fork defaults.

    Precedence per value is COW_COS_* environment variable > DEFAULT_COS_*.
    Only the Tencent Cloud credentials have no default.
    """
    return CosTarget(
        bucket=_read_env("COW_COS_BUCKET") or DEFAULT_COS_BUCKET,
        region=_read_env("COW_COS_REGION") or DEFAULT_COS_REGION,
        public_base=(
            _read_env("COW_COS_PUBLIC_BASE_URL") or DEFAULT_COS_PUBLIC_BASE_URL
        ).rstrip("/"),
        prefix=_read_env("COW_COS_KEY_PREFIX") or FEED_DIR_NAME,
    )


def upload_file(target: CosTarget, path: Path, name: str, secret_id: str, secret_key: str) -> None:
    size = path.stat().st_size
    object_path = target.object_path(name)
    content_type = "application/octet-stream"
    # The bucket can stay private: mark every object public-read explicitly.
    # This header MUST be covered by the signature (and therefore listed in
    # q-header-list) and sent on the request.
    object_acl = "public-read"
    signed_headers = {
        "host": target.host,
        "content-type": content_type,
        "x-cos-acl": object_acl,
    }
    authorization = cos_authorization(
        secret_id, secret_key, "PUT", object_path, signed_headers
    )

    conn = http.client.HTTPSConnection(target.host, timeout=300)
    try:
        conn.putrequest("PUT", object_path, skip_host=True, skip_accept_encoding=True)
        conn.putheader("Host", target.host)
        conn.putheader("Content-Type", content_type)
        conn.putheader("Content-Length", str(size))
        conn.putheader("x-cos-acl", object_acl)
        conn.putheader("Authorization", authorization)
        conn.endheaders()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                conn.send(chunk)
        response = conn.getresponse()
        body = response.read(2048).decode("utf-8", "replace")
        if response.status not in (200, 201, 204):
            raise ReleaseError(
                f"COS upload failed for {name}: HTTP {response.status} {body}"
            )
    finally:
        conn.close()


def _open_url(url: str, method: str = "GET", timeout: int = 120):
    request = urllib.request.Request(url, method=method)
    return urllib.request.urlopen(request, timeout=timeout)


def _with_retries(description: str, fetch):
    """Run a read-only HTTP probe, tolerating transient CDN/upload lag."""
    attempts = 3
    last: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            return fetch()
        except urllib.error.HTTPError as exc:
            last = exc
            if exc.code in (401, 403, 404):
                break  # permission/absence, not a transient error
        except (urllib.error.URLError, OSError) as exc:
            last = exc
        if attempt < attempts:
            time.sleep(attempt * 5)
    if isinstance(last, urllib.error.HTTPError):
        raise ReleaseError(f"{description}: HTTP {last.code}") from last
    raise ReleaseError(f"{description}: {last}") from last


def verify_remote(
    target: CosTarget, release: PreparedRelease, verify_download: bool
) -> None:
    # Manifests: compare exact bytes, so the feed a client reads is byte-for-byte
    # the validated local file.
    for name, local in release.manifests.items():
        url = target.public_url(name)

        def fetch_manifest(url=url):
            with _open_url(url) as response:
                return response.read()

        remote = _with_retries(f"feed {url} is not anonymously readable", fetch_manifest)
        if remote != local.read_bytes():
            raise ReleaseError(f"feed {url} differs from the local {local}")
        print(f"  ok manifest {url}")

    for name, local in release.files.items():
        url = target.public_url(name)

        def fetch_length(url=url):
            with _open_url(url, method="HEAD") as response:
                return response.headers.get("Content-Length")

        length = _with_retries(f"artifact {url} is not anonymously readable", fetch_length)
        expected = local.stat().st_size
        if length is None or int(length) != expected:
            raise ReleaseError(
                f"remote size mismatch for {url}: remote {length}, local {expected}"
            )
        if verify_download:
            def fetch_digest(url=url):
                digest = hashlib.sha512()
                with _open_url(url) as response:
                    for chunk in iter(lambda: response.read(1024 * 1024), b""):
                        digest.update(chunk)
                return base64.b64encode(digest.digest()).decode("ascii")

            remote_sha = _with_retries(f"artifact {url} download failed", fetch_digest)
            if remote_sha != sha512_b64(local):
                raise ReleaseError(f"remote sha512 mismatch for {url}")
        print(f"  ok artifact {url} ({expected} bytes)")


def publish(release: PreparedRelease, verify_download: bool) -> None:
    target = load_cos_target()
    secret_id = _read_env("TENCENTCLOUD_SECRET_ID")
    secret_key = _read_env("TENCENTCLOUD_SECRET_KEY")
    if not secret_id or not secret_key:
        raise ReleaseError(
            "missing COS credentials: set TENCENTCLOUD_SECRET_ID and "
            "TENCENTCLOUD_SECRET_KEY (never commit them)."
        )

    print(f"Uploading {len(release.upload_order)} objects to cos://{target.bucket}/{target.prefix}/")
    for name in release.upload_order:
        local = release.files.get(name) or release.manifests[name]
        attempts = 3
        for attempt in range(1, attempts + 1):
            try:
                upload_file(target, local, name, secret_id, secret_key)
                break
            except (OSError, ReleaseError) as exc:
                if attempt == attempts:
                    raise
                print(f"  retry {name} after error: {exc}")
                time.sleep(attempt * 3)
        print(f"  put {target.public_url(name)}")

    print("Verifying anonymously:")
    verify_remote(target, release, verify_download)
    print(f"Feed: {target.public_base.rstrip('/')}/{target.prefix.strip('/')}/")


# --------------------------------------------------------------------------
# Build
# --------------------------------------------------------------------------


def run(cmd: list[str], cwd: Path, env: dict[str, str] | None = None) -> None:
    print("+ " + " ".join(cmd) + f"  (cwd={cwd})")
    subprocess.run(cmd, cwd=cwd, env=env, check=True)


def builder_env(platform: str) -> dict[str, str] | None:
    """Environment for the electron-builder invocation.

    macOS: unsigned, matching CI (`UNSIGNED_MAC_ENV`), with any inherited
    certificate settings removed so a local build cannot be signed.
    Windows: None, i.e. inherit the process environment; that build signs
    through the `SIGNTOOL_*` hook in electron-builder.win.js.
    """
    if platform != "mac":
        return None
    env = os.environ.copy()
    env.update(UNSIGNED_MAC_ENV)
    for name in MAC_SIGNING_ENV_VARS:
        env.pop(name, None)
    return env


def build(platform: str, arches: list[str], version: str | None, stamp: bool) -> None:
    if not BACKEND_DIR.is_dir():
        raise ReleaseError(
            f"packaged backend not found at {BACKEND_DIR}. Build it first "
            "(see .github/workflows/release.yml) or use a CI artifact."
        )
    if stamp:
        if not version:
            raise ReleaseError("--stamp-version requires --version")
        run(["npm", "version", version, "--no-git-tag-version", "--allow-same-version"], DESKTOP_DIR)
        run(["bash", "desktop/build/stamp-backend-version.sh", version], REPO_ROOT)

    run(["node", "scripts/apply-flavor.mjs", "teacher-workbench"], DESKTOP_DIR)
    try:
        run(["npm", "run", "build"], DESKTOP_DIR)
        flags = ["--mac"] if platform == "mac" else ["--win"]
        if platform == "mac":
            for arch in arches:
                flags += ["--" + arch]
        elif platform == "win":
            for arch in arches:
                flags += ["--" + arch]
        config = "electron-builder.js" if platform == "mac" else "electron-builder.win.js"
        run(
            ["node", "node_modules/electron-builder/cli.js", *flags, "--config", config, "--publish", "never"],
            DESKTOP_DIR,
            env=builder_env(platform),
        )
    finally:
        # Never leave a staged flavor in the working tree.
        run(["node", "scripts/apply-flavor.mjs", "--clear"], DESKTOP_DIR)


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument(
        "--dir",
        action="append",
        default=[],
        help="release output directory (repeatable; default: desktop/release)",
    )
    parser.add_argument("--version", help="expected version (must match every manifest)")
    parser.add_argument("--expect", default="", help="comma-separated required feeds: win,mac")
    parser.add_argument("--build", choices=("mac", "win"), help="build locally before publishing")
    parser.add_argument(
        "--arch",
        action="append",
        choices=("arm64", "x64"),
        default=[],
        help="arch for --build (repeatable; default mac: arm64, win: x64)",
    )
    parser.add_argument(
        "--stamp-version",
        action="store_true",
        help="with --version, update desktop/package.json and cli/VERSION before building",
    )
    parser.add_argument("--no-upload", action="store_true", help="validate locally, skip COS")
    parser.add_argument(
        "--verify-download",
        action="store_true",
        help="after upload, download every artifact again and re-check sha512 (slow)",
    )
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    try:
        if args.build:
            arches = args.arch or (["arm64"] if args.build == "mac" else ["x64"])
            if args.build == "mac" and "x64" in arches:
                raise ReleaseError(
                    "macOS x64 is no longer built; use --arch arm64 "
                    "(Windows keeps --arch x64)."
                )
            build(args.build, arches, args.version, args.stamp_version)
        elif args.stamp_version:
            raise ReleaseError("--stamp-version only applies together with --build")

        roots = [Path(path).resolve() for path in args.dir] or [DEFAULT_OUTPUT]
        expect = {item.strip() for item in args.expect.split(",") if item.strip()}
        unknown = expect - {"win", "mac"}
        if unknown:
            raise ReleaseError("unknown --expect value(s): " + ", ".join(sorted(unknown)))

        with tempfile.TemporaryDirectory(prefix="cow-desktop-release-") as tmp:
            release = prepare_release(roots, args.version, expect, Path(tmp))
            print(f"Release {release.version}: {len(release.files)} artifacts, "
                  f"{len(release.manifests)} manifest(s)")
            for name in release.upload_order:
                print(f"  - {name}")
            if args.no_upload:
                print("Validation passed; --no-upload set, nothing uploaded.")
                return 0
            publish(release, args.verify_download)
        return 0
    except ReleaseError as exc:
        print(f"::error::{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
