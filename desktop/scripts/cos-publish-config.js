// Resolve the update-feed publish config for the macOS release build.
//
// Only electron-builder.js (mac) uses this now. Windows publishes to GitHub
// Releases (electron-builder.win.js); its latest.yml never goes to COS.
//
// The mac installers and manifests (latest-mac.yml, the dmg/zip and the
// .blockmap files) live in Tencent COS under the "desktop/" prefix.
// electron-builder's "generic" provider only WRITES those manifests locally;
// scripts/release_desktop.py uploads them.
//
// The bucket's public origin is environment-specific (a direct COS domain or a
// CDN in front of it), so it is injected at build time instead of being
// committed. Without COW_COS_PUBLIC_BASE_URL the publish config is removed:
// development builds then emit no app-update.yml rather than baking an invalid
// feed URL into the app.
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
