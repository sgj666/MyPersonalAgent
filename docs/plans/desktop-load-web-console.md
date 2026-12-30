# 桌面端主界面改为加载服务器网页版 — 评估与落地方案

| 项 | 内容 |
|---|---|
| 版本 | v1（评估 / 试点方案，未实施，不改代码、不发包） |
| 日期 | 2026-12-31 |
| 分支 | `sgj666/desktop-web-console-plan`（基线 `origin/feature/teacher-workbench` `cf30c005`） |
| 目标 | 服务器模式下桌面主窗口直接加载服务器 web 控制台；服务端改 UI 客户端即时同步，壳只保留桌面能力 |
| 结论 | 推荐 **A+（主窗口加载 web + 最小 preload 桥接）**，按 P0 试点 → P1 补桥接 → P2 默认切换/冻结 renderer 分阶段落地 |

> 本文所有文件路径与行号均按基线 `cf30c005` 核对。文中出现的「2.5.16」指 tag `v2.5.16`（`7e66fbd9`）。

---

## 0 结论摘要

1. 桌面端目前是**独立的一套 React 界面**：`desktop/src/main/index.ts:616-678` 的 `createWindow()` 在打包后执行 `mainWindow.loadFile(rendererHtml)`，远程模式（`server.json` 的 `mode: "remote"`）也只是让这套本地 React 调远端 API（`index.ts:811-821`、`desktop/src/renderer/src/hooks/useBackend.ts:172-208`），并没有加载服务器页面。
2. 两套 UI 的同步成本已经产生真实缺口：**周教学计划**于 `9161ecbf`（2026-12-30）只在 web 实现（`channel/web/static/js/views/plans.js`、`channel/web/api/teaching.py:737-983`，以及 `1e1d5264` 的入口修复），而 `v2.5.16` 发布在 2026-12-21，桌面 `ProgressPage.tsx` 仍是旧的课题进度表，`desktop/src/renderer/src/api/client.ts` 里没有任何 `/api/teaching/plans*` 方法——桌面用户看不到新教学计划。
3. 推荐方案 **A+**：远程/服务器模式主窗口直接 `loadURL(server.url)`；本地模式暂时保留现有打包 renderer。**不要**把现有 `desktop/src/main/preload.ts` 挂到远端页面上——它暴露了 `open-path` / `reveal-path` / `http-relay` / `set-server-config` 等大量高权限 IPC（`preload.ts` 全部、`index.ts:897-1180`）。P0 不挂 preload；P1 新建最小 `web-preload.ts` 只暴露必要能力，并在主进程校验来源与参数。
4. 立刻可做的临时入口（无需发包）：在现有 2.5.16 的「菜单编辑」里添加一个网页链接，打开方式选「新标签（浏览器）」（`MenuEditor.tsx:453-463`，2.5.16 标签内同样存在），`NavRail.tsx:136-142` 会走 `openExternal()` 用系统浏览器打开 `https://lessonbench.site:8443`。同时 2.5.16 已有的「服务器模式 = remote」可让旧桌面 UI 连服务器（数据同步，但界面仍是旧 React）。
5. 本轮只提交本文档，对正在部署的 2.5.16 与当前网页端**零影响**；后续只要壳代码进入 `desktop/src/main/**`，就必须发一次壳包（试点上线需 2.5.17，mac 仍只能手动装 dmg）。

---

## 1 现状与问题

### 1.1 桌面端为什么有两套 UI

- 桌面端是 Electron 33 + Vite 打包的 React renderer（`desktop/package.json`，`desktop/vite.config.ts`）。打包后主进程加载 `dist/renderer/index.html`（`desktop/src/main/index.ts:660-679`），窗口是无边框/内嵌红绿灯的自绘标题栏（`index.ts:628-631`：`titleBarStyle: hiddenInset/hidden`、`frame: isMac ? undefined : false`、`backgroundColor: '#0e0e10'`），窗口控制按钮由 React 的 `WindowControls.tsx` 实现。
- 远程模式只是「本地 React 换后端地址」：
  - `server-config.ts:34-56` 把 `{mode: 'local' | 'remote', url}` 存到 `userData/server.json`（`server-config.ts:22`）。
  - `useBackend.ts:172-208` 轮询远端 `${url}/api/health`（`channel/web/api/pages.py:33-40`），就绪后 `App.tsx:82-83` 把 `apiClient.setBaseUrl(remoteUrl)`。
  - 登录走 `LoginGate.tsx`，用 `Authorization: Bearer` 把 token 存在 `file://` 的 localStorage（`client.ts:314, 382-407, 494, 2512-2545`），SSE 和文件 URL 把 token 拼到 query（`client.ts:652-659, 774-783`）。
- 浏览器访问 `https://lessonbench.site:8443` 走的是 `channel/web/**`：Python（web.py）服务端拼模板 + 无打包器的 classic scripts（`channel/web/README.md`，`channel/web/templates/` + `channel/web/static/js/**`），由 `core/template.py` 按文件 mtime 给资源打 `?v=`。
- 因此同一个功能是两份实现；仓库已有多处「镜像」注释：`desktop/src/renderer/src/lib/menu.ts:1`、`components/Markdown.tsx:11`、`components/ContextUsagePopover.tsx:37`、`i18n.ts:1276` 等。

### 1.2 两套实现清单

| 页面 / 能力 | web（`channel/web`） | 桌面 renderer（`desktop/src/renderer/src`） | 现状 |
|---|---|---|---|
| 对话 / 流式 / 附件 | `templates/views/chat.html`、`static/js/chat/*.js`、`api/chat.py` | `pages/ChatPage.tsx`、`components/ChatInput.tsx`、`ChatTimeline.tsx` | 双份；逻辑大体对齐 |
| 首页 / 看板 | `views/home.js`、`views/board.js` | `pages/HomePage.tsx`、`BoardPage.tsx` | 双份 |
| 教学工具 6 项 | `views/teaching.js` + `views/plans.js` 等 | `pages/TeachingPage.tsx` + `pages/teaching/*Tool.tsx` | 双份 |
| **教学计划（周计划）** | `views/plans.js:1`、`templates/views/progress.html:2`、`api/teaching.py:737-983` | **无**；`ProgressPage.tsx` 仍是旧课题进度（`listTeachingProgress`），`TimetablePage.tsx` 也无周计划 | **仅 web** |
| 课堂（翻页/批注/记录） | `views/classroom.js`、`views/classroom-annotate.js`、`api/classroom.py` | `pages/ClassroomPage.tsx`、`components/ClassroomAnnotator.tsx`、`lib/classroom.ts` | 双份（2.5.16 已含） |
| 班级 / 课表 / 进度 / 作业 / 成绩 | `views/classes.js`、`timetable.js`、`progress.js`、`homework.js`、`scores.js` | `pages/ClassesPage.tsx`、`TimetablePage.tsx`、`ProgressPage.tsx`、`HomeworkPage.tsx`、`ScoresPage.tsx` | 双份，已开始分叉 |
| 产物 / 工作区 / 文件预览 | `views/artifacts.js`、`workspace.js`、`api/artifacts.py`、`api/files.py` | `pages/ArtifactsPage.tsx`、`ArtifactsPage/*`、`components/WorkspacePanel.tsx`、`FilePreview.tsx` | 双份；web 有 docx/pptx 预览（`api/office_preview.py`） |
| 知识库 / 技能 / 记忆 | `views/knowledge.js`（1455 行）、`skills.js`、`memory.js` | `pages/KnowledgePage.tsx`（1965 行）、`SkillsPage.tsx`、`MemoryPage.tsx` | 双份，体量最大 |
| 设置 / 模型 / 集成 / 通道 / 定时 / 日志 | `views/config.js`、`models.js`（2841 行）、`channels*.js`、`tasks.js`、`logs.js` | `pages/SettingsPage.tsx` + `pages/settings/*`、`ChannelsPage.tsx`、`TasksPage.tsx`、`LogsPage.tsx` | 双份 |
| 菜单编辑 / 自定义页 `/m/:id` | `core/menu.js`、`views/menu-editor.js`、`api/menu.py` | `lib/menu.ts`、`components/MenuEditor.tsx`、`pages/CustomPage.tsx` | 共用 `/api/menu` 文档，各自渲染 |
| 主题 / 语言 / i18n | `core/theme.js`、`core/themes.js`、`core/i18n.js`（4605 行） | `hooks/useTheme.ts`、`i18n.ts`（约 4300 行）、`main/themes.ts` | 主题目录共用（`<workspace>/system/themes`），i18n 两份 |
| 视频下载 / 分享页 | `views/video.js`、`views/shares.js`、`api/video.py`、`api/guest.py` | `pages/VideoPage.tsx`、`pages/settings/shares/*` | 双份 |
| 登录 / 首次引导 | `templates/layout/login.html`、`core/auth.js:1-320`（含注册/账号模式） | `components/LoginGate.tsx`、`OnboardingWizard.tsx`、`StatusScreen.tsx` | 双份；web 无桌面式首次引导向导 |

### 1.3 本次教学计划缺口（实际例子）

- 2026-12-21 发布 `v2.5.16`（`7e66fbd9`），桌面包内含课堂（`e1a445de`，12-07）但不含周教学计划。
- 2026-12-30 `9161ecbf feat(teaching): redesign progress into weekly teaching plans` 改了 11 个文件、+3819 行，全部在 `agent/teaching/store.py`、`channel/web/**`，没有一个 `desktop/` 文件；随后 `1e1d5264` 又只在 web 把旧课表入口重定向到周计划。
- 结果：服务器上教师能用周计划（拖课次、复制周、从课表生成、周复盘），2.5.16 桌面端既没有新界面，也没有新接口调用（`git show 7e66fbd9:desktop/src/renderer/src/api/client.ts` 搜不到 `teaching/plans`）。这正说明每加一个教学功能就要「web 一份 + 桌面一份 + 发一次包」的成本不可持续。

