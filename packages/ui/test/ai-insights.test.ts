/**
 * Unit tests for AI 洞察's pure parts: corpus assembly, config storage, and the
 * history list. The network call itself is exercised in the browser run.
 *
 * @module flomo-ui/test/ai-insights
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FlomoVault, MemoryCacheArea, type Memo } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { EditorDrafts } from '../src/editor-drafts.ts'

import {
  DEFAULT_AI_CONFIG,
  PERSPECTIVES,
  addHistory,
  buildCorpus,
  hasInsightConsent,
  loadAiConfig,
  loadHistory,
  markInsightSaved,
  migrateAiPreferences,
  prepareCorpus,
  rememberInsightConsent,
  removeHistory,
  saveAiConfig,
} from '../src/ai-insights.ts'

/** A memo with just the fields the corpus builder reads. */
function memo(content: string, tags: string[] = [], createdAt = '2026-10-07T10:00:00.000Z'): Memo {
  return { id: content, content, tags, createdAt, updatedAt: createdAt }
}

describe('buildCorpus', () => {
  const memos = [
    memo('最新一条 #工作', ['工作'], '2026-10-07T10:00:00.000Z'),
    memo('中间一条', [], '2026-10-06T10:00:00.000Z'),
    memo('最早一条 #读书', ['读书'], '2026-10-05T10:00:00.000Z'),
  ]

  it('formats each note with its day and tags, newest first', () => {
    const corpus = buildCorpus(memos, null)
    assert.ok(corpus.startsWith('以下是用户'))
    assert.ok(corpus.includes('#### 2026-10-07 #工作\n最新一条 #工作'))
    assert.ok(corpus.includes('#### 2026-10-05 #读书\n最早一条 #读书'))
  })

  it('applies the limit to the newest notes', () => {
    const corpus = buildCorpus(memos, 1)
    assert.ok(corpus.includes('最新一条'))
    assert.ok(!corpus.includes('最早一条'), 'older notes are cut by the limit')
  })

  it('filters by tag before the limit', () => {
    const corpus = buildCorpus(memos, 1, '读书')
    assert.deepEqual(prepareCorpus(memos, 1, '读书'), { count: 1, text: corpus })
    assert.ok(corpus.includes('最早一条'))
    assert.ok(!corpus.includes('最新一条'))
  })

  it('truncates an over-long note', () => {
    const long = memo('x'.repeat(3000))
    const corpus = buildCorpus([long], null)
    assert.ok(corpus.includes('（本条过长已截断）'))
    assert.ok(corpus.length < 3000)
  })

  it('returns empty for an empty pool', () => {
    assert.equal(buildCorpus([], null), '')
    assert.equal(buildCorpus(memos, 5, '不存在的标签'), '')
  })
})

describe('perspectives', () => {
  it('offers the six built-in perspectives with unique prompts', () => {
    assert.equal(PERSPECTIVES.length, 6)
    const ids = new Set(PERSPECTIVES.map((p) => p.id))
    const prompts = new Set(PERSPECTIVES.map((p) => p.prompt))
    assert.equal(ids.size, 6)
    assert.equal(prompts.size, 6)
    for (const perspective of PERSPECTIVES) {
      assert.ok(perspective.name.length > 0)
      assert.ok(perspective.prompt.length > 40, `${perspective.id} carries a real prompt`)
    }
  })
})


const config = { baseUrl: 'https://gw.example.com', apiKey: 'sk-test-ai-private', model: 'deepseek-reasoner' }
const run = (id: number) => ({
  id, perspectiveId: 'default', perspectiveName: '默认洞察', scopeLabel: '最近 50 条', content: '私密洞察 ' + id,
})
const legacyConfig = 'flomo-sim:ai:v1'
const legacyHistory = 'flomo-sim:insights:v1'

async function setup() {
  const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
  const area = new MemoryCacheArea()
  const drafts = new EditorDrafts(area, 'ai-test@main')
  await drafts.load(vault, [])
  return { area, vault, drafts }
}

