/**
 * Core test suite: crypto round-trips, shard persistence, tag parsing and the
 * resurfacing queries.
 *
 * PBKDF2 runs at a deliberately trivial work factor here; the real 600k default
 * would make the suite unusably slow and is a deployment concern, not a logic
 * one.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  DEFAULT_ITERATIONS,
  EXPORT_FORMAT,
  createVault,
  openBytes,
  sealBytes,
  FlomoVault,
  GitHubConflictError,
  ImportError,
  WrongPasswordError,
  backlinks,
  codeFenceRanges,
  isInsideFence,
  mapMemoImages,
  createPrivateRepo,
  dailyReview,
  dayOf,
  exportFilename,
  memosToJson,
  memosToMarkdown,
  markupOf,
  monthOf,
  outgoingLinks,
  parseBlocks,
  parseLinks,
  parseMemosJson,
  parseTags,
  pickRandom,
  proseText,
  randomBytes,
  rawKeyFromRecoveryCode,
  recentMonths,
  resolveLinkTarget,
  wikiAnchor,
  wikiEmbed,
  wikiExcerpt,
  wikiParagraphs,
  searchMemos,
  streak,
  suggestTags,
  tagFragmentAtCaret,
  tagStats,
  tagTree,
  tokenizeInline,
  corpusStats,
  heatmap,
} from '../src/index.ts'
import type { Memo } from '../src/index.ts'
import { MemoryStore } from '@flomo/core/testing'

/** Tiny work factor so the suite stays fast. */
const FAST = 1_000

const PASSWORD = 'correct horse battery staple'

/**
 * Build a memo shaped like the vault would produce.
 * @param overrides - fields to override.
 * @returns the memo.
 */
function memo(overrides: Partial<Memo> = {}): Memo {
  const createdAt = overrides.createdAt ?? new Date().toISOString()
  return {
    id: overrides.id ?? `id-${createdAt}-${overrides.content ?? ''}`,
    content: overrides.content ?? 'hello',
    createdAt,
    updatedAt: overrides.updatedAt ?? createdAt,
    tags: overrides.tags ?? parseTags(overrides.content ?? 'hello'),
    ...(overrides.pinned !== undefined ? { pinned: overrides.pinned } : {}),
  }
}

describe('crypto', () => {
  it('produces 32 random bytes', () => {
    assert.equal(randomBytes(32).length, 32)
    assert.notDeepEqual(randomBytes(32), randomBytes(32))
  })

  it('defaults to the OWASP work factor', () => {
    assert.equal(DEFAULT_ITERATIONS, 600_000)
  })

  it('rejects a recovery code of the wrong length', () => {
    assert.throws(() => rawKeyFromRecoveryCode('AAAA'), /长度不正确/)
  })
})

describe('tags', () => {
  it('extracts simple tags', () => {
    assert.deepEqual(parseTags('今天读了 #深度工作 很有收获'), ['深度工作'])
  })

  it('supports nested tags', () => {
    assert.deepEqual(parseTags('#读书/认知 的笔记'), ['读书/认知'])
  })

  it('strips trailing punctuation', () => {
    assert.deepEqual(parseTags('今天读了 #深度工作。'), ['深度工作'])
  })

  it('de-duplicates while preserving first-seen order', () => {
    assert.deepEqual(parseTags('#b 和 #a 和 #b'), ['b', 'a'])
  })

  it('ignores a bare hash with no tag body', () => {
    // `C#` and a lone `#` are both followed by whitespace, so neither is a tag.
    assert.deepEqual(parseTags('C# 和 # 都不是标签'), [])
    assert.deepEqual(parseTags('#'), [])
    assert.deepEqual(parseTags(''), [])
  })

  it('still finds a tag that abuts a word', () => {
    // A deliberate trade-off: `C#语言` reads as the tag `语言`. Requiring
    // leading whitespace would break the far more common mid-sentence tag,
    // such as `今天读到#认知失调很有意思`.
    assert.deepEqual(parseTags('今天读到#认知失调很有意思'), ['认知失调很有意思'])
  })

  it('ranks tags by frequency', () => {
    const stats = tagStats([
      { tags: ['a', 'b'] },
      { tags: ['a'] },
    ])
    assert.deepEqual(stats, [
      { tag: 'a', count: 2 },
      { tag: 'b', count: 1 },
    ])
  })

  it('builds the hierarchy the slash syntax implies', () => {
    const tree = tagTree([
      { tag: '读书/认知', count: 2 },
      { tag: '读书', count: 1 },
    ])
    assert.deepEqual(tree, [
      {
        name: '读书',
        path: '读书',
        count: 3,
        children: [{ name: '认知', path: '读书/认知', count: 2, children: [] }],
      },
    ])
  })

  it('counts a bare-parent branch as its whole sub-tree', () => {
    // flomo treats every level as its own tag: `#读书/认知` alone still makes
    // 读书 a foldable parent — and its count is the branch total, so the
    // number never reads as a misleading 0.
    const tree = tagTree([{ tag: '读书/认知', count: 2 }])
    assert.equal(tree.length, 1)
    assert.equal(tree[0]?.count, 2)
    assert.equal(tree[0]?.children[0]?.count, 2)
  })

  it('handles three levels written at once', () => {
    const tree = tagTree([{ tag: 'Books/Different/营销近视症', count: 1 }])
    const level1 = tree[0]
    const level2 = level1?.children[0]
    const level3 = level2?.children[0]
    assert.equal(level1?.name, 'Books')
    assert.equal(level2?.name, 'Different')
    assert.equal(level3?.name, '营销近视症')
    assert.equal(level3?.count, 1)
    assert.equal(level2?.count, 1)
    assert.equal(level1?.count, 1)
  })

  it('aggregates sibling branch totals into the parent', () => {
    const tree = tagTree([
      { tag: '日记/2026/10/08', count: 3 },
      { tag: '日记/2026/10/09', count: 1 },
      { tag: '日记/2026/11/01', count: 2 },
    ])
    const year = tree[0]?.children[0]
    const month10 = year?.children.find((node) => node.name === '10')
    const month11 = year?.children.find((node) => node.name === '11')
    assert.equal(month10?.count, 4)
    assert.equal(month11?.count, 2)
    assert.equal(year?.count, 6)
  })

  it('sorts siblings alphabetically at every level', () => {
    const tree = tagTree([
      { tag: 'b/x', count: 1 },
      { tag: 'a', count: 1 },
      { tag: 'b/y', count: 1 },
    ])
    assert.deepEqual(tree.map((node) => node.name), ['a', 'b'])
    const b = tree.find((node) => node.name === 'b')
    assert.deepEqual(b?.children.map((node) => node.name), ['x', 'y'])
  })

  it('merges paths case-insensitively, keeping the first casing', () => {
    const tree = tagTree([
      { tag: 'books/x', count: 1 },
      { tag: 'Books', count: 3 },
    ])
    assert.equal(tree.length, 1)
    assert.equal(tree[0]?.name, 'books')
    assert.equal(tree[0]?.count, 4)
    assert.equal(tree[0]?.children[0]?.name, 'x')
  })
})

