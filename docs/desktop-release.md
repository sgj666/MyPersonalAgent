# 桌面发版与自动更新（Windows + macOS → GitHub Release）

两个平台的安装包和更新清单都发到**同一个 GitHub Release**：

| 平台 | 产物 | 更新源 | 发布 job |
|---|---|---|---|
| Windows x64 | `CowAgent-Setup-<ver>-x64.exe`、`.exe.blockmap`、`latest.yml` | GitHub Release 的 `latest.yml` | `publish-existing.yml` |
| macOS arm64 | `CowAgent-<ver>-arm64.dmg`（手动安装）、`CowAgent-<ver>-arm64.zip`（更新包）、`.zip.blockmap`、`latest-mac.yml` | GitHub Release 的 `latest-mac.yml` | `publish-existing.yml` |

feed 都是：

```
https://github.com/sgj666/MyPersonalAgent/releases/latest/download/
```

`release.yml` 的 `publish-release` job 调 `publish-existing.yml`，一次把两个平台的
资产发进同一个 `v<version>` release 并标记 latest。发布后不再有第二个渠道。

## 仓库必须公开

`electron-updater` 在客户端启动时**匿名** GET
`releases/latest/download/latest.yml`（mac 是 `latest-mac.yml`）。仓库转私库后
这两个请求变成 404/403，已安装的客户端会**静默停止升级**（不是崩溃）。所以：

- 仓库 Settings 里必须保持 public；
- 不要把 token 塞进客户端（客户端里的 token 等于公开）。

## 更新源配置在哪

- `desktop/package.json` 的 `build.publish`：`provider: github`，
  owner `sgj666`，repo `MyPersonalAgent`，`releaseType: release`。
- `desktop/electron-builder.js`（mac）与 `desktop/electron-builder.win.js`（win）
  都显式设置同一个 `publish`，mac 构建不再依赖任何 COS 变量。
- 客户端侧：`desktop/flavors/teacher-workbench/app-config.json` 的
  `updateFeedUrl` 直接写成上面那个 GitHub URL，`apply-flavor.mjs` 原样 stage 到
  `resources/app-config.json`（`COW_UPDATE_FEED_URL` 仍可临时覆盖，用于测试
  release）。
- CI 和本地脚本跑 electron-builder 时都用 `--publish never`：只生成本地
  `app-update.yml` / `latest*.yml`，上传统一由 `publish-existing.yml` 做，避免
  构建腿上传半成品。

## macOS 未签名：只能手动安装

mac 构建固定 `CSC_IDENTITY_AUTO_DISCOVERY=false`，没有 Apple Developer 证书，
也不公证。两个后果：

1. **首次安装**会被 Gatekeeper 拦下，用户需要手动放行（见下）。
2. **自动更新不会装成功**。Squirrel.Mac 会校验更新包的签名与当前运行的 App
   一致，未签名构建必然不匹配，electron-updater 会报错并放弃。因此 mac 用户升级
   的方式是：下载新版 dmg，覆盖安装。
   `latest-mac.yml` / zip 仍然照常发布，理由：feed 完整、新用户下载路径一致，
   将来买了证书做签名构建时不用改打包/发布链路。

首次安装放行二选一：

1. 在「访达」里右键 App →「打开」→ 再点「打开」。
2. 系统设置 → 隐私与安全性 → 仍要打开（macOS 14/15 的「Open Anyway」）。

提示「已损坏，无法打开」或无法验证开发者时：

```bash
xattr -dr com.apple.quarantine /Applications/CowAgent.app
```

Windows 的 NSIS 更新不受影响，`latest.yml` 指向的 exe 未签名（或签名取决于
`SIGNTOOL_*` 是否配置），SmartScreen 只在首次安装提示。

## CI 发版（推荐）

```bash
gh workflow run release.yml -f version=2.5.11
```

1. `build` 矩阵在 macos-15 打 macOS arm64、windows-latest 打 Windows x64；
   macOS x64 已不再构建。两个腿都 `--publish never`。
2. 构建产物按平台上传成 workflow artifact：`cowagent-win-x64`、
   `cowagent-mac-arm64`（dmg/zip/exe/blockmap/`latest*.yml`）。