describe('encrypted AI preferences', () => {
  it('stores only ciphertext, scoped to the current unlocked vault, including consent', async () => {
    const { area, vault, drafts } = await setup()
    assert.deepEqual(loadAiConfig(drafts), DEFAULT_AI_CONFIG)
    assert.equal(hasInsightConsent(config, drafts), false)
    assert.ok(await saveAiConfig({ ...config, baseUrl: config.baseUrl + '/' }, drafts))
    assert.ok(await addHistory(run(1), drafts))
    assert.ok(await rememberInsightConsent(config, drafts))
    for (const key of area.keys()) {
      assert.ok(!key.includes(config.apiKey))
      const data = area.getItem(key)!
      for (const text of [config.apiKey, config.baseUrl, config.model, run(1).content]) assert.ok(!data.includes(text))
    }
    assert.equal(vault.all().length, 0)
    drafts.close()
    assert.deepEqual(loadAiConfig(drafts), DEFAULT_AI_CONFIG)
    assert.deepEqual(loadHistory(drafts), [])
    assert.equal(hasInsightConsent(config, drafts), false)
    const other = new EditorDrafts(area, 'other@main')
    await other.load(vault, [])
    assert.deepEqual(loadAiConfig(other), DEFAULT_AI_CONFIG)
    assert.deepEqual(loadHistory(other), [])
    await drafts.load(vault, [])
    assert.deepEqual(loadAiConfig(drafts), config)
    assert.deepEqual(loadHistory(drafts), [run(1)])
    assert.equal(hasInsightConsent(config, drafts), true)
    assert.equal(hasInsightConsent({ ...config, baseUrl: config.baseUrl + '/other' }, drafts), false)
  })

  it('caps history at ten and persists a one-time save marker and deletion', async () => {
    const { drafts, vault } = await setup()
    for (let id = 1; id <= 12; id++) await addHistory(run(id), drafts)
    assert.equal(loadHistory(drafts).length, 10)
    assert.equal(loadHistory(drafts)[0]?.id, 12)
    assert.ok(await markInsightSaved(11, drafts))
    const first = loadHistory(drafts)[1]?.savedAt
    assert.ok(first)
    await markInsightSaved(11, drafts)
    await removeHistory(12, drafts)
    await drafts.load(vault, [])
    const history = loadHistory(drafts)
    assert.equal(history.length, 9)
    assert.equal(history[0]?.id, 11)
    assert.equal(history[0]?.savedAt, first)
    assert.equal(history[1]?.savedAt, undefined)
  })

  it('uses session-only preferences when the host has no encrypted store', async () => {
    const transient = new EditorDrafts(undefined, 'memory')
    assert.equal(await saveAiConfig(config, transient), false)
    assert.equal(await addHistory(run(4), transient), false)
    assert.deepEqual(loadAiConfig(transient), config)
    assert.deepEqual(loadHistory(transient), [run(4)])
    transient.close()
    assert.deepEqual(loadAiConfig(transient), DEFAULT_AI_CONFIG)
    assert.deepEqual(loadHistory(transient), [])
  })

  it('tolerates partial and malformed preferences', async () => {
    const { drafts } = await setup()
    await drafts.savePreference('ai-config', { apiKey: 'only-key' })
    assert.deepEqual(loadAiConfig(drafts), { ...DEFAULT_AI_CONFIG, apiKey: 'only-key' })
    await drafts.savePreference('ai-insights', [null, {}, run(2)])
    assert.deepEqual(loadHistory(drafts), [run(2)])
    assert.deepEqual(loadAiConfig(undefined), DEFAULT_AI_CONFIG)
    assert.deepEqual(loadHistory(undefined), [])
  })
})

describe('one-time legacy AI migration', () => {
  it('does not claim plaintext if the session has already locked', async () => {
    const { drafts, area } = await setup()
    area.setItem(legacyConfig, JSON.stringify(config))
    const controller = new AbortController()
    controller.abort()
    assert.equal(await migrateAiPreferences(drafts, area, controller.signal), false)
    assert.equal(area.getItem(legacyConfig), JSON.stringify(config))
    assert.deepEqual(loadAiConfig(drafts), DEFAULT_AI_CONFIG)
  })

  it('moves both values to encrypted storage and preserves the history save flag', async () => {
    const { drafts, vault, area } = await setup()
    const history = [{ ...run(2), savedAt: 53 }, run(1)]
    area.setItem(legacyConfig, JSON.stringify(config))
    area.setItem(legacyHistory, JSON.stringify(history))
    assert.ok(await migrateAiPreferences(drafts, area))
    assert.equal(area.getItem(legacyConfig), null)
    assert.equal(area.getItem(legacyHistory), null)
    assert.ok(area.keys().every(k => !area.getItem(k)!.includes('私密洞察') && !area.getItem(k)!.includes(config.apiKey)))
    await drafts.load(vault, [])
    assert.ok(await migrateAiPreferences(drafts, area))
    assert.deepEqual(loadAiConfig(drafts), config)
    assert.deepEqual(loadHistory(drafts), history)
    assert.equal(hasInsightConsent(config, drafts), false)
  })

  it('deletes only values whose encrypted write succeeded and can retry later', async () => {
    const { drafts, area, vault } = await setup()
    area.setItem(legacyConfig, JSON.stringify(config))
    area.setItem(legacyHistory, JSON.stringify([run(1)]))
    const set = area.setItem.bind(area)
    area.setItem = (k, v) => { if (!k.endsWith('pref:ai-config')) set(k, v) }
    assert.equal(await migrateAiPreferences(drafts, area), false)
    assert.equal(area.getItem(legacyConfig), JSON.stringify(config))
    assert.equal(area.getItem(legacyHistory), null)
    await drafts.load(vault, [])
    assert.deepEqual(loadAiConfig(drafts), DEFAULT_AI_CONFIG)
    assert.deepEqual(loadHistory(drafts), [run(1)])
    area.setItem = set
    assert.ok(await migrateAiPreferences(drafts, area))
    assert.equal(area.getItem(legacyConfig), null)
    assert.deepEqual(loadAiConfig(drafts), config)
  })

  it('does not clobber an existing setting, malformed legacy data or concurrent changes', async () => {
    const { area, drafts } = await setup()
    await saveAiConfig(config, drafts)
    const other = JSON.stringify({ apiKey: 'old' })
    area.setItem(legacyConfig, other)
    area.setItem(legacyHistory, '{invalid')
    assert.equal(await migrateAiPreferences(drafts, area), false)
    assert.equal(area.getItem(legacyConfig), other)
    assert.equal(area.getItem(legacyHistory), '{invalid')
    assert.deepEqual(loadAiConfig(drafts), config)
    area.setItem(legacyHistory, JSON.stringify([run(1)]))
    const writing = migrateAiPreferences(drafts, area)
    area.setItem(legacyHistory, JSON.stringify([run(2)]))
    assert.equal(await writing, false)
    assert.equal(area.getItem(legacyHistory), JSON.stringify([run(2)]))
    assert.equal(await migrateAiPreferences(drafts, { getItem: () => { throw Error('Unavailable') }, removeItem() {} }), false)
  })
})