### 1.4 本轮要解决的问题

- UI 只保留一份（web），服务端更新客户端立刻生效；
- 壳保留托盘、通知、自动更新、本地模式等桌面能力；
- 认证、会话、下载、上传、外链、麦克风、打印/导出、离线错误页、版本兼容、安全都要有明确设计，不能只换个 `loadURL`。

---

## 2 目标架构（方案对比）

### 2.1 备选方案

| 方案 | 做法 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| **A** | 远程/服务器模式主窗口 `loadURL(server.url)`，本地模式保留 React renderer | 改动最小；UI 单一来源；服务端改 UI 立刻同步；复用 web 全部页面与权限/租户逻辑 | 桌面独有功能需要壳层或 web 侧桥接；窗口标题栏/通知/更新入口需适配；远端页面安全边界变重要 | 杰哥已选，作为基线 |
| **A+** | A + 独立最小 `web-preload.ts` + `window.cowDesktop` 能力桥（web 侧 feature-detect）；本地模式后续也可改为加载 `http://127.0.0.1:<port>` web 控制台，最终删除打包 renderer | 保留 A 全部优点；桌面能力（通知点击、托盘未读、更新提示、原生文件对话）可按需补齐；P2 可把两套 UI 收敛为一套 | 需要设计窄接口和安全校验；需改少量 `channel/web` JS（服务端更新，零发包） | **推荐** |
| B | 逐模块 webview 嵌入：桌面 React 只保留外壳 + 会话列表，教学等模块用 `<webview>` 加载 web 页面 | 渐进迁移，风险分散 | 两套导航/会话/主题/菜单仍并存；webview 与宿主窗口登录/弹窗/下载/焦点交互复杂；仍然要维护 React 壳与 web 两套壳；`webview` 在 Electron 中需要额外安全开关 | 不推荐（过渡期如果只想先迁「教学模块」可作为临时补丁，但成本高于直接 A） |
| C | 保留双端，但用生成器/共享组件同步（例如把 React 组件生成 web 模板，或反之） | 表面上减少手写 | 需要引入构建链/代码生成器；两端运行时模型（React vs classic script/服务端模板）差异大；生成代码可读性差；仍要发桌面包才能显示新 UI | 不推荐，与「服务端改即同步」目标相反 |

**推荐 A+**：先以 A 做 P0 试点验证，P1 补最小桥接，P2 默认切换并逐步冻结/精简 renderer。方案 B 只有在 P0 被卡住（例如 web 页面某关键交互在 Electron 中不可用且短期改不了）时，退回「仅教学模块 webview」作为局部兜底，不扩散到全站。

### 2.2 A+ 运行形态

```
桌面壳 main（Electron）
├─ server.json: mode = local            → 打包 renderer（现状，file:// + 本地 Python 后端）
├─ server.json: mode = remote (兼容旧)  → 旧 React 调远端 API（2.5.16 现有行为，P2 迁移为 web）
└─ server.json: mode = web (P0 新增)    → 主窗口 loadURL(server.url)
                                            ├─ 页面：服务器 channel/web/**（含登录页/cookie 会话）
                                            ├─ 壳：托盘/菜单/通知/窗口状态/单实例/自动更新/崩溃日志
                                            └─ 桥（P1）：最小 preload → 通知点击、托盘未读、更新提示、原生能力
```

- P0 建议保留 `remote` 原语义不动，新增 `mode: "web"` 作为试点开关（避免一改就影响已在用 remote 的用户，也便于回滚到旧 React）。P2 再把 `remote` 默认改走 `web`（或迁移 `server.json`）。
- 本地模式继续走现有打包 renderer；P2 可选把本地模式也 `loadURL(http://127.0.0.1:<port>)`（web 控制台在 loopback 上 `can_reveal_files` 为 true，见 `channel/web/core/_common.py:63-75`、`api/config.py:165`，本地「在文件夹显示」本来就能用），彻底删除 React renderer 后再评估。

### 2.3 关键设计逐项

#### (1) 窗口与标题栏

- 现状 `createWindow()` 为自绘标题栏（`index.ts:628-631`），web 页面**没有** `-webkit-app-region: drag` 拖拽区，也没有 Windows 窗口控制按钮（`channel/web/static/css/*.css`、`templates/` 搜不到 `app-region` / 窗口控制）。
- P0 在 web 模式必须把窗口改成**系统原生边框/标题栏**：`frame: true`、`titleBarStyle: 'default'`（mac 不再用 `hiddenInset`），保留 `minWidth: 900`、`minHeight: 600`、`window-state.json` 保存/回收逻辑（`index.ts:256-315`）。否则 Windows 上窗口无法拖动/关闭。
- 标题：`page-title-updated` 现在被 `e.preventDefault()` 固定为 app.name（`index.ts:643`）；web 模式下可放开跟随页面标题（web 自己更新 title 显示未读数，`core/notify.js:12-13, 89-90`），或统一「app名 - 页面标题」。P0 建议放开以保留未读计数。
- `backgroundColor` 现为 `#0e0e10`（深色，`index.ts:631`），web 默认浅色（`core/theme.js:8-10`、`base.css:5-45`）。web 模式改为与 web 画布接近的浅色并配合 `ready-to-show`，避免白/黑闪屏。
- 缩放/全屏沿用菜单 role（`menu.ts:85-94`，`resetZoom/zoomIn/zoomOut/togglefullscreen` + `reload/toggleDevTools`），web 页面无额外处理；`BrowserWindow` 默认支持 Ctrl/Cmd +/-/0。

#### (2) 会话与认证（cookie / token / 避免重复登录）

- web 控制台认证是 **HttpOnly cookie `cow_auth_token`**：
  - 账号模式：`POST /api/account/login` 后 `web.setcookie(COOKIE_NAME, token, expires=7天, path="/", httponly=True, samesite="Lax")`（`channel/web/api/account.py:49, 385-387, 608-645`）；退出 `expires=-1` 清 cookie（`account.py:651`）。
  - 单密码模式：`POST /auth/login` 同样写 cookie（`channel/web/api/auth.py:130-166`），退出清 cookie（`auth.py:170-175`）。
  - 请求凭证读取顺序：cookie → `Authorization: Bearer`（桌面旧 `file://` 用）→ query `token`（EventSource/下载/预览用）（`channel/web/core/_common.py:323-376`，`_check_auth` 在 `412-425`）。
  - web 前端启动先 `fetch('/auth/check')`，未登录显示登录浮层（`boot.js:29-46`、`core/auth.js:255-320`）；登录成功账号模式跳 `/home`（`auth.js:182-186`）。
- **A+ 直接加载远端 origin 后，cookie 由 Electron `session.defaultSession` 正常保存/发送**：不需要桌面 `LoginGate`，不需要 localStorage token，不存在「桌面登录一次 + 网页再登录一次」。登录页就是 web 自己的账号/单密码页，注册、限流（`auth.py:33-35, 130-160`）照旧生效。
- 与 2.5.16 的衔接：
  - 2.5.16 远程模式的 token 存在 `file://` localStorage 的 `cow_auth_token`（`client.ts:314, 382-400`），切到 web 模式后该 localStorage 属于 `file://` origin，页面读不到，**默认需要重新登录一次**。
  - P1 可选迁移：旧 `remote` 首次切 `web` 时，主进程从旧 renderer 或本地存储导出 token（账号模式 `/api/account/login` 返回的 token 与 cookie 同值，`account.py:643-645`；单密码 `/auth/login` 也返回 token，`auth.py:160-165`），用 `session.cookies.set({url: server.url, name: 'cow_auth_token', value: token, httpOnly: true, sameSite: 'lax'})` 预置 cookie，实现无感迁移。注意不能把 token 放进 URL（query token 仅用于旧 file:// SSE/文件 URL）。
  - 不同服务器/端口 cookie 天然按 host 隔离；切换服务器时要 `session.clearStorageData({storages:['cookies','localstorage','cachestorage']})` 或至少清该 origin，避免旧账号残留/串号。同一主窗口只支持一个登录账号（多账号可后续用独立 `partition` 窗口，不在 P0）。
- **服务端小修（不需要发包，但建议 P1）**：`account.py:386-387`、`auth.py:163-164` 的 `setcookie` 没加 `secure`；生产是 https（`lessonbench.site:8443`），建议在 https/反代 HTTPS 时加 `Secure`，并保留 `SameSite=Lax`。另外 `_presented_token` 支持 query token 的旧通道，web 模式用不到，保持兼容即可。

#### (3) 服务器地址配置与切换

- 复用 `server.json`（`server-config.ts:22, 34-56`）：
  - 读取时校验 `http(s)://`（`normaliseUrl` 现有实现 `server-config.ts:24-32`）；web 模式要求 `https://` 或 `http://localhost/127.0.0.1`（明文 `http://192.168.x.x` 不是 secure context，`navigator.clipboard`、麦克风、Notification 会被 Chromium 拒绝，见风险）。
  - 建议 P0 新增 `mode: 'web'`，并在 `createWindow()` 之前读 `getServerConfig()` 决定加载目标；`set-server-config` IPC（`index.ts:965-975`）切换后不等后端，直接重新探测并 `loadURL`；切回 `local` 时恢复现有 `startBackend()` + renderer 重载。
- **关键坑**：web 页面里的「设置」不能改服务器地址（页面自己都在服务器上）。桌面需要**壳级入口**：
  - P0：系统菜单 / 托盘菜单加「服务器设置…」，用原生 `dialog` 或一个本地 `web-fallback.html` 小页面（file://，不依赖远端）提供「服务器地址、连接重试、切回本地模式、选择旧 remote」。未连上服务器时显示这个 fallback 页。
  - P1：fallback 页 + 错误页统一做成壳自带的本地页面（可复用现有 `StatusScreen` 的样式/文案：`components/StatusScreen.tsx`，错误码与重试逻辑在 `useBackend.ts:168-196`），显示诊断（URL、HTTP 状态、TLS 错误、`/VERSION`、日志路径、打开日志按钮 `openPath`）。