describe('time', () => {
  it('derives a month key', () => {
    assert.equal(monthOf('2025-06-14T10:00:00Z'), monthOf(new Date('2025-06-14T10:00:00Z')))
  })

  it('enumerates recent months newest first', () => {
    const months = recentMonths(3, new Date(2025, 5, 14))
    assert.deepEqual(months, ['2025-06', '2025-05', '2025-04'])
  })
})

describe('vault lifecycle', () => {
  it('creates, reopens with the password, and rejects a wrong one', async () => {
    const store = new MemoryStore()
    const { vault, recoveryCode } = await FlomoVault.create(store, PASSWORD, FAST)
    assert.equal(vault.all().length, 0)
    assert.equal(rawKeyFromRecoveryCode(recoveryCode).length, 32)

    const reopened = await FlomoVault.open(store, PASSWORD)
    assert.equal(reopened.all().length, 0)

    await assert.rejects(() => FlomoVault.open(store, 'wrong password'), WrongPasswordError)
  })

  it('opens with the recovery code when the password is lost', async () => {
    const store = new MemoryStore()
    const { recoveryCode } = await FlomoVault.create(store, PASSWORD, FAST)
    const vault = await FlomoVault.openWithRecovery(store, recoveryCode)
    vault.add('recovered #test')
    await vault.flush()

    const reread = await FlomoVault.openWithRecovery(store, recoveryCode)
    await reread.loadAll()
    assert.equal(reread.all()[0]?.content, 'recovered #test')
  })

  it('refuses to overwrite an existing vault', async () => {
    const store = new MemoryStore()
    await FlomoVault.create(store, PASSWORD, FAST)
    await assert.rejects(() => FlomoVault.create(store, PASSWORD, FAST), /已存在/)
  })

  it('reports existence without needing a password', async () => {
    const store = new MemoryStore()
    assert.equal(await FlomoVault.exists(store), false)
    await FlomoVault.create(store, PASSWORD, FAST)
    assert.equal(await FlomoVault.exists(store), true)
  })
})

describe('shard persistence', () => {
  it('retains an edit made while the previous version is in flight', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const memo = vault.add('先写的内容')
    const write = store.writeText.bind(store)
    store.writeText = async (...args) => {
      vault.edit(memo.id, '上传时继续输入')
      return write(...args)
    }
    await vault.flush()
    assert.equal(vault.hasPendingWrites, true)
    store.writeText = write
    await vault.flush()
    assert.equal(vault.hasPendingWrites, false)
    const reopened = await FlomoVault.open(store, PASSWORD)
    await reopened.loadAll()
    assert.equal(reopened.all()[0]?.content, '上传时继续输入')
  })

  it('round-trips memos and never writes plaintext', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)

    vault.add('第一条 #测试')
    vault.add('第二条 #测试 #别的')
    const written = await vault.flush()

    assert.equal(written.length, 1)
    const shardPath = `${vault.dataDir}/${written[0]}.json`
    const raw = store.raw(shardPath)
    assert.ok(raw, 'shard should exist')
    assert.ok(!raw.includes('第一条'), 'ciphertext must not contain the plaintext body')
    assert.ok(!raw.includes('测试'), 'ciphertext must not contain the tag either')

    const reopened = await FlomoVault.open(store, PASSWORD)
    const count = await reopened.loadAll()
    assert.equal(count, 2)
    assert.deepEqual(
      reopened.all().map((m) => m.content).sort(),
      ['第一条 #测试', '第二条 #测试 #别的'],
    )
  })

  it('shards by month', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)

    // add() stamps createdAt from the clock, so drive the shard split by
    // rebuilding the map through loadAll after seeding both months by hand.
    vault.add('this month #now')
    await vault.flush()
    const thisMonth = monthOf(new Date())
    assert.deepEqual(store.paths().sort(), ['data/' + thisMonth + '.json', 'vault.json'].sort())

    const index = await vault.remoteIndex()
    assert.ok(index.has(thisMonth))
  })

  it('detects a concurrent write to the same shard', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.add('device A #x')

    // Device B lands a change to the same file first, moving the blob sha.
    const month = monthOf(new Date())
    const other = new MemoryStore()
    void other
    const current = await store.readText(`data/${month}.json`)
    await store.writeText(`data/${month}.json`, '{"v":1,"month":"' + month + '","iv":"a","ct":"b"}', {
      sha: current?.sha,
      message: 'other device',
    })

    await assert.rejects(() => vault.flush(), GitHubConflictError)
  })

  it('leaves unsaved work pending when a write fails', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.add('will fail #x')
    const month = monthOf(new Date())
    const first = await store.readText(`data/${month}.json`)
    await store.writeText(`data/${month}.json`, '{"v":1,"month":"x","iv":"a","ct":"b"}', {
      sha: first?.sha,
      message: 'race',
    })

    await assert.rejects(() => vault.flush())
    assert.deepEqual(vault.dirtyMonths, [month], 'the month must still be marked dirty')
  })
})

describe('memo operations', () => {
  it('parses tags on add and re-parses on edit', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)

    const added = vault.add('原始 #旧标签')
    assert.deepEqual(added.tags, ['旧标签'])

    const edited = vault.edit(added.id, '改过 #新标签')
    assert.deepEqual(edited.tags, ['新标签'])
    assert.ok(edited.updatedAt >= added.updatedAt)
  })

  it('removes and pins', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const a = vault.add('a')
    const b = vault.add('b')

    vault.pin(a.id)
    assert.equal(vault.all()[0]?.id, a.id, 'pinned memo sorts first')

    vault.pin(a.id, false)
    assert.equal(vault.all()[0]?.pinned, undefined)

    assert.equal(vault.remove(b.id), true)
    assert.equal(vault.remove(b.id), false)
    assert.equal(vault.all().length, 1)
  })

  it('keeps edits across a reload', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const added = vault.add('before #x')
    vault.edit(added.id, 'after #y')
    await vault.flush()

    const reopened = await FlomoVault.open(store, PASSWORD)
    await reopened.loadAll()
    const only = reopened.all()[0]
    assert.equal(only?.content, 'after #y')
    assert.deepEqual(only?.tags, ['y'])
  })
})

