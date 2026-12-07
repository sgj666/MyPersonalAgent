import type {
  ConfigData,
  ChannelInfo,
  ChannelAction,
  SkillInfo,
  SkillInstallMeta,
  SkillContent,
  SkillFileEntry,
  SkillCreateResult,
  ToolInfo,
  McpServerConfig,
  McpServersResult,
  McpTestResult,
  SkillMarketSource,
  SkillPreviewResult,
  MemoryItem,
  MemoryCategory,
  MemoryPage,
  MemoryDoc,
  SchedulerTask,
  SchedulerRun,
  SchedulerRunDetail,
  TaskSchedule,
  TaskAction,
  SchedulerInstance,
  TaskRecipient,
  Attachment,
  SessionsPage,
  SessionSettingsState,
  HistoryPage,
  UserMessageIndex,
  ContextUsage,
  ModelsData,
  ModelsAction,
  KnowledgeList,
  KnowledgeGraph,
  KnowledgeAction,
  KnowledgeImportPayload,
  KnowledgeMeta,
  KnowledgeReadResult,
  KnowledgeSearchResult,
  WorkspaceEntry,
  WorkspaceReadResult,
  WorkspaceTree,
  WorkspaceWriteResult,
  ProjectState,
  ChannelsResponse,
  RosterSnapshot,
  MenuDoc,
  ArtifactListItem,
  BoardTask,
  BoardTaskFields,
  BoardSnapshot,
  TeachingClass,
  TeachingClassFields,
  TeachingStudent,
  TeachingStudentFields,
  TeachingStudentInput,
  TeachingTimetable,
  ProgressItem,
  ProgressFields,
  HomeworkItem,
  HomeworkFields,
  HomeworkState,
  TeachingHomework,
  TeachingExam,
  ExamFields,
  ScoreEntry,
  TeachingAnalysis,
  TeachingReport,
  TeachingToday,
  TeachingSettings,
  TeachingGreeting,
  TeacherProfile,
  TeacherProfileFields,
  ReminderPreview,
  TimetableKind,
} from '../types'
import type { AnnotationPagePayload, AnnotationScene } from '../lib/annotation'
import { getLang, t } from '../i18n'

export interface ApiResult {
  status: string
  message?: string
}

/** The AI drawer's starting prompts for one teaching page. */
export interface TeachingSuggestions {
  page: string
  items: string[]
  cached: boolean
}

// ----- teaching tools (docs/plans/teaching-tools-implementation.md §4) -----

/** The draft kinds the render/draft/recent endpoints accept (§4.2, §4.5). */
export type TeachingDraftKind = 'deck' | 'card' | 'dictation' | 'plan' | 'advice'

/** One file POST /api/teaching/render wrote. */
export interface TeachingRenderFile {
  format: string
  /** Absolute path on the backend's disk. */
  path: string
  /** Workspace-relative, e.g. `artifacts/教学工具/deck/x.pptx`. */
  rel: string
  size: number
  pages?: number
  /** Server-side URL that serves the file inline (HTML) or revalidates it. */
  raw_url?: string
  /** Directory-mounted preview URL, so relative assets in a deck resolve. */
  preview_url?: string
  file_name?: string
}

export interface TeachingRenderRequest {
  kind: 'deck' | 'card' | 'dictation'
  /** Wins over `draft_path` when both are sent. */
  draft?: unknown
  draft_path?: string
  out_name?: string
  formats?: string[]
  a4?: boolean
  /** false skips standard-audio synthesis (live previews); the saved page asks for it. */
  tts?: boolean
}

export interface TeachingRenderResult {
  files: TeachingRenderFile[]
  warnings: string[]
}

/** POST /api/classroom/record: the record a finished class writes. */
export interface ClassroomRecordRequest {
  path: string
  title: string
  pages: number
  page: number
  started_at: string
  ended_at: string
  session_id?: string
  /** One entry per marked page; the server writes `.excalidraw` sidecars. */
  annotations?: AnnotationPagePayload[]
}

/** GET/POST /api/classroom/annotation: one page's live marks. */
export interface ClassroomAnnotationRequest {
  path: string
  title: string
  page: number
  scene: AnnotationScene
  /** Composited PNG data URL; omitted when the page has no preview yet. */
  png?: string
}

export interface ClassroomAnnotationResult {
  status: string
  message?: string
  exists?: boolean
  scene?: unknown
  png?: boolean
  rel?: string
  page?: number
}

export interface ClassroomRecordResult {
  status: string
  message?: string
  indexed?: boolean
  record?: { path: string; rel: string; title: string; pages: number; page: number; duration: string; annotations?: string[] }
}

export interface TeachingRecentItem {
  slug: string
  title: string
  when: string
  rel: string
  kind: string
  class_ids: string[]
}

/** One computed number of the facts strip (§4.3); never model prose. */
export interface TeachingFact {
  key: string
  label: string
  value: string
  detail: string
}

export interface TeachingFacts {
  facts: TeachingFact[]
  stats: Record<string, unknown>
}

/** One row of the term schedule as §4.4 imports it. */
export interface TeachingWeek {
  week: number
  unit: string
  topic: string
  periods: number
  goal: string
  assess: string
}

export interface TeachingProgressImport {
  created: number
  skipped: number
  conflicts: unknown[]
}

export interface ExternalApiState {
  enabled: boolean
  api_key: string
}

export interface IntegrationsState {
  public_url: string
  /** This machine's addresses on the local network, empty while the server only listens locally. */
  lan_urls: string[]
  listen: { host: string; port: number }
  /** The desktop app owns its backend's port. */
  port_fixed?: boolean
  local_only: boolean
  password_set: boolean
}

export type GuestShareStatus = 'active' | 'unconfirmed' | 'password_missing' | 'disabled' | 'expired'

export interface GuestShareConfig {
  name?: string
  language?: string
  welcome?: string
  suggested_questions?: string[]
  provider?: string
  model?: string
  tools?: string[]
  skills?: string[]
  references?: { path: string; note?: string }[]
  expires_at?: string
  limits?: { daily_messages?: number; [k: string]: unknown }
  access?: { password_required?: boolean; allowed_origins?: string[]; [k: string]: unknown }
  network?: { enabled?: boolean; [k: string]: unknown }
  branding?: { color?: string; footer_text?: string; footer_url?: string; [k: string]: unknown }
  [k: string]: unknown
}

export interface GuestShare {
  slug: string
  name: string
  status: GuestShareStatus
  share_token: string
  password_set: boolean
  disabled: boolean
  pending: string[]
  notices: string[]
  file_config: GuestShareConfig
  effective_config: GuestShareConfig | null
  logo_version: number | string
  /** Only on single-share responses. */
  raw_config?: GuestShareConfig
  guest_md?: string
}

export interface GuestFeature {
  enabled: boolean
  web_password_set: boolean
  serving: boolean
  reason: string
}

export interface GuestSharesOverview {
  feature: GuestFeature
  shares: GuestShare[]
  skills: { name: string; description?: string; needs_shell?: boolean }[]
  references: { path: string; agent?: string; category?: string }[]
  models: { id: string; label: string | { zh: string; en: string }; models: string[] }[]
}

export interface GuestLogSession {
  session_id: string
  updated_at: number
  last?: string
  deleted?: boolean
}

export interface GuestLogRecord {
  role: 'user' | 'assistant' | 'event'
  event?: string
  ts?: number
  content?: string
  error?: string
  status?: string
  tokens?: number
  attachments?: string[]
  files?: { path?: string; file_name?: string }[]
  steps?: { type: string; name?: string; is_error?: boolean }[]
}

/** A failed guest-share call, keeping the backend's reason code. */
export class ShareApiError extends Error {
  constructor(message: string, readonly reason: string = '') {
    super(message)
  }
}

export interface UploadResult {
  status: string
  file_path: string
  file_name: string
  file_type: string
  preview_url: string
  message?: string
}

const AUTH_TOKEN_KEY = 'cow_auth_token'

/** §7.1's defaults, used until the store answers and for any field it omits. */
export const DEFAULT_TEACHING_SETTINGS: TeachingSettings = {
  morning: { enabled: true, time: '07:30' },
  overdue: { enabled: true, time: '18:00' },
  lesson: { enabled: true, minutes: 10 },
  channel: 'web',
}

/**
 * Coerce a settings payload to the §7.1 shape: the panel binds a checkbox, a
 * `<input type="time">` and a number, so a missing or malformed field would
 * otherwise reach the DOM as `undefined`/NaN. Unknown keys are dropped.
 */
function normalizeTeachingSettings(raw: Partial<TeachingSettings> | null | undefined): TeachingSettings {
  const morning = raw?.morning
  const overdue = raw?.overdue
  const lesson = raw?.lesson
  const time = typeof morning?.time === 'string' ? morning.time.trim() : ''
  const overdueTime = typeof overdue?.time === 'string' ? overdue.time.trim() : ''
  const minutes = Number(lesson?.minutes)
  return {
    morning: {
      enabled: typeof morning?.enabled === 'boolean' ? morning.enabled : DEFAULT_TEACHING_SETTINGS.morning.enabled,
      time: /^\d{1,2}:\d{2}$/.test(time) ? time : DEFAULT_TEACHING_SETTINGS.morning.time,
    },
    overdue: {
      enabled:
        typeof overdue?.enabled === 'boolean' ? overdue.enabled : DEFAULT_TEACHING_SETTINGS.overdue.enabled,
      time: /^\d{1,2}:\d{2}$/.test(overdueTime) ? overdueTime : DEFAULT_TEACHING_SETTINGS.overdue.time,
    },
    lesson: {
      enabled: typeof lesson?.enabled === 'boolean' ? lesson.enabled : DEFAULT_TEACHING_SETTINGS.lesson.enabled,
      minutes:
        Number.isFinite(minutes) && minutes >= 1 && minutes <= 60
          ? Math.round(minutes)
          : DEFAULT_TEACHING_SETTINGS.lesson.minutes,
    },
    channel: typeof raw?.channel === 'string' && raw.channel ? raw.channel : DEFAULT_TEACHING_SETTINGS.channel,
  }
}

/**
 * Coerce a profile payload to the store's shape. The dialog and the settings
 * card bind plain strings and lists, so a malformed file must not put
 * `undefined` into an input or a list map.
 */
function normalizeTeacherProfile(raw: Partial<TeacherProfile> | null | undefined): TeacherProfile {
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
  return {
    name: text(raw?.name),
    subjects: strings(raw?.subjects),
    classes: strings(raw?.classes),
    textbook: text(raw?.textbook),
    school: text(raw?.school),
    onboarded: raw?.onboarded === true,
  }
}

class ApiClient {
  private baseUrl = 'http://127.0.0.1:9876'
  // Bearer token for web_password-protected backends. The desktop renderer
  // runs from a file:// origin, where cross-origin cookies to http://127.0.0.1
  // aren't sent reliably, so we authenticate via an Authorization header
  // instead. Persisted in localStorage so it survives reloads.
  private authToken: string | null =
    typeof localStorage !== 'undefined' ? localStorage.getItem(AUTH_TOKEN_KEY) : null

  setBaseUrl(url: string) {
    this.baseUrl = url
  }

  getBaseUrl() {
    return this.baseUrl
  }

  setAuthToken(token: string | null) {
    this.authToken = token
    try {
      if (token) localStorage.setItem(AUTH_TOKEN_KEY, token)
      else localStorage.removeItem(AUTH_TOKEN_KEY)
    } catch {
      // localStorage may be unavailable; in-memory token still works this session
    }
  }