- 切换服务器步骤建议：校验 URL → 探测 `${url}/api/health` → 清旧 origin 存储/cookie（或按需保留）→ `loadURL`；失败保留在 fallback 页给出原因，不白屏。

#### (4) 离线 / 连不上服务器

- web 页面本身没有离线壳；服务器宕机时若已加载页面，后续 fetch/SSE 会失败（`send.js:885` EventSource 断线、`startPolling` 定时器继续重试 `send.js:1040-1055`）。
- 壳层兜底：
  - 加载前 `net.fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) })`（参考 `useBackend.ts:54-65`）；失败不 `loadURL`，显示 fallback 页（重试/改服务器/切本地）。
  - 监听 `did-fail-load`（现有 `index.ts:687-690` 只打日志）、`render-process-gone`（`133-140`）、`certificate-error`；网络断开时保留错误页「重试」按钮，重试成功后 `loadURL`。
  - 运行中断网不强制跳错误页（避免打断已填内容）；页面自身请求失败由 web UI 提示，恢复后用户刷新或壳在 `online` 后提示重新加载。P1 可在壳里监听 `webContents` 的加载失败并弹出非阻塞提示条桥接。
- 不自动静默切回本地模式：本地工作区与服务器是两套数据，静默切换会让教师以为数据丢失；必须由用户在 fallback 页确认。

#### (5) 版本兼容（壳版本 vs 服务端版本）

- 两个版本号互不相等：桌面壳版本来自 `app.getVersion()`（`index.ts:1046`，`desktop/package.json` 当前 `2.5.16`）；服务端 web 应用版本是仓库 `cli/VERSION`（经 `version_payload()`，`cli/update_service.py:143-154`，端点 `GET /VERSION`、`GET /api/version`，`channel/web/api/update.py:15-21`，免鉴权）。`/api/health` 只返回 `{"status":"ok"}`（`pages.py:33-40`）。
- 兼容策略（P1，P0 先只显示告警）：
  1. 壳在探测健康时顺带 `GET /VERSION`，记录服务端版本；定义**最低 web 契约版本**（例如壳内常量 `MIN_SERVER_VERSION`），低于则显示「服务器版本过旧，请先更新服务器或升级客户端」，不硬崩。
  2. 壳在 UA 或首次加载 query 上带壳版本（如 `CowAgentDesktop/2.5.17`），web 侧可识别旧壳并展示「客户端需升级」提示（web 改动零发包）。
  3. 服务端上线新页面必须保持旧壳可用的基本契约：不要改 `/auth/check`、`/api/account/login`、cookie 名 `cow_auth_token`、`/api/health`、`/api/file`、`/preview`、`/stream` 响应格式；新增字段可加不可删。
  4. 壳的自动更新走 GitHub Release feed（`updater.ts`、`docs/desktop-release.md`），与服务端 web 的「一键更新」（`core/version.js`、`api/update.py`）是两条独立链路：web 模式里页面底部的版本菜单更新的是**服务器**（`api/update.py`），壳版本必须在壳自己的入口提示。**P0 必须处理**：现在壳的更新状态通过 `webContents.send('update-status')` 给 React `updateStore`（`index.ts:1289-1292`、`renderer/src/store/updateStore.ts:118-123`），web 页面没有监听，壳更新提示会消失；P0 至少在 `did-finish-load` 或更新可用时用原生 `Notification`/对话框提示，P1 用 bridge 在 web 里显示更新横幅。

#### (6) 外部链接、站内跳转与导航白名单

- 现在 `setWindowOpenHandler` 无条件 `shell.openExternal(url)`（`index.ts:708-714`），`will-navigate` 只拦 `file:`（`716-726`）。直接加载 web 后有两个问题：
  1. web 里大量**同源** `window.open(...,'_blank')`：打开产物/预览/附件（`channel/web/static/js/workspace.js:423`、`views/artifacts.js:819`、`views/video.js:563`、`core/menu.js:427-428, 503-506`）。若仍无条件丢给系统浏览器，这些 URL 需要重新登录（浏览器没有桌面 cookie 会话），看不了。
  2. 外链（markdown `target=_blank`、`markdown.js:261`、`header.html:80-95`、`i18n`/skills 链接）应继续走系统浏览器。
- P0/P1 规则（建议抽成纯函数 + 单测，参考 `desktop/tests/frame-headers.test.cjs` 风格）：
  - `setWindowOpenHandler`：解析 URL；
    - 同源（与 `server.url` origin 相同且 http/https）→ 允许在**应用内新窗口**打开（`return { action: 'allow', overrideBrowserWindowOptions: {...安全 webPreferences, 不挂旧 preload...} }`），或对文件预览类用 `mainWindow.loadURL` 语义另议；登录后的 cookie 同 `session`，直接可用。
    - 非同源 http/https → `shell.openExternal(url)`，`deny`。
    - `file:`/`javascript:`/`data:`/`vbscript:`/自定义 scheme → `deny`（P1 深链接单独处理）。
  - `will-navigate`：只允许 `server.url` 的同源导航（含 `/auth/...`、`/api/account/...`、`/m/...`、`/classroom...` 路由；SPA 路由在 `core/router.js:27-52`，服务端 `web_channel.py` 也有回退）；其他 http/https 用 `shell.openExternal` 并 `preventDefault`；其它协议拒绝。`will-redirect` 同理（防止远端 302 把窗口带去第三方）。
  - 子窗口继承同等 `will-navigate`/`setWindowOpenHandler` 限制（在 `web-contents-created` 统一挂），且不暴露 preload。

#### (7) 下载、打印、导出 PDF

- 下载：web 侧统一走 `/api/file?path=...&download=1`（`api/files.py:292-313`，`Content-Disposition: attachment; filename*=UTF-8''...`）、`/api/export/pdf`（`api/export.py:99-131`）、产物/视频下载（`client.ts:2370-2404`、`workspace.js:783-790`）。Electron 需要：
  - P0 注册 `session.defaultSession.on('will-download')`：可选弹原生保存对话框（`item.setSaveDialogOptions`/`setSavePath`），或至少确认默认进 `下载` 目录、文件名编码正确、覆盖/取消行为正常；`Content-Disposition` 的中文名需实测。
  - 长下载/大视频（nginx `client_max_body_size 512m`、`proxy_read_timeout 3600s`，`docs/zh/channels/web.mdx:73-78`）需要进度与取消；壳可保留桌面已有的 `save-file-from-url`（`index.ts:334-395, 977`）作为 P1 bridge 的可选优化，但 web 的 `<a download>`/导航下载已够 P0 用。
- 导出 PDF：web 用服务端 Playwright（`api/export.py:23-97` `_render` + `printToPDF` 等价页面 `page.pdf`，端点 `/api/export/pdf`，`channel/web/templates/views/artifacts.html:84-87` 按钮）。服务器需装 Playwright（部署机已支持，`workbench-deploy` §2.5 有记录）。下载后由 Electron `will-download` 保存即可，**不需要**再走桌面本地的 `exportRemoteHtml`（`index.ts:517-585, 980`）——那是 2.5.16 旧 renderer 的补偿路径。
- 本地 PNG 导出（教学卡片/课件封面）目前桌面用隐藏 `BrowserWindow` 渲染（`main/export.ts`、`lib/exportImage.ts`、`CardTool.tsx:270,319`、`CoursewareTool.tsx:415`、`DictationTool.tsx:404`）；web 端只有 PDF 导出（无 `/api/export/png`）。试点需核对 web 是否有等效图片导出（`classroom-annotate.js:376` 只有批注 canvas 的 `toDataURL`）；若没有，接受降级为「浏览器打印/另存」或 P1 用 bridge 调壳导出。
- 打印：web 没有系统打印按钮时，P1 可在壳菜单加 `print` role（`webContents.print()`）；P0 浏览器式 Ctrl+P 在 Electron 中默认不弹打印（Chromium 打印预览在 Electron 不可用，需 `webContents.print`），因此 PDF 按钮优先。

#### (8) 上传 / 拖拽 / 粘贴

- web 聊天输入支持 `<input type=file>`、整页拖拽、粘贴（`static/js/chat/composer-input.js:1-130`）、知识库拖拽导入（`views/knowledge.js:657-670`），发 `multipart/form-data` 到 `/upload`（`core/channel.py:805-845`、`api/files.py:59-63`）。Electron 里这些标准浏览器 API 直接可用，不需要 `webUtils.getPathForFile`。
- 与桌面旧实现的差异：旧 renderer 会用 `getPathForFile` 拿本地绝对路径，local 后端 `_import_local_file` 直接按路径导入（`core/channel.py:805-810`、`common/_common.py:78-85` 的 `COW_DESKTOP_TOKEN` 校验）；web 页面一律上传字节。大文件上传受 nginx `client_max_body_size 512m` 限制（`docs/zh/channels/web.mdx:77`），本地模式若最终也走 web 需注意大文件；P0 远程模式接受上传。
- 拖文件到窗口的兜底：现有 `App.tsx:88-99` 的 document 级 drop 拦截是 React 的；web 自身 `composer-input.js:100-107` 只在 body 上阻止默认导航？试点需验证「拖到非上传区」不会让 Electron 导航到 `file://`——`will-navigate` 白名单会拦住（`file:` 被拒绝），P0 用导航白名单兜底。

#### (9) 语音输入 / 麦克风 / 课堂语音