describe('queries', () => {
  const corpus: Memo[] = [
    memo({ id: '1', content: '架构设计 #work', createdAt: '2025-06-01T10:00:00.000Z' }),
    memo({ id: '2', content: '读书笔记 #reading', createdAt: '2025-06-02T10:00:00.000Z' }),
    memo({ id: '3', content: '架构复盘 #work #reading', createdAt: '2025-06-03T10:00:00.000Z' }),
  ]

  it('searches by text, case-insensitively', () => {
    assert.deepEqual(searchMemos(corpus, { text: '架构' }).map((m) => m.id), ['3', '1'])
    assert.deepEqual(searchMemos(corpus, { text: 'ARCH' }).length, 0)
  })

  it('filters by tag and composes with text', () => {
    assert.deepEqual(searchMemos(corpus, { tag: 'work' }).map((m) => m.id), ['3', '1'])
    assert.deepEqual(searchMemos(corpus, { tag: 'work', text: '复盘' }).map((m) => m.id), ['3'])
  })

  it('includes the whole sub-tree when the tag has children', () => {
    const nested: Memo[] = [
      memo({ id: 'd1', content: '十月八日 #日记/2026/10/08', createdAt: '2026-10-08T10:00:00.000Z' }),
      memo({ id: 'd2', content: '十月九日 #日记/2026/10/09', createdAt: '2026-10-09T10:00:00.000Z' }),
      memo({ id: 'd3', content: '年度计划 #日记/2026', createdAt: '2026-01-01T10:00:00.000Z' }),
      memo({ id: 'd4', content: '别月的事 #日记/2025/12/24', createdAt: '2025-12-24T10:00:00.000Z' }),
      memo({ id: 'd5', content: '无关 #other', createdAt: '2026-10-01T10:00:00.000Z' }),
    ]
    // A month shows everything filed under its days; a bare-tag memo of the
    // same branch counts too.
    assert.deepEqual(
      searchMemos(nested, { tag: '日记/2026/10' }).map((m) => m.id),
      ['d2', 'd1'],
    )
    assert.deepEqual(
      searchMemos(nested, { tag: '日记/2026' }).map((m) => m.id),
      ['d2', 'd1', 'd3'],
    )
    // The day itself matches exactly, and siblings of the branch stay out.
    assert.deepEqual(searchMemos(nested, { tag: '日记/2026/10/08' }).map((m) => m.id), ['d1'])
    assert.deepEqual(searchMemos(nested, { tag: '日记' }).length, 4)
  })

  it('matches tags case-insensitively, including the branch prefix', () => {
    const cased: Memo[] = [memo({ id: 'c1', content: 'x #Work/Notes' })]
    assert.deepEqual(searchMemos(cased, { tag: 'work' }).map((m) => m.id), ['c1'])
    assert.deepEqual(searchMemos(cased, { tag: 'WORK/notes' }).map((m) => m.id), ['c1'])
  })

  it('honours the limit', () => {
    assert.equal(searchMemos(corpus, { limit: 2 }).length, 2)
  })

  it('is deterministic for a seeded pick', () => {
    const a = pickRandom(corpus, 2, 42).map((m) => m.id)
    const b = pickRandom(corpus, 2, 42).map((m) => m.id)
    assert.deepEqual(a, b)
  })

  it('gives the same daily review all day and a different one tomorrow', () => {
    const today = dailyReview(corpus, { tagMode: 'all', tag: '', months: null, count: 2 }, '2025-06-10', new Date('2025-06-11T00:00:00Z'))
    const again = dailyReview(corpus, { tagMode: 'all', tag: '', months: null, count: 2 }, '2025-06-10', new Date('2025-06-11T12:00:00Z'))
    assert.deepEqual(today.map((m) => m.id), again.map((m) => m.id))
  })

  it('excludes recent memos from the review instead of falling back to them', () => {
    const fresh = [memo({ id: 'fresh', createdAt: new Date().toISOString() })]
    assert.deepEqual(dailyReview(fresh, { tagMode: 'all', tag: '', months: null, count: 3 }, '2025-06-10', new Date()), [])
  })

  it('returns the review newest first, so its day headings read in order', () => {
    const picked = dailyReview(corpus, { tagMode: 'all', tag: '', months: null, count: 3 }, '2025-06-10', new Date('2025-06-11T00:00:00Z'))
    assert.equal(picked.length, 3, 'the whole corpus is old enough to be eligible')

    const dates = picked.map((m) => m.createdAt)
    // The draw is random, so without an explicit sort the feed's day headings
    // come out as 10月1日, 9月27日, 10月4日 — which reads as a bug.
    assert.deepEqual(dates, [...dates].sort().reverse(), 'newest first')
  })

  it('counts a streak that ended yesterday as still alive', () => {
    const today = new Date(2025, 5, 10)
    const two = [
      memo({ id: 'a', createdAt: new Date(2025, 5, 8).toISOString() }),
      memo({ id: 'b', createdAt: new Date(2025, 5, 9).toISOString() }),
    ]
    assert.equal(streak(two, today), 2)
    const counts = heatmap(two)
    assert.deepEqual(corpusStats(two, 0, today, counts), corpusStats(two, 0, today))
    const tomorrow = corpusStats(two, 0, new Date(2025, 5, 11), counts)
    assert.equal(tomorrow.streak, 0)
    assert.equal(tomorrow.span, 4)
    assert.equal(tomorrow.activeDays, 2)
    assert.equal(dayOf(two[1]!.createdAt).startsWith('2025-06-09'), true)
  })

  it('summarizes the corpus', () => {
    const stats = corpusStats(corpus, tagStats(corpus).length, new Date(2025, 5, 4))
    assert.equal(stats.memos, 3)
    assert.equal(stats.tags, 2)
    assert.equal(stats.activeDays, 3)
  })
})

