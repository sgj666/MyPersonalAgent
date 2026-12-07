# 桌面发版与自动更新（Windows → GitHub Release，macOS → 腾讯云 COS）

两个平台走不同的更新源：

| 平台 | 更新源 | 发布 job | 备注 |
|---|---|---|---|
| Windows | GitHub Release 的 `latest.yml` | `publish-existing.yml` | 仓库必须保持**公开**；转私库后匿名升级会 403 |
| macOS | COS `<COW_COS_PUBLIC_BASE_URL>/desktop/` 的 `latest-mac.yml` | `publish-cos.yml` | 未签名、不公证，自动更新不保证，手动装 dmg |

Windows 读 `https://github.com/sgj666/MyPersonalAgent/releases/latest/download/`
（`desktop/electron-builder.win.js` 的 publish 是 `provider: github`）。
macOS 读 COS 的 generic 前缀（`desktop/electron-builder.js` 仍是 `applyCosPublish`）。

## COS 布局（macOS）

本 fork 的默认部署：

```
桶：      agent-1544885328
地域：    ap-beijing
公网域名：https://agent-1544885328.cos.ap-beijing.myqcloud.com
feed URL：https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/
```

对象布局：

```
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/latest-mac.yml             macOS 清单（当前仅 arm64）
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/CowAgent-<ver>-arm64.dmg   手动安装
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/CowAgent-<ver>-arm64.zip   自动更新用
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/*.blockmap
```

`desktop/package.json` 的 publish 是 `generic`，URL 为
`${env.COW_COS_PUBLIC_BASE_URL}/desktop/`；但 mac 构建真正生效的是
`electron-builder.js` 调 `applyCosPublish`，环境变量未设置时用上面的默认域名。
electron-builder 只生成本地清单，上传由 `scripts/release_desktop.py` 做：它用标准库
实现 COS 签名，不依赖 coscmd / 腾讯云 CLI。Windows 构建走
`electron-builder.win.js`，publish 是 `provider: github`，与 COS 无关。

## GitHub Release 布局（Windows）

```
tag：v<ver>
资产：CowAgent-Setup-<ver>-x64.exe
      CowAgent-Setup-<ver>-x64.exe.blockmap
      latest.yml
```

`publish-existing.yml` 只下载 `cowagent-win-x64` 这个构建产物，校验 `latest.yml`
里的 version 等于发版版本、且引用了实际的 exe 文件名，然后 `gh release
create/edit --latest`。electron-updater 匿名 GET
`releases/latest/download/latest.yml` 即可升级。

客户端侧：`desktop/flavors/teacher-workbench/app-config.json` 的 `updateFeedUrl`
模板是 `${COW_COS_PUBLIC_BASE_URL}/desktop/`，由 `apply-flavor.mjs` 在打包时展开；
`release.yml` 的 Windows 构建腿额外设 `COW_UPDATE_FEED_URL`，把它覆盖成
`https://github.com/sgj666/MyPersonalAgent/releases/latest/download/`。
所以 mac 的 app-config 指向 COS，Windows 的指向 GitHub Release。

## 需要配置的值

默认值已写进 `scripts/release_desktop.py`、`desktop/scripts/cos-publish-config.js`
和 `desktop/scripts/apply-flavor.mjs`。优先级：`COW_COS_*` 环境变量 / 仓库变量
> 内置默认值。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `COW_COS_BUCKET` | `agent-1544885328` | 桶名，含 APPID 后缀 |
| `COW_COS_REGION` | `ap-beijing` | 桶地域 |
| `COW_COS_PUBLIC_BASE_URL` | `https://agent-1544885328.cos.ap-beijing.myqcloud.com` | 公开访问域名（COS 默认域名或 CDN），不带末尾 `/` |
| `COW_COS_KEY_PREFIX` | `desktop` | 对象前缀 |

这三个仓库变量（Settings → Variables）可以不建；要换桶/换 CDN 时再设置覆盖。

