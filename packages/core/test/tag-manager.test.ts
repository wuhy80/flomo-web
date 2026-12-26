/**
 * The tag manager: adding a tag to the vocabulary, deleting one everywhere.
 *
 * Deletion rewrites memo bodies, so the tests pin down what is *not* touched:
 * fenced code, inline code and unrelated lines must come back byte-for-byte,
 * while punctuation left behind by the removed token is tidied.
 *
 * @module @flomo/core/test/tag-manager
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FlomoVault } from '../src/index.ts'
import { deleteTag, tagKey } from '../src/tags.ts'
import { MemoryStore } from '@flomo/core/testing'

const FAST = 1_000
const PASSWORD = 'correct horse battery staple'

describe('deleteTag', () => {
  it('recognizes tight table cells and formatted tags without touching fenced examples', () => {
    const code = '~~~js\n#书\n~~~\n'
    const grid = '\n|项目|备注|\n|---|---|\n'
    const source = code + '读了 **摘录 #书**' + grid + '|#书|保留|'
    assert.equal(deleteTag(source, '书'), code + '读了 **摘录**' + grid + '||保留|')
  })

  it('compares escaped pipes as rendered only inside tables', () => {
    const prefix = '#学\\|习\n|标签|参考|\n|---|---|\n'
    assert.equal(deleteTag(prefix + '|#学\\|习|[[学习\\|参考]]|', '学|习'), prefix + '||[[学习\\|参考]]|')
  })

  it('cleans only the removed tag, preserving code spacing, links and hard breaks', () => {
    const source = '  `a   b`  _原样_ **#书**。  \n[#书](https://x.org/#书) 和 _笔记 #书_'
    assert.equal(deleteTag(source, '书'), '  `a   b`  _原样_。  \n[书](https://x.org/#书) 和 _笔记_')
    assert.equal(deleteTag('**==#书==**', '书'), '')
  })

  it('removes the token and the punctuation it leaves dangling', () => {
    assert.equal(deleteTag('今天读了 #书。', '书'), '今天读了。')
    assert.equal(deleteTag('今天读了 #书', '书'), '今天读了')
  })

  it('leaves a single space between the words that remain', () => {
    assert.equal(deleteTag('看了 #书 和 #电影', '书'), '看了 和 #电影')
  })

  it('matches case-insensitively', () => {
    assert.equal(deleteTag('ship it #Work', 'work'), 'ship it')
  })

  it('does not touch fenced code or the fence lines', () => {
    const body = '```\n#书\n```\n正式 #书'
    assert.equal(deleteTag(body, '书'), '```\n#书\n```\n正式')
  })

  it('does not touch inline code', () => {
    assert.equal(deleteTag('`#书` 和 #书', '书'), '`#书` 和')
  })

  it('returns the same string when nothing matches', () => {
    const body = '没有那个标签 #书。'
    assert.equal(deleteTag(body, '别的'), body)
  })

  it('keeps a longer tag that merely starts the same', () => {
    assert.equal(deleteTag('#读书 和 #书', '书'), '#读书 和')
  })
})

describe('FlomoVault tags', () => {
  it('adds a tag that no memo carries and reports duplicates', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.add('已经有 #读书')

    assert.deepEqual(vault.addTag('#读书'), { tag: '读书', added: false })
    assert.deepEqual(vault.addTag('  新标签  '), { tag: '新标签', added: true })
    assert.deepEqual(vault.addTag('#新标签'), { tag: '新标签', added: false })
    assert.deepEqual(vault.addTag('NEW'), { tag: 'NEW', added: true })
    assert.deepEqual(vault.addTag('new'), { tag: 'NEW', added: false })
    assert.deepEqual(vault.addedTags(), ['新标签', 'NEW'])
  })

  it('rejects names the tokenizer could not express', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    assert.throws(() => vault.addTag(''), /不能为空/)
    assert.throws(() => vault.addTag('两个 词'), /空格/)
    assert.throws(() => vault.addTag('#'), /不能为空/)
    assert.throws(() => vault.addTag('标签。'), /标点/)
  })

  it('keeps the vocabulary in its own sealed file across a reopen', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.addTag('空标签')
    assert.equal(vault.hasPendingWrites, true, 'the added tag is a pending write by itself')
    await vault.flush()
    assert.equal(vault.hasPendingWrites, false)

    const raw = store.raw('tags.json')
    assert.ok(raw, 'tags.json was written')
    assert.doesNotMatch(raw ?? '', /空标签/, 'the list is sealed, not plain text')

    const reopened = await FlomoVault.open(store, PASSWORD)
    await reopened.loadAll()
    assert.deepEqual(reopened.addedTags(), ['空标签'])
  })

  it('removes a tag from every memo, touching only real tag tokens', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const first = vault.add('今天读了 #书。 #读书')
    const second = vault.add('看电影 #电影 #书')
    const third = vault.add('```\n#书\n```\n正式 #书')
    const before = third.updatedAt
    vault.addTag('空标签')
    const result = vault.removeTag('书')

    assert.deepEqual(result, { tag: '书', memos: 3, listed: false })
    assert.ok(
      vault.all().every((memo) => !memo.tags.some((tag) => tagKey(tag) === '书')),
      'no memo carries the tag any more',
    )

    const byId = new Map(vault.all().map((memo) => [memo.id, memo]))
    assert.equal(byId.get(first.id)?.content, '今天读了。 #读书')
    assert.deepEqual(byId.get(first.id)?.tags, ['读书'])
    assert.equal(byId.get(second.id)?.content, '看电影 #电影')
    assert.deepEqual(byId.get(second.id)?.tags, ['电影'])
    assert.equal(byId.get(third.id)?.content, '```\n#书\n```\n正式')
    assert.deepEqual(byId.get(third.id)?.tags, [])
    assert.equal(byId.get(third.id)?.updatedAt, before, 'housekeeping does not rewrite updatedAt')
    assert.deepEqual(vault.addedTags(), ['空标签'])
    assert.equal(vault.hasPendingWrites, true)

    await vault.flush()
    const reopened = await FlomoVault.open(store, PASSWORD)
    await reopened.loadAll()
    assert.deepEqual(
      reopened.all().map((memo) => memo.content).sort(),
      ['```\n#书\n```\n正式', '今天读了。 #读书', '看电影 #电影'].sort(),
    )
  })

  it('drops a hand-added tag that no memo uses', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.addTag('空标签')
    await vault.flush()

    assert.deepEqual(vault.removeTag('空标签'), { tag: '空标签', memos: 0, listed: true })
    assert.deepEqual(vault.addedTags(), [])
    assert.equal(vault.hasPendingWrites, true, 'removing the listed tag must be persisted')
    await vault.flush()

    const reopened = await FlomoVault.open(store, PASSWORD)
    await reopened.loadAll()
    assert.deepEqual(reopened.addedTags(), [])
  })
})