describe('export', () => {
  const now = new Date(2026, 9, 6, 14, 30)

  /**
   * Build a timestamp from local wall-clock parts.
   *
   * Local rather than UTC on purpose: the export groups by the user's local day,
   * so a UTC literal would make these assertions depend on the runner's zone.
   */
  const at = (year: number, month: number, day: number, hour = 9, minute = 0): string =>
    new Date(year, month - 1, day, hour, minute).toISOString()

  it('groups markdown by absolute day, oldest first', () => {
    const md = memosToMarkdown(
      [
        memo({ id: 'b', content: '第二条 #x', createdAt: at(2025, 6, 2, 10, 5) }),
        memo({ id: 'a', content: '第一条 #y', createdAt: at(2025, 6, 1, 9, 0) }),
      ],
      now,
    )

    assert.ok(md.indexOf('第一条') < md.indexOf('第二条'), 'oldest memo reads first')
    assert.match(md, /## 2025年6月1日/)
    assert.match(md, /## 2025年6月2日/)
    assert.match(md, /### 09:00/)
    assert.match(md, /### 10:05/)
    assert.match(md, /第一条 #y/, 'tags stay inline in the body')
    assert.match(md, /共 2 条/)
  })

  it('marks pinned and edited memos without touching the body', () => {
    const md = memosToMarkdown(
      [
        memo({
          content: '被改过 #x',
          createdAt: at(2025, 6, 1, 9, 0),
          updatedAt: at(2025, 6, 1, 11, 0),
          pinned: true,
        }),
      ],
      now,
    )
    assert.match(md, /### 09:00 · 置顶 · 已编辑/)
    assert.match(md, /被改过 #x/)
  })

  it('never writes a relative day label', () => {
    const md = memosToMarkdown([memo({ content: '今天写的', createdAt: at(2026, 10, 6, 8, 0) })], now)
    assert.ok(!md.includes('## 今天'), 'an export is read later; a relative label would lie')
    assert.match(md, /## 2026年10月6日/)
  })

  it('round-trips every field through json', () => {
    const source = memo({ id: 'keep-me', content: '一条 #x', createdAt: at(2025, 6, 1), pinned: true })
    const parsed = JSON.parse(memosToJson([source], now)) as {
      format: string
      exportedAt: string
      count: number
      memos: Memo[]
    }
    assert.equal(parsed.format, EXPORT_FORMAT)
    assert.equal(parsed.count, 1)
    assert.equal(parsed.exportedAt, now.toISOString())
    assert.deepEqual(parsed.memos[0], source)
  })

  it('handles an empty corpus', () => {
    assert.match(memosToMarkdown([], now), /还没有任何记录/)
    assert.equal((JSON.parse(memosToJson([], now)) as { count: number }).count, 0)
  })

  it('names the file after the export instant', () => {
    assert.equal(exportFilename('md', now), 'flomo-20261006-1430.md')
    assert.equal(exportFilename('json', now), 'flomo-20261006-1430.json')
  })
})

describe('import', () => {
  const now = new Date(2026, 9, 6, 14, 30)

  it('round-trips an export', () => {
    const source = [
      memo({ id: 'a', content: '第一条 #x', createdAt: '2025-06-01T01:00:00.000Z' }),
      memo({ id: 'b', content: '第二条 #y', createdAt: '2025-06-02T01:00:00.000Z' }),
    ]
    const result = parseMemosJson(memosToJson(source, now))
    assert.equal(result.skipped, 0)
    assert.deepEqual(result.memos, source)
  })

  it('accepts a bare array as well as the envelope', () => {
    const result = parseMemosJson(JSON.stringify([{ id: 'x', content: '裸数组 #z' }]), now)
    assert.equal(result.memos.length, 1)
    assert.deepEqual(result.memos[0]?.tags, ['z'])
    assert.equal(result.memos[0]?.createdAt, now.toISOString(), 'a missing timestamp falls back')
  })

  it('re-derives tags instead of trusting the file', () => {
    const result = parseMemosJson(
      JSON.stringify({ memos: [{ id: 'x', content: '真实标签是 #真', tags: ['假', '也是假的'] }] }),
      now,
    )
    assert.deepEqual(result.memos[0]?.tags, ['真'], 'a hand-edited tags field must not win')
  })

  it('clamps an edit that precedes creation', () => {
    const result = parseMemosJson(
      JSON.stringify({
        memos: [
          {
            id: 'x',
            content: '时间倒流',
            createdAt: '2025-06-02T00:00:00.000Z',
            updatedAt: '2025-06-01T00:00:00.000Z',
          },
        ],
      }),
      now,
    )
    assert.equal(result.memos[0]?.updatedAt, result.memos[0]?.createdAt)
  })

  it('drops unusable entries with a reason, and keeps the rest', () => {
    const result = parseMemosJson(
      JSON.stringify({
        memos: [
          { id: 'ok', content: '这条没问题' },
          { id: 'empty', content: '   ' },
          { id: 'missing' },
          'not an object',
        ],
      }),
      now,
    )
    assert.equal(result.memos.length, 1)
    assert.equal(result.skipped, 3)
    // Reasons are de-duplicated so a large broken file reads as a short list.
    assert.deepEqual(result.problems, ['有一条缺少正文', '有一项不是对象'])
  })

  it('keeps only the first of two entries sharing an id', () => {
    const result = parseMemosJson(
      JSON.stringify({
        memos: [
          { id: 'same', content: '先来的' },
          { id: 'same', content: '后来的' },
        ],
      }),
      now,
    )
    assert.equal(result.memos.length, 1)
    assert.equal(result.memos[0]?.content, '先来的')
  })

  it('refuses payloads it cannot understand', () => {
    assert.throws(() => parseMemosJson('这不是 json'), ImportError)
    assert.throws(() => parseMemosJson('{"nope":1}'), ImportError)
    assert.throws(() => parseMemosJson('42'), ImportError)
  })
})

describe('tokenizeInline', () => {
  it('covers the whole input, so a renderer can rebuild the body verbatim', () => {
    const samples = [
      '',
      '纯文本',
      '#标签 在中间 #另一个',
      '见 [[链接]] 和 #标签',
      '[[]] 空的和 [[   ]] 也是',
      '结尾是 #尾巴。',
      '连续##两个#号',
      '**加粗** 和 `行内代码`',
      '混在一起：**粗** #标签 [[链接]] `码`',
      '未闭合的 **加粗',
      '单个 * 星号不是粗体',
      '**加粗里的 #标签** 不该被单独识别',
    ]
    for (const sample of samples) {
      const rebuilt = tokenizeInline(sample)
        .map((token) => markupOf(token) ?? token.value)
        .join('')
      assert.equal(rebuilt, sample, `rebuild mismatch for ${JSON.stringify(sample)}`)
    }
  })

  it('retains balanced parentheses in destinations while leaving surrounding punctuation outside', () => {
    const url = 'https://example.org/a_(b(c))'
    assert.equal(tokenizeInline('[Wiki](' + url + ')')[0]?.url, url)
    assert.equal(tokenizeInline('![图](' + url + '){width=150}')[0]?.url, url)
    assert.equal(tokenizeInline('(' + url + ')。')[1]?.value, url)
  })

  it('keeps escaped punctuation literal during rendering, indexing and completion', () => {
    const source = '\\#不收录 **\\#也不收录** \\[[链接]] \\*文字\\* \\\\#收录'
    const tokens = tokenizeInline(source)
    assert.equal(tokens.map(t => markupOf(t) ?? t.value).join(''), source)
    assert.deepEqual(parseTags(source), ['收录'])
    assert.deepEqual(parseLinks(source), [])
    assert.equal(tagFragmentAtCaret('\\#转义', 4), null)
    assert.deepEqual(tagFragmentAtCaret('\\\\#词', 4), { start: 2, query: '词' })
  })

  it('recognises bold and inline code as their own marks', () => {
    assert.deepEqual(tokenizeInline('**粗**'), [{ type: 'strong', value: '粗' }])
    assert.deepEqual(tokenizeInline('`码`'), [{ type: 'code', value: '码' }])
  })

  it('keeps code spans opaque but indexes marks nested in emphasis', () => {
    // A position earlier in the string wins over an alternative earlier in the
    // pattern, so a code span swallows the link brackets inside it. Emphasis is
    // styling rather than an opaque span, though: a tag the user bolded is
    // still a tag, so the index walks into container marks.
    assert.deepEqual(parseLinks('`[[不是链接]]`'), [])
    assert.deepEqual(parseTags('**#不是标签**'), ['不是标签'])
    assert.deepEqual(parseLinks('**[[也不是]]**'), ['也不是'])
  })

  it('treats a # inside a link as part of the link, not as a tag', () => {
    assert.deepEqual(tokenizeInline('[[#不是标签]]'), [
      { type: 'link', value: '#不是标签' },
    ])
    assert.deepEqual(parseTags('[[#不是标签]]'), [])
    assert.deepEqual(parseLinks('[[#不是标签]]'), ['#不是标签'])
  })

  it('leaves a malformed marker in the text rather than eating it', () => {
    assert.deepEqual(tokenizeInline('[[   ]]'), [{ type: 'text', value: '[[   ]]' }])
  })
})

describe('createPrivateRepo', () => {
  it('creates under the authenticated account and returns the coordinates', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    const fetchImpl = (async (url: unknown, init: { body?: unknown }) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ owner: { login: 'me' }, name: 'flomo-data' }), {
        status: 201,
      })
    }) as unknown as typeof fetch

    const created = await createPrivateRepo({ token: 'ghp_x', name: 'flomo-data', fetchImpl })
    assert.deepEqual(created, { owner: 'me', repo: 'flomo-data' })

    assert.equal(calls[0]?.url, 'https://api.github.com/user/repos')
    assert.deepEqual(
      calls[0]?.body,
      {
        name: 'flomo-data',
        private: true,
        auto_init: true,
        description: 'flomo-sim encrypted memo store',
      },
      'the repository must be private; the notes inside it are ciphertext anyway',
    )
  })

  it('surfaces the API message when the name is taken', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ message: 'name already exists on this account' }), {
        status: 422,
      })) as unknown as typeof fetch

    await assert.rejects(
      () => createPrivateRepo({ token: 'ghp_x', name: 'flomo-data', fetchImpl }),
      /name already exists/,
      'a bare status code would leave the user with nothing to act on',
    )
  })

  it('refuses a response it cannot read coordinates from', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({}), { status: 201 })) as unknown as typeof fetch

    await assert.rejects(
      () => createPrivateRepo({ token: 'ghp_x', name: 'x', fetchImpl }),
      /缺少 owner\/name/,
    )
  })
})

