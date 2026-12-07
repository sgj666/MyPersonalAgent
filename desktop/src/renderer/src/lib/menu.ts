// The nav rail's menu: the built-in one, or the one the user arranged
// (GET /api/menu). The web console reads the same document, so a page only
// one client has is skipped by the other, never dropped. Mirrors the web
// console's core/menu.js.
import {
  MessageSquare,
  Users,
  BookOpen,
  Brain,
  Zap,
  Radio,
  Clock,
  Settings,
  ScrollText,
  Globe,
  Link,
  ChartLine,
  Gauge,
  Table,
  FileText,
  Book,
  Image,
  Film,
  Music,
  Code,
  Calendar,
  Star,
  Bookmark,
  Folder,
  Box,
  Rocket,
  ClipboardList,
  GraduationCap,
  ListChecks,
  CalendarDays,
  NotebookPen,
  Flag,
  Heart,
  Terminal,
  House,
  KanbanSquare,
  PencilRuler,
  ShoppingCart,
  Mail,
  Layers,
  Bot,
  Pen,
  Search,
  Presentation,
  MonitorPlay,
  Copy,
  Volume2,
  Lightbulb,
  type LucideIcon,
} from 'lucide-react'
import { t } from '../i18n'
import { iconFor } from './fileKind'
import type { FileKind, MenuChild, MenuDoc, MenuGroup, MenuItem } from '../types'

/** The pages of this app a menu can lead to, by the view name the document uses. */
export const MENU_BUILTINS: Record<string, { path: string; labelKey: string; icon: LucideIcon }> = {
  home: { path: '/home', labelKey: 'menu_home', icon: House },
  classes: { path: '/classes', labelKey: 'menu_classes', icon: Users },
  timetable: { path: '/timetable', labelKey: 'menu_timetable', icon: CalendarDays },
  progress: { path: '/progress', labelKey: 'menu_progress', icon: ListChecks },
  homework: { path: '/homework', labelKey: 'menu_homework', icon: ClipboardList },
  scores: { path: '/scores', labelKey: 'menu_scores', icon: GraduationCap },
  video: { path: '/video', labelKey: 'menu_video', icon: Film },
  board: { path: '/board', labelKey: 'menu_board', icon: KanbanSquare },
  teaching: { path: '/teaching', labelKey: 'menu_teaching', icon: PencilRuler },
  classroom: { path: '/classroom', labelKey: 'menu_classroom', icon: MonitorPlay },
  chat: { path: '/', labelKey: 'menu_chat', icon: MessageSquare },
  artifacts: { path: '/artifacts', labelKey: 'menu_artifacts', icon: Layers },
  agents: { path: '/agents', labelKey: 'menu_agents', icon: Users },
  knowledge: { path: '/knowledge', labelKey: 'menu_knowledge', icon: BookOpen },
  memory: { path: '/memory', labelKey: 'menu_memory', icon: Brain },
  skills: { path: '/skills', labelKey: 'menu_skills', icon: Zap },
  channels: { path: '/channels', labelKey: 'menu_channels', icon: Radio },
  tasks: { path: '/tasks', labelKey: 'menu_tasks', icon: Clock },
  config: { path: '/settings', labelKey: 'menu_settings', icon: Settings },
  logs: { path: '/logs', labelKey: 'menu_logs', icon: ScrollText },
}

/** One tool of the teaching page, as the rail draws it. */
export interface MenuTeachingTool {
  tab: string
  labelKey: string
  icon: LucideIcon
}

// The tools nested under 教学工具, in the order the rail and the page show
// them. Labels are the page's own (tw_tool_*), so the tab and the rail agree;
// icons come from the same family as the page's tabs.
export const MENU_TEACHING_TOOLS: MenuTeachingTool[] = [
  { tab: 'plan', labelKey: 'tw_tool_plan', icon: FileText },
  { tab: 'courseware', labelKey: 'tw_tool_courseware', icon: Presentation },
  { tab: 'card', labelKey: 'tw_tool_card', icon: Copy },
  { tab: 'dictation', labelKey: 'tw_tool_dictation', icon: Volume2 },
  { tab: 'advice', labelKey: 'tw_tool_advice', icon: Lightbulb },
  { tab: 'schedule', labelKey: 'tw_tool_schedule', icon: CalendarDays },
]

/** One mode of the classroom page a saved menu may name. */
export interface MenuClassroomTool {
  tab: string
  labelKey: string
  icon: LucideIcon
}

