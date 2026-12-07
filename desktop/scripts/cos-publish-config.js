// DORMANT — no build path imports this any more.
//
// The desktop release moved to GitHub Releases for BOTH platforms
// (desktop/electron-builder.js + electron-builder.win.js set
// `provider: github`). Tencent COS is no longer a publish target: the account
// went into arrears and every COS request now answers 451
// UnavailableForLegalReasons. publish-cos.yml and the COS upload half of
// scripts/release_desktop.py are kept for a possible future migration, but
// nothing in release.yml calls them.
//
// Original purpose: resolve the update-feed publish config for the macOS
// release build (generic provider over a public COS prefix). Kept so a future
// re-enable has a starting point; do NOT import it without revisiting the
// arrears note above.
const FEED_PREFIX = 'desktop'

// Deployment default for this fork; COW_COS_PUBLIC_BASE_URL overrides it.
const DEFAULT_PUBLIC_BASE_URL =
  'https://agent-1544885328.cos.ap-beijing.myqcloud.com'

function publicBase() {
  const value = (process.env.COW_COS_PUBLIC_BASE_URL || '').trim()
  return (value || DEFAULT_PUBLIC_BASE_URL).replace(/\/+$/, '')
}

function applyCosPublish(config) {
  const base = publicBase()
  if (!base) {
    delete config.publish
    return config
  }
  config.publish = {
    provider: 'generic',
    url: `${base}/${FEED_PREFIX}/`,
  }
  return config
}

module.exports = { applyCosPublish, publicBase, FEED_PREFIX, DEFAULT_PUBLIC_BASE_URL }