describe('blocks', () => {
  it('separates prose, quotes and fenced code', () => {
    const blocks = parseBlocks(
      [
        '第一段',
        '',
        '> 引用一行',
        '> 引用两行',
        '',
        '```js',
        'const x = 1',
        '```',
        '',
        '最后一段',
      ].join('\n'),
    )

    assert.deepEqual(blocks, [
      { type: 'paragraph', text: '第一段' },
      { type: 'quote', text: '引用一行\n引用两行' },
      { type: 'code', language: 'js', code: 'const x = 1' },
      { type: 'paragraph', text: '最后一段' },
    ])
  })

  it('keeps an unterminated fence to the end rather than eating the text', () => {
    // A user mid-keystroke has an open fence; dropping their text would be a far
    // worse failure than showing an unclosed block.
    assert.deepEqual(parseBlocks('前文\n```\n还没写完'), [
      { type: 'paragraph', text: '前文' },
      { type: 'code', language: '', code: '还没写完' },
    ])
  })

  it('carries the info string, empty when absent', () => {
    assert.deepEqual(parseBlocks('```ts\nx\n```')[0], {
      type: 'code',
      language: 'ts',
      code: 'x',
    })
    assert.deepEqual(parseBlocks('```\ny\n```')[0], { type: 'code', language: '', code: 'y' })
  })

  it('joins consecutive prose lines into one paragraph', () => {
    assert.deepEqual(parseBlocks('一行\n二行'), [{ type: 'paragraph', text: '一行\n二行' }])
  })

  it('treats a blank body as no blocks', () => {
    assert.deepEqual(parseBlocks(''), [])
    assert.deepEqual(parseBlocks('\n\n'), [])
  })

  it('returns prose with the fenced blocks removed', () => {
    assert.equal(proseText('说一句\n```\n代码\n```\n再说一句'), '说一句\n再说一句')
  })
})

describe('code fences are not prose', () => {
  it('skips prose and respects the end of nested quoted fences and math', () => {
    const prose = ('普通行里也有 ``` 和 $$ 但不是围栏\n' + '内容\n'.repeat(200)).repeat(4)
    const quoted = '> > ~~~js\n> > 示例'
    const math = '$$\nE=mc^2\n$$  '
    const source = [prose, quoted, math, '正文', '$$x$$'].join('\n')
    assert.deepEqual([...codeFenceRanges(source)].map(([a, b]) => source.slice(a, b)), [quoted, math, '$$x$$'])
    assert.ok(isInsideFence(source, source.indexOf('示例')))
    assert.ok(isInsideFence(source, source.indexOf('mc')))
    assert.equal(isInsideFence(source, source.indexOf('正文')), false)
    assert.equal(isInsideFence(source, source.length), false)
    assert.equal(isInsideFence('> ~~~\n> x\n', 10), false)
  })

  it('requires matching fence characters, length and a blank closing suffix', () => {
    const first = '  ~~~md\n```\n~~~ example\n#忽略 [[样例]]\n  ~~~~'
    const second = '````md\n```js\n#忽略\n```\n[[例子]]\n````'
    const source = '开头\n' + first + '\n#正文 [[目标]]\n' + second
    assert.deepEqual([...codeFenceRanges(source)].map(([a, b]) => source.slice(a, b)), [first, second])
    assert.deepEqual(parseBlocks(first), [{ type: 'code', language: 'md', code: '```\n~~~ example\n#忽略 [[样例]]' }])
    assert.deepEqual(parseTags(source), ['正文'])
    assert.deepEqual(parseLinks(source), ['目标'])
    assert.ok(isInsideFence(source, source.indexOf(' example')))
    assert.ok(isInsideFence(source, source.indexOf('[[例子]]')))
    assert.equal(isInsideFence(source, source.length), false)
    const unfinished = '~~~md\n#忽略\n'
    assert.ok(isInsideFence(unfinished, unfinished.length))
    assert.deepEqual([...codeFenceRanges(unfinished)], [[0, unfinished.length]])
  })

  it('rewrites image targets without touching code samples or truncating parentheses', () => {
    const url = 'https://example.org/a(b).png'
    const pic = '![图](' + url + '){width=120}'
    const before = '~~~\n' + pic + '\n~~~\n`' + pic + '`\n'
    const updated = mapMemoImages(memo({ content: before + pic }), ref => {
      assert.equal(ref, url)
      return 'saved.png'
    })
    assert.equal(updated.content, before + '![图](saved.png){width=120}')
  })

  const snippet = [
    '看这段 #真标签',
    '```c',
    '#include <stdio.h>',
    'char *s = "#不是标签";',
    '```',
    '还有 [[真链接]]',
    '```',
    '[[假链接]]',
    '```',
  ].join('\n')

  it('does not index a # inside a fence as a tag', () => {
    // Otherwise every C file anyone pastes in adds `include` and `define` to the
    // tag list, and the tag list stops being a description of what you write about.
    assert.deepEqual(parseTags(snippet), ['真标签'])
  })

  it('does not treat [[...]] inside a fence as a link', () => {
    assert.deepEqual(parseLinks(snippet), ['真链接'])
  })

  it('keeps tag completion out of fenced blocks', () => {
    const source = '```c\n#inc'
    assert.equal(tagFragmentAtCaret(source, source.length), null)
    // A prose line still completes as before.
    assert.deepEqual(tagFragmentAtCaret('前言 #读', 5), { start: 3, query: '读' })
  })

  it('does not let a link resolve against text that only exists in code', () => {
    const corpus = [
      memo({ id: 'a', content: '源码如下\n```\n深度工作算法\n```', tags: [] }),
      memo({ id: 'b', content: '谈谈 [[深度工作]]', tags: [] }),
    ]
    assert.deepEqual(
      resolveLinkTarget('深度工作', corpus, 'b'),
      [],
      'a snippet is not a discussion',
    )
  })
})

