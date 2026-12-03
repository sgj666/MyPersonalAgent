# CowAgent Desktop

Cross-platform desktop client for CowAgent, built with Electron + React + TypeScript.

## Development

### Prerequisites

- Node.js 18+
- npm or yarn
- Python 3.7+ (for the backend)

### Setup

```bash
cd desktop
npm install
```

### Run in Development

Start the renderer dev server and Electron together:

```bash
npm run dev
```

Or run them separately:

```bash
# Terminal 1: Start Vite dev server
npm run dev:renderer

# Terminal 2: Start Electron (after renderer is ready)
npm run dev:main
```

The app will automatically start the Python backend from the parent directory.

### Build

```bash
# Build for current platform
npm run dist

# Build for macOS only
npm run dist:mac

# Build for Windows only
npm run dist:win
```

Build outputs are placed in the `release/` directory. Release builds need
`COW_COS_PUBLIC_BASE_URL` set so the update feed can be baked in; without it the
build still succeeds but emits no `app-update.yml` / `latest*.yml`. Publishing
is done by `scripts/release_desktop.py` — see `docs/desktop-release-cos.md`.

## Architecture

```
desktop/
├── src/
│   ├── main/              # Electron main process
│   │   ├── index.ts       # Window management, IPC
│   │   ├── python-manager.ts  # Python backend lifecycle
│   │   └── preload.ts     # Context bridge for renderer
│   └── renderer/          # React UI (Vite)
│       └── src/
│           ├── api/       # HTTP client for backend APIs
│           ├── components/ # Reusable UI components
│           ├── hooks/     # React hooks
│           ├── pages/     # Page components
│           └── types.ts   # TypeScript types
├── resources/             # App icons
├── package.json           # Dependencies and build config
└── vite.config.ts         # Vite config
```

### How it Works

1. Electron main process starts and creates the app window
2. It spawns the Python backend (`app.py`) as a child process
3. The React UI communicates with the Python backend via HTTP APIs
4. SSE (Server-Sent Events) is used for streaming chat responses and live logs

## Fork notes: this build is 教师工作台, not CowAgent

This repo is a fork of CowAgent re-targeted as a teacher workbench. That changes
what the auto-updater must do, because the default feed
(`https://cowagent.ai/update/`) serves the **upstream** product: installing an
"update" from it would replace this build's frontend and bundled
skills/plugins with upstream's.

The updater is therefore driven by `resources/app-config.json`, staged from
`flavors/<name>/` by `scripts/apply-flavor.mjs` (the release workflow stages
`teacher-workbench`):

| `updateFeedUrl` | Behaviour |
| --- | --- |
| `"off"` (or `none`/`disabled`/`false`) | updater is not wired at all; "check for update" replies "up to date" |
| `"https://host/update/"` | generic feed; the client reads `latest.yml` (win) / `latest-mac.yml` (mac) there |
| **an array of URLs** | failover list, tried in order (mirror first, direct origin last) |
| absent | falls back to the upstream CowAgent feed — **never ship this** |

### Feed origin: Tencent COS

`desktop/flavors/teacher-workbench/app-config.json` contains a single feed:

```
${COW_COS_PUBLIC_BASE_URL}/desktop/
```

`apply-flavor.mjs` expands the variable at stage time; a missing value fails the
build rather than baking a literal `${...}` into the app. The same origin is
used for electron-builder's generic publish config, so `latest.yml` /
`latest-mac.yml` and the installers live under one prefix in a public-read COS
bucket. The repository can therefore be private without changing the feed.

### Publishing a release (COS)

```bash
gh workflow run release.yml -f version=2.5.11
```

`build` produces the installers (macOS arm64 + Windows x64); `publish-cos`
(via `publish-cos.yml`) validates the manifests, merges extra per-arch
`latest-mac.yml` files if present, uploads to COS and reads everything back
anonymously. To re-upload an existing run without rebuilding:

```bash
gh workflow run publish-cos.yml -f run_id=<run_id> -f version=2.5.11
```

Required repo variables/secrets and local release steps:
`docs/desktop-release-cos.md`.

Rules:

- Version must be plain semver (`2.5.11`). A pre-release version such as
  `2.2.2-win-test` makes electron-builder emit `win-test.yml` instead of
  `latest.yml`, which the client never looks for.
- The version must be **greater** than what clients run, or nothing is offered.
- `release.yml`'s `publish_r2` job belongs to the upstream product (its R2 bucket
  and D1 registry); this fork refuses to run it unless the repo variable
  `ALLOW_UPSTREAM_PUBLISH=true` is set.

Known limits for a self-hosted feed:

- **macOS** is intentionally unsigned and un-notarized. Users open it once via
  System Settings → Privacy & Security → Open Anyway (or right-click → Open).
  Squirrel.Mac refuses to install an update whose signature differs from the
  running app, so mac auto-update is not guaranteed on unsigned builds — users
  may need to install the new dmg manually. Windows NSIS updates do not have
  this requirement.
- `appId` / `productName` are still `com.cowagent.desktop` / `CowAgent`, so this
  build shares an install directory and uninstall entry with upstream CowAgent.
  Change both (plus `app-config.json`'s `appUserModelId`) before shipping both
  products to the same users.
