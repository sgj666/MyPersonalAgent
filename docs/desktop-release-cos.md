# 桌面发版与自动更新（腾讯云 COS）

Windows / macOS 安装包和 electron-updater 清单不再走 GitHub Releases，而是放在腾讯云
COS 的公开读前缀里。仓库转私库不影响发版和自动更新。

## 布局

本 fork 的默认部署：

```
桶：      agent-1544885328
地域：    ap-beijing
公网域名：https://agent-1544885328.cos.ap-beijing.myqcloud.com
feed URL：https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/
```

对象布局：

```
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/latest.yml        Windows 清单
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/latest-mac.yml    macOS 清单（当前仅 arm64）
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/CowAgent-Setup-<ver>-x64.exe
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/CowAgent-<ver>-arm64.{dmg,zip}
https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/*.blockmap
```

`desktop/package.json` 的 publish 是 `generic`，URL 为
`${env.COW_COS_PUBLIC_BASE_URL}/desktop/`；`electron-builder.js` /
`electron-builder.win.js` 在环境变量未设置时使用上面的默认域名，所以最终
`publish.url` 与客户端实际请求的都是
`https://agent-1544885328.cos.ap-beijing.myqcloud.com/desktop/`。
electron-builder 只生成本地清单，上传由 `scripts/release_desktop.py` 做：它用标准库
实现 COS 签名，不依赖 coscmd / 腾讯云 CLI。

客户端侧：`desktop/flavors/teacher-workbench/app-config.json` 的 `updateFeedUrl`
也是 `${COW_COS_PUBLIC_BASE_URL}/desktop/`，由 `apply-flavor.mjs` 在打包时展开；
环境变量优先，未设置则用默认域名。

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

仓库 Secrets（**必须配置，目前只差这两个**）：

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
2. `publish-cos` 调 `publish-cos.yml`：下载本次 run 的全部产物 → 校验 `latest*.yml`
   里的文件名 / sha512 / size → 校验单架构 arm64 的 `latest-mac.yml`（若有历史多架构
   清单则合并）→ 先传安装包和 blockmap、最后传清单 → 匿名回读清单逐字节比对、
   HEAD 校验产物大小。
3. 桶/地域/域名有内置默认值；`TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY`
   任一缺失时 job 直接失败（不会绿着什么都不传）。

只重传已构建好的 run（构建成功但上传失败时）：

```bash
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

需要 Windows 机器（electron-builder 不做可靠交叉编译）：

```powershell
$env:TENCENTCLOUD_SECRET_ID="..."
$env:TENCENTCLOUD_SECRET_KEY="..."
python scripts\release_desktop.py --version 2.5.11 --stamp-version --build win --expect win
```

（`--build` 负责 `npm run build` + electron-builder；`--stamp-version` 改版本；
不带 `--no-upload` 就会上传。Windows 的代码签名仍走原来的 `SIGNTOOL_*` 配置。）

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

COS 是静态对象：把上一版 `latest*.yml` 重新上传到 `desktop/` 即可让客户端回退到上一版
（`allowDowngrade=false`，已升级的客户端不会自动降级；新检查会按清单版本判断）。
删除当前清单会让检查更新失败，不要这么做。

## 已知待办

- 桶名 / 地域 / 公网域名已确定并作为默认值落库；本机**没有 SecretId / SecretKey**，
  也没有 coscmd、cos-python-sdk 或腾讯云 CLI，因此**尚未做真机上传验证**。
  配好上面两个 Secret 后跑一次 `publish-cos.yml`（或本地带 AK/SK 跑
  `scripts/release_desktop.py`）即可完成首次验证。
- `publish-existing.yml`（GitHub Release 旧路径）暂未删除，等仓库转私库后由 owner 决定。