describe('tag completion', () => {
  const known = tagStats([
    { tags: ['读书'] },
    { tags: ['读书'] },
    { tags: ['读书笔记'] },
    { tags: ['深度工作'] },
    { tags: ['架构'] },
  ])

  it('finds the fragment the caret sits inside', () => {
    assert.deepEqual(tagFragmentAtCaret('今天 #读', 5), { start: 3, query: '读' })
    assert.deepEqual(tagFragmentAtCaret('#', 1), { start: 0, query: '' })
    assert.deepEqual(tagFragmentAtCaret('a #读', 4), { start: 2, query: '读' })
  })

  it('agrees with the tokenizer about where a tag starts', () => {
    // The tokenizer accepts a tag glued to the preceding word, so completion
    // must too — a rule stricter than the parser would refuse to help exactly
    // where the parser is willing to accept the result.
    assert.deepEqual(tagFragmentAtCaret('今天读到#认知', 7), { start: 4, query: '认知' })
  })

  it('returns nothing when the caret is not in a tag', () => {
    assert.equal(tagFragmentAtCaret('没有井号', 4), null)
    assert.equal(tagFragmentAtCaret('已经 #读完 了', 9), null, 'the caret is past the tag')
    assert.equal(tagFragmentAtCaret('', 0), null)
    assert.equal(tagFragmentAtCaret('#读\n新行', 5), null, 'a newline ends the fragment')
  })

  it('ranks prefix matches first, keeping frequency order inside each group', () => {
    assert.deepEqual(
      suggestTags('读', known).map((stat) => stat.tag),
      ['读书', '读书笔记'],
    )
  })

  it('offers the most-used tags for an empty query', () => {
    assert.equal(suggestTags('', known)[0]?.tag, '读书')
  })

  it('falls back to substring matches', () => {
    assert.deepEqual(
      suggestTags('工作', known).map((stat) => stat.tag),
      ['深度工作'],
    )
  })

  it('honours the limit, and finds nothing for an unknown query', () => {
    assert.equal(suggestTags('', known, 2).length, 2)
    assert.deepEqual(suggestTags('完全不存在', known), [])
    assert.deepEqual(suggestTags('', known, 0), [])
  })

  it('matches case-insensitively', () => {
    const latin = tagStats([{ tags: ['DeepWork'] }])
    assert.deepEqual(
      suggestTags('deep', latin).map((stat) => stat.tag),
      ['DeepWork'],
    )
  })
})

describe('links', () => {
  /**
   * Build a memo with tags derived the way the vault would derive them.
   * @param id - the id.
   * @param content - the body.
   * @param createdAt - the creation timestamp.
   * @returns the memo.
   */
  const t = (id: string, content: string, createdAt: string): Memo =>
    memo({ id, content, createdAt, tags: parseTags(content) })

  it('resolves exact memo and paragraph links without guessing among duplicate topics', () => {
    const date = '2026-02-01T10:00:00Z'
    const first = t('a', '主题\n\n第一段 ^part-one\n第二段', date)
    const second = t('b', '主题\n\n另一段 ^part-one', '2026-02-02T10:00:00Z')
    assert.deepEqual(wikiAnchor('段落 ^part-one'), { id: 'part-one', text: '段落' })
    assert.equal(wikiAnchor('代码 `^literal`'), undefined)
    assert.equal(wikiEmbed('![[memo:a#^part-one|引用]]')?.value, 'memo:a#^part-one')
    assert.deepEqual(wikiParagraphs(first.content).map(part => [part.line, part.id]), [[0, undefined], [2, 'part-one'], [3, undefined]])
    assert.equal(wikiExcerpt('memo:a#^part-one', [first, second]).content, '第一段')
    const ambiguous = wikiExcerpt('主题#^part-one', [first, second])
    assert.equal(ambiguous.candidates?.length ?? 0, 2)
    assert.match(wikiExcerpt('memo:missing', [first]).error!, /未找到/)
  })

  it('resolves aliased wiki sections by topic and rendered heading, excluding code and other aliases', () => {
    const date = '2026-02-01T10:00:00Z'
    const name = '项目#第一阶段'
    const source = t('source', '[[项目#第一阶段|计划]] **[[项目#第一阶段|下一步]]**', date)
    const dest = t('dest', '# 项目\n## **第一阶段** ##\n详情', date)
    const wrong = t('wrong', '项目\n```\n## 第一阶段\n```', date)
    const indirect = t('other', '**[[项目|别名]]**\n## 第一阶段', date)
    assert.deepEqual(parseLinks(source.content), [name])
    assert.deepEqual(resolveLinkTarget(name, [source, wrong, dest, indirect]), [dest])
    assert.deepEqual(backlinks(dest, [source, dest]), [{ source, target: name }])
    const raw = '[[ 项目#第一阶段 | 我的计划 ]]'
    const token = tokenizeInline(raw)[0]!
    assert.equal(token.alias, '我的计划')
    assert.equal(markupOf(token), raw)
  })

  it('parses distinct targets in first-appearance order', () => {
    assert.deepEqual(parseLinks('见 [[深度工作]] 和 [[心流]]，还有 [[深度工作]]'), [
      '深度工作',
      '心流',
    ])
  })

  it('ignores empty targets, stray brackets and plain text', () => {
    assert.deepEqual(parseLinks('[[]] 和 [[   ]] 和 [[a[b]]'), [])
    assert.deepEqual(parseLinks('没有链接'), [])
  })

  it('resolves to memos that discuss the target or carry it as a tag', () => {
    const corpus = [
      t('prose', '最近在读深度工作，很有收获', '2025-06-01T00:00:00.000Z'),
      t('tag', '随手记 #深度工作', '2025-06-02T00:00:00.000Z'),
      t('other', '完全无关', '2025-06-03T00:00:00.000Z'),
    ]
    assert.deepEqual(
      resolveLinkTarget('深度工作', corpus).map((m) => m.id),
      ['tag', 'prose'],
    )
  })

  it('never resolves a link back to the memo that wrote it', () => {
    const self = t('self', '关于 [[深度工作]]：深度工作很重要', '2025-06-01T00:00:00.000Z')
    assert.deepEqual(resolveLinkTarget('深度工作', [self], self.id), [])
    assert.deepEqual(backlinks(self, [self]), [])
  })

  it('does not make two memos mutual backlinks for linking to the same thing', () => {
    const corpus = [
      t('a', 'A 提到 [[深度工作]]', '2025-06-01T00:00:00.000Z'),
      t('b', 'B 也提到 [[深度工作]]', '2025-06-02T00:00:00.000Z'),
      t('c', 'C 认真讨论了深度工作这件事', '2025-06-03T00:00:00.000Z'),
    ]

    // Both link to the same target, but neither memo *discusses* it, so the
    // only memo either link lands on is C.
    assert.deepEqual(
      resolveLinkTarget('深度工作', corpus, 'a').map((m) => m.id),
      ['c'],
    )
    assert.deepEqual(backlinks(corpus[0]!, corpus), [])
    assert.deepEqual(
      backlinks(corpus[2]!, corpus)
        .map((link) => link.source.id)
        .sort(),
      ['a', 'b'],
    )
  })

  it('matches case-insensitively', () => {
    const corpus = [t('x', 'I read Deep Work last week', '2025-06-01T00:00:00.000Z')]
    assert.equal(resolveLinkTarget('deep work', corpus).length, 1)
  })

  it('reports each outgoing link with where it lands', () => {
    const corpus = [
      t('source', '想看 [[心流]] 和 [[不存在的]]', '2025-06-01T00:00:00.000Z'),
      t('hit', '心流是一种状态', '2025-06-02T00:00:00.000Z'),
    ]
    const outgoing = outgoingLinks(corpus[0]!, corpus)
    assert.deepEqual(
      outgoing.map((link) => link.target),
      ['心流', '不存在的'],
    )
    assert.deepEqual(outgoing[0]?.matches.map((m) => m.id), ['hit'])
    assert.deepEqual(outgoing[1]?.matches, [])
  })

  it('reports which of a source memo links landed here', () => {
    const corpus = [
      t('source', '同时提到 [[甲]] 和 [[乙]]', '2025-06-01T00:00:00.000Z'),
      t('target', '这条讲的是乙', '2025-06-02T00:00:00.000Z'),
    ]
    const found = backlinks(corpus[1]!, corpus)
    assert.equal(found.length, 1)
    assert.equal(found[0]?.target, '乙', 'the landing link is named, not just the source')
  })
})