仓库 Secrets（**mac 的 COS 上传必须配置；Windows 只用内置 `GITHUB_TOKEN`**）：

| Secret | 说明 |
| --- | --- |
| `TENCENTCLOUD_SECRET_ID` | 只给该桶读写权限的子账号 SecretId |
| `TENCENTCLOUD_SECRET_KEY` | 对应 SecretKey |

桶要求：

- 匿名用户可 `GET`/`HEAD` `desktop/*`（electron-updater 直接匿名下载）。
  上传脚本给每个对象带签名头 `x-cos-acl: public-read`，所以**对象逐个公开读，
  桶本身可以保持私有**，无需把整桶改成公有读。
- 中文网络可直连；如果套 CDN，`COW_COS_PUBLIC_BASE_URL` 填 CDN 域名。
- 上传账号至少需要该前缀的 `PutObject`、`GetObject`、`HeadObject`。
- 不需要开静态网站，也不需要 CORS（更新走主进程 HTTP，不是浏览器 fetch）。

密钥只进 GitHub Secrets 或本地环境变量，**不要写进仓库**。

## 发版（CI，推荐）

```bash
gh workflow run release.yml -f version=2.5.11
```

1. `build` 矩阵打 macOS arm64（macos-15）和 Windows x64（windows-latest）各一份包；
   macOS x64 已不再构建。macOS 强制 `CSC_IDENTITY_AUTO_DISCOVERY=false`：不签名、不公证。
   两个构建腿都跑 `--publish never`，只在本地生成清单。
2. `publish-github`（`needs: build`，input `publish_github` 默认 true）调
   `publish-existing.yml`：下载 `cowagent-win-x64` → 校验 `latest.yml` 版本/exe 名 →
   建或更新 `v<version>` release 并标记 latest。这一步就是 Windows 的更新源。
3. `publish-cos`（`needs: build`，input `publish_cos` 默认 true）调 `publish-cos.yml`：
   只下载 `cowagent-mac-arm64` → 校验 `latest-mac.yml` 里的文件名 / sha512 / size →
   先传安装包和 blockmap、最后传清单 → 匿名回读清单逐字节比对、HEAD 校验产物大小。
4. 版本必须是纯 semver（`2.5.11`，不能是 `2.5.11-test`）：预发布版本会让
   electron-builder 生成 `<tag>.yml` 而不是客户端要找的 `latest.yml` /
   `latest-mac.yml`，release 的 tag 也会对不上。
5. 两个发布 job 都挂 `needs: build`：任一平台构建失败（含另一个平台）就都不发，
   避免出现只发了一半的版本。
6. 桶/地域/域名有内置默认值；`TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY`
   任一缺失时 COS job 直接失败（不会绿着什么都不传）。Windows 只需仓库公开，
   `GITHUB_TOKEN` 由 workflow 提供。

只重发已构建好的 run（构建成功但上传失败时）：

```bash
# Windows → GitHub Release
gh workflow run publish-existing.yml -f run_id=<run_id> -f version=2.5.11

# macOS → COS
gh workflow run publish-cos.yml -f run_id=<run_id> -f version=2.5.11
```

## 发版（本地）

### macOS

```bash
# 1) 先打后端（PyInstaller），产物在 desktop/build/dist/cowagent-backend
cd /path/to/MyPersonalAgent
python3 -m pip install -r desktop/build/requirements-desktop.txt pyinstaller
pyinstaller desktop/build/cowagent-backend.spec \
  --noconfirm --distpath desktop/build/dist --workpath desktop/build/build-work

# 2) 打包 + 上传（默认只打 macOS arm64；Windows 仍打 x64）
# 桶/地域/域名用内置默认值；只有 AK/SK 必须提供
export TENCENTCLOUD_SECRET_ID=... TENCENTCLOUD_SECRET_KEY=...
python3 scripts/release_desktop.py \
  --version 2.5.11 --stamp-version --build mac --expect mac \
  --verify-download
```