// The classroom is one page; the tab names the mode. A saved document that
// names a mode this build lacks is skipped when the rail draws, never dropped.
export const MENU_CLASSROOM_TOOLS: MenuClassroomTool[] = [
  { tab: 'play', labelKey: 'cls_tab_play', icon: MonitorPlay },
]

/** A branch draws at most this many children; mirrors MAX_CHILDREN in channel/web/api/menu.py. */
export const MENU_CHILDREN_MAX = 8

export function teachingTool(tab: string): MenuTeachingTool | undefined {
  return MENU_TEACHING_TOOLS.find((tool) => tool.tab === tab)
}

export function classroomTool(tab: string): MenuClassroomTool | undefined {
  return MENU_CLASSROOM_TOOLS.find((tool) => tool.tab === tab)
}

/**
 * Whether this client has this tab of a page. No tab means the page's own
 * default, which every page has. A page with tabs that this client does not
 * know is another client's page (teaching/dictation is desktop-only).
 */
export function menuTabKnown(view: string, tab?: string): boolean {
  if (!tab) return true
  if (view === 'teaching') return !!teachingTool(tab)
  if (view === 'classroom') return !!classroomTool(tab)
  // Pages without tab semantics: the route drops the tab, which is not a
  // reason to hide the entry.
  return true
}

/** One (view, tab) pair; the document may hold each pair only once. */
export function menuPairKey(view: string, tab?: string): string {
  return `${view}\u0000${tab || ''}`
}

/** The five tools as nested entries of the 教学工具 page, minus tabs already used. */
export function defaultTeachingChildren(used?: ReadonlySet<string>): MenuChild[] {
  return MENU_TEACHING_TOOLS
    .slice(0, MENU_CHILDREN_MAX)
    .map((tool) => ({ view: 'teaching', tab: tool.tab }))
    .filter((child) => !used || !used.has(menuPairKey(child.view, child.tab)))
}

// The built-in menu, drawn in these groups until the user saves their own.
// The document is shared with the web console, so it keeps every page the
// console has, footer ones included.
//
// docs/plans/teacher-academics.md §1: 首页 → 对话 → 教学 → 管理 → 监控, each
// group open (no folding); a group lists its pages 日常高频 → 低频.
//
// 首页 opens the first group, ahead of 对话: it is where the app lands at
// launch, so it is the rail's first entry. 定时 is left out of the default
// groups — it stays registered in MENU_BUILTINS, so the menu editor can still
// add it back.
export const MENU_DEFAULT: { id: string; views: string[] }[] = [
  { id: 'daily', views: ['home', 'chat', 'artifacts'] },
  {
    id: 'teach',
    // 作业 page is deliberately not in the rail any more: 教学工具 → 作业卡片 is
    // the way in, and two entries for the same job read as a conflict. It stays
    // registered in MENU_BUILTINS, so the menu editor can still add it back.
    views: ['classes', 'timetable', 'progress', 'scores', 'video', 'teaching', 'board', 'knowledge', 'classroom'],
  },
  { id: 'manage', views: ['agents', 'config', 'skills', 'memory', 'channels'] },
  { id: 'monitor', views: ['logs'] },
]

export const MENU_GROUP_LABELS: Record<string, string> = {
  daily: 'nav_daily',
  teach: 'nav_teach',
  chat: 'nav_chat',
  manage: 'nav_manage',
  monitor: 'nav_monitor',
}

/** Pages a menu must always lead to; mirrors REQUIRED_VIEWS in channel/web/api/menu.py. */
export const MENU_REQUIRED = new Set(['chat', 'config'])

/** Artifacts that can be a page of the menu; mirrors MENU_KINDS in channel/web/api/menu.py. */
export const MENU_KINDS: ReadonlySet<FileKind> = new Set<FileKind>(['html', 'markdown'])

/** Pages the built-in menu carries: they can be hidden, never removed. */
export const MENU_DEFAULT_VIEWS = new Set(MENU_DEFAULT.flatMap((g) => g.views))

/**
 * Pages this app keeps in the rail's footer menu rather than in the menu. The
 * entry stays in the document, untouched, for the web console; here neither
 * the rail nor the editor shows it.
 */
const MENU_FOOTER_VIEWS: ReadonlySet<string> = new Set(['logs'])

export function isFooterItem(item: MenuItem): boolean {
  return item.type === 'builtin' && MENU_FOOTER_VIEWS.has(item.view || '')
}