- web 聊天输入框有麦克风录音：`chat/state.js:148-300` 用 `getUserMedia({audio:true})` + `MediaRecorder`，上传 `/api/voice/asr`（`api/files.py:66-120`）。
- 权限现状：壳里 `session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(true))`（`index.ts:1238`）对所有权限一律允许，对远端页面过宽；macOS 还有 `systemPreferences.askForMediaAccess('microphone')` 仅由旧 renderer 通过 IPC `mic-request-access` 触发（`index.ts:1244-1253`、`preload.ts`），web 页面不会调它。
- P0/P1：
  - 权限处理器按 origin + 权限白名单：只对 `server.url` 的 origin 放行 `media`、`notifications`、`clipboard-sanitized-write` 等必要项，其余拒绝；macOS 在 `media` 请求里调用 `askForMediaAccess('microphone')`（需 `Info.plist` 已带 `NSMicrophoneUsageDescription`，检查打包配置）。
  - 录制结束的 `<audio>` 播放、TTS 音频（`api/files.py:123-175`、`render.js:553-665`）需要自动播放策略：Electron 默认允许或首手势后；试点验证。
  - 「课堂语音」目前 `channel/web/static/js/views/classroom.js` 和桌面 `ClassroomPage.tsx` 没有麦克风/录音，只有听写播放器的 `<audio>` 播放；若后续课堂加语音，走同一 `media` 权限与 bridge 即可。

#### (10) 通知 / 托盘 / 右键菜单 / 快捷键 / 单实例 / 防休眠 / 深链接

- **通知**：web 用浏览器 `Notification` API（`core/notify.js:64-112`），需要 `notifications` 权限（当前 blanket allow 会放行，但应收紧）；`document.hasFocus()` 判断窗口是否聚焦（`notify.js:83-87`）。问题：壳的 close-to-tray 把窗口 `hide()`（`index.ts:768-774`），此时 `window.focus()` 不会把隐藏窗口显示出来，通知点击可能不弹回窗口，也没有 session 跳转。
  - P1 最小 bridge：`web-preload.ts` 暴露 `window.cowDesktop.notify({title, body, sessionId, silent, force})` → IPC `notify`（复用 `index.ts:1138-1174`，已有「点击显示窗口 + `open-session`」）；web `core/notify.js` 检测到 `window.cowDesktop?.notify` 优先走壳；主进程通知点击通过 preload `postMessage` 或 `webContents.send` 回页面，web 监听并 `broadcastOpenSession(sid)`（已有 `core/notify.js:68-70`、`chat/send.js`、`scheduler-notify.js`）。托盘未读数/红点同理（P1）。
  - P0：即使不 bridge，也要确认 `Notification.permission` 在 Electron 中为 granted、后台通知能弹出（`index.ts:1238` 已允许）；点击聚焦行为记为已知降级。
- **托盘**：`createTray`（`main/tray.ts`）在 Windows/Linux 创建，菜单 Show/New Chat/Quit；New Chat 现在 `webContents.send('menu-action', 'new-chat')`（`tray.ts:45-52`），web 页面不监听。P0 在 web 模式把 New Chat 改为 `mainWindow.loadURL(`${server.url}/`)`（或 `/home`），P1 通过 bridge/路由映射。
- **应用菜单/快捷键**：`main/menu.ts` 的 New Chat(Cmd/Ctrl+N)、Settings(Cmd/Ctrl+,)、View Logs（`menu.ts:35-110`）目前发 `menu-action` 给 React（`App.tsx:215-231`）。web 模式 P0 要把动作映射为 `loadURL(server.url + '/')`、`'/settings'`、`'/logs'`（对应 `core/router.js:27-52` 的 `ROUTE_PATHS`：chat 为空、config=`settings`、logs=`logs`、home=`home`）；Edit/View/Window 的 role 快捷键保留。**当前没有 `globalShortcut`**（全局快捷键），也没有 `powerSaveBlocker`（防休眠），所以不存在迁移损失；若课堂/长任务需要防休眠，作为 P1 新增能力（壳在 web 模式按需 `powerSaveBlocker.start('prevent-app-suspension')`）。
- **单实例**：`index.ts:1176-1187` 已有 `requestSingleInstanceLock()`，第二实例聚焦已有窗口；保留。P1 可在 `second-instance` 解析 argv URL 做深链接。
- **深链接**：当前**完全没有** `setAsDefaultProtocolClient` / `open-url`（全仓 grep 无）。作为 P1 新能力：注册 `cowagent://`（或 `lessonbench://`），mac `open-url`、win `second-instance` 解析后映射到 web 路由（`/classroom?path=...`、`/progress` 等）；注意不要破坏现有单实例聚焦。
- **右键菜单**：现有 `context-menu`（`index.ts:728-765`）给图片「另存/复制」、可编辑区撤销/剪切/粘贴、选中文字复制；web 页面同样适用，P0 保留即可；图片另存/复制走自定义 IPC 读 URL（`fetchImageBuffer` 支持 http(s) + data:`index.ts:223-260`），但 URL 可能带鉴权依赖 cookie，需确认 `net.fetch` 使用 defaultSession（是，`net.fetch` 默认 session）能带 cookie；P1 校验 srcURL 属于 server origin 防任意 URL。
- **关闭到托盘**：`mainWindow.on('close')`（`index.ts:768-774`）保留；web 页面里点退出登录只清 cookie，不退出壳；真正退出走菜单/托盘 `isQuitting=true`（`index.ts:1309-1314`）。

#### (11) 主题 / 语言同步

- web 主题：`localStorage` 键 `cow_theme` / `cow_theme_id` + 服务端 `/api/themes`（`core/theme.js:8-10`、`core/themes.js:9-15`、`channel/web/api/themes.py`）；深浅色和自定义主题都由页面控制，主题文件夹与桌面共用（`<workspace>/system/themes`，`main/themes.ts:59-62`）。
- 切到 web 模式后 localStorage 属于服务器 origin，用户之前在桌面 `file://` 选的主题/语言偏好不会带过去（桌面主题默认 `system` 跟随系统，`useTheme.ts:32-37`；web 默认浅色 `core/theme.js:8-10`）。P0 接受「首次有默认值」；P1 可选 bridge 读取桌面偏好并通过 query（`?theme=dark&lang=zh`）或 web 设置初始值，或主进程设置 `nativeTheme.themeSource`；`nativeTheme` 目前未使用。
- 壳侧原生文案（菜单/托盘/对话框）仍是硬编码英文（`main/menu.ts`、`main/tray.ts`），与页面语言无关；P1 可按 `app.getLocale()` 或 bridge 上报语言统一；窗口背景色跟随浅色/深色（见 §2.3(1)）。
- 语言偏好 web 存 `localStorage`（`core/i18n.js` 大量 `localStorage`），并同步到后端 config 的 language 字段（设置页 `config_language`）；壳不需要介入。

#### (12) 更新

- 壳更新：`initUpdater` + 启动 5s 后首次检查、每 4 小时轮询（`index.ts:1289-1292`）、`updater.ts`（GitHub Release feed、China mirror fallback、mac 未签名不能自动装，见 `docs/desktop-release.md`）。web 模式下没有 React `NavRail`/`UpdateBanner`，P0 需加壳级提示（原生 Notification/`dialog.showMessageBox` 引导打开下载页/退出安装），P1 做 bridge 横幅；`update-install` 前要 `isQuitting=true` 并 `stopSync()` 后端（`index.ts:1108-1134`）——web 模式远程没有本地后端，需空安全（`pythonBackend?.stopSync()` 已有空判断）。
- 服务端更新：web 侧版本行（`core/version.js:80-151`）调 `/api/update/check`、`/api/update/start`，更新的是服务器安装（`api/update.py`）；在桌面 web 模式里建议保留（教师/管理员可能借此更新服务器），但与壳更新要区分文案，避免用户以为点了就更新客户端。P1 可由 web 检测 `window.cowDesktop` 后隐藏或改文案。

#### (13) 崩溃日志

- 现有 `initDesktopLogging()`（`index.ts:44-151`）把 main 的 `console.*`、`uncaughtException`/`unhandledRejection`、`render-process-gone`/`child-process-gone` 写进 `~/.cow/run.log`，并启动 `crashReporter`（本地 minidump，不上传）。它与加载哪个页面无关，**web 模式继续保留**。
- web 页面自己的 `console-message` 现有监听（`index.ts:682-685`）继续写 `[renderer:*]`；`did-fail-load`（687-690）要升级为错误页触发；建议 web 模式把 `console` 错误也写日志用于排障，但注意日志量（现有 5s/20 条限流仅限 crash log）。

#### (14) 安全边界（重点）

- **绝不把旧 `preload.ts` 挂给远端页面**：它暴露 `getDesktopToken`、`openPath`/`revealPath`（任意本地路径）、`selectDirectory/File`、`saveFileFromUrl`（主进程 `net.fetch` 任意 http(s) URL）、`exportRemoteHtml`（下载任意 URL 到临时文件并渲染）、`httpRelay`（通用 HTTPS 代理）、`setServerConfig`、`setAppIcon`、`setAppTitle`、主题导入、`screenshot-capture`、`window-*` 等（`desktop/src/main/preload.ts` 全文）。远端页面一旦有 XSS（markdown/artifact/自定义主题/第三方内容），等于把本地文件系统和任意进出网络交给页面。
- P0 web 模式创建窗口时**不传 preload**（或传一个只含只读信息的最小 preload，P1 再逐步加方法）；`contextIsolation: true`、`nodeIntegration: false`，建议加 `sandbox: true`（P1 bridge 需要 IPC 时仍可 sandbox + preload 白名单）。子窗口同样不挂旧 preload。
- P1 `web-preload.ts` 原则：
  - 只暴露 `window.cowDesktop`（而非 `electronAPI`），方法白名单：`platform`、`shellVersion`、`notify`、`setBadge`、`openExternal`（仅 http/https）、`getUpdateState`/`onUpdateStatus`、`restartToUpdate`、可选的 `pickSavePath`；**不暴露**任意路径读写/打开、通用网络代理、服务器配置修改。
  - 每个 `ipcMain.handle` 校验 `event.senderFrame.url` 的 origin 等于当前 `server.url`（注意登录页也在同源）；参数校验类型/协议/大小；主窗口与子窗口区分。
  - 如果未来本地 web 控制台也要用 bridge，可放开 `revealPath` 但限制路径在本地工作区根内（服务端已有 `_is_path_allowed` 逻辑可镜像），绝不接受远端服务器返回的任意路径对本地执行。
