# 青禾教师工作台 — 给 Agent 的项目说明

CowAgent 的教师场景分支。一个 Python 应用（`app.py` + `channel/web`）服务教师账号和教学工具，
另有一个 Electron 桌面客户端（`desktop/`）作为第二套 UI。线上：https://lessonbench.site:8443

## 改一处代码，先看它在哪一层

| 改的是 | 生效方式 | 发 Electron 包 |
|---|---|---|
| `channel/web/**`（API、模板、static 前端） | 服务器：浏览器控制台由 Python 直接吐页面 | ❌ |
| `agent/**` `common/**` `plugins/**` `skills/**` `app.py` `config.py` | 服务器：重建镜像 | ❌ |
| `config.json`、`workspace/**` | 服务器：改文件即可 | ❌ |
| `desktop/src/**`（React 界面、托盘、自动更新） | 必须发 Electron 包 | ✅ |

**同一个功能在浏览器和桌面是两份实现**（`channel/web/static/js` vs `desktop/src/renderer`）。
日常迭代优先改浏览器那套，零发包。

发布与坑（Docker Hub 被墙、uid 999、双挂载、nginx 1.24、备案拦截、产物绝对路径等）：
见 skill `workbench-deploy`（`~/.agents/skills/workbench-deploy/SKILL.md`），发布入口 `scripts/deploy_remote.sh`。

桌面安装包与自动更新：**Windows 和 macOS 都发到 GitHub Release**（同一个
`v<ver>` release，`publish-existing.yml` 一次发 exe + dmg/zip + `latest*.yml`）；
仓库须保持公开，转私库后匿名升级会 403。mac 未签名，Squirrel.Mac 会拒绝自动更新，
用户只能手动下 dmg。见 `docs/desktop-release.md`，本地发版脚本
`scripts/release_desktop.py`。COS 渠道已停用（账号欠费，全部 451）。

## 验证

```bash
.venv/bin/python -m pytest tests/ -q                    # CI 主门禁
.venv/bin/ruff check <改动文件> --select F              # CI 的 F 类门禁
python3 scripts/teacher_smoke.py                        # 账号/隔离/看板/知识库端到端（隔离 HOME，不碰真数据）
python3 scripts/teacher_dev_server.py --port 8899       # 带假教师的控制台，看 UI
cd desktop && npm run dev                              # 桌面端
```

## 代码地图

- `app.py` — 入口；`channel/web/api/*.py` — 控制台每个页面的接口
- `agent/teaching/` — 课程/班级/成绩/分析；`agent/board/` — 任务看板；`agent/team.py` — 多 agent 团队
- `skills/` — 内置教学技能（教案、课件、听写、精读页…）；`channel/web/static/js/views/` — 控制台页面
- `tests/` — 711 个 pytest 文件，改动随附单测是该仓库的惯例
- `docs/plans/` — 进行中的方案（`teacher-workbench.md` 是母方案）

## 规矩

- 不提交 `config.json`、`*.pkl`、`._*`；密钥只在本地。
- 改权限/租户必须验证越权读被拒（`?agent_id=<别人的>` 应报错）。
- 提交信息沿用现状：`type(scope): 英文摘要`。
- 线上部署前 pytest + ruff 全绿；`--fast` 上线后必须再跑一次全量，否则下次重建被冲掉。