  // Told about every 401, so the app can bring back the login screen once the
  // token stops working (the password was changed elsewhere, or it expired).
  private unauthorizedListener: (() => void) | null = null

  onUnauthorized(listener: (() => void) | null) {
    this.unauthorizedListener = listener
  }

  // A password change in flight: requests answered after the backend switched
  // passwords but before its reply hands over the new token fail with the old
  // one, so hold their 401s until the new token is in place.
  private passwordChange: Promise<unknown> | null = null

  private noteStatus(res: Response) {
    if (res.status !== 401) return
    const notify = () => this.unauthorizedListener?.()
    if (this.passwordChange) this.passwordChange.then(notify, notify)
    else notify()
  }

  // The Agent whose workspace scoped endpoints (skills/knowledge/scheduler,
  // and new chat sessions) should target. Empty means "let the backend use its
  // default Agent" — exactly the legacy single-Agent behavior, so nothing is
  // sent and the old requests are byte-for-byte unchanged. Set by the agent
  // store only when the install is in multi-Agent mode.
  private activeAgentId = ''

  setActiveAgentId(id: string) {
    this.activeAgentId = (id || '').trim()
  }

  getActiveAgentId(): string {
    return this.activeAgentId
  }

  // Append agent_id to a query string. An explicit `override` wins (used by the
  // Knowledge/Memory pages, which scope to a chosen Agent independent of the
  // chat's active one); otherwise the active Agent is used. No-op in
  // single-Agent mode with no override, so legacy URLs are untouched.
  private scoped(path: string, override?: string): string {
    const id = (override ?? this.activeAgentId) || ''
    if (!id) return path
    const sep = path.includes('?') ? '&' : '?'
    return `${path}${sep}agent_id=${encodeURIComponent(id)}`
  }

  // Add agent_id to a JSON body when an active Agent is set, without clobbering
  // an explicit agent_id a caller already put there. No-op in single-Agent mode.
  private withAgent<T extends Record<string, unknown>>(body: T): T {
    if (!this.activeAgentId || 'agent_id' in body) return body
    return { ...body, agent_id: this.activeAgentId }
  }

  // Carry the active Agent through every request, the way the web console's
  // fetch wrapper does: sessions, history, projects, skills, knowledge and
  // uploads are all stored per Agent workspace, so a request that forgets the
  // id silently lands on the default Agent's data. Query string always; JSON
  // bodies too (handlers read either). An explicit agent_id — even an empty
  // one — always wins, so callers can still scope to another Agent or opt out
  // (e.g. the aggregated scheduler list). No-op in single-Agent mode, keeping
  // legacy requests byte-for-byte unchanged.
  private carryAgent(path: string, options?: RequestInit): { path: string; options?: RequestInit } {
    const id = this.activeAgentId
    if (!id) return { path, options }
    let url = path
    if (!/[?&]agent_id=/.test(url)) {
      url += `${url.includes('?') ? '&' : '?'}agent_id=${encodeURIComponent(id)}`
    }
    let opts = options
    if (options && typeof options.body === 'string') {
      try {
        const body = JSON.parse(options.body)
        if (body && typeof body === 'object' && !Array.isArray(body) && !('agent_id' in body)) {
          opts = { ...options, body: JSON.stringify({ ...body, agent_id: id }) }
        }
      } catch {
        /* not JSON; leave the body alone */
      }
    }
    return { path: url, options: opts }
  }