- 导航白名单 + 外链系统浏览器 + 拒绝 `file:`/`javascript:`/`data:` + 拒绝 `will-attach-webview`（A+ 不用 webview）+ 禁止 `webSecurity: false`。
- 权限白名单（§2.3(9)）；`setPermissionCheckHandler` 与 `setPermissionRequestHandler` 一起按 origin 限制。
- 证书：默认校验系统信任链；自签名/内网证书走 `certificate-error` 显式提示用户确认（不要 `event.preventDefault()` 无条件信任）；`app.on('certificate-error')` 记录日志。mixed content：https 页面里若引用 http 图片/资源会被拦截，提示用户用 https。
- CSP：目前 web 页面没有全站 CSP（只有 `/api/themes/asset`、guest、preview 局部有，`api/files.py:475,491,496`、`api/guest.py:174,197-200`、`api/themes.py:355`）。加载到 Electron 后建议 P1 在 nginx/服务端加 CSP（注意页面有大量内联脚本/样式与 vendor 脚本，先 Report-Only；`chat.html:13-24` 引本地 vendor，无外网 CDN 依赖，但 markdown 图片可能外链需 `img-src https: data: blob:`）。也可用 `session.webRequest.onHeadersReceived` 在壳层注入 CSP（只对顶层文档）。
- Cookie 安全：`HttpOnly`+`SameSite=Lax` 已有，缺 `Secure`（服务端加）；不要在 web 模式把 token 放 URL 或暴露给页面 JS。
- 隐私：错误页/日志不要打印 token/cookie；`server.json` 只存 url。

#### (15) 壳更新与「最低壳版本」对 web 的影响

- 服务端更新（部署 web）不受壳版本阻塞；但如果 web 使用了旧壳没有的 bridge API，必须 feature-detect（`if (window.cowDesktop?.notify)`），旧壳自动降级；不要写 `window.cowDesktop!.xxx` 硬依赖。
- 壳更新通过 GitHub release，win 自动、mac 手动；web 模式若发现壳版本过旧，web 只能提示（通过 UA 里的壳版本），不能替用户升级壳。

---

## 3 桌面独有能力清单与处置

| 能力 | 现有实现位置 | web 模式下的处置 | 阶段 |
|---|---|---|---|
| 本地模式（内置 Python 后端、本地 config/密钥、本地工作区） | `main/python-manager.ts`、`index.ts:811-855`、`Settings BasicSettings.tsx:57-115` | 保留在 `mode: 'local'`，继续加载打包 renderer；web 模式是服务器模式，设置里的服务器地址由壳级入口管理 | P0 保留；P2 可选本地也加载 `localhost` web |
| 登录门 / 首次引导向导 | `components/LoginGate.tsx`、`OnboardingWizard.tsx`、`App.tsx:103-178,234-255` | web 有登录页（账号/单密码/注册，`auth.js`）；**web 没有桌面式首次引导向导**，首次配模型需进 web「设置 → 模型」；P1 可在 web 加轻量引导或接受 | P0 接受 web 登录；P1 视需要补引导 |
| 本地文件操作：`openPath`、`revealPath`、`getPathForFile`、`selectDirectory/File` | `index.ts:993-1022`、`WorkspacePanel.tsx:106-117,210-220`、`ArtifactPreview.tsx:137-142,241`、`MessageBubble.tsx:117-118`、`artifactDownload.ts` | 远端页面拿不到本地路径；web 端「在文件夹显示」在远程服务器上本来就是隐藏的（`/api/config` 返回 `can_reveal_files: _can_reveal_in_file_manager()`，`api/config.py:165`，非 loopback 为 false，`core/_common.py:63-75`）。降级为「下载/浏览器新窗口打开」（web 已有 `/api/file?...&download=1`、`window.open`） | P0 接受降级；P1 bridge 仅在 local web 场景考虑 |
| 本地导出 PNG/PDF（隐藏窗口渲染） | `main/export.ts`、`index.ts:898-938, 517-585`、`lib/exportImage.ts`、`CardTool.tsx`、`CoursewareTool.tsx`、`DictationTool.tsx` | web 有服务端 `/api/export/pdf`（Playwright，`api/export.py:99-131`）可替代 HTML→PDF；**PNG 导出（卡片/课件）web 暂缺**，需试点确认能否用打印/截图替代，或 P1 bridge 保留 `export-remote-html` 能力（需校验 URL 限定 server origin） | P0 核对；P1 决定补 PNG 或接受降级 |
| 区域截图发送到对话框 | `main/screenshot.ts`、`ChatInput.tsx:700-741,1088-1100` | web 没有系统级框选截图；接受缺失（用户可粘贴/上传截图）；P1 可选 bridge `screenshot-capture` | P0 接受；P1 可选 |
| 课堂批注/记录预览 | 桌面 `ClassroomPage.tsx`、`ClassroomAnnotator.tsx`；web `views/classroom.js`、`views/classroom-annotate.js`、`api/classroom.py` | web 已有课堂、批注、记录（2.5.16 已含） | 直接用 web |
| 托盘（Show/New Chat/Quit） | `main/tray.ts` | 壳保留；New Chat 改成加载 web `/`（P0）或 bridge 路由（P1）；mac 本来无托盘 | P0 最小修 |
| 应用菜单/快捷键（New Chat/Settings/Logs/Reload/Zoom/Fullscreen） | `main/menu.ts` | 壳保留；动作映射 web 路径（`/`、`/settings`、`/logs`）；Edit/Window/View role 保留 | P0 |
| 系统通知（任务完成/定时提醒/课程提醒） | 桌面 `index.ts:1138-1174` + `lib/taskNotify.ts` + `usePushPoll.ts`；web `core/notify.js` + `scheduler-notify.js` | web 自有浏览器通知；P0 可用但隐藏到托盘时点击聚焦弱；P1 bridge 走壳 `notify` 并支持点击打开会话 | P0 基本可用；P1 bridge |
| 自动更新 | `main/updater.ts`、`renderer/store/updateStore.ts`、`NavRail.tsx`、`UpdateBanner.tsx` | 壳保留 updater；**web 模式下原 React 更新 UI 消失**：P0 用原生提示/对话框，P1 bridge 横幅；mac 仍只能手动装 | P0 必须补提示入口 |
| 本地模式入口 / 服务器切换设置 | `Settings basic`、`server-config.ts` | web 设置页不能改壳的服务器地址；P0 加壳级 fallback/菜单「服务器设置」；P1 完善错误页/切换 | P0 |
| 主题（深浅/自定义主题） | 桌面 `useTheme.ts` + `main/themes.ts`；web `core/theme.js`、`core/themes.js`、`api/themes.py` | web 自带主题选择，主题目录共用；localStorage 偏好不迁移（首次用默认），P1 可桥接/URL 参数 | P0 接受；P1 同步 |
| 语言 | 桌面 `i18n.ts`；web `core/i18n.js` | web 自带中/繁/英切换；偏好不迁移；壳原生文案可 P1 跟随 | P0 接受 |
| 自定义页面 `/m/:id`、菜单编辑 | 桌面 `CustomPage.tsx`、`MenuEditor.tsx`；web `menu-editor.js`、`core/menu.js`、`api/menu.py` | web 全有，共用 `/api/menu`；menu 里 URL `open: tab` 在 web 走 `window.open` → 壳外链规则需把同源留在应用内、外链开系统浏览器 | P0 验证 |
| 工作区面板（预览/编辑/下载） | 桌面 `WorkspacePanel.tsx`、`FileTree/FilePreview/FileEditor`；web `workspace.js`、`doc-editor.js`、`api/files.py`、`api/workspace` | web 全有且支持 docx/pptx 预览（`api/office_preview.py`）；编辑写服务器工作区；`reveal` 远程隐藏 | 直接用 web |
| 分享页 / 访客页 | 桌面 `pages/settings/shares/*`；web `views/shares.js`、`api/guest.py` | web 已有 | 直接用 web |
| HTTP relay / 应用图标/标题运行时设置/Windows 快捷方式修复 | `main/http-relay.ts`、`main/app-icon.ts`、`index.ts` IPC | 属于桌面扩展/运维；web 模式 P0 不需要；P1 按需保留在壳菜单/桥，不暴露给远端页 | P1/不做 |
| 单实例 | `index.ts:1176-1187` | 保留；P1 扩展深链接参数 | P0 保留 |
| 防休眠 / 全局快捷键 | **当前无实现**（无 `powerSaveBlocker`/`globalShortcut`） | 不是迁移损失；需要时 P1 新增壳能力（可按 web 请求或设置开关） | P1 可选 |
| 深链接 | **当前无实现** | P1 新增 `setAsDefaultProtocolClient` + `open-url`/`second-instance`，映射 web 路由 | P1 |

---

## 4 分阶段落地计划

### P0 试点（1 个工作日级 spike，仅开发/内测，不面向全体教师）

目标：证明「Electron 壳直接加载 `https://lessonbench.site:8443`」在 Windows/mac 上核心链路可用，并暴露必须补的桥。

