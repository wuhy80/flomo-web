import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTags, resolveLinkTarget, type Memo } from '@flomo/core'
import { change, issueScanner, mentions, rename, reviewedChanges, titleRange } from '../src/link-tools.ts'

const stamp = '2026-12-31T12:00:00.000Z'
const memo = (id: string, content: string): Memo =>
  ({ id, content, tags: parseTags(content), createdAt: stamp, updatedAt: stamp })
const target = memo('a', '# **深度工作**\n\n## 方法\n一小步 ^p')
const free = () => false

test('rename changes only the exact raw range while preserving CRLF, formatting, aliases and anchors', () => {
  const note = memo('a', '\r\n  # **深度工作**  ##\r\n\r\n## 方法\r\n一小步 ^p')
  const other = memo('b', [
    '# 笔记', '[[ 深度工作  | 别名 ]] **[[深度工作#方法|方法]]**', '![[深度工作#^p]]', '[[memo:a#深度工作|章]]',
    '[[深度工作#深度工作]]', '[[memo:a|深度工作]]', '[[深度工作记录]]', '`[[深度工作]]`', '\\[[深度工作]]',
    '[示例](https://example.test)', '> ~~~', '> [[深度工作]]', '> ~~~',
    '~~~', '[[深度工作]]', '~~~', '$[[深度工作]]$', '$$', '[[深度工作]]', '$$',
  ].join('\n'))
  const result = rename(note, '专注力', [note, other], free)
  assert.ok('title' in result)
  assert.equal(result.title.content, '\r\n  # **专注力**  ##\r\n\r\n## 方法\r\n一小步 ^p')
  assert.equal(result.references.length, 1)
  assert.equal(result.references[0]?.content, other.content
    .replace('[[ 深度工作  |', '[[ 专注力  |').replace('[[深度工作#方法', '[[专注力#方法')
    .replace('![[深度工作#^p', '![[专注力#^p').replace('memo:a#深度工作', 'memo:a#专注力')
    .replace('[[深度工作#深度工作]]', '[[专注力#专注力]]'))
})

test('rename refuses ambiguity before and after a rename, busy drafts and complex titles', () => {
  const source = memo('b', '[[深度工作]] [[深度工作#方法]] [[memo:a|原名]]')
  const another = memo('c', '# 深度工作')
  const result = rename(target, '心流', [target, source, another], free)
  assert.ok('title' in result)
  assert.equal(result.references[0]?.content, '[[深度工作]] [[心流#方法]] [[memo:a|原名]]')
  assert.equal(result.skipped.length, 1)
  const clash = rename(target, '心流', [target, source, memo('d', '提及心流')], free)
  assert.ok('title' in clash)
  assert.equal(clash.skipped.length, 1)
  const draft = rename(target, '心流', [target, source], m => m.id === 'b')
  assert.ok('title' in draft)
  assert.equal(draft.references.length, 0)
  assert.equal(draft.skipped.length, 2)
  assert('error' in rename(target, '心流', [target, source], m => m.id === 'a'))
  assert('error' in rename(target, '心流', [target, source, memo('d', '## 心流')], free))
  for (const invalid of ['[[其他]]', 'a#b', 'memo:b', 'a|b', 'a\nb', '**b**']) {
    assert('error' in rename(target, invalid, [target], free))
  }
  for (const invalid of ['# **混合** 格式', '# 标题 #标签', '![标题](a.jpg)', '~~~\n标题\n~~~', '段落 ^id']) {
    assert.equal(titleRange(memo('a', invalid)), undefined)
  }
  assert.equal(titleRange(memo('a', '- [ ] 测试'))?.name, '测试')
})

test('unlinked mentions avoid code, tags, embeds, URLs and Markdown destinations', () => {
  const other = memo('b', [
    '# 读书', '读**深度工作**，今天深度工作。', '[[深度工作|深度工作]]', '![[深度工作]]', '#深度工作',
    '`深度工作`', '> ~~~', '> 深度工作', '> ~~~', '    深度工作', 'https://example.test/深度工作',
    '[深度工作](./深度工作)', '![深度工作](image.png)', '~~~', '深度工作', '~~~', '$深度工作$',
  ].join('\r\n'))
  const found = [...mentions(target, [target, other])]
  assert.equal(found.length, 2)
  const next = change(other, [found[0]!])
  assert.equal(next.content, other.content.replace('**深度工作**', '**[[memo:a|深度工作]]**'))
  assert.equal(resolveLinkTarget('memo:a', [target, next.memo], other.id)[0]?.id, 'a')
  const english = memo('e', '# Go')
  assert.equal([...mentions(english, [memo('b', 'Google go GO go2')])].length, 2)
})

test('inspection distinguishes missing note, duplicate target and missing or repeated anchor', () => {
  const other = memo('b', '[[深度工作]] [[memo:a#不存在]] [[memo:x]] [[memo:a#^p]] [[memo:a#重复]] `[[代码]]`')
  const note = memo('a', target.content + '\n## 重复\n## 重复')
  const found = [...issueScanner([other, note, memo('c', '也谈深度工作')])(other)]
  assert.deepEqual(found.map(i => i.target), ['深度工作', 'memo:a#不存在', 'memo:x', 'memo:a#重复'])
  assert.match(found[0]!.reason, /2/)
  assert.match(found[1]!.reason, /段落/)
  assert.match(found[2]!.reason, /笔记/)
})

test('rechecking cannot authorize newly linked notes or overwrite an intervening edit', () => {
  const source = memo('b', '[[深度工作]]')
  const original = rename(target, '专注力', [target, source], free)
  assert.ok('title' in original)
  const changed = rename(target, '专注力', [target, memo('c', '[[深度工作]]'), memo('b', '前言 [[深度工作]]')], free)
  assert.ok('title' in changed)
  assert.deepEqual(reviewedChanges([original.title, ...original.references], [changed.title, ...changed.references]), [original.title])
})
