import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = await mkdtemp(path.join(tmpdir(), 'cow-knowledge-resources-'))
const outfile = path.join(dir, 'resources.mjs')
await build({
  stdin: {
    contents: `export {
      knowledgeResKeyword,
      knowledgeResKeywordForSite,
      knowledgeResUrl,
      knowledgeResPushRecent,
      knowledgeResGroupRecent,
    } from './src/renderer/src/lib/knowledgeResources.ts';`,
    resolveDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
})
const {
  knowledgeResKeyword,
  knowledgeResKeywordForSite,
  knowledgeResUrl,
  knowledgeResPushRecent,
  knowledgeResGroupRecent,
} = await import(pathToFileURL(outfile))

test.after(() => rm(dir, { recursive: true, force: true }))

test('keyword joins chips in reading order and drops blanks', () => {
  assert.equal(
    knowledgeResKeyword({ edition: '人教版', grade: '八年级上册', subject: '数学', unit: '一次函数' }),
    '人教版 八年级上册 数学 一次函数'
  )
  assert.equal(knowledgeResKeyword({ subject: '数学', unit: '' }), '数学')
  assert.equal(knowledgeResKeyword(), '')
})

test('学科网 uses the subject sub-site and encodes the phrase', () => {
  const url = knowledgeResUrl('xkw', '人教版 八年级 数学 一次函数', '数学')
  assert.equal(url, 'https://sx.zxxk.com/search/?keyword=' + encodeURIComponent('人教版 八年级 数学 一次函数'))
  assert.ok(url.includes('%20'))
  assert.equal(knowledgeResUrl('xkw', '作文', '语文'), 'https://yw.zxxk.com/search/?keyword=' + encodeURIComponent('作文'))
})

test('unknown subject falls back to the 学科网 home search', () => {
  assert.equal(
    knowledgeResUrl('xkw', '书法', '书法'),
    'https://www.zxxk.com/search/?keyword=' + encodeURIComponent('书法')
  )
})

test('national platform drops the edition, 人教社 opens the site home', () => {
  assert.equal(knowledgeResKeywordForSite('smartedu', '人教版 八年级 数学', '人教版'), '八年级 数学')
  assert.equal(
    knowledgeResUrl('smartedu', '八年级 数学'),
    'https://basic.smartedu.cn/search?keyword=' + encodeURIComponent('八年级 数学')
  )
  assert.equal(knowledgeResKeywordForSite('xkw', '人教版 八年级 数学', '人教版'), '人教版 八年级 数学')
  assert.equal(knowledgeResUrl('pep', '数学'), 'https://jc.pep.com.cn/')
})

test('recent list is deduped, newest first and capped at ten', () => {
  let list = []
  for (let i = 0; i < 12; i += 1) {
    list = knowledgeResPushRecent(list, { site: 'xkw', keyword: '词' + i, subject: '数学', at: i })
  }
  assert.equal(list.length, 10)
  assert.equal(list[0].keyword, '词11')
  assert.equal(list[9].keyword, '词2')

  const deduped = knowledgeResPushRecent(list, { site: 'xkw', keyword: '词5', subject: '数学', at: 99 })
  assert.equal(deduped.length, 10)
  assert.equal(deduped[0].keyword, '词5')
  assert.equal(deduped.filter((item) => item.keyword === '词5').length, 1)
  assert.deepEqual(knowledgeResPushRecent(list, { site: '', keyword: 'x' }), list)
})

test('recent entries group by subject', () => {
  const groups = knowledgeResGroupRecent([
    { site: 'xkw', keyword: '一次函数', subject: '数学', at: 2 },
    { site: 'pep', keyword: '春', subject: '语文', at: 1 },
    { site: 'smartedu', keyword: '勾股定理', subject: '数学', at: 0 },
  ])
  assert.deepEqual(groups.map((g) => g.subject), ['数学', '语文'])
  assert.deepEqual(groups[0].items.map((i) => i.keyword), ['一次函数', '勾股定理'])
})