**改动范围（全部在 `desktop/src/main/**`，P0 不改 web 页面、不改 renderer React）**：
1. `server-config.ts`：`ServerConfig.mode` 增加 `'web'`（保留 `'local' | 'remote'`）；`normaliseUrl` 校验 http(s)，web 模式额外提示/拒绝非 https 且非 localhost 的地址；`server.json` 路径不变（`userData/server.json`）。
2. `index.ts`：
   - 启动时读 `getServerConfig()`；`mode === 'web'` 走新分支 `createWebWindow()`，不调用 `startBackend()`（也无需 `pythonBackend`）；保留 `initDesktopLogging`、`applyCachedAppIcon`、`initUpdater`、单实例、托盘、`buildAppMenu`、`setupScreenshotIPC` 等无害初始化。
   - `BrowserWindow` web 模式参数：原生边框（`frame: true`、`titleBarStyle: 'default'`）、浅色 `backgroundColor`、`minWidth/minHeight`、`webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }`（**不传 preload**）。开发期可允许 `?spike=1` 或环境变量 `COW_DESKTOP_WEB_URL` 覆盖地址，便于不写 `server.json` 也能测。
   - 加载前探测 `${url}/api/health`（3s 超时）；成功 `loadURL(url)`；失败加载本地 fallback 页（见下）。
   - 导航/新窗口/外链/下载的 P0 规则见 §2.3(6)(7)（抽纯函数便于单测）。
   - 菜单/托盘动作在 web 模式下改为 `loadURL(server.url + route)`；`server-config` IPC 切换 `web`/`local`/`remote` 后重新加载对应界面。
   - 更新提示兜底：`updater` 状态在 web 模式下没有 renderer 监听时，至少用 `Notification`/`dialog` 告知新版本（或 P0 先用壳菜单「检查更新」触发原生对话框）。
   - fallback 本地页 `desktop/resources/web-fallback.html`（file://，无 Node）：显示服务器地址、探测错误、重试、切换服务器/本地模式、打开日志目录（走一个小 IPC 或复用现有 `open-path`，只允许日志目录）。若嫌 P0 大，可先做成菜单弹出的原生 `dialog` 输入 URL + 错误提示，但错误页/重试体验差，建议直接做小 HTML。
3. 单测（`desktop/tests/`，沿用现有纯函数测试方式）：URL origin 匹配/外链判定、下载/导航允许表、`server.json` 读写兼容（`local/remote/web`）。

**P0 验证清单（手动为主，Windows + macOS 各一遍）**：
- [ ] 启动直接进 web 登录页；账号登录后跳 `/home`；重启壳仍保持登录（cookie 持久化）。
- [ ] 单密码模式登录、退出登录（cookie 清掉、回登录浮层）、切换账号/服务器不串号。
- [ ] 对话：新建、发送、SSE 流式逐字输出、停止生成、后台多会话并行、刷新历史分页。
- [ ] 上传：输入框选文件、整页拖拽、粘贴图片、知识库导入（≤ 50MB 与接近 nginx 上限各一）；上传大文件有进度。
- [ ] 产物/工作区预览：HTML 预览（sandboxed iframe）、docx/pptx 预览、PDF、图片、编辑保存；`window.open` 打开的预览在应用内新窗口而不是跳系统浏览器（同源规则）。
- [ ] 课堂：进入课堂播放课件/听写单、翻页、批注、退出生成记录；听写音频播放。
- [ ] 教学计划：`/progress` 显示周计划、新建/拖动/复制周/从课表生成/周复盘（这是本轮缺口，确认 web 版在桌面壳内正常）。
- [ ] 下载：产物「下载」、视频下载、PDF 导出（`/api/export/pdf`）→ 保存到本地、中文文件名正确、取消/覆盖正常。
- [ ] 外链：markdown 里的外部链接、菜单自定义 URL `open: tab` 的外链 → 系统浏览器打开；同源产物链接留应用内。
- [ ] 通知/托盘：窗口失焦时任务完成通知、点击通知（P0 记录是否能把隐藏窗口唤起）、托盘 Show/New Chat/Quit、关闭窗口到托盘、第二实例聚焦。
- [ ] 更新提示：壳检查更新在 web 模式下有可见提示（原生通知/对话框）；菜单「检查更新」可用。
- [ ] 网络切换：拔网/停服务器后重试进入 fallback 页、恢复后重试成功；启动时服务器不可达显示错误页不白屏。
- [ ] 窗口：拖动/最大化/全屏/缩放 Ctrl+±/0、最小尺寸、重启恢复窗口位置；mac 红绿灯、Windows 标题栏与系统菜单正常。
- [ ] 麦克风：点击麦克风首次弹系统授权（mac 验证 TCC 提示），录音上传 ASR 成功；拒绝授权有提示。
- [ ] 安全：外链/恶意 `javascript:`/`file:` 被拦；页面内无 `window.electronAPI`（P0 无 preload）；DevTools 可见 `contextIsolation` 生效。
- [ ] 日志：`~/.cow/run.log` 同时有主进程启动/加载日志和页面 console/失败日志。

**P0 是否需要发壳包（2.5.17）**：**需要**。P0 改动全部在 `desktop/src/main/**`，按 `AGENTS.md` 分层必须发 Electron 包才能在教师机上生效。建议：
- 我方可先在本地 `cd desktop && npm run dev` / 本地打包验证，不对外；
- 试点确定后发 **2.5.17**（win exe + mac dmg/zip），`server.json` 默认仍 `local`/`remote` 旧行为，只有把 `mode` 设为 `web`（或设置页开关）才启用；这样 2.5.16 用户不受影响，可随时切回。
- mac 未签名：试点用户需手动下 dmg 覆盖安装，自动更新依旧装不上（`docs/desktop-release.md`）。

### P1 补齐桥接/迁移（约 3–5 人日，壳发一次 2.5.18，web 改动随时随服务端上线）

1. 新建 `desktop/src/main/web-preload.ts`（只暴露 `window.cowDesktop`）+ `index.ts` 里所有 IPC 校验 `event.senderFrame.url` origin；web 侧 `core/notify.js`、`core/version.js`、`workspace.js`、`artifacts.js` 等做 feature-detect 渐进增强：
   - 通知走壳 `notify`，点击唤起隐藏窗口并定位会话（`broadcastOpenSession` / `scheduler-notify.js` 已有点击跳会话逻辑，可接桥）；托盘未读/红点（`tray.ts` 可加 `setTitle`/tooltip）。
   - 壳更新状态注入 web 顶部横幅（替代原 `UpdateBanner`），支持下载/安装；壳版本与最低服务端版本提示（读 `/VERSION`，UA 带壳版本）。
   - 若决定保留：区域截图、PNG 导出、保存对话框；否则在 web 明确接受降级文案。
2. 壳级「服务器设置」与错误页完善：原生菜单/托盘入口 + 本地错误页（重试/切换服务器/切本地、证书错误详情、打开日志）；切换服务器清 origin 存储；可选旧 token 预置 cookie 实现无感登录迁移。
3. 菜单/托盘/快捷键映射与深链接：`menu-action` 路由表（new-chat `/`、settings `/settings`、logs `/logs`）、`setAsDefaultProtocolClient`、`open-url`/`second-instance`、窗口标题/托盘语言。
4. 主题/语言初始值同步（query 或 bridge）；窗口深色/浅色背景跟随；`nativeTheme`。
5. 服务端配合（都在 `channel/web/**`，改完部署即可，不发包）：
   - cookie 加 `Secure`（https 时）；可选 `GET /VERSION` 增加 `min_shell_version` 字段；
   - 页面识别 `window.cowDesktop`（壳版本、主题、通知桥）；
   - 确认 `GET /VERSION`、`/api/health`、`/auth/check`、`/api/account/login` 契约写进 README/测试；
   - web 侧补首次模型配置引导（若杰哥认为需要）或维持设置页配置；
   - 核对 PNG 导出/打印/区域截图降级文案；检查桌面 web 模式下「隐藏服务器更新行」还是改文案。
6. 更新 `server-config` 设置 UI：现有 `BasicSettings.tsx:57-115` 的 local/remote 开关保留给本地/旧 remote；web 模式入口在壳级；P1 可把服务器设置同时暴露到 web 设置页（通过 bridge 调壳，仅桌面有效）。

### P2 默认走 web 版、冻结/精简 renderer（约 2–3 人日 + QA）

1. 新版本把 `remote` 默认迁移为 `web`（或首次启动检测 `remote` 提示/自动切换）；新装用户服务器模式默认 web；`local` 保持旧 renderer。
2. 冻结桌面 React 功能开发：新教学功能只写 `channel/web/**`；`desktop/src/renderer/src/pages` 只修阻断性 bug；`docs/plans` 与 `AGENTS.md` 更新「改 UI 默认只改 web」。
3. 精简打包：
   - 第一阶段保留旧 renderer 作为 `local` + 回滚兜底，但可拆分构建/压缩资源（`desktop/vite.config.ts:62` 的 `publicDir` 指向 `../channel/web/static`，注意桌面 renderer 也打包了静态资源/字体）。
   - 第二阶段评估「本地模式也加载 `http://127.0.0.1:<port>` web 控制台」（`server-config` 的 local 分支先探测本地 `/api/health` 再 `loadURL`），若通过验证则可移除大部分打包 React 页面（保留最小 fallback/preload/窗口壳），包体积与构建时间显著下降。
4. 回滚开关与风险：
   - `server.json` 保留手动切回 `remote`/`local` 的能力（至少保留到 P2 后 1–2 个版本）；
   - 壳包升级 `allowDowngrade=false`（`docs/desktop-release.md`），不能靠自动更新降级；回滚方案是发布新壳版本或让用户手动改 `server.json`（提供菜单入口），所以 P2 前需确保 fallback 页可切换到旧 UI；
   - 服务端部署回滚用上一版镜像/`deploy_remote.sh`，不影响壳；壳版本与服务端版本双向兼容窗口至少保留 2 个版本。

---

## 5 风险与验收

### 5.1 风险清单