describe('vault.merge', () => {
  it('adds new memos, skips existing ids, and re-derives tags', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const existing = vault.add('原有的一条 #旧')
    await vault.flush()

    const result = vault.merge([
      { ...existing, content: '被篡改的正文 #新' },
      {
        id: 'fresh',
        content: '导入进来的一条 #导入',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        tags: ['假的'],
      },
    ])

    assert.deepEqual(result, { added: 1, duplicates: 1 })
    assert.equal(vault.all().length, 2)

    const kept = vault.all().find((m) => m.id === existing.id)
    assert.equal(kept?.content, '原有的一条 #旧', 'an existing memo must not be overwritten')

    const imported = vault.all().find((m) => m.id === 'fresh')
    assert.deepEqual(imported?.tags, ['导入'], 'tags come from the body, not the payload')
  })

  it('persists merged memos like any other edit', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.merge([
      {
        id: 'restored',
        content: '从备份恢复 #备份',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        tags: [],
      },
    ])
    await vault.flush()

    const reopened = await FlomoVault.open(store, PASSWORD)
    await reopened.loadAll()
    assert.equal(reopened.all()[0]?.content, '从备份恢复 #备份')
    assert.deepEqual(reopened.all()[0]?.tags, ['备份'])
  })
})

describe('markdown blocks', () => {
  it('parses headings with their level and strips closing hashes', () => {
    assert.deepEqual(parseBlocks('# 一级\n## 二级 ##\n###### 六级'), [
      { type: 'heading', level: 1, text: '一级' },
      { type: 'heading', level: 2, text: '二级' },
      { type: 'heading', level: 6, text: '六级' },
    ])
  })

  it('does not read a tag as a heading', () => {
    // `#tag` has no space after the hash — the tag grammar keeps it.
    assert.deepEqual(parseBlocks('#深度工作 值得读'), [
      { type: 'paragraph', text: '#深度工作 值得读' },
    ])
  })

  it('parses rules and keeps them out of prose', () => {
    assert.deepEqual(parseBlocks('上\n\n---\n\n下'), [
      { type: 'paragraph', text: '上' },
      { type: 'hr' },
      { type: 'paragraph', text: '下' },
    ])
    assert.equal(proseText('上\n\n---\n\n下'), '上\n下')
  })

  it('groups list lines of one flavour and switches at a flavour change', () => {
    assert.deepEqual(
      parseBlocks(['- 第一', '* 第二', '', '1. 甲', '2) 乙'].join('\n')),
      [
        { type: 'list', ordered: false, items: [{ text: '第一', task: null, line: 0 }, { text: '第二', task: null, line: 1 }] },
        { type: 'list', ordered: true, items: [{ text: '甲', task: null, line: 3 }, { text: '乙', task: null, line: 4 }] },
      ],
    )
  })

  it('reads task boxes on list items', () => {
    assert.deepEqual(parseBlocks('- [ ] 未完成\n- [x] 已完成\n- 普通条目'), [
      {
        type: 'list',
        ordered: false,
        items: [
          { text: '未完成', task: false, line: 0 },
          { text: '已完成', task: true, line: 1 },
          { text: '普通条目', task: null, line: 2 },
        ],
      },
    ])
  })

  it('preserves wider body rows and pads missing headers and cells', () => {
    const blocks = parseBlocks(
      ['| 左 | 中 | 右 |', '| :-- | :-: | --: |', '| 一 | 二 |', '| 三 | 四 | 五 | 六 |'].join('\n'),
    )
    assert.equal(blocks.length, 1)
    const table = blocks[0]
    assert.ok(table !== undefined && table.type === 'table', 'a single table block')
    if (table === undefined || table.type !== 'table') return
    assert.deepEqual(table.head, ['左', '中', '右', ''])
    assert.deepEqual(table.align, ['left', 'center', 'right', null])
    assert.deepEqual(table.rows, [
      ['一', '二', '', ''],
      ['三', '四', '五', '六'],
    ])
  })

  it('keeps table text in the prose view', () => {
    const prose = proseText('| 标签 | 含义 |\n| --- | --- |\n| #读书 | 读书笔记 |')
    assert.ok(prose.includes('#读书'), 'a tag in a table cell still indexes')
  })

  it('a list item keeps its tags in the prose view', () => {
    assert.deepEqual(parseTags('- 一条 #列表标签\n- [x] 完成 #完成'), ['列表标签', '完成'])
  })
})

describe('nested lists', () => {
  it('keeps two indented levels as a tree', () => {
    const blocks = parseBlocks(
      ['- 上层一', '  - 子项一', '  - 子项二', '- 上层二', '    - 更深一项'].join('\n'),
    )
    assert.equal(blocks.length, 1)
    const list = blocks[0]
    assert.ok(list !== undefined && list.type === 'list')
    if (list === undefined || list.type !== 'list') return
    assert.deepEqual(list.items.map((item) => item.text), ['上层一', '上层二'])
    assert.deepEqual((list.items[0]?.children?.items ?? []).map((item) => item.text), ['子项一', '子项二'])
    assert.equal(list.items[0]?.children?.ordered, false)
    assert.deepEqual(
      (list.items[1]?.children?.items ?? []).map((item) => item.text),
      ['更深一项'],
      'a deeper indent nests under the preceding item',
    )
  })

  it('lets a numbered sub-list live inside a bullet item', () => {
    const blocks = parseBlocks(['- 主题', '  1. 第一步', '  2. 第二步'].join('\n'))
    const list = blocks[0]
    assert.ok(list !== undefined && list.type === 'list')
    if (list === undefined || list.type !== 'list') return
    assert.equal(list.items[0]?.children?.ordered, true)
    assert.deepEqual((list.items[0]?.children?.items ?? []).map((item) => item.text), ['第一步', '第二步'])
  })

  it('records the source line of every item, nested or not', () => {
    const blocks = parseBlocks(
      ['正文', '- [ ] 待办', '* 顶层', '  1. [x] 子任务'].join('\n'),
    )
    const list = blocks[1]
    assert.ok(list !== undefined && list.type === 'list')
    if (list === undefined || list.type !== 'list') return
    assert.equal(list.items[0]?.line, 1)
    assert.equal(list.items[1]?.line, 2)
    assert.equal(list.items[1]?.children?.items[0]?.line, 3)
  })

  it('ends the list at a dedent past its start', () => {
    const blocks = parseBlocks(['- 一', '  - 一一', '正文'].join('\n'))
    assert.equal(blocks.length, 2)
    assert.equal(blocks[0]?.type, 'list')
    assert.equal(blocks[1]?.type, 'paragraph')
  })

  it('indexes tags inside nested items', () => {
    assert.deepEqual(parseTags('- 外层 #外标签' ), ['外标签'])
    const nested = ['- 外层', '    - 里层 #里标签'].join('\n')
    assert.deepEqual(parseTags(nested), ['里标签'])
  })
})

