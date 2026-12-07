// The two menu readers must agree on one document that names pages and tabs
// only one client has. A tab the client lacks is skipped when the sidebar
// draws, and stays in the document for the client that has it -- never
// dropped, never opened on the wrong tool.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')

// ---------------------------------------------------------------------------
// The web console's core/menu.js, evaluated with the few browser globals its
// top level touches. The functions under test are pure.
// ---------------------------------------------------------------------------
function loadWebMenu() {
  const code = readFileSync(path.join(root, 'channel/web/static/js/core/menu.js'), 'utf8')
  const storage = new Map()
  const element = { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }
  const context = {
    console,
    window: { addEventListener() {}, innerWidth: 1280 },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      documentElement: element,
      addEventListener() {},
    },
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    MutationObserver: class {
      observe() {}
    },
    CSS: { escape: (value) => value },
    location: { search: '', hash: '', pathname: '/' },
  }
  vm.createContext(context)
  vm.runInContext(code, context)
  return context
}

const builtin = (id, view, tab) => ({
  id,
  type: 'builtin',
  view,
  title: '',
  icon: '',
  hidden: false,
  ...(tab ? { tab } : {}),
})

const pairsOf = (doc) => {
  const pairs = []
  doc.groups.forEach((group) =>
    group.items.forEach((item) => {
      if (item.type !== 'builtin') return
      pairs.push(`${item.view}/${item.tab || ''}`)
      ;(item.children || []).forEach((child) => pairs.push(`${child.view}/${child.tab || ''}`))
    })
  )
  return pairs
}

const webMenu = loadWebMenu()
const webDefault = vm.runInContext('MENU_DEFAULT', webMenu)

test('web: a desktop-only tab is skipped but stays in the merged document', () => {
  assert.equal(webMenu.menuShows(builtin('x', 'teaching', 'dictation')), false)
  assert.equal(webMenu.menuShows(builtin('x', 'teaching', 'plan')), true)
  assert.equal(webMenu.menuShows(builtin('x', 'classroom')), true)
  assert.equal(webMenu.menuShows(builtin('x', 'classroom', 'play')), true)
  // A tab this build does not have, even on a page it does have.
  assert.equal(webMenu.menuShows(builtin('x', 'classroom', 'h5p')), false)

  const doc = webMenu.menuMerge({
    groups: [{ id: 'teach', title: '', items: [builtin('t', 'teaching'), builtin('d', 'teaching', 'dictation')] }],
  })
  const items = doc.groups[0].items
  assert.ok(items.some((item) => item.view === 'teaching' && item.tab === 'dictation'), 'the entry survives for the desktop')
})

test('web: a submenu never repeats a tab that already has a flat entry', () => {
  const doc = webMenu.menuMerge({
    groups: [
      {
        id: 'teach',
        title: '',
        items: [
          builtin('teaching', 'teaching'), // old container, no children yet
          builtin('plan', 'teaching', 'plan'), // split out as its own entry
        ],
      },
    ],
  })
  const container = doc.groups[0].items.find((item) => item.view === 'teaching' && !item.tab)
  assert.ok(container, 'the container is still there')
  const tabs = (container.children || []).map((child) => child.tab)
  assert.ok(!tabs.includes('plan'), 'plan already has an entry of its own')
  assert.ok(tabs.includes('courseware'))
  const pairs = pairsOf(doc)
  assert.equal(new Set(pairs).size, pairs.length, `no repeated (view, tab): ${pairs.join(', ')}`)
})

test('web: a hand-edited repeat keeps the first entry only', () => {
  const doc = webMenu.menuMerge({
    groups: [
      { id: 'a', title: '', items: [builtin('one', 'teaching', 'plan')] },
      { id: 'b', title: '', items: [builtin('two', 'teaching', 'plan')] },
    ],
  })
  const flat = doc.groups.flatMap((group) => group.items).filter((item) => item.tab === 'plan')
  assert.equal(flat.length, 1)
})

test('web: 课堂 is appended to the end of the teach group for an old saved menu', () => {
  const doc = webMenu.menuMerge({
    groups: [
      { id: 'daily', title: '', items: [builtin('home', 'home')] },
      { id: 'teach', title: '', items: [builtin('teaching', 'teaching')] },
    ],
  })
  const teach = doc.groups.find((group) => group.id === 'teach')
  const views = teach.items.map((item) => item.view)
  assert.ok(views.includes('classroom'), 'the saved menu gained the new page')
  assert.ok(views.indexOf('classroom') > views.indexOf('knowledge'), 'after the tools it belongs with')
  assert.equal(webDefault.find((group) => group.id === 'teach').views.at(-1), 'classroom')
})

// ---------------------------------------------------------------------------
// The desktop rail's lib/menu.ts. Its i18n module reads window/localStorage at
// import time, so the stubs go in before the bundle is loaded.
// ---------------------------------------------------------------------------
const dir = await mkdtemp(path.join(tmpdir(), 'cow-menu-filter-'))
const outfile = path.join(dir, 'menu.mjs')
await build({
  stdin: {
    contents: `export {
      itemShows,
      itemChildren,
      mergeMenu,
      defaultMenu,
      MENU_DEFAULT,
      MENU_BUILTINS,
      menuTabKnown,
    } from './src/renderer/src/lib/menu.ts';`,
    resolveDir: path.resolve(root, 'desktop'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'error',
})
globalThis.window = globalThis.window || {}
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} }
const desktopMenu = await import(pathToFileURL(outfile))

