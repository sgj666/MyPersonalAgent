// The welcome screen's nine cards: copy comes from i18n.ts and is filled from
// the teacher's profile. Two languages must carry the same keys, a line with a
// token the profile cannot supply must fall back whole, and no card may ship a
// literal {token} to the teacher.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const dir = await mkdtemp(path.join(tmpdir(), 'cow-suggestions-'))
const outfile = path.join(dir, 'suggestionCards.mjs')
await build({
  stdin: {
    contents: `export {
      SUGGESTION_KEYS,
      suggestionVars,
      suggestionCopy,
    } from './src/renderer/src/lib/suggestionCards.ts';`,
    resolveDir: path.resolve(root, 'desktop'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'error',
})
const cards = await import(pathToFileURL(outfile))

test.after(() => rm(dir, { recursive: true, force: true }))

/** `example_<key>_*` entries per language block in i18n.ts, by key only. */
async function i18nExampleKeys() {
  const source = await readFile(path.resolve(root, 'desktop/src/renderer/src/i18n.ts'), 'utf8')
  const blocks = [...source.matchAll(/^  (zh|en): \{/gm)].map((m) => ({
    lang: m[1],
    start: m.index,
  }))
  assert.deepEqual(blocks.map((b) => b.lang), ['zh', 'en'])
  const keys = {}
  blocks.forEach((block, i) => {
    const end = i + 1 < blocks.length ? blocks[i + 1].start : source.length
    keys[block.lang] = new Set(
      [...source.slice(block.start, end).matchAll(/(example_[a-z_]+):/g)].map((m) => m[1])
    )
  })
  return keys
}

function getter(table) {
  return (key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key)
}

test('both languages carry the same example_* keys, including the new cards', async () => {
  const keys = await i18nExampleKeys()
  assert.deepEqual(keys.en, keys.zh)
  for (const key of cards.SUGGESTION_KEYS) {
    for (const suffix of ['_title', '_text']) {
      assert.ok(keys.zh.has(key + suffix), `zh is missing ${key}${suffix}`)
    }
  }
  for (const key of ['example_dictation', 'example_talk', 'example_textbook']) {
    assert.ok(keys.zh.has(key + '_text_filled'), `zh is missing ${key}_text_filled`)
  }
})

test('a full profile fills every token a card names', () => {
  const table = {
    example_scores_title: 'Score analysis',
    example_scores_text: 'Analyse the last test and suggest tiered support.',
    example_scores_text_filled: 'Analyse the last {subject} test for {class} and suggest tiered support.',
    example_talk_title: 'Lesson talk',
    example_talk_text: 'Write a lesson talk script.',
    example_talk_text_filled: 'Write it for this {class} {subject} lesson.',
  }
  const vars = cards.suggestionVars({
    name: '孙老师',
    subjects: ['英语', '英语阅读'],
    classes: ['七（1）班'],
    textbook: '人教版七年级上册',
  })
  assert.equal(vars.subject, '英语')
  assert.equal(vars.class, '七（1）班')

  const copy = cards.suggestionCopy('example_scores', getter(table), vars)
  assert.equal(copy.title, 'Score analysis')
  assert.equal(copy.text, 'Analyse the last 英语 test for 七（1）班 and suggest tiered support.')
  assert.doesNotMatch(copy.text, /\{\w+\}/)
})

test('no profile, or one missing a token, falls back to the generic line', () => {
  const table = {
    example_scores_title: 'Score analysis',
    example_scores_text: 'Analyse the last test and suggest tiered support.',
    example_scores_text_filled: 'Analyse the last {subject} test for {class} and suggest tiered support.',
  }
  const none = cards.suggestionCopy('example_scores', getter(table), cards.suggestionVars(null))
  assert.equal(none.text, table.example_scores_text)

  const partial = cards.suggestionCopy(
    'example_scores',
    getter(table),
    cards.suggestionVars({ subjects: ['英语'] })
  )
  assert.equal(partial.text, table.example_scores_text)
})

test('a card whose language has no filled line keeps its generic text', () => {
  const table = { example_today_title: 'Today', example_today_text: "Show today's lessons." }
  const copy = cards.suggestionCopy('example_today', getter(table), cards.suggestionVars(null))
  assert.equal(copy.text, table.example_today_text)
})

test('the nine cards are the agreed order: three rows of three', () => {
  assert.deepEqual(cards.SUGGESTION_KEYS, [
    'example_lesson',
    'example_deck',
    'example_homework',
    'example_dictation',
    'example_talk',
    'example_textbook',
    'example_today',
    'example_scores',
    'example_class',
  ])
})