| 风险 | 具体表现 | 缓解 |
|---|---|---|
| Windows / mac 差异 | 自绘标题栏在 web 无拖拽区/按钮；mac 红绿灯与 TUN 通知；Windows AppUserModelID（`index.ts:177`）决定通知能弹；mac 通知权限/TCC | web 模式用原生 frame；保留 AppUserModelID；P0 双平台清单实测；mac 首次装需右键打开 |
| 登录 cookie / 会话 | cookie 无 `Secure`；切服务器旧 cookie 残留；`file://` 旧 token 不通用；外部浏览器打开同源文件没会话 | 服务端加 Secure；切换时清 storage；P1 可预置 cookie；同源文件开应用内窗口；外链例外 |
| 证书 / 混合内容 | 自签名或内网 http；https 页面引 http 资源被拦；企业代理 MITM 证书不受信 | 只用系统信任链，`certificate-error` 给明确文案 + 用户确认；要求 https 或 localhost；文档说明企业代理信任 |
| secure context | `http://192.168.x.x` 下 `getUserMedia`、`navigator.clipboard`、`Notification` 不可用（Chromium 限制） | `server-config` 对非 https 非 loopback 警告/拒绝 web 模式；只支持 https 或本机 |
| 麦克风 / 录音（含后续课堂语音） | `setPermissionRequestHandler` 当前全放行（`index.ts:1238`）安全过宽；macOS 需 `askForMediaAccess`（`index.ts:1244` 仅旧 renderer 调用）；录音自动播放策略 | P0 收紧为 origin 白名单 + media 分支调 `askForMediaAccess`；P0 清单实测 |
| 文件下载目录 | Electron 默认下载到系统下载目录无提示；中文文件名、大文件、取消、覆盖 | `will-download` 配置保存对话框或默认目录；实测 `Content-Disposition`（`api/files.py:312-313`）；P1 可选桥接保存对话框 |
| 打印 / 导出 PDF | Electron 不支持浏览器打印预览；web 用服务端 Playwright 导出 PDF，需服务器装依赖/超时；PNG 导出缺失 | PDF 走 `/api/export/pdf`（`api/export.py`）当普通下载；P1 菜单加 `print` role；P0 明确 PNG 降级 |
| 离线 / 服务器宕机 | 启动失败白屏；运行中断网 SSE 断线、按钮报错；自动切本地会误以为丢数据 | 壳探测 + 本地错误页（重试/切服务器/切本地由用户确认）；保留页面在线提示；日志可查 |
| 企业网络 / 代理 | 代理拦截、证书不信任、8443 端口受限、备案前 80/443 被拦 | 沿用系统代理设置；保留 URL 可改；文档说明 https/端口 |
| 自动更新 | web 模式旧 React 更新 UI 消失；壳 feed 与服务器更新混淆；mac 不能自动装 | P0 原生提示兜底 + 菜单检查更新；P1 web 横幅；文案区分「客户端/服务器」；mac 保持手动 dmg |
| 包体积 | P2 前仍需带完整 React renderer + 静态资源；`publicDir` 已复制 `channel/web/static`（`vite.config.ts:62`） | P2 后按需删减/拆分；P0/P1 不改体积 |
| 安全 | 旧 preload 暴露危险 IPC；远端页面 XSS；导航被带到第三方；权限全放行；无 CSP | P0 不给远端挂旧 preload、导航白名单、权限收紧；P1 最小 bridge + IPC 校验 origin/参数 + CSP Report-Only；服务端 cookie Secure |
| 版本兼容 | 新 web 依赖新桥/新接口，旧壳报错；服务端接口删除改坏旧壳 | 契约测试；feature-detect；最低壳/服务端版本提示；`/VERSION` 读取；不删旧接口 |
| Win7 遗留构建 | 仓库另有 Electron 22 的 Win7 legacy 构建（`updater.ts` 检测 NT 6.x、`docs/desktop-release.md`），web 新脚本/CSS 未必兼容 | 明确 Win7 legacy 不支持 web 模式（保持本地旧 UI），或单独验证；见 §6 决策项 |
| 双份菜单/主题/i18n 残留 | MenuEditor 仍共享 `/api/menu`，字段差异（如 `open`）由两端解释；主题/i18n 双份 | P2 冻结 renderer 后自然收敛；`api/menu.py` 保持向后兼容 |

### 5.2 验收用例清单

**手动验收（P0 必需）**：见 §4 P0 清单（登录/对话/流式/上传/预览/课堂/教学计划/下载/外链/通知托盘/更新/断网/窗口/缩放全屏/麦克风/安全/日志）。

**可自动化部分（先做低成本）**：
- `desktop/tests/*.test.mjs`（现有 jsdom/node 纯函数测试，如 `frame-headers.test.cjs`、`remote-export.test.mjs`）：新增 `server-config` 模式/URL 校验、origin 白名单、菜单路由映射、cookie 预置参数、错误页 URL 构造的纯函数单测；`cd desktop && node --test tests/`（按仓库现有脚本）。
- `tests/` pytest：服务端契约测试（`/api/health`、`/VERSION`、`/auth/check`、账号登录 Set-Cookie 属性、`/api/export/pdf` 路由注册、`/api/teaching/plans*`），以及 `scripts/teacher_smoke.py` 端到端（隔离 HOME，不碰真数据）作为 web 回归。
- P1 如引入 Electron 自动化，可用 Playwright 的 Electron 支持做最小启动冒烟（加载 `lessonbench` 登录页/did-finish-load/外链拦截），不作为 P0 门槛。

### 5.3 工作量估算

| 阶段 | 内容 | 估算 |
|---|---|---|
| P0 | 壳 web 模式 + 导航/下载/权限/错误页/菜单托盘/更新兜底 + 单测 + 双平台手动清单 | 1–2 人日（开发+自测），不含发版 |
| P1 | 最小 preload bridge + 通知/更新/托盘/主题/版本兼容 + web 侧 feature-detect/契约 + cookie/证书/设置入口完善 | 3–5 人日 |
| P2 | 默认切换、冻结/精简 renderer、本地 web 评估、回滚演练、双平台 QA | 2–4 人日（视是否删除 React renderer 而定） |
| 发版 | 2.5.17 试点包 + 2.5.18（P1）+ P2 包；mac 手动安装说明 | 每次 0.5 人日 + CI 等待 |

### 5.4 需要杰哥决定的问题

1. **模式默认与迁移**：2.5.17 试点是否只做 opt-in（`server.json` 写 `mode: "web"` / 设置开关），老 `remote` 用户何时自动迁到 `web`？新装用户服务器模式是否默认 web？
2. **本地模式最终形态**：P2 是否把本地模式也改为加载 `http://127.0.0.1:<port>` web 控制台并删除打包 React renderer？还是本地模式永久保留旧 UI？
3. **桌面独有能力的去留**：区域截图、PNG 卡片/课件导出、本地文件 `reveal/openPath`、首次引导向导，哪些必须保留（P1 桥接/在 web 重做），哪些可以接受降级/去掉？
4. **更新体验**：web 模式下壳更新用什么形式（原生通知/对话框 vs web 内注入横幅）？页面底部的服务器一键更新行在桌面端保留、改文案还是隐藏？
5. **服务器地址与 HTTPS**：是否把 `https://lessonbench.site:8443` 作为壳内默认地址（还是只让用户手填）？是否强制 https（拒绝局域网 http，因为麦克风/剪贴板/通知需要 secure context）？ICP 备案切 443 后壳是否要兼容旧 8443 配置？
6. **Win7 legacy 构建**：Electron 22 的 Win7 包是否继续支持，且是否支持 web 模式？（建议明确 Win7 只保留本地旧 UI，不承诺 web 版。）
7. **登录迁移**：2.5.16 remote 用户切 web 时是否接受重新登录一次，还是要求 P1 用旧 token 预置 cookie 做无感迁移？
8. **发布时间**：是否批准发 2.5.17 试点包（win 自动更新、mac 手动 dmg），以及试点教师名单/回滚联系人。

---

## 6 结论与立刻可做的事

### 6.1 推荐做法

- **架构**：选 **A+**——服务器模式主窗口 `loadURL(server.url)` 加载 web 控制台；本地模式暂留现有打包 renderer；P0 不挂旧 preload，P1 用独立最小 `web-preload.ts` + `window.cowDesktop` 桥接；P2 默认切 web 并逐步冻结/精简 renderer（可进一步把本地模式也接到本地 web）。
- **为什么**：服务端改 UI 即同步，彻底消除「教学计划只在 web」这类缺口；壳只维护桌面能力，长期可减少一套 React 代码与分包成本；web 已经具备登录/租户/流式/上传/产物预览/课堂/周计划/PDF 导出/菜单/主题等绝大部分能力。
- **必须先解决的三件事**：① web 模式窗口改原生标题栏（否则 Windows 无法拖动/关闭）；② 不挂旧 preload、导航/外链/权限/下载按 origin 白名单；③ web 模式下壳更新提示不能消失（原 React `UpdateBanner` 不在页面里）。

### 6.2 第一步做什么

1. **P0 试点 spike（开发机，约 1–2 天）**：在 `desktop/src/main/**` 加 `mode: "web"` + 原生窗口 + health 探测/fallback 页 + 导航/外链/下载/权限规则 + 菜单托盘路由 + 更新兜底，按 §4 P0 清单在 mac/win 各过一遍，记录必须桥接项。
2. **P0 期间发一次 2.5.17 试点壳包**（opt-in，老用户默认行为不变）；服务端 web 不改，随时可回退 `mode: "remote"`/`"local"`。
3. **P1 再动服务端**（cookie `Secure`、feature-detect、版本契约、通知/更新桥），之后 P2 切默认。

### 6.3 立刻可做（零发包，2.5.16 今天就能用）

- **临时入口（推荐先告知教师）**：2.5.16 桌面「菜单编辑」→ 新建网页链接 → URL 填 `https://lessonbench.site:8443`，打开方式选「新标签（浏览器）」（对应 `MenuEditor.tsx:453-463`，`NavRail.tsx:136-142` 调 `openExternal`，2.5.16 tag `7e66fbd9` 已包含），点击即可用系统浏览器打开完整 web 控制台（含周教学计划、课堂等全部最新功能），在浏览器里登录一次即可。
- **已有能力**：2.5.16 设置 → 服务器模式选 `remote` 并填服务器 URL，可让旧桌面 UI 连接服务器数据（界面仍是旧 React，看不到周计划，但作为过渡可用）。
- **不建议**：把教学计划等新功能再补一份到 `desktop/src/renderer`（继续扩大两份代码差距）；在 P0 前改 web 的认证/接口契约；把旧 `preload.ts` 暴露给远端页面。