3. `publish-release`（`needs: build`，input `publish_github` 默认 true）调
   `publish-existing.yml`：
   - 下载两个平台的 artifact；
   - 平铺资产，同名文件冲突直接失败；
   - `scripts/release_desktop.py` 的 `merge_mac_manifests` 生成合并后的
     `latest-mac.yml`（当前只有 arm64 一路，属于单架构透传/规范化，顶层
     `path` 指向 zip）；
   - `validate_manifest` 校验两份清单的 version、每个文件的 sha512 和大小；
     并强制要求 dmg、zip、exe、两份清单都存在；
   - 建或更新 `v<version>` release，`--latest` 切 feed。
4. 版本必须是纯 semver（`2.5.11`，不能是 `2.5.11-test`）：预发布版本会让
   electron-builder 生成 `<tag>.yml` 而不是客户端要找的 `latest.yml` /
   `latest-mac.yml`，tag 也会对不上。
5. `publish-release` 挂 `needs: build`：任一平台构建失败就都不发。

只重发已构建好的 run（构建成功但发布失败时，不用重建）：

```bash
gh workflow run publish-existing.yml -f run_id=<run_id> -f version=2.5.11
```

## 发版（本地）

### macOS

```bash
# 1) 先打后端（PyInstaller），产物在 desktop/build/dist/cowagent-backend
cd /path/to/MyPersonalAgent
python3 -m pip install -r desktop/build/requirements-desktop.txt pyinstaller
pyinstaller desktop/build/cowagent-backend.spec \
  --noconfirm --distpath desktop/build/dist --workpath desktop/build/build-work

# 2) 打包（默认只打 macOS arm64；不发版）
python3 scripts/release_desktop.py \
  --version 2.5.11 --stamp-version --build mac --expect mac --no-upload
```

`--stamp-version` 会把版本写进 `desktop/package.json` 和 `cli/VERSION`，记得一起
提交。本地 mac 构建同样**不签名**：脚本注入
`CSC_IDENTITY_AUTO_DISCOVERY=false`，并清掉继承来的 `CSC_LINK` /
`CSC_KEY_PASSWORD` / `CSC_NAME`。

正式发布只走 CI 的 `release.yml` → `publish-existing.yml`。

### Windows

```powershell
# 本地打包自测：产物留在 desktop/release/
python scripts\release_desktop.py --build win --no-upload
```

Windows 的代码签名仍走 `SIGNTOOL_*` 配置（`electron-builder.win.js`）。

### 只校验、不上传

```bash
python3 scripts/release_desktop.py --dir desktop/release --version 2.5.11 --no-upload
```

用来确认清单的 sha512 / 大小与产物一致；不联网、不需要任何凭据。

## 回滚

用**上一版**的 `run_id` + version 重跑：

```bash
gh workflow run publish-existing.yml -f run_id=<旧run> -f version=<旧版本>
```

它会把 `v<旧版本>` 重新 `--latest`；`releases/latest/download/latest.yml` 和
`latest-mac.yml` 随 `--latest` 一起切换，客户端下一次检查就按旧清单走。
`allowDowngrade=false`，已经升上去的客户端不会自动降级（mac 本来就是手动装）。
不要直接删当前 release 的清单文件。

## COS（当前停用）

腾讯云账号欠费后 COS 全部 451 `UnavailableForLegalReasons`，所以：

- `release.yml` 已删除 `publish-cos` job，`release.yml` 不再引用 COS；
- `.github/workflows/publish-cos.yml` 保留但标记 DORMANT，只能手动触发，今天跑
  会在第一次上传失败；
- `desktop/scripts/cos-publish-config.js` 保留但**没有任何构建路径 import**；
- `scripts/release_desktop.py` 里的 COS 上传（签名 v5、`--no-upload` 之外的默认
  路径）同样处于停用状态，本机没有可用的 AK/SK，且对象已不可读。

要恢复 COS 渠道必须先充值并重新验证桶的匿名读，再改回 publish 配置和 job，
不要只把 job 加回来。

## 已知注意

- `electron-builder.js` / `electron-builder.win.js` 的 GitHub publish 写死
  `owner: sgj666` / `repo: MyPersonalAgent`；仓库改名或转移要同步改三处
  （`desktop/package.json`、两个 builder 配置）。
- mac 只有 arm64；Intel mac 不再构建。
