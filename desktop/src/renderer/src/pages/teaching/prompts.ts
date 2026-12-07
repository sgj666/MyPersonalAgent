// The requests the five tool pages send to their Skills. The page passes
// structured parameters only; the output shape is owned by each SKILL.md
// (design §2 principle 5), so these strings never restate it beyond "answer
// with the JSON block your contract defines". Chinese because the Skills and
// the teachers both read it; kept out of the .tsx files on purpose.
import type { TeachingFact, TeachingWeek } from '../../api/client'
import type { CardDraft, CardTier, DeckDraft, DeckSlide, OutlineRow } from './drafts'
import { outlineLines } from './drafts'

const block = (value: unknown): string => '```json\n' + JSON.stringify(value, null, 2) + '\n```'

const ask = (skill: string, params: unknown, reply: string): string =>
  [`请使用 skill「${skill}」。入参：`, block(params), '', reply].join('\n')

export interface PlanParams {
  stage: string
  subject: string
  book: string
  unit: string
  lesson_type: string
  hours: string
  /** One of PLAN_OUTPUT_TYPES.id — what the teacher wants out of this lesson. */
  output_type: string
  material_paths: string[]
  /** A template the teacher pointed at, or "" to use the skill's own shape. */
  template_path: string
}

/** The four master-teacher deliverables; ids are the page/form values. */
export const PLAN_OUTPUT_TYPES = [
  {
    id: 'teaching_design',
    label: '教学设计',
    section: '完整教学设计',
    method:
      '以「名师匹配 → 主张落地」为主线：按 references/index/_catalog.md 与学科索引选 1–2 位名师，把其策略写进教学过程的设计意图。',
    curriculum: '「核心素养」与「课程内容」的内容要求，教学目标逐条对应课标条目。',
  },
  {
    id: 'lesson_talk',
    label: '说课稿',
    section: '说课稿',
    method:
      '用名师主张解释教学选择：说教材、说学情、说教法、说过程各段都要落到所选名师的方法上，不写教学法综述。',
    curriculum: '「课程性质（与理念）」与「核心素养」，作为说教材、说学情与说目标的依据。',
  },
  {
    id: 'open_class',
    label: '公开课全案',
    section: '公开课全案',
    method:
      '优先 references/masters/ 下的 ★★★ 深度卡片（没有则用学科索引 ★★），按 references/fusion_engine.md 把课标与名师做法合成亮点设计。',
    curriculum: '「核心素养」「教学建议」与「评价建议」，评价量表从评价建议拆出可观察的表现水平。',
  },
  {
    id: 'review_advice',
    label: '评课建议',
    section: '评课建议',
    method:
      '以 references/masters/课程论/崔允漷.md 的课堂观察框架为评课主线，再对照学科索引里的名师主张给替代策略。',
    curriculum: '「教学建议」与「评价建议」，每条亮点、问题与改进建议都落到具体条目。',
  },
] as const

const planType = (p: PlanParams) =>
  PLAN_OUTPUT_TYPES.find((item) => item.id === p.output_type) || PLAN_OUTPUT_TYPES[0]

/** The methodology entry point and the one curriculum file this type cites. */
const planRefs = (p: PlanParams): string[] => {
  const type = planType(p)
  const subject = p.subject.trim() || '<学科>'
  return [
    `方法论：${type.method}`,
    `课标：references/curriculum/${subject}.md 的${type.curriculum}（高中学科先看同目录的「高中${subject}.md」，没有再退回本文件）`,
    `按需读取：先读 SKILL.md，再按它的两级检索读 references/index/_catalog.md 与 references/index/${subject}.md；不要一次加载全部课标与索引。`,
    '信息不全：缺失项按 SKILL.md 第 3 节追问（最多 2–3 个问题），不要编造；能推断的按默认值并在开头说明假设。',
    '离线：不要联网检索；资料不足时按 SKILL.md 第 7 节标注来源等级。',
  ]
}

const templateNote = (path: string): string =>
  path
    ? `教师指定了模板：${path}。先 read 这个文件，按它的章节结构与措辞组织，除非它明显不适用于本节课。`
    : '教师没有指定模板：按本技能的默认结构生成，不要再反问。'

export const planOutlinePrompt = (p: PlanParams): string =>
  ask(
    'master-teacher',
    { mode: 'outline', ...p, outline: [] },
    [
      `输出类型「${planType(p).label}」：只出 7 行骨架（序号 标题｜要点｜时长），不要写全文；` +
        `骨架按本技能第 2 节「${planType(p).section}」的章节顺序。`,
      ...planRefs(p),
      templateNote(p.template_path),
    ].join('\n')
  )

export const planDraftPrompt = (p: PlanParams, rows: OutlineRow[]): string =>
  ask(
    'master-teacher',
    { mode: 'draft', ...p, outline: outlineLines(rows) },
    [
      `按这份教师改过的大纲写「${planType(p).label}」全文 Markdown，` +
        `结构、篇幅与自检按本技能第 2 节「${planType(p).section}」，段落与大纲一一对应，并落盘到 knowledge/教案/。`,
      ...planRefs(p),
      templateNote(p.template_path),
    ].join('\n')
  )