### 6.4 对正在部署的 2.5.16 / 网页端的影响

- 本文档分支只新增文档，**不改任何生产代码**，不会触发服务器镜像重建或壳发包；当前 2.5.16 客户端与 `https://lessonbench.site:8443` 网页端行为完全不变。
- 2.5.16 已是发布版本（`cli/VERSION` 与 `desktop/package.json` 均为 `2.5.16`），后续 P0 只在新的 2.5.17 分支/版本里做，不要在同一发布分支上混改；服务端 2.5.16 之后的新功能（周计划等）继续只在 web 迭代即可，桌面端由 2.5.17 web 模式一次性获得。

---

## P0 实现记录（2026-12-31，分支 `sgj666/desktop-web-mode`）

> 范围：只改 `desktop/**` 与本记录；未改 `channel/web/**`、`agent/**`，未合并 PR、未发版/部署、未改版本号（2.5.17 由发版脚本 stamp）。

### 实际改动文件

- `desktop/src/main/web-mode.ts`（新增）：脱离 Electron 的纯决策函数——模式解析（web/remote/local、Win7/8 回退、非 https 非本机回退）、URL 规范化/安全校验、同源导航与 `window.open` 判定、菜单路由映射、权限白名单、fallback URL 构造、切换 session 清理条件、下载文件名清洗。
- `desktop/src/main/server-config.ts`：`ServerConfig.mode` 增加 `'web'`；`server.json` 路径不变；web 模式空 URL 存默认 `https://lessonbench.site:8443`，只接受 `https://` 或 `http://localhost` / `127.0.0.1` / `[::1]`；手改成不安全 URL 读取时回退 local。
- `desktop/src/main/index.ts`：
  - 启动先解析模式；`mode === 'web'` 不启动 Python 后端，创建原生边框窗口（`frame: true`、`titleBarStyle: 'default'`、浅色背景、`contextIsolation: true / nodeIntegration: false / sandbox: true`、**不挂 preload**），保留窗口尺寸/位置持久化、最大化、全屏、缩放角色、单实例、关闭到托盘、防休眠/主题/日志等现有壳能力；页面标题放开跟随 web 的未读计数。
  - 加载前探测 `${url}/api/health`（3s 超时），失败或 `did-fail-load` 时加载本地 `desktop/resources/web-fallback.html` 兜底页（显示地址、错误、重试/切换服务器/切回本地/打开日志）；`render-process-gone` 也落到兜底页并写日志。
  - 导航守卫：`will-navigate` / `will-redirect` 只允许 server origin 的 http(s)，其它 http(s) 走 `shell.openExternal`，拒绝 `file:` / `javascript:` / `data:` 等；`setWindowOpenHandler` 同源弹窗在应用内新窗口打开（同 session、无 preload、sandbox），外链走浏览器，危险协议拒绝；`will-attach-webview` 拒绝。守卫通过 `web-contents-created` 覆盖子窗口。
  - 权限：web 模式 `setPermissionRequestHandler` / `setPermissionCheckHandler` 仅对 server origin 放行 `media`、`notifications`、`clipboard-read`、`clipboard-sanitized-write`、`fullscreen`，其它拒绝；macOS media 请求按音频/视频调用 `systemPreferences.askForMediaAccess`。local/remote 保持原行为。
  - 下载：web 模式 `will-download` 使用原生保存对话框（默认落在系统下载目录 + `Content-Disposition` 文件名，支持中文/大文件/取消），完成/取消/失败写日志，取消/中断清理未完成文件。
  - 菜单/托盘/更新兜底：`menu.ts` / `tray.ts` 增加 web 模式路由（New Chat `/`、Home `/home`、Settings `/settings`、Logs `/logs`）、显示/隐藏窗口、Reload（fallback 时重新探测）、Server Settings…、Switch to Local Interface、Open Log Folder、Check for Updates…；`updater.ts` 增加状态监听，web 模式用原生通知/对话框提示可用更新与「重启安装」（下载完成对话框调 `quitAndInstall`），local/remote 仍走原 renderer 面板。
  - 设置/切换：新增本地最小设置窗口 `resources/web-settings.html` + `settings-preload.ts`（仅该窗口挂载），菜单/托盘/兜底页均可打开；支持切换 local/remote/web、填 URL、显示试点说明、Win7/8 禁用 web 选项。`set-server-config` 切换后清 cookie/cache/session storage（`shouldClearSession` 为真时）、销毁并重建主窗口、按新模式启动后端或探测 web；日志只记录模式与目标 origin。
  - 开发/自动化覆盖：`COW_DESKTOP_WEB_URL` 可临时强制 web 模式并覆盖地址（不写 `server.json` 也能测）。
- `desktop/src/main/preload.ts` / `desktop/src/renderer/src/pages/settings/BasicSettings.tsx` / `types.ts` / `i18n.ts`：旧 renderer 设置页增加「网页版界面（试点）」选项与说明，Win7/8 下隐藏；新增 `isWebModeSupported` IPC；类型与中英文文案同步。
- `desktop/resources/web-fallback.html`、`desktop/resources/web-settings.html`（新增，随 `resources/**/*` 打包）。
- `desktop/tests/web-mode.test.mjs`、`desktop/tests/server-config.test.mjs`（新增）。

### 配置字段与 opt-in 方式

`server.json`（`userData/server.json`，即 macOS `~/Library/Application Support/CowAgent/server.json` / Windows `%APPDATA%/CowAgent/server.json`）：

```json
{ "mode": "web", "url": "https://lessonbench.site:8443" }
```

- `mode`：`local`（默认，内置后端 + 打包 renderer）、`remote`（2.5.16 旧行为，旧 renderer 连远端）、`web`（试点，主窗口加载 web 控制台）。
- `url`：web / remote 共用；web 留空按默认 `https://lessonbench.site:8443` 保存；web 仅允许 https 或 localhost/127.0.0.1。
- opt-in 入口：旧 renderer「设置 → 服务器 → 网页版界面（试点）」；或任意模式下菜单/托盘「Server Settings…」（web 模式无法进旧设置时的壳级入口）；也可手改 `server.json`。默认仍是 local/remote，不影响 2.5.16 老用户。
- Win7/8 legacy：`isLegacyWindows` 检测到 NT 6.x 时 web 模式启动自动回退 local 并弹原生提示，设置窗口禁用 web 选项，IPC 也拒绝保存 web。
- web 模式登录使用 web 控制台自己的 cookie 会话（`cow_auth_token`），接受从旧 remote 切换后重新登录一次；切换服务器/模式会清 cookie/cache/session storage。

### 本轮自动化验证结果

- `cd desktop && npm run build`：通过（renderer + main tsc）。
- `node --test tests/web-mode.test.mjs tests/server-config.test.mjs`：17/17 通过；连同仓库其它 `tests/*.test.mjs` 共 75/75 通过。
- 既有基线（与本次无关）：`node --test tests/export.test.cjs`、`tests/frame-headers.test.cjs` 在纯 Node 下因没有 Electron `app` 直接失败（需用 `npx electron tests/...` 运行）。
- Electron 实机自动化冒烟（macOS arm64，Electron 33.4.11，`HOME` + `CFFIXED_USER_HOME` 隔离临时 userData，`server.json` 为 mock `mode:web`，CDP 驱动，脚本 `/tmp/qinghe-desktop-web-p0/smoke.mjs`，证据 `/tmp/qinghe-desktop-web-p0/smoke-evidence.json`、`smoke-run.log`、`web-mode-smoke.png`、`fallback-smoke.png`）：
  - 启动加载 mock 登录页成功，`window.electronAPI` / `require` / `process` 均为 `undefined`（无旧 preload、contextIsolation 生效）。
  - 点击同源链接导航到 `/home` 成功；`javascript:` 链接与 `file:///etc/passwd` 导航被拦截，页面未跳转。
  - 停掉 mock 服务器后 reload 触发 `did-fail-load`，显示本地兜底页（地址/错误/四个按钮正确）；从兜底页打开设置窗口（`cowShell` 只在设置窗口存在）；重启 mock 后点击「重试」恢复加载 web 页面。
  - 权限：server origin `Notification.requestPermission()` = `granted`，`geolocation` permission = `denied`。
  - 设置窗口切到第二个 mock 服务器：日志出现 `cleared cookie/session storage for server switch` 与 `switched mode=web origin=...`，主窗口重建并加载新服务器页面，旧页面 cookie 为空。
  - 自动更新检查（未打包 dev）日志 `not packaged, replying not-available`，无报错。
- 未自动化/待手动验收：真实 `https://lessonbench.site:8443` 登录/SSE/上传/课堂/周计划、真实下载保存对话框与中文文件名/大文件/取消、macOS TCC 麦克风弹窗、Windows 原生标题栏/系统菜单/托盘/通知/自动更新安装、外链真正打开系统浏览器、Win7 legacy 回退提示、打包后 updater feed/镜像切换。

### 已知未做 / 降级项（P0 范围外）

- P0 不提供 `window.cowDesktop` 桥接（无壳通知点击唤起会话、托盘未读红点、web 内更新横幅、web 设置页调壳）；这些按方案留到 P1。
- web 模式没有桌面专属的 PNG 导出、区域截图、本地路径 `openPath/revealPath`、首次引导向导；PNG 导出在 web 仍缺，先用 PDF/浏览器打印替代。
- 没有注册深链接 / 全局快捷键 / 防休眠；CSP 未注入（留 P1 Report-Only）；下载无壳内进度条（用原生保存对话框）。
- web 模式的原生菜单/托盘文案仍为英文硬编码（延续现有壳）；mac 未签名仍只能手动下 dmg，未在真机验证自动更新安装。
- 版本号未在本分支改动，发 2.5.17 试点包时由 `scripts/release_desktop.py --stamp-version` / CI 升级。
