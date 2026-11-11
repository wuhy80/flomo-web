/**
 * Unit tests for the AI task splitter's pure parts — prompt assembly and the
 * tolerant response parser that turns a model's reply into editable drafts.
 *
 * @module flomo-ui/test/ai-tasks
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildSplitMessages, parseSplitResponse } from '../src/ai-tasks.ts'

describe('buildSplitMessages', () => {
  it('pins today into the user message so relative dates resolve locally', () => {
    const messages = buildSplitMessages('会议纪要正文', '2026-11-11')
    assert.equal(messages.length, 2)
    assert.equal(messages[0]?.role, 'system')
    assert.match(messages[0]?.content ?? '', /只输出一个 JSON/)
    assert.equal(messages[1]?.role, 'user')
    assert.match(messages[1]?.content ?? '', /今天是 2026-11-11/)
    assert.match(messages[1]?.content ?? '', /会议纪要正文/)
  })
})

describe('parseSplitResponse', () => {
  it('parses a strict JSON object into sanitized drafts', () => {
    const reply = JSON.stringify({
      tasks: [
        {
          title: '  越秀开会后续处理  ',
          notes: '其他资料按表处理',
          priority: 'p2',
          due: '2026-11-13',
          subtasks: [{ title: '培训III 要简单、容易被TSE理解' }, { title: '   ' }, '跳过我没关系'],
        },
        { title: 'Ontology的三员管理' },
      ],
    })
    const drafts = parseSplitResponse(reply)
    assert.equal(drafts.length, 2)
    assert.equal(drafts[0]?.title, '越秀开会后续处理')
    assert.equal(drafts[0]?.priority, 'P2', 'lowercase p2 normalizes')
    assert.equal(drafts[0]?.due, '2026-11-13')
    assert.deepEqual(drafts[0]?.subtasks, [{ title: '培训III 要简单、容易被TSE理解' }], 'blank and non-object subtasks drop')
    assert.deepEqual(drafts[1]?.subtasks, [], 'no subtasks means an empty list')
    assert.equal(drafts[1]?.priority, undefined)
  })

  it('strips ```json fences and surrounding prose before parsing', () => {
    const reply =
      '好的，以下是拆分结果：\n```json\n{"tasks":[{"title":"检查采集失败计数"}]}\n```\n请确认。'
    const drafts = parseSplitResponse(reply)
    assert.deepEqual(drafts.map((draft) => draft.title), ['检查采集失败计数'])
  })

  it('accepts a bare tasks array without the wrapper object', () => {
    const drafts = parseSplitResponse('[{"title":"A"},{"title":"B"}]')
    assert.deepEqual(drafts.map((draft) => draft.title), ['A', 'B'])
  })

  it('drops tasks without a usable title and clamps overlong fields', () => {
    const reply = JSON.stringify({
      tasks: [
        { notes: '没有标题' },
        { title: 'x'.repeat(500), notes: 'n'.repeat(5000), priority: 'P9', due: '下周' },
      ],
    })
    const drafts = parseSplitResponse(reply)
    assert.equal(drafts.length, 1)
    assert.equal(drafts[0]?.title.length, 120)
    assert.equal(drafts[0]?.notes?.length, 2000)
    assert.equal(drafts[0]?.priority, undefined, 'unknown priorities drop')
    assert.equal(drafts[0]?.due, undefined, 'non-ISO dates drop')
  })

  it('throws a readable error on replies without JSON', () => {
    assert.throws(() => parseSplitResponse('这次会议没有行动项。'), /没有找到任务 JSON/)
    assert.throws(() => parseSplitResponse('{"tasks":'),
      /JSON 无法解析/)
  })
})