export interface DeckParams {
  /** The textbook the unit is from, so the cover and the meta name it. */
  book: string
  unit: string
  plan_path: string
  theme: string
  pages: number
  /** A .pptx/markdown template the teacher pointed at, or "" for the default. */
  template_path: string
}

export const deckOutlinePrompt = (p: DeckParams): string =>
  ask(
    'courseware-ppt',
    p,
    '按本技能 §6 一路做完：页纲写进 outline.md，每页画成 svg_output/ 里的 SVG，跑完 §7 的自检；' +
      '最后只回一个 ```json 代码块（技能定义的 deck JSON：meta + slides[{title, svg_path, notes}]），不要解释文字。' +
      templateNote(p.template_path)
  )

export const deckRedrawPrompt = (deck: DeckDraft, slide: DeckSlide, index: number): string =>
  ask(
    'courseware-ppt',
    { index: index + 1, meta: deck.meta, theme: deck.theme, slide },
    `只重写第 ${index + 1} 页：覆盖它原来那个 SVG 文件（文件名不变），其它页不动，跑一遍自检；` +
      `回这一页的 slide JSON（一个 \`\`\`json 代码块，id 保持 ${slide.id}，含 title / svg_path / notes）。`
  )

export interface CardParams {
  class_ids: string[]
  class_names: string[]
  kind: string
  due: string
  intent: string
  unit: string
  evidence: TeachingFact[]
  knowledge_paths: string[]
}

export const cardPrompt = (p: CardParams): string =>
  ask(
    'homework-card',
    p,
    '先出题目清单：按 Card JSON 契约输出一个 ```json 代码块（sections 分 basic / advanced / challenge 三档，含 summary 家长一句话），不要渲染文件。'
  )

export interface AdviceParams {
  class_id: string
  class_name: string
  unit: string
  focus: string
  range: string
  facts: TeachingFact[]
}

export const advicePrompt = (p: AdviceParams): string =>
  ask(
    'teaching-advice',
    p,
    '事实已由系统算好，不要改写数字；只做判断与行动，输出 {facts, actions[{title, when, owner, steps, expected}]} 的 ```json 代码块。'
  )

/** A follow-up question with the facts attached, so the answer stays on the numbers. */
export const adviceFollowUp = (question: string, facts: TeachingFact[]): string =>
  [question, '', '（本班事实，供参考，不要改写数字）', block(facts)].join('\n')

export interface DictationParams {
  book: string
  unit: string
  knowledge_paths?: string[]
}

export const dictationPrompt = (p: DictationParams): string =>
  ask(
    'word-dictation',
    p,
    '只出本单元词表：按 Dictation JSON 契约输出一个 ```json 代码块（meta + words[{word, phonetic, senses:[{pos, meaning}], example, example_zh, pinyin}]）；中文释义里有多音字时，在该词的 pinyin 里给出词内读音（如 {"银行": "yín háng"}），没有把握就省略；不要生成 HTML。'
  )

export interface ScheduleParams {
  term: string
  book: string
  weeks: number
  start_week: number
  periods_per_week: number
  class_ids: string[]
  scope: string
}

export const schedulePrompt = (p: ScheduleParams, current: TeachingWeek[]): string =>
  ask(
    'teaching-plan',
    { ...p, current_weeks: current },
    '排出周次表：输出 {"weeks":[{week, unit, topic, periods, goal, assess}]} 的 ```json 代码块，不要写入进度。'
  )

/** Data values the store and the Skills read in Chinese. */
export const STAGES = ['小学', '初中', '高中']
export const LESSON_TYPES = ['新授课', '读写课', '听说课', '复习课', '习题课']
export const CARD_KINDS = ['基础巩固', '单元过关', '周末提升']
export const ADVICE_FOCUS = ['课堂参与', '分层', '作业']
export const ADVICE_RANGES = ['近两周', '本月', '本学期']

export const TIER_HEADINGS: Record<CardTier, string> = {
  basic: '一、基础巩固',
  advanced: '二、能力提升',
  challenge: '三、拓展挑战',
}

export const REVIEW_TOPIC = '复习周'

/** The empty card a teacher starts from when no Skill has answered yet. */
export const emptyCard = (meta: Partial<CardDraft['meta']>): CardDraft => ({
  version: 1,
  meta: {
    class_name: '',
    class_ids: [],
    subject: '',
    stage: '',
    book: '',
    unit: '',
    title: '',
    date: '',
    due: '',
    teacher: '',
    ...meta,
  },
  summary: '',
  sections: [],
  footer: { score: true },
})

/** The knowledge folders the tools read from (folder names are data). */
export const KB = {
  textbook: '教材',
  standards: ['课标', '课程标准'],
  plans: '教案',
  feedback: '作业反馈',
} as const