`--stamp-version` 会把版本写进 `desktop/package.json` 和 `cli/VERSION`，
记得一起提交。

本地 mac 构建默认**不签名**：脚本给 electron-builder 注入
`CSC_IDENTITY_AUTO_DISCOVERY=false`（与 CI 一致），并清掉继承来的
`CSC_LINK` / `CSC_KEY_PASSWORD` / `CSC_NAME`，所以机器上装了 Apple 开发者证书也不会
自动签进包里。要出签名包改走 CI 的签名流程，不要靠本地环境变量。

### Windows

**正式发布只走 CI**（`release.yml` → `publish-existing.yml` → GitHub Release）。
`release_desktop.py` 的 COS 上传仍然只认 mac：

```powershell
# 本地打包自测：显式 --no-upload，产物留在 desktop/release/
python scripts\release_desktop.py --build win --no-upload
```

本地带 COS 凭据跑 `--build win` 会把 Windows 产物传到 COS，但**那不是** Windows
的更新源（客户端读 GitHub Release），只会制造一个没人读的副本。
`--stamp-version` 会改 `desktop/package.json` / `cli/VERSION`，正式版本的版本号
由 `release.yml` 在 CI 里统一写。Windows 的代码签名仍走 `SIGNTOOL_*` 配置。

### 只校验、不上传

```bash
python3 scripts/release_desktop.py --dir desktop/release --version 2.5.11 --no-upload
```

无 COS 凭据也能跑，用来确认清单的 sha512 / 大小与产物一致。

## macOS 非认证安装说明

安装包没有 Apple Developer 签名，也没做公证（notarize）。首次打开会被 Gatekeeper
拦下，二选一：

1. 在「访达」里右键 App →「打开」→ 再点「打开」。
2. 系统设置 → 隐私与安全性 → 仍要打开（macOS 14/15 的「Open Anyway」）。

如果提示「已损坏，无法打开」或无法验证开发者，去掉隔离属性：

```bash
xattr -dr com.apple.quarantine /Applications/CowAgent.app
```

未签名 macOS 包的另一后果：Squirrel.Mac 会校验更新包的签名与运行中 App 一致，
所以 mac 端自动更新在未签名构建上**不保证可用**；这种情况下让用户下载新版 dmg
覆盖安装。Windows 的 NSIS 更新不受影响。

## 回滚

macOS（COS 静态对象）：把上一版 `latest-mac.yml` 重新上传到 `desktop/` 即可让检查
更新回到上一版（`allowDowngrade=false`，已升级的客户端不会自动降级；新检查按清单
版本判断）。删除当前清单会让检查更新失败，不要这么做。

Windows（GitHub Release）：用**上一版**的 `run_id` + version 重跑
`gh workflow run publish-existing.yml -f run_id=<旧run> -f version=<旧版本>`，
它会把 `v<旧版本>` 重新 `--latest`；`releases/latest/download/latest.yml` 随
`--latest` 切换，客户端下一次检查就按旧清单走。不要直接删当前 release 的
`latest.yml`。

## 已知待办

- 桶名 / 地域 / 公网域名已确定并作为默认值落库；本机**没有 SecretId / SecretKey**，
  也没有 coscmd、cos-python-sdk 或腾讯云 CLI，因此**尚未做真机上传验证**。
  配好上面两个 Secret 后跑一次 `publish-cos.yml`（或本地带 AK/SK 跑
  `scripts/release_desktop.py`）即可完成首次验证。
- Windows 的自动升级依赖仓库**保持公开**。一旦转私库，
  `releases/latest/download/latest.yml` 对匿名请求返回 404/403，已安装客户端会停止
  升级（不是崩溃）；届时要么把仓库改回公开，要么把 Windows 也迁到 COS
  （`cos-publish-config.js` + `publish-cos.yml` 改回 `--expect win,mac`）。
- `electron-builder.win.js` 的 GitHub publish 写死了 `owner: sgj666` /
  `repo: MyPersonalAgent`；仓库改名或转移要给同步改。