// Icons a user can give an entry. Only the names travel in the document; the
// web console maps the same names to its own icon set.
export const MENU_ICONS: Record<string, LucideIcon> = {
  globe: Globe,
  link: Link,
  chart: ChartLine,
  gauge: Gauge,
  table: Table,
  file: FileText,
  book: Book,
  image: Image,
  video: Film,
  music: Music,
  code: Code,
  calendar: Calendar,
  star: Star,
  bookmark: Bookmark,
  folder: Folder,
  box: Box,
  rocket: Rocket,
  flag: Flag,
  heart: Heart,
  bolt: Zap,
  brain: Brain,
  clock: Clock,
  terminal: Terminal,
  home: House,
  cart: ShoppingCart,
  mail: Mail,
  layers: Layers,
  robot: Bot,
  pen: Pen,
  search: Search,
}

export const MENU_TITLE_MAX = 40

export function builtinItem(view: string): MenuItem {
  return { id: view, type: 'builtin', view, title: '', icon: '', hidden: false }
}

/** A built-in teaching container, with the default tools it does not already repeat. */
function withDefaults(item: MenuItem, used: ReadonlySet<string>): MenuItem {
  if (item.type !== 'builtin' || item.view !== 'teaching' || item.tab) return item
  // Always an array, even when every tool already has a flat entry: an item
  // without one would fall back to the full default set in itemChildren and
  // put those tools back beside their flat entries.
  return { ...item, children: defaultTeachingChildren(used) }
}

/**
 * The nested entries an item draws. Tabs this client does not have are kept in
 * the document but not drawn; a tab entry never opens a submenu, because its
 * tools are its siblings once 教学工具 has been split into flat entries.
 */
export function itemChildren(item: MenuItem): MenuChild[] {
  if (item.type !== 'builtin') return []
  const saved = Array.isArray(item.children) ? item.children : null
  if (!saved && item.view === 'teaching' && !item.tab) return defaultTeachingChildren()
  return (saved || [])
    .filter((child) => !!child && child.view === item.view && !!child.tab)
    .filter((child) => !!MENU_BUILTINS[child.view] && menuTabKnown(child.view, child.tab))
    .slice(0, MENU_CHILDREN_MAX)
}

export function childLabel(child: MenuChild): string {
  if (child.title) return child.title
  const tool = teachingTool(child.tab)
  if (tool) return t(tool.labelKey)
  const mode = child.view === 'classroom' ? classroomTool(child.tab) : undefined
  return mode ? t(mode.labelKey) : child.tab
}

export function childIcon(child: MenuChild): LucideIcon {
  const tool = teachingTool(child.tab)
  if (tool) return tool.icon
  return (child.view === 'classroom' ? classroomTool(child.tab)?.icon : undefined) || Folder
}

/** The built-in menu as a document. */
export function defaultMenu(): MenuDoc {
  const used = new Set<string>()
  return {
    groups: MENU_DEFAULT.map((g) => ({
      id: g.id,
      title: '',
      items: g.views.map((v) => {
        const item = withDefaults(builtinItem(v), used)
        item.children?.forEach((child) => used.add(menuPairKey(child.view, child.tab)))
        return item
      }),
    })),
  }
}

