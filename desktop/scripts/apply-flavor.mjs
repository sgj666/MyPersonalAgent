#!/usr/bin/env node
// Stage or clear a flavor into resources/ before packaging.
//
// A flavor lives in flavors/<name>/ and may contain:
//   app-config.json    → copied to resources/app-config.json
//   themes/<id>/...     → copied to resources/themes/<id>/...
//
// Usage:
//   node scripts/apply-flavor.mjs <name>   # stage flavors/<name> into resources/
//   node scripts/apply-flavor.mjs --clear  # remove staged app-config.json + themes/
//
// The standard build ships neither app-config.json nor resources/themes, so it
// keeps the default theme and free switching. Always --clear after a flavored
// build so the repo's resources/ stays clean.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const resourcesDir = path.join(root, 'resources')
const configFile = path.join(resourcesDir, 'app-config.json')
const resThemesDir = path.join(resourcesDir, 'themes')

function rimraf(target) {
  fs.rmSync(target, { recursive: true, force: true })
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) copyDir(s, d)
    else fs.copyFileSync(s, d)
  }
}

function clear() {
  rimraf(configFile)
  rimraf(resThemesDir)
  console.log('[flavor] cleared resources/app-config.json and resources/themes')
}

// Deployment defaults for this fork; environment variables override them.
const ENV_DEFAULTS = {
  COW_COS_PUBLIC_BASE_URL: 'https://agent-1544885328.cos.ap-beijing.myqcloud.com',
}

// A flavor may reference deployment-specific values (e.g. the COS update feed
// origin) as ${ENV_NAME}. They are expanded here, at stage time. Explicit
// environment wins; otherwise the fork default above is used. Anything else is
// a hard error: staging a literal ${...} would bake a dead feed into the app.
//
// COW_UPDATE_FEED_URL overrides the staged `updateFeedUrl` outright. Windows and
// macOS publish to different feeds (GitHub Releases vs COS), so release.yml sets
// this per build leg; without it the flavor's own ${COW_COS_PUBLIC_BASE_URL}
// value is used, which is what mac needs.
const UPDATE_FEED_OVERRIDE = (process.env.COW_UPDATE_FEED_URL || '').trim()

function expandEnv(text, src) {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) => {
    const value = process.env[name] || ENV_DEFAULTS[name]
    if (value === undefined || value === '') {
      console.error(`[flavor] ${src} references ${match} but ${name} is not set`)
      process.exit(1)
    }
    return value.replace(/\/+$/, '')
  })
}

function apply(name) {
  const flavorDir = path.join(root, 'flavors', name)
  if (!fs.existsSync(flavorDir)) {
    console.error(`[flavor] no such flavor: flavors/${name}`)
    process.exit(1)
  }
  clear()
  const srcConfig = path.join(flavorDir, 'app-config.json')
  if (fs.existsSync(srcConfig)) {
    fs.mkdirSync(resourcesDir, { recursive: true })
    const expanded = expandEnv(fs.readFileSync(srcConfig, 'utf8'), srcConfig)
    if (!UPDATE_FEED_OVERRIDE) {
      fs.writeFileSync(configFile, expanded)
    } else {
      if (!/^https:\/\//i.test(UPDATE_FEED_OVERRIDE)) {
        console.error(`[flavor] COW_UPDATE_FEED_URL must be an https URL, got: ${UPDATE_FEED_OVERRIDE}`)
        process.exit(1)
      }
      // Trailing slash keeps electron-updater's URL join unambiguous
      // (it appends the manifest / installer file name).
      const config = JSON.parse(expanded)
      config.updateFeedUrl = [UPDATE_FEED_OVERRIDE.replace(/\/+$/, '') + '/']
      fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n')
      console.log(`[flavor] updateFeedUrl overridden to ${config.updateFeedUrl[0]}`)
    }
    console.log(`[flavor] staged app-config.json from flavors/${name}`)
  }
  const srcThemes = path.join(flavorDir, 'themes')
  if (fs.existsSync(srcThemes)) {
    copyDir(srcThemes, resThemesDir)
    console.log(`[flavor] staged themes from flavors/${name}`)
  }
}

const arg = process.argv[2]
if (!arg || arg === '--clear') clear()
else apply(arg)