  private async request<T>(path: string, rawOptions?: RequestInit): Promise<T> {
    const { path: url, options } = this.carryAgent(path, rawOptions)
    const res = await fetch(`${this.baseUrl}${url}`, {
      ...options,
      // Cookies still work for browser access; the desktop app relies on the
      // Authorization header below.
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {}),
        ...options?.headers,
      },
    })
    if (!res.ok) {
      this.noteStatus(res)
      throw new Error(`HTTP ${res.status}: ${res.statusText}`)
    }
    return res.json()
  }

  /** POST multipart form data.
   *
   * `request()` can't be reused: it forces a JSON content type, while FormData
   * must set its own multipart boundary. The auth header still has to be wired
   * up by hand — the desktop app renders from file://, so it authenticates via
   * the header, never the cookie.
   */
  private async postFormData<T>(path: string, formData: FormData): Promise<T> {
    // Multipart bodies must NOT get a copy of agent_id when the query already
    // carries it: web.py merges query + form fields and a duplicate collapses
    // into a list, which breaks handlers expecting a string. So scope via the
    // query only, and only when the form doesn't already name an Agent.
    const scopedPath = formData.has('agent_id') ? path : this.carryAgent(path).path
    const url = `${this.baseUrl}${scopedPath}`
    // A plain `fetch` throws a bare `TypeError: Failed to fetch` for any
    // network-level failure. In Electron this is almost never "the backend is
    // down" — the backend is a local child process that either answers with a
    // JSON error or a real HTTP status. It's a transient connection reset:
    // the WSGI thread pool is momentarily busy (an SSE stream holding threads,
    // a concurrent request), or the socket got dropped mid-body. It's
    // intermittent and unrelated to the file's type, which is why some uploads
    // go through and others don't. So retry a few times with backoff before
    // giving up, and never surface the internal "local service / backend"
    // wording to the user — just tell them the upload was interrupted.
    const maxAttempts = 4
    let lastErr: unknown
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt))
      try {
        const res = await fetch(url, {
          method: 'POST',
          body: formData,
          credentials: 'include',
          headers: this.authToken ? { Authorization: `Bearer ${this.authToken}` } : undefined,
        })
        if (!res.ok) {
          this.noteStatus(res)
          // The backend returns JSON errors even on failure; surface its message
          // when present so the user sees the real reason (e.g. file too large).
          let detail = res.statusText
          try {
            const body = await res.clone().json()
            if (body?.message) detail = body.message
          } catch {
            /* non-JSON error body */
          }
          throw new Error(`HTTP ${res.status}: ${detail}`)
        }
        return res.json()
      } catch (e) {
        lastErr = e
        // Only retry the network-level failure; a real HTTP error is final.
        const isNetwork = e instanceof TypeError
        if (!isNetwork) throw e
      }
    }
    // Keep the technical detail (the target URL and raw error) in the console
    // for bug reports, but hand the user a plain, non-alarming message.
    console.error(`[api] upload network failure to ${url}:`, lastErr)
    throw new Error(t('upload_network_error'))
  }

  /** A file's bytes in memory, for a multipart body to carry.
   *
   * In Electron, `fetch` streaming a File straight from disk intermittently
   * rejects with a bare "Failed to fetch" (see `uploadFile`), and a retry of the
   * same File hits the same backing path. Reading the bytes first sidesteps it;
   * on failure the File itself is returned so behavior only degrades.
   */
  private async fileBytes(file: File): Promise<Blob | File> {
    try {
      return new Blob([await file.arrayBuffer()], { type: file.type })
    } catch {
      return file
    }
  }

  // ---------------------------------------------------------
  // Chat / messages
  // ---------------------------------------------------------

  async sendMessage(
    sessionId: string,
    message: string,
    opts?: {
      stream?: boolean
      attachments?: Attachment[]
      isVoice?: boolean
      lang?: string
      /** The conversation's owner Agent; defaults to the active one. */
      agentId?: string
      /** A teammate addressed for this turn (group chat); the owner still owns
       *  the conversation, this only changes who answers. */
      speakerAgentId?: string
      /** Shown for this turn instead of `message`, which the agent still gets in full. */
      display?: string
    }
  ): Promise<{
    status: string
    request_id: string
    stream: boolean
    inline_reply?: string
    speaker?: string
    message?: string
  }> {
    // Route to a specific Agent when asked, else the active one. Empty (legacy
    // single-Agent) omits agent_id entirely, so the backend uses its default.
    const agentId = opts?.agentId || this.activeAgentId
    const body: Record<string, unknown> = {
      session_id: sessionId,
      message,
      stream: opts?.stream ?? true,
      attachments: opts?.attachments,
      is_voice: opts?.isVoice ?? false,
      lang: opts?.lang,
    }
    if (agentId) body.agent_id = agentId
    if (opts?.speakerAgentId) body.speaker_agent_id = opts.speakerAgentId
    if (opts?.display) body.display = opts.display
    return this.request('/message', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  async poll(sessionId: string): Promise<{
    status: string
    has_content: boolean
    content?: string
    request_id?: string
    timestamp?: number
  }> {
    return this.request('/poll', {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId }),
    })
  }

  async cancel(opts: { requestId?: string; sessionId?: string; lang?: string }): Promise<{ status: string; cancelled: number }> {
    return this.request('/cancel', {
      method: 'POST',
      body: JSON.stringify({ request_id: opts.requestId, session_id: opts.sessionId, lang: opts.lang }),
    })
  }

  // EventSource can't set an Authorization header, so append the auth token as
  // a query param for SSE endpoints (the backend accepts it there).
  private withToken(url: string): string {
    if (!this.authToken) return url
    const sep = url.includes('?') ? '&' : '?'
    return `${url}${sep}token=${encodeURIComponent(this.authToken)}`
  }

  createSSEStream(requestId: string): EventSource {
    return new EventSource(this.withToken(`${this.baseUrl}/stream?request_id=${requestId}`))
  }

  async deleteMessage(opts: {
    sessionId: string
    userSeq: number
    deleteUser?: boolean
    cascade?: boolean
    /** Owner of the session; defaults to the active Agent. */
    agentId?: string
  }): Promise<{ status: string; deleted: number }> {
    const body: Record<string, unknown> = {
      session_id: opts.sessionId,
      user_seq: opts.userSeq,
      delete_user: opts.deleteUser ?? true,
      cascade: opts.cascade ?? false,
    }
    if (opts.agentId) body.agent_id = opts.agentId
    return this.request('/api/messages/delete', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  // ---------------------------------------------------------
  // Upload / files
  // ---------------------------------------------------------

  // Whether the backend runs on this machine. Only then does a local file path
  // mean anything to it; a remote backend must receive the bytes.
  private isLoopbackBackend(): boolean {
    try {
      const host = new URL(this.baseUrl).hostname
      return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1'
    } catch {
      return false
    }
  }

  private desktopTokenPromise: Promise<string> | null = null

  private getDesktopToken(): Promise<string> {
    if (!this.desktopTokenPromise) {
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined
      this.desktopTokenPromise = api?.getDesktopToken
        ? api.getDesktopToken().catch(() => '')
        : Promise.resolve('')
    }
    return this.desktopTokenPromise
  }

  /**
   * Hand the local backend the file's path and let it copy the file itself.
   *
   * Resolves to null when this route doesn't apply (no path, remote backend,
   * not running under the desktop shell) or the backend declines, so the
   * caller falls back to a regular multipart upload. Never throws.
   */
  private async importLocalFile(
    file: File,
    sessionId?: string
  ): Promise<UploadResult | null> {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api?.getPathForFile || !this.isLoopbackBackend()) return null
    const localPath = api.getPathForFile(file)
    if (!localPath) return null
    const token = await this.getDesktopToken()
    if (!token) return null
    try {
      const body: Record<string, unknown> = { local_path: localPath }
      if (sessionId) body.session_id = sessionId
      const res = await this.request<UploadResult>('/upload', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'X-Cow-Desktop-Token': token },
      })
      if (res?.status === 'success') return res
      console.warn('[api] import by path declined, falling back to upload:', res?.message)
      return null
    } catch (e) {
      console.warn('[api] import by path failed, falling back to upload:', e)
      return null
    }
  }

  async uploadFile(file: File, sessionId?: string): Promise<UploadResult> {
    // Same machine, same disk: skip the HTTP body entirely when we can. The
    // multipart route below stays as the fallback for pasted images (no path),
    // remote backends and plain browsers.
    const imported = await this.importLocalFile(file, sessionId)
    if (imported) return imported

    const formData = new FormData()
    // Read the file into memory (a Blob) instead of appending the File directly.
    // In Electron, `fetch` streaming a File straight from disk intermittently
    // rejects with a bare "Failed to fetch" (net::ERR while reading the backing
    // file — moved/locked path, sandbox, special chars in the name), even for
    // small files. Materializing the bytes first sidesteps that disk-streaming
    // path; the original name is preserved so the backend keeps the extension.
    try {
      const buf = await file.arrayBuffer()
      formData.append('file', new Blob([buf], { type: file.type }), file.name)
    } catch {
      // Reading failed (rare): fall back to the raw File so behavior degrades
      // gracefully rather than blocking the upload entirely.
      formData.append('file', file)
    }
    if (sessionId) formData.append('session_id', sessionId)
    return this.postFormData('/upload', formData)
  }

  getFileUrl(previewUrl: string): string {
    if (/^https?:\/\//.test(previewUrl)) return previewUrl
    // Served via <img src>, which can't set headers — carry the token in the
    // query so protected file endpoints load under web_password.
    return this.withToken(`${this.baseUrl}${previewUrl}`)
  }

  getServeFileUrl(absPath: string): string {
    return this.withToken(`${this.baseUrl}/api/file?path=${encodeURIComponent(absPath)}`)
  }

  /** Same file endpoint, marked as a download so the shell can save raw bytes. */
  getDownloadFileUrl(absPath: string): string {
    return this.withToken(`${this.baseUrl}/api/file?path=${encodeURIComponent(absPath)}&download=1`)
  }

  // ---------------------------------------------------------
  // Workspace browsing / preview
  // ---------------------------------------------------------

  // Workspace endpoints accept an optional session so they resolve against the
  // session's project dir (when one is open) instead of always ~/cow.
  private sessionQuery(session?: string): string {
    return session ? `&session=${encodeURIComponent(session)}` : ''
  }

  async workspaceTree(path = '', session?: string): Promise<WorkspaceTree & ApiResult> {
    return this.request(`/api/workspace/tree?path=${encodeURIComponent(path)}${this.sessionQuery(session)}`)
  }

  async workspaceSearch(query: string, limit = 30, session?: string): Promise<{ results: WorkspaceEntry[] } & ApiResult> {
    return this.request(`/api/workspace/search?q=${encodeURIComponent(query)}&limit=${limit}${this.sessionQuery(session)}`)
  }

  async workspaceResolve(path: string, session?: string): Promise<{ file: WorkspaceEntry } & ApiResult> {
    return this.request(`/api/workspace/resolve?path=${encodeURIComponent(path)}${this.sessionQuery(session)}`)
  }

  /**
   * Text content of one workspace file, for the preview panel's editor.
   *
   * Unlike the preview URL used for rendering, this reports the `mtime` to pass
   * back on save and whether the file is editable at all.
   */
  async workspaceRead(path: string, session?: string): Promise<WorkspaceReadResult & ApiResult> {
    return this.request(`/api/workspace/read?path=${encodeURIComponent(path)}${this.sessionQuery(session)}`)
  }

  /**
   * Save edited text back to a workspace file.
   *
   * The backend answers 200 even when it refuses, so the caller must check
   * `status`: `code === 'conflict'` means the file changed since
   * `expectedMtime` and the user has to choose between reloading and
   * overwriting. Pass `expectedMtime: null` to force the overwrite.
   */
  async workspaceWrite(args: {
    path: string
    content: string
    session?: string
    expectedMtime?: number | null
  }): Promise<WorkspaceWriteResult & ApiResult> {
    return this.request('/api/workspace/write', {
      method: 'POST',
      body: JSON.stringify({
        path: args.path,
        content: args.content,
        session: args.session || '',
        expected_mtime: args.expectedMtime ?? null,
      }),
    })
  }

  // ---------------------------------------------------------
  // Project workspace (per-session working directory)
  // ---------------------------------------------------------

  async getProjects(session: string): Promise<ProjectState & ApiResult> {
    return this.request(`/api/projects?session=${encodeURIComponent(session)}`)
  }

  /** Bind the session to a project dir, or clear it (projectDir=null → ~/cow). */
  async selectProject(session: string, projectDir: string | null): Promise<ProjectState & ApiResult> {
    return this.request('/api/projects/select', {
      method: 'POST',
      body: JSON.stringify({ session, project_dir: projectDir }),
    })
  }

  /** Create a new project folder under the projects root and select it. */
  async createProject(session: string, name: string): Promise<ProjectState & ApiResult & { path?: string }> {
    return this.request('/api/projects/create', {
      method: 'POST',
      body: JSON.stringify({ session, name }),
    })
  }

  /** Persist the user-defined order of project spaces in the sidebar. */
  async setProjectsOrder(order: string[]): Promise<ApiResult> {
    return this.request('/api/projects/order', {
      method: 'POST',
      body: JSON.stringify({ order }),
    })
  }

  /** Rename a project's display label (record only; files on disk untouched). */
  async renameProject(path: string, name: string): Promise<ApiResult & { name?: string }> {
    return this.request('/api/projects/manage', {
      method: 'PUT',
      body: JSON.stringify({ path, name }),
    })
  }

  /** Forget a project record and unbind its sessions (files on disk kept). */
  async deleteProject(path: string): Promise<ApiResult & { unbound?: number }> {
    return this.request('/api/projects/manage', {
      method: 'DELETE',
      body: JSON.stringify({ path }),
    })
  }

  /** Absolute URL for a `/preview/...` path. The signed token in the path is
   *  what authorizes it, so no auth token is appended. */
  getPreviewUrl(previewPath: string): string {
    if (/^https?:\/\//.test(previewPath)) return previewPath
    return `${this.baseUrl}${previewPath}`
  }

  // ---------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------

  // Conversations live in their owner Agent's store. Every session call below
  // takes the owner (`agentId`) explicitly so the list can act on any row, not
  // just the active Agent's; when omitted, the active Agent (the owner of the
  // open conversation) is carried automatically. Single-Agent installs pass
  // nothing and get the legacy requests.

  /** All Agents' web sessions merged into one recency-ordered list. A
   *  single-Agent backend returns exactly its own list (with an `agent` badge);
   *  a legacy backend ignores the unknown `scope` parameter. */
  async getSessions(page = 1, pageSize = 50): Promise<SessionsPage> {
    return this.request<{ status: string } & SessionsPage>(
      `/api/sessions?page=${page}&page_size=${pageSize}&scope=all`
    )
  }

  async deleteSession(sessionId: string, agentId?: string): Promise<ApiResult> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}`, agentId), {
      method: 'DELETE',
    })
  }

  async renameSession(sessionId: string, title: string, agentId?: string): Promise<ApiResult> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}`, agentId), {
      method: 'PUT',
      body: JSON.stringify(agentId ? { title, agent_id: agentId } : { title }),
    })
  }

  /** Pin or unpin a session; pinned sessions sort to the top of their group. */
  async setSessionPinned(sessionId: string, pinned: boolean, agentId?: string): Promise<ApiResult> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}`, agentId), {
      method: 'PUT',
      body: JSON.stringify(agentId ? { pinned, agent_id: agentId } : { pinned }),
    })
  }

  /** This session's effective model + permission (and team), with the catalog to switch. */
  async getSessionSettings(sessionId: string, agentId?: string): Promise<{ status: string } & SessionSettingsState> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}/settings`, agentId))
  }

  /** Set or clear this session's model / permission override, or its team
   *  members. Pass null to a field to drop the override and follow the global
   *  default (null members = nobody invited). */
  async updateSessionSettings(
    sessionId: string,
    body: { provider?: string | null; model?: string | null; permission?: string | null; members?: string[] | null },
    agentId?: string
  ): Promise<{ status: string } & Partial<SessionSettingsState> & { message?: string }> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}/settings`, agentId), {
      method: 'POST',
      body: JSON.stringify(agentId ? { ...body, agent_id: agentId } : body),
    })
  }

  async generateSessionTitle(
    sessionId: string,
    userMessage: string,
    assistantReply?: string,
    agentId?: string
  ): Promise<{ status: string; title: string }> {
    const body: Record<string, unknown> = { user_message: userMessage, assistant_reply: assistantReply }
    if (agentId) body.agent_id = agentId
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}/generate_title`, agentId), {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  async clearContext(sessionId: string, agentId?: string): Promise<{ status: string; context_start_seq: number }> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}/clear_context`, agentId), {
      method: 'POST',
      body: JSON.stringify(agentId ? { agent_id: agentId } : {}),
    })
  }

  async getContextUsage(sessionId: string, agentId?: string): Promise<{ status: string } & ContextUsage> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}/context_usage`, agentId))
  }

  // Synchronous manual compaction (same logic as the /compact command). Returns
  // the refreshed usage so the caller can redraw the chart without a refetch.
  async compactContext(
    sessionId: string,
    agentId?: string,
  ): Promise<{
    status: string
    ok?: boolean
    available?: boolean
    compacted_turns?: number
    before?: number
    after?: number
    usage?: ContextUsage | null
  }> {
    return this.request(this.scoped(`/api/sessions/${encodeURIComponent(sessionId)}/compact_context`, agentId), {
      method: 'POST',
      body: JSON.stringify(agentId ? { agent_id: agentId } : {}),
    })
  }

  async getHistory(
    sessionId: string,
    page = 1,
    pageSize = 20,
    agentId?: string,
    untilSeq?: number
  ): Promise<HistoryPage> {
    const until = untilSeq != null ? `&until_seq=${untilSeq}` : ''
    return this.request<{ status: string } & HistoryPage>(
      this.scoped(
        `/api/history?session_id=${encodeURIComponent(sessionId)}&page=${page}&page_size=${pageSize}${until}`,
        agentId
      )
    )
  }

  // Lightweight index of a session's user messages for the navigation timeline.
  // Returns the whole conversation's user turns at once (no pagination): the
  // payload is small since it only carries {seq, preview, created_at}.
  async getUserMessages(sessionId: string, agentId?: string): Promise<UserMessageIndex> {
    return this.request<{ status: string } & UserMessageIndex>(
      this.scoped(`/api/history/user_messages?session_id=${encodeURIComponent(sessionId)}`, agentId)
    )
  }

  // ---------------------------------------------------------
  // Config
  // ---------------------------------------------------------

  async getConfig(): Promise<ConfigData> {
    return this.request<{ status: string } & ConfigData>('/config')
  }

  async updateConfig(updates: Record<string, unknown>): Promise<{ status: string; applied: Record<string, unknown> }> {
    const save = this.request<{ status: string; applied: Record<string, unknown>; auth_token?: string }>('/config', {
      method: 'POST',
      body: JSON.stringify({ updates }),
    }).then((res) => {
      // Setting a password voids the current token; the backend returns one
      // signed with the new password.
      if (res.auth_token) this.setAuthToken(res.auth_token)
      return res
    })
    if (!('web_password' in updates)) return save
    this.passwordChange = save
    try {
      return await save
    } finally {
      if (this.passwordChange === save) this.passwordChange = null
    }
  }

  /** The OpenAI-compatible chat API: whether it is on, its key, and the Agents it serves. */
  async getExternalApi(): Promise<ApiResult & ExternalApiState> {
    return this.request('/api/external_api')
  }

  async updateExternalApi(
    action: 'enable' | 'disable' | 'regenerate'
  ): Promise<ApiResult & ExternalApiState> {
    return this.request('/api/external_api', { method: 'POST', body: JSON.stringify({ action }) })
  }

  // ---------------------------------------------------------
  // Integrations: public address and guest pages
  // ---------------------------------------------------------

  async getIntegrations(): Promise<ApiResult & IntegrationsState> {
    return this.request('/api/integrations')
  }

  async savePublicUrl(publicUrl: string): Promise<ApiResult & IntegrationsState> {
    return this.request('/api/integrations', { method: 'PUT', body: JSON.stringify({ public_url: publicUrl }) })
  }

  /** Saves web_host; the server restarts on it right after answering. */
  async saveListenHost(host: string): Promise<ApiResult & IntegrationsState & { reason?: string }> {
    return this.request('/api/integrations', { method: 'PUT', body: JSON.stringify({ web_host: host }) })
  }

  /** Guest pages belong to the instance, not an Agent, and their errors carry a reason code. */
  private async shareRequest<T>(path: string, method = 'GET', body?: unknown | FormData): Promise<T> {
    const isForm = body instanceof FormData
    const res = await fetch(`${this.baseUrl}/api/guest-shares${path}`, {
      method,
      credentials: 'include',
      headers: {
        ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
        ...(this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {}),
      },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    })
    let data: Record<string, unknown> = {}
    try {
      data = await res.json()
    } catch {
      /* empty body */
    }
    if (!res.ok || data.status === 'error') {
      this.noteStatus(res)
      throw new ShareApiError(String(data.message || `HTTP ${res.status}`), String(data.reason || ''))
    }
    return data as T
  }

  listGuestShares(): Promise<GuestSharesOverview> {
    return this.shareRequest('')
  }

  setGuestSharesEnabled(enabled: boolean): Promise<{ feature: GuestFeature }> {
    return this.shareRequest('', 'PUT', { enabled })
  }

  getGuestShare(slug: string): Promise<{ share: GuestShare }> {
    return this.shareRequest(`/${encodeURIComponent(slug)}`)
  }

  createGuestShare(config: GuestShareConfig, guestMd: string): Promise<{ share: GuestShare }> {
    return this.shareRequest('', 'POST', { config, guest_md: guestMd })
  }

  updateGuestShare(slug: string, config: GuestShareConfig, guestMd?: string): Promise<{ share: GuestShare }> {
    return this.shareRequest(`/${encodeURIComponent(slug)}`, 'PUT', guestMd === undefined ? { config } : { config, guest_md: guestMd })
  }

  deleteGuestShare(slug: string): Promise<ApiResult> {
    return this.shareRequest(`/${encodeURIComponent(slug)}`, 'DELETE')
  }

  guestShareAction(
    slug: string,
    action: 'confirm' | 'reset-link' | 'disable' | 'enable' | 'password',
    body: Record<string, unknown> = {}
  ): Promise<{ share: GuestShare }> {
    return this.shareRequest(`/${encodeURIComponent(slug)}/${action}`, 'POST', body)
  }

  uploadGuestShareLogo(slug: string, file: File): Promise<{ share: GuestShare }> {
    const form = new FormData()
    form.append('file', file)
    return this.shareRequest(`/${encodeURIComponent(slug)}/logo`, 'POST', form)
  }

  deleteGuestShareLogo(slug: string): Promise<{ share: GuestShare }> {
    return this.shareRequest(`/${encodeURIComponent(slug)}/logo`, 'DELETE')
  }

  guestShareLogoUrl(share: Pick<GuestShare, 'slug' | 'logo_version'>): string {
    return share.logo_version
      ? this.withToken(`${this.baseUrl}/api/guest-shares/${encodeURIComponent(share.slug)}/logo?v=${share.logo_version}`)
      : `${this.baseUrl}/assets/logo.jpg`
  }

  guestShareLogs(slug: string): Promise<{ sessions: GuestLogSession[] }> {
    return this.shareRequest(`/${encodeURIComponent(slug)}/logs`)
  }

  guestShareLog(slug: string, sessionId: string): Promise<{ records: GuestLogRecord[] }> {
    return this.shareRequest(`/${encodeURIComponent(slug)}/logs/${encodeURIComponent(sessionId)}`)
  }

  // ---------------------------------------------------------
  // Menu (shared with the web console) and the artifacts it can hold
  // ---------------------------------------------------------

  /** The menu the user arranged, or null while they keep the built-in one. */
  async getMenu(): Promise<ApiResult & { menu: MenuDoc | null }> {
    return this.request('/api/menu')
  }

  /** Save the whole menu; null goes back to the built-in one. */
  async saveMenu(menu: MenuDoc | null): Promise<ApiResult & { menu: MenuDoc | null }> {
    return this.request('/api/menu', { method: 'POST', body: JSON.stringify({ menu }) })
  }

  /** Web pages and markdown documents produced across every Agent's conversations, newest first. */
  async listPageArtifacts(query: string, limit = 40): Promise<ApiResult & { items: ArtifactListItem[] }> {
    return this.listArtifacts({ scope: 'all', kind: 'page', q: query, limit })
  }

  // ---------------------------------------------------------
  // Artifacts: the files the conversations produced, across Agents
  // ---------------------------------------------------------

  /**
   * One page of the index, pinned first, then newest first. `scope` is `all`
   * or an Agent id, and decides whose files are listed, so the active Agent is
   * not carried.
   */
  async listArtifacts(params: {
    scope: string
    kind?: string
    q?: string
    path?: string
    offset?: number
    limit?: number
  }): Promise<ApiResult & { items: ArtifactListItem[]; has_more: boolean }> {
    const qs = new URLSearchParams({
      scope: params.scope,
      kind: params.kind || '',
      q: params.q || '',
      path: params.path || '',
      offset: String(params.offset || 0),
      limit: String(params.limit || 48),
      agent_id: '',
    })
    return this.request(`/api/artifacts?${qs.toString()}`)
  }

  /** Put a file back in the index, attributed to the turn it came from. */
  async addArtifact(body: {
    path: string
    session_id: string
    agent_id: string
    turn_seq: number | null
  }): Promise<ApiResult & { item: ArtifactListItem | null }> {
    return this.request('/api/artifacts/add', { method: 'POST', body: JSON.stringify(body) })
  }

  async pinArtifact(id: number, agentId: string, pinned: boolean): Promise<ApiResult & { pinned_at: number }> {
    return this.request('/api/artifacts/pin', {
      method: 'POST',
      body: JSON.stringify({ id, agent_id: agentId, pinned }),
    })
  }

  /** Name an entry in the view; the file keeps its name on disk, and '' restores it. */
  async renameArtifact(id: number, agentId: string, title: string): Promise<ApiResult & { title: string }> {
    return this.request('/api/artifacts/rename', {
      method: 'POST',
      body: JSON.stringify({ id, agent_id: agentId, title }),
    })
  }

  /** Forget an entry; the file stays where it is. */
  async deleteArtifact(id: number, agentId: string): Promise<ApiResult & { removed: boolean }> {
    return this.request('/api/artifacts/delete', {
      method: 'POST',
      body: JSON.stringify({ id, agent_id: agentId }),
    })
  }

  // ---------------------------------------------------------
  // Models console
  // ---------------------------------------------------------

  async getModels(): Promise<ModelsData> {
    return this.request<{ status: string } & ModelsData>('/api/models')
  }

  async modelsAction(action: ModelsAction): Promise<Record<string, unknown> & { status: string }> {
    return this.request('/api/models', {
      method: 'POST',
      body: JSON.stringify(action),
    })
  }

  // ---------------------------------------------------------
  // Agents / team roster (multi-Agent mode)
  //
  // A legacy single-Agent backend still answers GET /api/agents with a
  // one-entry roster (the synthesized default Agent), so these are safe to call
  // everywhere; the UI decides whether to surface multi-Agent affordances based
  // on the roster size, never by assuming the endpoint is absent.
  // ---------------------------------------------------------

  async getAgents(): Promise<RosterSnapshot> {
    return this.request<RosterSnapshot>('/api/agents')
  }

  async agentAction(
    body: Record<string, unknown>
  ): Promise<Record<string, unknown> & { status: string }> {
    return this.request('/api/agents', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  // A cache-busting URL for an Agent's uploaded avatar. `version` should change
  // whenever the image is replaced so the <img> refetches (the roster revision
  // works well as the token). Carries the auth token for password-protected
  // backends, like the other file endpoints.
  agentAvatarUrl(agentId: string, version: string): string {
    return this.withToken(
      `${this.baseUrl}/api/agents/${encodeURIComponent(agentId)}/avatar?v=${encodeURIComponent(version)}`
    )
  }

  async uploadAgentAvatar(agentId: string, file: File): Promise<{ status: string; message?: string; revision?: string }> {
    const formData = new FormData()
    formData.append('avatar', file)
    return this.postFormData(`/api/agents/${encodeURIComponent(agentId)}/avatar`, formData)
  }

  // An Agent's editable core files (AGENT.md / USER.md / RULE.md / MEMORY.md).
  // The read returns the current content plus a revision used for optimistic
  // concurrency on write.
  async getAgentCoreFile(
    agentId: string,
    filename: string
  ): Promise<{ status: string; content?: string; revision?: string; message?: string }> {
    return this.request(
      `/api/agents/${encodeURIComponent(agentId)}/files/${encodeURIComponent(filename)}`
    )
  }

  async saveAgentCoreFile(
    agentId: string,
    filename: string,
    content: string,
    revision?: string
  ): Promise<{ status: string; revision?: string; message?: string }> {
    return this.request(
      `/api/agents/${encodeURIComponent(agentId)}/files/${encodeURIComponent(filename)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ content, revision }),
      }
    )
  }

  // ---------------------------------------------------------
  // Channels
  // ---------------------------------------------------------

  async getChannels(): Promise<ChannelInfo[]> {
    // The list is ordered per language, and this window's language is kept
    // locally, so it may differ from the backend's global setting.
    const data = await this.request<{ status: string; channels: ChannelInfo[] }>(
      `/api/channels?lang=${getLang()}`
    )
    return data.channels
  }

  // Full channels response including the multi-Agent fields. A legacy backend
  // simply omits `multi_agent`/`instances`, so callers see them as undefined
  // and fall back to the single-instance path — no behavior change.
  async getChannelsFull(): Promise<ChannelsResponse> {
    return this.request<ChannelsResponse>(`/api/channels?lang=${getLang()}`)
  }

  async channelAction(
    action: ChannelAction,
    channel: string,
    config?: Record<string, unknown>,
    instanceId?: string
  ): Promise<Record<string, unknown> & { status: string }> {
    // instance_id is only meaningful in multi-Agent mode (multi-instance
    // channels). Sending an empty string is what "create a new instance" means
    // to the backend; omitting it entirely keeps the legacy per-type path.
    const body: Record<string, unknown> = { action, channel, config }
    if (instanceId !== undefined) body.instance_id = instanceId
    return this.request('/api/channels', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  // Weixin QR login. Pass instance_id so a live card reads that channel's
  // own code instead of opening a standalone session (which would mint a
  // second instance on confirm).
  async getWeixinQr(instanceId?: string): Promise<{ status: string; qrcode_url?: string; qr_image?: string; source?: string; message?: string }> {
    const q = instanceId ? `?instance_id=${encodeURIComponent(instanceId)}` : ''
    return this.request(`/api/weixin/qrlogin${q}`)
  }

  async weixinQrAction(action: 'poll' | 'refresh'): Promise<Record<string, unknown> & { status: string }> {
    return this.request('/api/weixin/qrlogin', {
      method: 'POST',
      body: JSON.stringify({ action }),
    })
  }

  // Feishu one-click register
  async getFeishuRegister(): Promise<{ status: string; register_status?: string; qrcode_url?: string; qr_image?: string; expire_in?: number; message?: string }> {
    return this.request('/api/feishu/register')
  }

  async feishuRegisterPoll(): Promise<Record<string, unknown> & { status: string }> {
    return this.request('/api/feishu/register', {
      method: 'POST',
      body: JSON.stringify({ action: 'poll' }),
    })
  }

  // ---------------------------------------------------------
  // Tools & skills
  // ---------------------------------------------------------

  async getTools(): Promise<ToolInfo[]> {
    const data = await this.request<{ status: string; tools: ToolInfo[] }>('/api/tools')
    return data.tools
  }

  // The global Skills page stays global (no agent scope), matching the web
  // console: it manages the shared skill library. Per-Agent skill *selection*
  // is a separate concern handled on the Agents page, which passes an explicit
  // agentId to read/write that Agent's subset.
  async getSkills(agentId?: string): Promise<SkillInfo[]> {
    const path = agentId ? `/api/skills?agent_id=${encodeURIComponent(agentId)}` : '/api/skills'
    const data = await this.request<{ status: string; skills: SkillInfo[] }>(path)
    return data.skills
  }

  async toggleSkill(name: string, action: 'open' | 'close'): Promise<ApiResult> {
    return this.request('/api/skills', {
      method: 'POST',
      body: JSON.stringify({ action, name }),
    })
  }

  /** Fetch a skill into a staging area so it can be reviewed before installing. */
  async previewSkill(source: SkillMarketSource, value: string): Promise<SkillPreviewResult> {
    return this.request('/api/skills', {
      method: 'POST',
      body: JSON.stringify({ action: 'preview', source, value }),
    })
  }

  /** Stage uploaded files; `path` keeps each file's place inside a dropped folder. */
  async uploadSkill(files: Array<{ file: File; path: string }>): Promise<SkillPreviewResult> {
    const formData = new FormData()
    for (const { file, path } of files) {
      formData.append('files', file, file.name)
      formData.append('paths', path)
    }
    return this.postFormData('/api/skills/upload', formData)
  }

  async confirmSkill(token: string, names: string[]): Promise<ApiResult & { installed?: string[] }> {
    return this.request('/api/skills', {
      method: 'POST',
      body: JSON.stringify({ action: 'confirm', token, names }),
    })
  }

  async discardSkill(token: string): Promise<ApiResult> {
    return this.request('/api/skills', {
      method: 'POST',
      body: JSON.stringify({ action: 'discard', token }),
    })
  }

  /** Install straight from a remote spec (e.g. an https archive URL), without staging. */
  /** `meta` is recorded on the skill when the spec installs exactly one. */
  async installSkill(spec: string, meta?: SkillInstallMeta): Promise<ApiResult & { installed?: string[] }> {
    return this.request('/api/skills', {
      method: 'POST',
      body: JSON.stringify({ action: 'install', spec, ...(meta ? { meta } : {}) }),
    })
  }

  async deleteSkill(name: string): Promise<ApiResult> {
    return this.request('/api/skills', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', name }),
    })
  }

  async getMcpServers(): Promise<McpServersResult> {
    const res: McpServersResult = await this.request('/api/mcp/servers')
    // A broken mcp.json answers 200 with status "error"; surface it instead of
    // rendering an empty list that looks like the configuration was lost.
    if (res && res.status === 'error') {
      throw new Error(res.message || 'failed to load MCP servers')
    }
    return res
  }

  async saveMcpServers(servers: McpServerConfig[]): Promise<McpServersResult> {
    return this.request('/api/mcp/servers', {
      method: 'PUT',
      body: JSON.stringify({ servers }),
    })
  }

  async testMcpServer(server: McpServerConfig): Promise<McpTestResult> {
    return this.request('/api/mcp/servers/test', {
      method: 'POST',
      body: JSON.stringify({ server }),
    })
  }

  /**
   * Create a skill from the fields a form collects (multipart: the body carries
   * files as well as text). `name` is a title, which the server reduces to the
   * hyphen-case name the directory uses; `files` are bundled beside SKILL.md.
   *
   * An attachment picked as part of a folder keeps the path it sat at, sent in a
   * field of its own the way an uploaded folder's paths are: a skill's resources
   * come as a `scripts/` directory as often as they come as loose files.
   */
  async createSkill(args: {
    name: string
    description: string
    body?: string
    files?: File[]
  }): Promise<SkillCreateResult & ApiResult> {
    const formData = new FormData()
    formData.append('name', args.name)
    formData.append('description', args.description)
    formData.append('body', args.body || '')
    for (const file of args.files || []) {
      formData.append('files', await this.fileBytes(file), file.name)
      formData.append('relative_paths', file.webkitRelativePath || file.name)
    }
    return this.postFormData('/api/skills/create', formData)
  }

  /**
   * The files one skill is made of: its SKILL.md, and the `scripts/`,
   * `references/` and assets installed beside it.
   */
  async listSkillFiles(name: string): Promise<SkillFileEntry[]> {
    const data = await this.request<{ status: string; files: SkillFileEntry[] }>(
      `/api/skills/files?name=${encodeURIComponent(name)}`
    )
    return data.files || []
  }

  /**
   * Read one of a skill's files, its SKILL.md by default.
   *
   * The skill is addressed by name rather than by path: which directory a name
   * resolves to is the loader's business, and a builtin skill sits outside the
   * workspace. `path` then names a file inside that directory.
   */
  async readSkill(name: string, path?: string): Promise<SkillContent & ApiResult> {
    const query = `name=${encodeURIComponent(name)}`
      + (path ? `&path=${encodeURIComponent(path)}` : '')
    return this.request(`/api/skills/content?${query}`)
  }

  /**
   * Save one of a skill's files.
   *
   * Refuses a skill that ships with the installation, and answers
   * `code === 'conflict'` when the file changed since `expectedMtime` - both
   * with status 200, so the caller has to look.
   */
  async writeSkill(args: {
    name: string
    path?: string
    content: string
    expectedMtime?: number | null
  }): Promise<WorkspaceWriteResult & ApiResult> {
    return this.request('/api/skills/content', {
      method: 'POST',
      body: JSON.stringify({
        name: args.name,
        path: args.path || '',
        content: args.content,
        expected_mtime: args.expectedMtime ?? null,
      }),
    })
  }

  // ---------------------------------------------------------
  // Memory
  // ---------------------------------------------------------

  async getMemoryList(
    page = 1,
    pageSize = 20,
    category: MemoryCategory = 'memory',
    agentId?: string
  ): Promise<MemoryPage> {
    return this.request<{ status: string } & MemoryPage>(
      this.scoped(`/api/memory?page=${page}&page_size=${pageSize}&category=${category}`, agentId)
    )
  }

  /**
   * Read a memory file.
   *
   * `rel_path` is what an edit needs: memory files are addressed by name and
   * category here, but the read and write endpoints take a path. `agentId`
   * scopes the read to the right agent's workspace in a multi-agent setup.
   */
  async getMemoryDoc(
    filename: string,
    category: MemoryCategory = 'memory',
    agentId?: string
  ): Promise<MemoryDoc & ApiResult> {
    return this.request(
      this.scoped(
        `/api/memory/content?filename=${encodeURIComponent(filename)}&category=${category}`,
        agentId
      )
    )
  }

  // ---------------------------------------------------------
  // Knowledge
  // ---------------------------------------------------------

  async getKnowledgeList(agentId?: string): Promise<KnowledgeList> {
    return this.request<{ status: string } & KnowledgeList>(this.scoped('/api/knowledge/list', agentId))
  }

  // `mtime` and `editable` are what an editor needs to offer a safe save: the
  // baseline a stale write is rejected against, and whether the page may be
  // written back at all (index.md and log.md are the Agent's to maintain).
  async readKnowledge(
    path: string,
    agentId?: string
  ): Promise<KnowledgeReadResult> {
    return this.request(this.scoped(`/api/knowledge/read?path=${encodeURIComponent(path)}`, agentId))
  }

  async getKnowledgeGraph(agentId?: string): Promise<KnowledgeGraph> {
    return this.request<KnowledgeGraph>(this.scoped('/api/knowledge/graph', agentId))
  }

  /** Chinese substring search over titles and bodies (server-side index). */
  async searchKnowledge(q: string, agentId?: string, limit = 20): Promise<KnowledgeSearchResult> {
    const query = `q=${encodeURIComponent(q)}&limit=${limit}`
    return this.request<KnowledgeSearchResult>(this.scoped(`/api/knowledge/search?${query}`, agentId))
  }

  async getKnowledgeMeta(path: string, agentId?: string): Promise<KnowledgeMeta> {
    const res = await this.request<{ status: string; meta?: KnowledgeMeta }>(
      this.scoped(`/api/knowledge/meta?path=${encodeURIComponent(path)}`, agentId)
    )
    return res.meta || {}
  }

  async updateKnowledgeMeta(path: string, meta: KnowledgeMeta, agentId?: string): Promise<KnowledgeMeta> {
    const res = await this.knowledgeAction({
      action: 'update_meta',
      payload: { path, meta },
      ...(agentId ? { agent_id: agentId } : {}),
    })
    return ((res.payload as { meta?: KnowledgeMeta } | undefined)?.meta) || {}
  }

  async knowledgeAction(req: KnowledgeAction): Promise<Record<string, unknown> & { status: string }> {
    return this.request('/api/knowledge/action', {
      method: 'POST',
      body: JSON.stringify(this.withAgent(req as unknown as Record<string, unknown>)),
    })
  }

  // Bulk import: upload .md/.txt files into a target category (multipart).
  async importKnowledge(
    files: File[],
    targetCategory: string,
    agentId?: string,
    meta?: KnowledgeMeta
  ): Promise<{ status: string; message?: string; payload?: KnowledgeImportPayload }> {
    const formData = new FormData()
    formData.append('target_category', targetCategory)
    formData.append('conflict_strategy', 'rename')
    Object.entries(meta || {}).forEach(([key, value]) => {
      if (value) formData.append(key, value)
    })
    const scope = (agentId ?? this.activeAgentId) || ''
    if (scope) formData.append('agent_id', scope)
    files.forEach((file) => formData.append('files', file, file.name))
    return this.postFormData('/api/knowledge/import', formData)
  }

  // ---------------------------------------------------------
  // Teacher task board (/api/tasks). Separate from the scheduler: a board task
  // is a work item the teacher tracks, a scheduled task is an action that
  // fires. `carryAgent` scopes every call to the active Agent's board.
  // ---------------------------------------------------------

  // The backend answers 200 with status "error" for a refused create/update
  // (an unknown field, a bad due date), so unwrap the reason instead of letting
  // the caller render an empty failure.
  private async boardCall<T extends ApiResult>(path: string, body?: Record<string, unknown>): Promise<T> {
    const data = await this.request<T>(
      path,
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) }
    )
    if (data.status !== 'success') throw new Error(data.message || `HTTP ${data.status}`)
    return data
  }

  /** Every task, plus the four columns and their counts. */
  async getBoard(): Promise<ApiResult & { tasks: BoardTask[]; board: BoardSnapshot }> {
    return this.boardCall('/api/tasks')
  }

  async createBoardTask(fields: BoardTaskFields): Promise<ApiResult & { task: BoardTask }> {
    return this.boardCall('/api/tasks', { ...fields })
  }

  async updateBoardTask(
    id: string,
    fields: Partial<BoardTaskFields>
  ): Promise<ApiResult & { task: BoardTask }> {
    return this.boardCall('/api/tasks/update', { id, ...fields })
  }

  async deleteBoardTask(id: string): Promise<ApiResult & { deleted: boolean; id: string }> {
    return this.boardCall('/api/tasks/delete', { id })
  }

  // ---------------------------------------------------------
  // Teaching academics (/api/teaching/*). One workspace folder per Agent
  // holds classes, rosters, the timetable, progress, homework, exams and
  // scores; `carryAgent` scopes every call like the other workspace APIs.
  // ---------------------------------------------------------

  /**
   * A teaching call. Two kinds of refusal have to surface with their reason:
   * a non-2xx reply and a 200 carrying `{"status":"error",...}` (the contract
   * in docs/plans/teacher-academics.md §3). `request()` only reports the HTTP
   * status, so the body is read here before either check.
   */
  private async teachingCall<T extends ApiResult>(
    path: string,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
    body?: unknown
  ): Promise<T> {
    const { path: url, options } = this.carryAgent(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const res = await fetch(`${this.baseUrl}${url}`, {
      ...options,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {}),
      },
    })
    let data: (T & { code?: string }) | null = null
    try {
      data = await res.json()
    } catch {
      // An empty or non-JSON body: the HTTP status below is all there is.
    }
    if (!res.ok) {
      this.noteStatus(res)
      throw new Error(data?.message || `HTTP ${res.status}: ${res.statusText}`)
    }
    if (data && data.status === 'error') {
      throw new Error(data.message || data.code || `HTTP ${res.status}`)
    }
    return data || ({ status: 'success' } as T)
  }

  /**
   * The first array among `keys`. The contract names the collection in the
   * JSON (`classes`, `students`, …) but not always the key, so a caller
   * reads the documented one and falls back to the generic `items`.
   */
  private rowsOf<T>(data: ApiResult, ...keys: string[]): T[] {
    const raw = data as unknown as Record<string, unknown>
    for (const key of keys) {
      if (Array.isArray(raw[key])) return raw[key] as T[]
    }
    return []
  }

  // ----- classes & roster -----

  async listTeachingClasses(): Promise<TeachingClass[]> {
    const data = await this.teachingCall<ApiResult>('/api/teaching/classes')
    return this.rowsOf<TeachingClass>(data, 'classes', 'items')
  }

  async createTeachingClass(fields: TeachingClassFields): Promise<void> {
    await this.teachingCall('/api/teaching/classes', 'POST', fields)
  }

  async updateTeachingClass(id: string, fields: Partial<TeachingClassFields>): Promise<void> {
    await this.teachingCall('/api/teaching/classes', 'PATCH', { id, ...fields })
  }

  async deleteTeachingClass(id: string): Promise<void> {
    await this.teachingCall('/api/teaching/classes', 'DELETE', { id })
  }

  async listTeachingStudents(classId: string): Promise<TeachingStudent[]> {
    const data = await this.teachingCall<ApiResult>(
      `/api/teaching/students?class_id=${encodeURIComponent(classId)}`
    )
    return this.rowsOf<TeachingStudent>(data, 'students', 'items')
  }

  /**
   * Bulk paste import: upserts by 学号 inside the class. The store reports
   * one bad row instead of aborting the batch, so the report is returned for
   * the preview to say which rows were skipped.
   */
  async importTeachingStudents(
    classId: string,
    students: TeachingStudentInput[]
  ): Promise<{ imported: number; updated: number; failed: { row: number; reason: string }[] }> {
    const data = await this.teachingCall<
      ApiResult & {
        imported?: number
        updated?: number
        failed?: { row: number; reason: string }[]
      }
    >('/api/teaching/students', 'POST', { class_id: classId, students })
    return {
      imported: Number(data.imported) || 0,
      updated: Number(data.updated) || 0,
      failed: Array.isArray(data.failed) ? data.failed : [],
    }
  }

  async updateTeachingStudent(id: string, fields: TeachingStudentFields): Promise<void> {
    await this.teachingCall(`/api/teaching/students/${encodeURIComponent(id)}`, 'PATCH', fields)
  }

  async deleteTeachingStudent(id: string): Promise<void> {
    await this.teachingCall(`/api/teaching/students/${encodeURIComponent(id)}`, 'DELETE')
  }

  // ----- timetable: the whole table in, the whole table out -----

  async getTeachingTimetable(): Promise<TeachingTimetable> {
    const data = await this.teachingCall<ApiResult & Partial<TeachingTimetable>>('/api/teaching/timetable')
    return {
      periods: Array.isArray(data.periods) ? data.periods : [],
      slots: Array.isArray(data.slots) ? data.slots : [],
      overrides: Array.isArray(data.overrides) ? data.overrides : [],
    }
  }

  /** Save the whole table. `periodMap` maps each old period number to where the
   *  dialog moved it, so lessons follow their row instead of a bare number. */
  async saveTeachingTimetable(
    table: TeachingTimetable,
    periodMap?: Record<string, number>
  ): Promise<void> {
    await this.teachingCall(
      '/api/teaching/timetable',
      'PUT',
      periodMap ? { ...table, period_map: periodMap } : table
    )
  }

  // ----- progress -----

  async listTeachingProgress(classId?: string): Promise<ProgressItem[]> {
    const path = classId
      ? `/api/teaching/progress?class_id=${encodeURIComponent(classId)}`
      : '/api/teaching/progress'
    const data = await this.teachingCall<ApiResult>(path)
    return this.rowsOf<ProgressItem>(data, 'items', 'progress')
  }

  async createTeachingProgress(fields: ProgressFields): Promise<void> {
    await this.teachingCall('/api/teaching/progress', 'POST', fields)
  }

  async updateTeachingProgress(id: string, fields: ProgressFields): Promise<void> {
    await this.teachingCall('/api/teaching/progress', 'PATCH', { id, ...fields })
  }

  async deleteTeachingProgress(id: string): Promise<void> {
    await this.teachingCall('/api/teaching/progress', 'DELETE', { id })
  }

  // ----- homework -----

  async getTeachingHomework(): Promise<TeachingHomework> {
    const data = await this.teachingCall<ApiResult & Partial<TeachingHomework>>('/api/teaching/homework')
    return {
      items: Array.isArray(data.items) ? data.items : [],
      records:
        data.records && typeof data.records === 'object' && !Array.isArray(data.records)
          ? data.records
          : {},
    }
  }

  async createTeachingHomework(fields: HomeworkFields): Promise<void> {
    await this.teachingCall('/api/teaching/homework', 'POST', fields)
  }

  async updateTeachingHomework(id: string, fields: HomeworkFields): Promise<void> {
    await this.teachingCall('/api/teaching/homework', 'PATCH', { id, ...fields })
  }

  async deleteTeachingHomework(id: string): Promise<void> {
    await this.teachingCall('/api/teaching/homework', 'DELETE', { id })
  }

  /** The whole status block for one homework, as a student → state map. */
  async saveTeachingHomeworkRecords(
    id: string,
    records: Record<string, HomeworkState>
  ): Promise<void> {
    await this.teachingCall(`/api/teaching/homework/${encodeURIComponent(id)}/records`, 'PUT', {
      records,
    })
  }

  // ----- exams & scores -----

  async listTeachingExams(): Promise<TeachingExam[]> {
    const data = await this.teachingCall<ApiResult>('/api/teaching/exams')
    return this.rowsOf<TeachingExam>(data, 'exams', 'items')
  }

  async createTeachingExam(fields: ExamFields): Promise<void> {
    await this.teachingCall('/api/teaching/exams', 'POST', fields)
  }

  async updateTeachingExam(id: string, fields: ExamFields): Promise<void> {
    await this.teachingCall('/api/teaching/exams', 'PATCH', { id, ...fields })
  }

  async deleteTeachingExam(id: string): Promise<void> {
    await this.teachingCall('/api/teaching/exams', 'DELETE', { id })
  }

  /** The scores already recorded for an exam, keyed by student id. */
  async getTeachingScores(examId: string): Promise<Record<string, ScoreEntry>> {
    const data = await this.teachingCall<ApiResult & { scores?: Record<string, ScoreEntry> }>(
      `/api/teaching/scores/${encodeURIComponent(examId)}`
    )
    return data.scores && typeof data.scores === 'object' ? data.scores : {}
  }

  /**
   * The whole score block for one exam. The store replaces the exam's block,
   * so the caller sends every student it knows about, other classes included;
   * a student left out is simply unrecorded.
   */
  async saveTeachingScores(examId: string, scores: Record<string, ScoreEntry>): Promise<void> {
    await this.teachingCall(`/api/teaching/scores/${encodeURIComponent(examId)}`, 'PUT', {
      scores,
    })
  }

  /**
   * Exam statistics. Leaving `classId` out scopes the report to all of the
   * exam's classes, which is what makes the parallel-class comparison (§4)
   * available; a single class passed in narrows it to that class.
   */
  async getTeachingReport(examId: string): Promise<TeachingReport | null> {
    const data = await this.teachingCall<ApiResult & { report?: TeachingReport | null }>(
      `/api/teaching/exam/report?exam_id=${encodeURIComponent(examId)}`
    )
    return data.report ?? null
  }

  /** (Re)generate the report: the model runs on the backend, ~20-60s. */
  async generateTeachingReport(examId: string): Promise<TeachingReport | null> {
    const data = await this.teachingCall<ApiResult & { report?: TeachingReport | null }>(
      '/api/teaching/exam/report',
      'POST',
      { exam_id: examId }
    )
    return data.report ?? null
  }

  async getTeachingAnalysis(examId: string, classId?: string): Promise<TeachingAnalysis> {
    const qs = new URLSearchParams({ exam_id: examId })
    if (classId) qs.set('class_id', classId)
    const data = await this.teachingCall<ApiResult & Partial<TeachingAnalysis>>(
      `/api/teaching/analysis?${qs.toString()}`
    )
    return {
      summary: data.summary || {
        exam_id: examId,
        name: '',
        date: '',
        subject: '',
        full_score: 0,
        class_ids: [],
        class_id: classId || null,
        pass_line: 0,
        excellent_line: 0,
        low_line: 0,
        students: 0,
        absent: 0,
        scored: 0,
        average: null,
        pass_rate: null,
        excellent_rate: null,
        low_rate: null,
        stddev: null,
        max: null,
        min: null,
      },
      by_class: Array.isArray(data.by_class) ? data.by_class : [],
      items: Array.isArray(data.items) ? data.items : [],
      critical: Array.isArray(data.critical) ? data.critical : [],
      students: Array.isArray(data.students) ? data.students : [],
    }
  }

  // ----- today, settings and reminders (§7.2) -----

  /**
   * Today's own lessons and the morning brief. `date` is `YYYY-MM-DD` on the
   * teacher's calendar; omitted, the backend answers for its own today, which
   * is the server's clock and may differ from the client's around midnight, so
   * the home page always sends its own date.
   */
  async getTeachingToday(date?: string): Promise<TeachingToday> {
    const path = date ? `/api/teaching/today?date=${encodeURIComponent(date)}` : '/api/teaching/today'
    const data = await this.teachingCall<
      ApiResult & {
        date?: string
        digest_text?: string
        slots?: unknown[]
      }
    >(path)
    const rows = Array.isArray(data.slots) ? data.slots : []
    return {
      date: String(data.date || date || ''),
      digest_text: String(data.digest_text || ''),
      lessons: rows
        .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
        .map((row) => ({
          period: Number(row.period) || 0,
          start: String(row.start || ''),
          end: String(row.end || ''),
          class_id: String(row.class_id || ''),
          class_name: String(row.class_name || ''),
          subject: String(row.subject || ''),
          kind: (row.kind as TimetableKind) || 'regular',
          topic: String(row.topic || ''),
          mine: row.mine !== false,
        })),
    }
  }

  async getTeachingSettings(): Promise<TeachingSettings> {
    const data = await this.teachingCall<ApiResult & Partial<TeachingSettings>>('/api/teaching/settings')
    return normalizeTeachingSettings(data)
  }

  async saveTeachingSettings(settings: TeachingSettings): Promise<void> {
    await this.teachingCall('/api/teaching/settings', 'PUT', normalizeTeachingSettings(settings))
  }

  /** The teacher's own identity; `onboarded` false until the first save. */
  async getTeachingProfile(): Promise<TeacherProfile> {
    const data = await this.teachingCall<ApiResult & Partial<TeacherProfile>>('/api/teaching/profile')
    return normalizeTeacherProfile(data)
  }

  /**
   * Save the profile. The backend also mirrors it into the workspace's
   * USER.md, so the answer says whether that file was written.
   */
  async saveTeachingProfile(fields: TeacherProfileFields): Promise<{ synced: boolean; path: string }> {
    const data = await this.teachingCall<ApiResult & { synced?: boolean; path?: string }>(
      '/api/teaching/profile',
      'PUT',
      fields
    )
    return { synced: data.synced === true, path: String(data.path || '') }
  }

  /** The hero's greeting and daily motto; `refresh` asks for a new motto. */
  async getTeachingGreeting(refresh = false): Promise<TeachingGreeting> {
    const path = refresh ? '/api/teaching/greeting?refresh=1' : '/api/teaching/greeting'
    const data = await this.teachingCall<ApiResult & Partial<TeachingGreeting>>(path)
    return {
      greeting: String(data.greeting || ''),
      motto: String(data.motto || ''),
      motives: Array.isArray(data.motives)
        ? data.motives.map((item) => String(item || '')).filter(Boolean)
        : undefined,
      date: String(data.date || ''),
      cached: data.cached === true,
      warming: data.warming === true,
    }
  }

  /**
   * Three starting questions for the page AI drawer, fitted to that page's
   * data and cached by the backend for the day. An empty list means the model
   * and the deterministic fallback both failed to produce a usable set, and
   * the drawer hides the pill row rather than showing placeholders.
   */
  async getTeachingSuggestions(page: string): Promise<string[]> {
    const data = await this.teachingCall<ApiResult & Partial<TeachingSuggestions>>(
      `/api/teaching/suggestions?page=${encodeURIComponent(page)}`
    )
    return Array.isArray(data.items)
      ? data.items
          .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
          .slice(0, 3)
      : []
  }

  /**
   * Re-lay the reminder tasks from the current table and settings; the store
   * is idempotent (it drops every `[teaching]` task first), so a save can call
   * it every time.
   */
  async syncTeachingReminders(): Promise<void> {
    await this.teachingCall('/api/teaching/reminders/sync', 'POST')
  }

  /** The digest and next-lesson reminder bodies, exactly as they will send. */
  async getTeachingRemindersPreview(): Promise<ReminderPreview> {
    const data = await this.teachingCall<ApiResult & { digest?: string; next_lesson?: string }>(
      '/api/teaching/reminders/preview'
    )
    return { digest: String(data.digest || ''), lesson: String(data.next_lesson || '') }
  }

  // ----- teaching tools: render, drafts, recent, facts, progress import -----

  /** POST /api/teaching/render — a deck or card draft to files on disk. */
  async renderTeachingDraft(req: TeachingRenderRequest): Promise<TeachingRenderResult> {
    const data = await this.teachingCall<ApiResult & Partial<TeachingRenderResult>>(
      '/api/teaching/render',
      'POST',
      req
    )
    return {
      files: Array.isArray(data.files) ? data.files : [],
      warnings: Array.isArray(data.warnings) ? data.warnings.map(String) : [],
    }
  }

  /** POST /api/classroom/record — one HTML record per finished class. */
  async recordClassroom(req: ClassroomRecordRequest): Promise<ClassroomRecordResult> {
    return this.teachingCall<ClassroomRecordResult>('/api/classroom/record', 'POST', req)
  }

  async saveClassroomAnnotation(req: ClassroomAnnotationRequest): Promise<ClassroomAnnotationResult> {
    return this.teachingCall<ClassroomAnnotationResult>('/api/classroom/annotation', 'POST', req)
  }

  async loadClassroomAnnotation(path: string, page: number, title = ''): Promise<ClassroomAnnotationResult> {
    const q = new URLSearchParams({ path, page: String(page), title })
    return this.teachingCall<ClassroomAnnotationResult>(`/api/classroom/annotation?${q.toString()}`)
  }

  /** PUT /api/teaching/draft; answers the workspace-relative path it wrote. */
  async saveTeachingDraft(kind: TeachingDraftKind, slug: string, draft: unknown): Promise<string> {
    const data = await this.teachingCall<ApiResult & { path?: string }>('/api/teaching/draft', 'PUT', {
      kind,
      slug,
      draft,
    })
    return String(data.path || '')
  }

  /** GET /api/teaching/draft; the draft is returned unchecked for the caller to validate. */
  async getTeachingDraft(kind: TeachingDraftKind, slug: string): Promise<{ draft: unknown; path: string }> {
    const qs = new URLSearchParams({ kind, slug })
    const data = await this.teachingCall<ApiResult & { draft?: unknown; path?: string }>(
      `/api/teaching/draft?${qs.toString()}`
    )
    return { draft: data.draft ?? null, path: String(data.path || '') }
  }

  /** GET /api/teaching/recent — newest outputs of one kind. */
  async listTeachingRecent(params: { kind: TeachingDraftKind; limit?: number }): Promise<TeachingRecentItem[]> {
    const qs = new URLSearchParams({ kind: params.kind, limit: String(params.limit ?? 5) })
    const data = await this.teachingCall<ApiResult>(`/api/teaching/recent?${qs.toString()}`)
    return this.rowsOf<TeachingRecentItem>(data, 'items')
  }

  /** GET /api/teaching/facts — computed class facts; a fact with no data is absent. */
  async getTeachingFacts(params: { class_id?: string; unit?: string }): Promise<TeachingFacts> {
    const qs = new URLSearchParams({ class_id: params.class_id || '', unit: params.unit || '' })
    const data = await this.teachingCall<ApiResult & Partial<TeachingFacts>>(
      `/api/teaching/facts?${qs.toString()}`
    )
    return {
      facts: Array.isArray(data.facts) ? data.facts : [],
      stats: data.stats && typeof data.stats === 'object' ? data.stats : {},
    }
  }

  /**
   * POST /api/teaching/progress/import. `overwrite` is always false: the
   * backend only fills empty rows and never touches a taught one (ADR-3).
   */
  async importTeachingProgress(classIds: string[], weeks: TeachingWeek[]): Promise<TeachingProgressImport> {
    const data = await this.teachingCall<ApiResult & Partial<TeachingProgressImport>>(
      '/api/teaching/progress/import',
      'POST',
      { class_ids: classIds, weeks, overwrite: false }
    )
    return {
      created: Number(data.created) || 0,
      skipped: Number(data.skipped) || 0,
      conflicts: Array.isArray(data.conflicts) ? data.conflicts : [],
    }
  }

  // ---------------------------------------------------------
  // Scheduler
  // ---------------------------------------------------------

  // In multi-Agent mode we ask for the aggregate list across every Agent by
  // sending an explicit empty agent_id (the backend treats that as "all"),
  // mirroring the web console. Single-Agent mode omits the param entirely so
  // the legacy request is unchanged.
  async getSchedulerTasks(): Promise<SchedulerTask[]> {
    const path = this.activeAgentId ? '/api/scheduler?agent_id=' : '/api/scheduler'
    const data = await this.request<{ status: string; tasks: SchedulerTask[] }>(path)
    return data.tasks
  }

  // Execution history for scheduled tasks, newest first. In multi-Agent mode we
  // send an explicit empty agent_id so the backend returns the whole team's
  // history (mirroring the task list); single-Agent mode omits the param.
  // Pass a taskId to narrow to one task's runs.
  async getSchedulerRuns(taskId = '', limit = 100, offset = 0): Promise<SchedulerRun[]> {
    const qs = new URLSearchParams()
    if (this.activeAgentId) qs.set('agent_id', '')
    if (taskId) qs.set('task_id', taskId)
    if (limit) qs.set('limit', String(limit))
    if (offset) qs.set('offset', String(offset))
    const query = qs.toString()
    const path = query ? `/api/scheduler/runs?${query}` : '/api/scheduler/runs'
    const data = await this.request<{ status: string; runs: SchedulerRun[] }>(path)
    return data.runs || []
  }

  // Delete a single execution-history record from the runs ledger. Removes only
  // the list item; the delivered message in the session history is untouched.
  async deleteSchedulerRun(runId: string): Promise<void> {
    await this.request<{ status: string }>('/api/scheduler/runs/delete', {
      method: 'POST',
      body: JSON.stringify({ run_id: runId }),
    })
  }

  // Runs across ALL Agents that started after `since` (epoch seconds). Powers
  // the cross-session scheduler notification poll: a scheduled task can fire
  // into a session (any Agent) the user isn't viewing, so this is deliberately
  // NOT scoped to the active Agent — the notifier decides what to surface.
  async getSchedulerRunsSince(since: number, limit = 20): Promise<SchedulerRun[]> {
    const qs = new URLSearchParams()
    qs.set('since', String(Math.floor(since)))
    if (limit) qs.set('limit', String(limit))
    const data = await this.request<{ status: string; runs: SchedulerRun[] }>(
      `/api/scheduler/runs?${qs.toString()}`
    )
    return data.runs || []
  }

  // Full detail for one run: the complete delivered body recovered from the
  // receiver's session, or null (fall back to preview). Opened on demand when a
  // history record is clicked, so the list stays a light index.
  async getSchedulerRunDetail(runId: string): Promise<SchedulerRunDetail | null> {
    const data = await this.request<{ status: string; run?: SchedulerRunDetail }>(
      `/api/scheduler/runs/detail?run_id=${encodeURIComponent(runId)}`
    )
    return data.run || null
  }

  // Task mutations route to the owning Agent's store via its agent_id. Passing
  // an empty string (or omitting in single-Agent mode) keeps the legacy path.
  async runTask(taskId: string, agentId = ''): Promise<ApiResult> {
    return this.request('/api/scheduler/run', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId, agent_id: agentId }),
    })
  }

  async toggleTask(taskId: string, enabled: boolean, agentId = ''): Promise<{ status: string; task: SchedulerTask }> {
    return this.request('/api/scheduler/toggle', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId, enabled, agent_id: agentId }),
    })
  }

  async updateTask(
    taskId: string,
    updates: Partial<Pick<SchedulerTask, 'name' | 'enabled' | 'schedule' | 'action'>>,
    agentId = ''
  ): Promise<{ status: string; task: SchedulerTask }> {
    return this.request('/api/scheduler/update', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId, agent_id: agentId, ...updates }),
    })
  }

  async deleteTask(taskId: string, agentId = ''): Promise<ApiResult> {
    return this.request('/api/scheduler/delete', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId, agent_id: agentId }),
    })
  }

  // Create a cross-channel task for a trusted recipient. The backend derives the
  // owning Agent from the recipient's channel instance and rejects any receiver
  // not already in the trusted directory, so the client only names the target.
  async createTask(payload: {
    name: string
    enabled: boolean
    schedule: TaskSchedule
    action: TaskAction
  }): Promise<{ status: string; task?: SchedulerTask; message?: string }> {
    return this.request('/api/scheduler/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  // Step 1 of the create/edit picker: channel instances a task can deliver
  // through (web/unknown excluded). Each carries a friendly name, its bound
  // Agent, and how many trusted recipients it has.
  async getSchedulerInstances(): Promise<SchedulerInstance[]> {
    const data = await this.request<{ status: string; instances: SchedulerInstance[] }>(
      '/api/scheduler/instances'
    )
    return data.instances || []
  }

  // Step 2 of the picker: every trusted recipient learned from inbound messages,
  // shared across Agents. The UI scopes them to the chosen instance client-side.
  async getSchedulerRecipients(): Promise<TaskRecipient[]> {
    const data = await this.request<{ status: string; recipients: TaskRecipient[] }>(
      '/api/scheduler/recipients'
    )
    return data.recipients || []
  }

  // Set a channel instance's friendly display name. Goes through the shared
  // /api/channels endpoint with the 'rename' action; does not touch credentials
  // or the live connection, so renaming never interrupts a running channel.
  async renameChannelInstance(
    channel: string,
    instanceId: string,
    name: string
  ): Promise<{ status: string; instance_id?: string; name?: string; message?: string }> {
    return this.request('/api/channels', {
      method: 'POST',
      body: JSON.stringify({ action: 'rename', channel, instance_id: instanceId, name }),
    })
  }

  // ---------------------------------------------------------
  // Voice
  // ---------------------------------------------------------

  async voiceAsr(audio: File | Blob): Promise<{ status: string; text?: string; audio_url?: string; message?: string }> {
    const formData = new FormData()
    // Match the file suffix to the actual container so the backend picks the
    // right extension (mirrors the web console's mic upload).
    const extByMime: Record<string, string> = {
      'audio/webm': 'webm',
      'audio/ogg': 'ogg',
      'audio/mp4': 'm4a',
      'audio/mpeg': 'mp3',
    }
    const mime = (audio.type || '').split(';')[0]
    const name =
      audio instanceof File && audio.name ? audio.name : `recording.${extByMime[mime] || 'webm'}`
    formData.append('file', audio, name)
    return this.postFormData('/api/voice/asr', formData)
  }

  async voiceTts(text: string, sessionId?: string): Promise<{ status: string; audio_url?: string; message?: string }> {
    return this.request('/api/voice/tts', {
      method: 'POST',
      body: JSON.stringify({ text, session_id: sessionId }),
    })
  }


  // ---------------------------------------------------------
  // Video download (/api/video/*). Same shape as the console's page; the SSE
  // download carries the auth token in the query string because EventSource
  // cannot set an Authorization header.
  // ---------------------------------------------------------

  async getVideoStatus(): Promise<ApiResult & VideoStatus> {
    return this.request('/api/video/status')
  }

  /** Insert a period or a break after the row at `after`; the backend renumbers. */
  async insertTimetableRow(params: {
    after: number
    kind: 'period' | 'break'
    name?: string
    start?: string
    end?: string
  }): Promise<TeachingTimetable> {
    const data = await this.teachingCall<ApiResult & TeachingTimetable>(
      '/api/teaching/timetable/insert',
      'POST',
      params
    )
    return data
  }

  async probeVideo(url: string): Promise<ApiResult & VideoProbe> {
    return this.unwrapVideo(await this.request<ApiResult & VideoProbe>('/api/video/probe?url=' + encodeURIComponent(url)))
  }

  createVideoStream(params: { url: string; quality?: string; source?: string; title?: string }): EventSource {
    const query = new URLSearchParams()
    query.set('url', params.url)
    if (params.quality) query.set('quality', params.quality)
    if (params.source) query.set('source', params.source)
    if (params.title) query.set('title', params.title)
    return new EventSource(this.withToken(`${this.baseUrl}/api/video/download?${query.toString()}`))
  }

  async cancelVideo(): Promise<ApiResult> {
    return this.request('/api/video/cancel', { method: 'POST', body: '{}' })
  }

  async getRecentVideos(): Promise<ApiResult & { items: VideoItem[] }> {
    return this.request('/api/video/recent')
  }

  async deleteVideo(path: string): Promise<ApiResult> {
    return this.unwrapVideo(
      await this.request('/api/video/delete', { method: 'POST', body: JSON.stringify({ path }) })
    )
  }

  async videoLoginStart(platform: string): Promise<ApiResult & VideoLoginStart> {
    return this.unwrapVideo(
      await this.request<ApiResult & VideoLoginStart>('/api/video/login/start', { method: 'POST', body: JSON.stringify({ platform }) })
    )
  }

  async videoLoginPoll(platform: string, key: string): Promise<ApiResult & VideoLoginPoll> {
    const query = new URLSearchParams({ platform, key })
    return this.unwrapVideo(await this.request<ApiResult & VideoLoginPoll>(`/api/video/login/poll?${query.toString()}`))
  }

  async videoLoginClose(platform: string): Promise<ApiResult> {
    return this.request('/api/video/login/close', { method: 'POST', body: JSON.stringify({ platform }) })
  }

  async videoLogout(platform: string): Promise<ApiResult & VideoStatus> {
    return this.unwrapVideo(
      await this.request<ApiResult & VideoStatus>('/api/video/logout', { method: 'POST', body: JSON.stringify({ platform }) })
    )
  }

  /** A platform cover, proxied by the backend (file:// pages cannot load it). */
  getVideoThumbUrl(url: string): string {
    return this.withToken(`${this.baseUrl}/api/video/thumb?url=${encodeURIComponent(url)}`)
  }

  /** First-frame thumbnail of a downloaded video, token included. */
  getVideoPosterUrl(path: string): string {
    return this.withToken(`${this.baseUrl}/api/video/poster?path=${encodeURIComponent(path)}`)
  }

  /** Absolute URL of a downloaded file, with the token the file endpoint wants. */
  getVideoFileUrl(path: string): string {
    return this.withToken(`${this.baseUrl}/api/file?path=${encodeURIComponent(path)}`)
  }

  async revealVideo(path: string): Promise<ApiResult> {
    return this.request('/api/file/reveal', { method: 'POST', body: JSON.stringify({ path }) })
  }

  // The video endpoints answer 200 with status "error" plus a machine code, so
  // the page can pick its copy instead of printing an English engine message.
  private unwrapVideo<T extends ApiResult>(data: T): T {
    if (data.status !== 'success') {
      const error = new Error(data.message || 'video request failed') as Error & { code?: string }
      error.code = (data as ApiResult & { code?: string }).code || 'unknown'
      throw error
    }
    return data
  }

  // ---------------------------------------------------------
  // Logs / version
  // ---------------------------------------------------------

  createLogStream(): EventSource {
    return new EventSource(this.withToken(`${this.baseUrl}/api/logs`))
  }

  // Full run.log as a downloadable attachment. Carries the token in the query
  // string like the other file endpoints so it works under web_password.
  getLogDownloadUrl(): string {
    return this.withToken(`${this.baseUrl}/api/logs/download`)
  }

  async getVersion(): Promise<string> {
    const data = await this.request<{ version: string }>('/api/version')
    return data.version
  }

  // ---------------------------------------------------------
  // Auth (web_password) — placeholder for future use
  // ---------------------------------------------------------

  async authCheck(): Promise<{
    status: string
    auth_required: boolean
    authenticated?: boolean
    /** Present when the console uses teacher accounts instead of a password. */
    account_mode?: boolean
    registration_open?: boolean
  }> {
    return this.request('/auth/check')
  }

  /**
   * Sign in to a console that uses teacher accounts.
   *
   * `/auth/login` answers `account_mode` for those, so the two logins are
   * separate calls rather than one with an optional username.
   */
  async authLoginAccount(username: string, password: string): Promise<ApiResult & { token?: string; reason?: string; retry_after?: number }> {
    const res = await this.request<ApiResult & { token?: string; reason?: string; retry_after?: number }>(
      '/api/account/login',
      { method: 'POST', body: JSON.stringify({ username, password }) },
    )
    if (res.status === 'success' && res.token) {
      this.setAuthToken(res.token)
    }
    return res
  }

  async authLogin(password: string): Promise<ApiResult & { token?: string; reason?: string; retry_after?: number }> {
    const res = await this.request<ApiResult & { token?: string; reason?: string; retry_after?: number }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    })
    if (res.status === 'success' && res.token) {
      this.setAuthToken(res.token)
    }
    return res
  }

  /** Change the signed-in teacher account's own password. */
  async changeAccountPassword(oldPassword: string, newPassword: string): Promise<ApiResult & { reason?: string }> {
    return this.request('/api/account/password', {
      method: 'POST',
      body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
    })
  }

  async authLogout(): Promise<ApiResult> {
    this.setAuthToken(null)
    return this.request('/auth/logout', { method: 'POST' })
  }
}

export const apiClient = new ApiClient()
export default apiClient

export interface VideoAccountState {
  logged_in: boolean
  cookies: number
  session_cookie: string | null
  method: 'qr' | 'browser'
  label: string
}

export interface VideoStatus {
  ytdlp: boolean
  /** True while the backend is pip-installing a missing engine. */
  installing?: boolean
  install_error?: string
  version: string | null
  ffmpeg: string | null
  browser: string | null
  platforms: string[]
  accounts: Record<string, VideoAccountState>
}

export interface VideoProbe {
  platform: string
  label: string
  id: string
  url: string
  title: string
  uploader?: string
  duration?: number | null
  thumbnail?: string | null
  width?: number | null
  height?: number | null
  size?: number | null
  via?: string
  source?: string
}

export interface VideoItem {
  name: string
  path: string
  size: number
  mtime: number
  /** Read off the file's `[id]` by the backend; '' when unknown. */
  platform?: string
}

export interface VideoLoginStart {
  platform: string
  method: 'qr' | 'browser'
  qr?: string
  key?: string
  expires_in?: number
  already_open?: boolean
}

export interface VideoLoginPoll {
  state: 'waiting' | 'scanned' | 'expired' | 'ok'
  saved: number
  message?: string
}