/** The menu to draw: the saved one, plus any built-in page this version added since. */
export function mergeMenu(saved: MenuDoc | null): MenuDoc {
  if (!saved || !Array.isArray(saved.groups) || !saved.groups.length) return defaultMenu()
  // What the document already holds, read before any built-in set is filled
  // in: once 教学工具 has been split into flat entries, a default submenu must
  // not put those same tools back beside them (duplicate (view, tab)).
  const used = new Set<string>()
  saved.groups.forEach((g) =>
    (g.items || []).forEach((i) => {
      if (i.type === 'builtin' && i.view) used.add(menuPairKey(i.view, i.tab))
      ;(i.children || []).forEach((child) => child && child.view && used.add(menuPairKey(child.view, child.tab)))
    })
  )
  // One (view, tab) is one entry: a hand-edited document that repeats one keeps
  // the first, so the rail cannot light two rows for the same place and the
  // next save is accepted by clean_menu.
  const seen = new Set<string>()
  const groups: MenuGroup[] = saved.groups.map((g) => ({
    id: g.id,
    title: g.title || '',
    items: (g.items || [])
      .filter((i) => {
        if (i.type !== 'builtin' || !i.view) return true
        const key = menuPairKey(i.view, i.tab)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .map((i) => {
        const item: MenuItem = { ...i }
        if (Array.isArray(i.children)) item.children = i.children.map((child) => ({ ...child }))
        // A menu saved before a page grew tabs keeps its flat entry: give it the
        // submenu this version draws, minus the tabs already spoken for.
        if (item.type === 'builtin' && !Array.isArray(item.children)) {
          const filled = withDefaults(item, used)
          filled.children?.forEach((child) => used.add(menuPairKey(child.view, child.tab)))
          return filled
        }
        return item
      }),
  }))
  // Only an entry this client can draw counts as the page being present: a
  // saved entry for another client's tab must not suppress the default entry.
  const present = new Set<string>()
  groups.forEach((g) =>
    g.items.forEach((i) => {
      if (i.type === 'builtin' && i.view && MENU_BUILTINS[i.view] && menuTabKnown(i.view, i.tab)) present.add(i.view)
    })
  )
  for (const def of MENU_DEFAULT) {
    for (const view of def.views) {
      if (present.has(view)) continue
      const home = groups.find((g) => g.id === def.id) || groups[groups.length - 1]
      const item = withDefaults(builtinItem(view), used)
      home.items.push(item)
      present.add(view)
      item.children?.forEach((child) => used.add(menuPairKey(child.view, child.tab)))
    }
  }
  return { groups }
}

export function findItem(doc: MenuDoc, id: string): { group: MenuGroup; item: MenuItem } | null {
  for (const group of doc.groups) {
    const item = group.items.find((i) => i.id === id)
    if (item) return { group, item }
  }
  return null
}

export function groupLabel(group: MenuGroup): string {
  if (group.title) return group.title
  return MENU_GROUP_LABELS[group.id] ? t(MENU_GROUP_LABELS[group.id]) : t('menu_group_untitled')
}

export function itemLabel(item: MenuItem): string {
  if (item.title) return item.title
  if (item.type !== 'builtin' || !item.view) return ''
  const builtin = MENU_BUILTINS[item.view]
  if (builtin) return t(builtin.labelKey)
  // A page only the web console has, named if this app knows what it is.
  const key = `menu_${item.view}`
  return t(key) === key ? item.view : t(key)
}

export function itemIcon(item: MenuItem): LucideIcon {
  if (item.icon && MENU_ICONS[item.icon]) return MENU_ICONS[item.icon]
  if (item.type === 'builtin') return (item.view && MENU_BUILTINS[item.view]?.icon) || Folder
  if (item.type === 'url') return Globe
  return iconFor(item.file?.kind || 'file')
}

/** Whether the rail draws the entry: hidden pages, footer pages, pages only the web console has, and tabs this build lacks are skipped. */
export function itemShows(item: MenuItem): boolean {
  if (item.type !== 'builtin') return true
  if (!item.view || !MENU_BUILTINS[item.view] || item.hidden || isFooterItem(item)) return false
  // A tab only the web console has (a future classroom mode) would otherwise
  // open this page on its default, which is not what the entry says.
  return menuTabKnown(item.view, item.tab)
}

/** Where a built-in page leads; a teaching tool adds its `?tool=` selection. */
export function viewRoute(view: string, tab?: string): string {
  const path = MENU_BUILTINS[view]?.path || '/'
  return view === 'teaching' && tab ? `${path}?tool=${encodeURIComponent(tab)}` : path
}

/** Where an entry leads inside the app; `tab` overrides the item's own tool. */
export function itemRoute(item: MenuItem, tab?: string): string {
  if (item.type === 'builtin') return item.view ? viewRoute(item.view, tab ?? item.tab) : '/'
  return `/m/${encodeURIComponent(item.id)}`
}

/**
 * Whether the rail lights this entry. A child needs both its page and its
 * tool; the parent stays lit only while no child owns the current tool.
 */
export function isItemActive(item: MenuItem, pathname: string, search: string): boolean {
  if (item.type !== 'builtin') return pathname === itemRoute(item)
  if (!item.view || !MENU_BUILTINS[item.view]) return false
  const path = MENU_BUILTINS[item.view].path
  if (pathname !== path) return false
  if (item.view !== 'teaching') return true
  const tool = new URLSearchParams(search).get('tool')
  if (item.tab) return tool === item.tab
  return !itemChildren(item).some((child) => child.tab === tool)
}

export function newMenuId(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2, 10)
}