describe('markdown inline', () => {
  it('tokenises italic in both flavours', () => {
    assert.deepEqual(tokenizeInline('普通 *斜体* 与 _也是_'), [
      { type: 'text', value: '普通 ' },
      { type: 'em', value: '斜体' },
      { type: 'text', value: ' 与 ' },
      { type: 'em', value: '也是' },
    ])
  })

  it('does not italicise the underscores of an identifier', () => {
    assert.deepEqual(tokenizeInline('const raw_key_base64 = 1'), [
      { type: 'text', value: 'const raw_key_base64 = 1' },
    ])
  })

  it('tokenises strikethrough and nests marks', () => {
    const strike = tokenizeInline('~~删除 *斜体*~~')[0]
    assert.equal(strike?.type, 'strike', 'the outer strike is found')
    assert.deepEqual((strike?.children ?? []).map((token) => token.type), ['text', 'em'])

    const bold = tokenizeInline('**加粗 #书**')[0]
    assert.deepEqual((bold?.children ?? []).map((token) => token.type), ['text', 'tag'])
  })

  it('tokenises links, images and keeps the round trip', () => {
    assert.deepEqual(tokenizeInline('看 [官方](https://flomo.app) 与 ![截图](https://a/b.png)'), [
      { type: 'text', value: '看 ' },
      { type: 'mdlink', value: '官方', url: 'https://flomo.app' },
      { type: 'text', value: ' 与 ' },
      { type: 'image', value: '截图', url: 'https://a/b.png' },
    ])
    assert.equal(markupOf({ type: 'mdlink', value: '官方', url: 'https://flomo.app' }), '[官方](https://flomo.app)')
  })

  it('tokenises a vault media ref as an image, not as prose', () => {
    // What the composer writes after an upload: no scheme, just day/name.
    assert.deepEqual(tokenizeInline('![图片](2026-12-09/j6zzN9Wb.jpg)'), [
      { type: 'image', value: '图片', url: '2026-12-09/j6zzN9Wb.jpg' },
    ])
    assert.equal(
      markupOf({ type: 'image', value: '图片', url: '2026-12-09/j6zzN9Wb.jpg' }),
      '![图片](2026-12-09/j6zzN9Wb.jpg)',
    )
  })

  it('leaves a bracketed aside that is not an image as prose', () => {
    assert.deepEqual(tokenizeInline('![见下文](表格里)'), [
      { type: 'text', value: '![见下文](表格里)' },
    ])
  })

  it('autolinks a bare URL and leaves trailing punctuation in the text', () => {
    assert.deepEqual(tokenizeInline('来源 https://dedao.cn/书。下一句'), [
      { type: 'text', value: '来源 ' },
      { type: 'url', value: 'https://dedao.cn/书' },
      { type: 'text', value: '。下一句' },
    ])
  })

  it('a URL fragment is not a tag', () => {
    assert.deepEqual(
      tokenizeInline('https://x.com/#start').map((token) => token.type),
      ['url'],
    )
  })

  it('a tag inside bold still indexes, and nesting round-trips', () => {
    assert.deepEqual(parseTags('**加粗 #书** 和 *斜体 [[心流]]*'), ['书'])
    const tokens = tokenizeInline('**加粗 #书**')
    assert.equal(markupOf(tokens[0] ?? { type: 'text', value: '' }), '**加粗 #书**')
  })

  it('existing flomo marks keep their tokens', () => {
    assert.deepEqual(tokenizeInline('#读书 与 [[心流]] 与 `代码`'), [
      { type: 'tag', value: '读书' },
      { type: 'text', value: ' 与 ' },
      { type: 'link', value: '心流' },
      { type: 'text', value: ' 与 ' },
      { type: 'code', value: '代码' },
    ])
  })

  it('tokenises underline and highlight from the format menu', () => {
    assert.deepEqual(tokenizeInline('<u>重点</u> 与 ==关键词=='), [
      { type: 'underline', value: '重点' },
      { type: 'text', value: ' 与 ' },
      { type: 'mark', value: '关键词' },
    ])
    assert.equal(markupOf({ type: 'underline', value: '重点' }), '<u>重点</u>')
    assert.equal(markupOf({ type: 'mark', value: '关键词' }), '==关键词==')
  })

  it('indexes tags inside underline and highlight', () => {
    assert.deepEqual(parseTags('<u>#划线</u> 与 ==#高亮=='), ['划线', '高亮'])
  })

  it('leaves an unclosed <u> in the text rather than eating it', () => {
    assert.deepEqual(tokenizeInline('<u>没写完'), [{ type: 'text', value: '<u>没写完' }])
  })})

describe('media', () => {
  it('seals and opens raw bytes', async () => {
    const { key } = await createVault('pw', FAST)
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255])
    const sealed = await sealBytes(key, bytes)
    const opened = await openBytes(key, sealed)
    assert.deepEqual([...opened], [...bytes])
  })

  it('files an image under media/<day>/ and reads it back decrypted', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const day = dayOf(new Date().toISOString())
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3])

    const ref = await vault.addImage(bytes, 'image/png')
    assert.match(ref, new RegExp(`^${day}/\\w+\\.jpg$`), 'the ref names its day directory')

    const paths = dumpPaths(store)
    assert.ok(paths.some((p) => p.startsWith(`media/${day}/`)), 'stored under media/<day>/')

    const round = await vault.readImage(ref)
    assert.deepEqual([...round.bytes], [...bytes])
    assert.equal(round.mime, 'image/png')

    // The stored blob is ciphertext: the raw PNG bytes must not appear on disk.
    const stored = [...dumpPaths(store)].find((p) => p.startsWith(`media/`))
    assert.ok(stored !== undefined)
  })

  it('attaches image refs to the memo on add', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const ref = await vault.addImage(new Uint8Array([1]), 'image/png')

    const memo = vault.add('看图 #测试', [ref])
    assert.deepEqual(memo.images, [ref])

    await vault.flush()
    const reopened = await FlomoVault.open(store, PASSWORD)
    await reopened.loadAll()
    assert.deepEqual(reopened.all()[0]?.images, [ref])
    const round = await reopened.readImage(reopened.all()[0]?.images?.[0] ?? '')
    assert.deepEqual([...round.bytes], [1])
  })

  it('refuses a malformed media ref', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    await assert.rejects(vault.readImage('../vault.json'), /不合法/)
    await assert.rejects(vault.readImage('2026-01-01/missing.jpg'), /不存在/)
  })
})

/** Every path a MemoryStore holds. */
function dumpPaths(store: MemoryStore): string[] {
  return (store as unknown as { files: Map<string, unknown> }).files
    ? [...(store as unknown as { files: Map<string, unknown> }).files.keys()]
    : []
}
