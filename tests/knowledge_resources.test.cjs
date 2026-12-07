const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(
    path.join(ROOT, 'channel/web/static/js/core/knowledge-resources.js'), 'utf8'
);
const context = vm.createContext({});
vm.runInContext(SOURCE, context);

test('keyword joins chips in reading order and drops blanks', () => {
    assert.equal(
        context.knowledgeResKeyword({ edition: '人教版', grade: '八年级上册', subject: '数学', unit: '一次函数' }),
        '人教版 八年级上册 数学 一次函数'
    );
    assert.equal(context.knowledgeResKeyword({ subject: '数学', unit: '' }), '数学');
    assert.equal(context.knowledgeResKeyword(), '');
});

test('学科网 uses the subject sub-site and encodes the phrase', () => {
    const url = context.knowledgeResUrl('xkw', '人教版 八年级 数学 一次函数', '数学');
    assert.equal(
        url,
        'https://sx.zxxk.com/search/?keyword=' +
            encodeURIComponent('人教版 八年级 数学 一次函数')
    );
    assert.ok(url.includes('%20'));
    assert.equal(
        context.knowledgeResUrl('xkw', '作文', '语文'),
        'https://yw.zxxk.com/search/?keyword=' + encodeURIComponent('作文')
    );
});

test('unknown subject falls back to the 学科网 home search', () => {
    assert.equal(
        context.knowledgeResUrl('xkw', '书法', '书法'),
        'https://www.zxxk.com/search/?keyword=' + encodeURIComponent('书法')
    );
});

test('national platform search drops the edition, 人教社 opens the site home', () => {
    const phrase = context.knowledgeResKeywordForSite('smartedu', '人教版 八年级 数学', '人教版');
    assert.equal(phrase, '八年级 数学');
    assert.equal(
        context.knowledgeResUrl('smartedu', phrase),
        'https://basic.smartedu.cn/search?keyword=' + encodeURIComponent('八年级 数学')
    );
    assert.equal(context.knowledgeResKeywordForSite('xkw', '人教版 八年级 数学', '人教版'), '人教版 八年级 数学');
    assert.equal(context.knowledgeResUrl('pep', '数学'), 'https://jc.pep.com.cn/');
});

test('recent list is deduped, newest first and capped at ten', () => {
    let list = [];
    for (let i = 0; i < 12; i += 1) {
        list = context.knowledgeResPushRecent(list, {
            site: 'xkw', keyword: '词' + i, subject: '数学', at: i,
        });
    }
    assert.equal(list.length, 10);
    assert.equal(list[0].keyword, '词11');
    assert.equal(list[9].keyword, '词2');

    const deduped = context.knowledgeResPushRecent(list, {
        site: 'xkw', keyword: '词5', subject: '数学', at: 99,
    });
    assert.equal(deduped.length, 10);
    assert.equal(deduped[0].keyword, '词5');
    assert.equal(deduped.filter(item => item.keyword === '词5').length, 1);

    assert.deepEqual(context.knowledgeResPushRecent(list, { site: '', keyword: 'x' }), list);
});

test('recent entries group by subject', () => {
    const groups = context.knowledgeResGroupRecent([
        { site: 'xkw', keyword: '一次函数', subject: '数学', at: 2 },
        { site: 'pep', keyword: '春', subject: '语文', at: 1 },
        { site: 'smartedu', keyword: '勾股定理', subject: '数学', at: 0 },
    ]);
    assert.equal(JSON.stringify(groups.map(g => g.subject)), JSON.stringify(['数学', '语文']));
    assert.equal(
        JSON.stringify(groups[0].items.map(i => i.keyword)),
        JSON.stringify(['一次函数', '勾股定理'])
    );
});