test.after(() => rm(dir, { recursive: true, force: true }))

test('desktop: teaching/dictation shows, a tab this build lacks does not', () => {
  assert.equal(desktopMenu.itemShows(builtin('x', 'teaching', 'dictation')), true)
  assert.equal(desktopMenu.itemShows(builtin('x', 'teaching', 'h5p')), false)
  assert.equal(desktopMenu.itemShows(builtin('x', 'classroom')), true)
  assert.equal(desktopMenu.itemShows(builtin('x', 'classroom', 'play')), true)
  // The reverse direction: a mode only another build has stays out of the rail.
  assert.equal(desktopMenu.itemShows(builtin('x', 'classroom', 'dictation')), false)
})

test('desktop: a tab entry owns no submenu, and a container never repeats a flat tab', () => {
  assert.deepEqual(desktopMenu.itemChildren(builtin('x', 'teaching', 'plan')), [])

  const doc = desktopMenu.mergeMenu({
    groups: [
      {
        id: 'teach',
        title: '',
        items: [
          builtin('teaching', 'teaching'),
          builtin('plan', 'teaching', 'plan'),
          builtin('dictation', 'teaching', 'dictation'),
        ],
      },
    ],
  })
  const container = doc.groups[0].items.find((item) => item.view === 'teaching' && !item.tab)
  assert.ok(container)
  const tabs = (container.children || []).map((child) => child.tab)
  assert.ok(!tabs.includes('plan'))
  assert.ok(tabs.includes('courseware'))
  assert.ok(!tabs.includes('dictation'), 'dictation is already a flat entry')
  const pairs = pairsOf(doc)
  assert.equal(new Set(pairs).size, pairs.length, `no repeated (view, tab): ${pairs.join(', ')}`)
})

test('desktop: a container whose tools are all flat draws no submenu', () => {
  const tools = ['plan', 'courseware', 'card', 'dictation', 'advice', 'schedule']
  const doc = desktopMenu.mergeMenu({
    groups: [
      {
        id: 'teach',
        title: '',
        items: [builtin('teaching', 'teaching'), ...tools.map((tab) => builtin(`t_${tab}`, 'teaching', tab))],
      },
    ],
  })
  const container = doc.groups[0].items.find((item) => item.view === 'teaching' && !item.tab)
  assert.ok(container)
  assert.deepEqual(container.children, [])
  // The rail must not fall back to the full tool set, or every tool would
  // appear twice.
  assert.deepEqual(desktopMenu.itemChildren(container), [])
})

test('desktop: the rail keeps entries for tabs it lacks', () => {
  const doc = desktopMenu.mergeMenu({
    groups: [{ id: 'teach', title: '', items: [builtin('h5p', 'classroom', 'h5p')] }],
  })
  assert.ok(doc.groups[0].items.some((item) => item.view === 'classroom' && item.tab === 'h5p'))
  assert.equal(desktopMenu.itemShows(doc.groups[0].items[0]), false)
})

test('desktop: 课堂 sits at the end of the teach group, for saved menus too', () => {
  const doc = desktopMenu.mergeMenu({
    groups: [
      { id: 'daily', title: '', items: [builtin('home', 'home')] },
      { id: 'teach', title: '', items: [builtin('teaching', 'teaching')] },
    ],
  })
  const teach = doc.groups.find((group) => group.id === 'teach')
  const views = teach.items.map((item) => item.view)
  assert.ok(views.includes('classroom'))
  assert.ok(views.indexOf('classroom') > views.indexOf('knowledge'))
  const def = desktopMenu.MENU_DEFAULT.find((group) => group.id === 'teach')
  assert.equal(def.views[def.views.length - 1], 'classroom')
  assert.equal(desktopMenu.MENU_BUILTINS.classroom.path, '/classroom')
})

test('an entry only another client can draw does not hide the default page here', () => {
  const saved = {
    groups: [{ id: 'teach', title: '', items: [builtin('h5p', 'classroom', 'h5p')] }],
  }
  const web = webMenu.menuMerge(saved)
  assert.ok(web.groups[0].items.some((item) => item.view === 'classroom' && !item.tab))
  const desktop = desktopMenu.mergeMenu(saved)
  assert.ok(desktop.groups[0].items.some((item) => item.view === 'classroom' && !item.tab))
})

test('both readers know the same classroom tab', () => {
  assert.equal(desktopMenu.menuTabKnown('classroom', 'play'), true)
  assert.equal(webMenu.menuKnownTab('classroom', 'play'), true)
  assert.equal(webMenu.menuKnownTab('teaching', 'dictation'), false)
  assert.equal(desktopMenu.menuTabKnown('teaching', 'dictation'), true)
})
