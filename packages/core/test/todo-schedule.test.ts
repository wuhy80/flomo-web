import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FlomoVault, dayOf, findTodo, nextTodoDate, occurrenceDate, todoLinks } from '../src/index.ts'
import { MemoryStore } from '@flomo/core/testing'

async function create() {
  const store = new MemoryStore()
  const { vault, recoveryCode } = await FlomoVault.create(store, 'test', 1000)
  const reload = async () => {
    await vault.flush()
    const reader = await FlomoVault.openWithRecovery(store, recoveryCode)
    await reader.loadAll()
    return reader
  }
  return { store, vault, reload }
}

describe('task history', () => {
  it('keeps independent completions, repairs ancestors and restores a subtree at its old position', async () => {
    const { vault, reload } = await create()
    const parent = vault.addTodo('项目')
    const a = vault.addTodo('独立完成', parent.id)
    const b = vault.addTodo('子任务', parent.id)
    const c = vault.addTodo('孙任务', b.id)
    const stamp = vault.toggleTodo(a.id).completedAt
    vault.toggleTodo(parent.id)
    vault.toggleTodo(parent.id)
    assert.equal(findTodo(vault.todos(), a.id)?.completedAt, stamp)
    assert.equal(findTodo(vault.todos(), b.id)?.completedAt, undefined)
    vault.toggleTodo(parent.id)
    vault.toggleTodo(c.id, false)
    assert.equal(findTodo(vault.todos(), parent.id)?.completedAt, undefined)
    assert.equal(findTodo(vault.todos(), b.id)?.completedAt, undefined)
    assert.equal(vault.clearCompletedTodos(), 1)
    assert.ok(findTodo(vault.todos(), c.id))
    const reader = await reload()
    assert.equal(reader.todoTrash()[0]?.id, a.id)
    reader.restoreTodo(a.id)
    assert.deepEqual(reader.todos()[0]?.children?.map(t => t.id), [b.id, a.id])
    reader.changeTodos(() => reader.removeTodo(b.id))
    assert.equal(reader.todoTrash()[0]?.children?.[0]?.id, c.id)
    reader.undoTodos()
    assert.equal(reader.todoTrash().length, 0)
    assert.ok(findTodo(reader.todos(), c.id))
  })

  it('undoes a whole batch and keeps the recycle bin separate from permanent deletion', async () => {
    const { vault, reload } = await create()
    vault.changeTodos(() => { vault.addTodo('one'); vault.addTodo('two') })
    vault.undoTodos()
    assert.equal(vault.todos().length, 0)
    const row = vault.addTodo('test')
    vault.changeTodos(() => vault.removeTodo(row.id))
    vault.purgeTodo(row.id)
    assert.equal(vault.canUndoTodos, false)
    assert.equal((await reload()).todoTrash().length, 0)
  })

  it('preserves all scheduling fields and produces only one successor across reopen, reload and undo', async () => {
    const { vault, reload, store } = await create()
    const row = vault.addTodo('例会')
    const fields = { plan: dayOf(new Date()), time: '09:10', remind: true, project: '发布',
      tags: ['重要', '公司'], repeat: { unit: 'week' as const, every: 2 } }
    vault.updateTodo(row.id, fields)
    vault.changeTodos(() => vault.toggleTodo(row.id))
    assert.equal(vault.todos().length, 2)
    vault.undoTodos()
    assert.deepEqual(vault.todos(), [{ ...row, ...fields }])
    vault.toggleTodo(row.id)
    const reader = await reload()
    assert.ok(!store.raw('todo.json')?.includes('例会'))
    const [next, history] = reader.todos()
    assert.equal(next?.plan, nextTodoDate(fields.plan, fields.repeat))
    assert.equal(next?.remind, true)
    assert.deepEqual(next?.tags, fields.tags)
    assert.equal(history?.nextId, next?.id)
    reader.toggleTodo(row.id, false)
    reader.toggleTodo(row.id, true)
    assert.equal(reader.todos().length, 2)
    assert.equal(reader.todos()[0]?.id, next?.id)
  })

  it('uses calendar dates across weekends, leap dates and missed periods', () => {
    assert.equal(nextTodoDate('2026-12-25', { unit: 'weekday', every: 1 }), '2026-12-28')
    assert.equal(nextTodoDate('2028-01-31', { unit: 'monthEnd', every: 1 }), '2028-02-29')
    assert.equal(nextTodoDate('2026-02-28', { unit: 'month', every: 1, anchor: 31 }), '2026-03-31')
    const row = { id: '1', content: 'test', createdAt: '', repeat: { unit: 'day' as const, every: 3 },
      plan: '2026-12-15', due: '2026-12-17' }
    const next = occurrenceDate(row, '2026-12-25')
    assert.equal(next.plan, '2026-12-27')
    assert.equal(next.due, '2026-12-29')
  })
})

describe('linked diary tasks', () => {
  it('writes and undoes each eligible diary once per batch, respecting editor drafts', async () => {
    const { vault, reload } = await create()
    const day = '2026-12-25'
    const text = '- [ ] 甲\n    * [ ] 乙\n- [ ] 丙\n\n~~~\n- [ ] 代码示例\n~~~\n#日记/2026/12/25'
    const memo = vault.add(text)
    const draft = vault.add('- [ ] 草稿\n- [ ] 还在写\n#日记/2026/12/25')
    for (const m of [memo, draft]) {
      const links = todoLinks(m.id, day, m.content)
      vault.linkTodos(m.id, day, links.map(row => row.source.at))
    }
    const revisions: string[] = []
    vault.canWriteTodoSource = (_day, source) => {
      revisions.push(source.id)
      return source.id !== draft.id
    }
    const tasks = vault.todos()
    assert.equal(tasks.length, 5)
    vault.changeTodos(() => {
      for (const task of tasks) vault.toggleTodo(task.id, true)
    })
    assert.deepEqual(revisions.sort(), [memo.id, draft.id].sort())
    assert.ok(vault.todos().every(task => task.completedAt))
    const expected = text.replaceAll('[ ]', '[x]').replace('[x] 代码示例', '[ ] 代码示例')
    const reader = await reload()
    assert.equal(reader.all().find(m => m.id === memo.id)?.content, expected)
    assert.equal(reader.all().find(m => m.id === draft.id)?.content, draft.content)
    revisions.length = 0
    vault.undoTodos()
    assert.deepEqual(revisions, [memo.id])
    assert.equal(vault.all().find(m => m.id === memo.id)?.content, text)
    assert.ok(vault.todos().every(task => !task.completedAt))
  })

  it('agrees with the outline about invalid, nested and unclosed fence markers', () => {
    const text = '```md`example\n- [ ] 正文\n````md\n```\n- [ ] 示例\n````\n- [ ] 发布\n~~~\n- [ ] 样本'
    const links = todoLinks('memo', '2026-12-25', text)
    assert.deepEqual(links.map(item => [item.line, item.source.text]), [[1, '正文'], [6, '发布']])
  })

  for (const mode of ['markdown', 'outline'] as const) {
    it(mode + ' links only explicit selections and round trips checks without rewriting surrounding text', async () => {
      const { vault, reload } = await create()
      const day = '2026-12-25'
      const text = '# 列表\n- 标题\n  * [ ] 写文档\n- [ ] 提交\n\n~~~\n- [ ] 示例\n~~~\n#日记/2026/12/25'
      const memo = vault.add(text, undefined, mode)
      const rows = todoLinks(memo.id, day, text)
      assert.equal(rows.length, 2)
      const selected = [rows[0]!.source.at]
      assert.equal(vault.linkTodos(memo.id, day, selected), 1)
      assert.equal(vault.linkTodos(memo.id, day, selected), 0)
      const task = vault.todos()[0]!
      vault.changeTodos(() => vault.toggleTodo(task.id))
      assert.equal(vault.all()[0]?.content, text.replace('* [ ]', '* [x]'))
      vault.undoTodos()
      assert.equal(vault.all()[0]?.content, text)
      vault.edit(memo.id, '前文\n' + text.replace('* [ ]', '* [x]'))
      assert.ok(vault.todos()[0]?.completedAt)
      const reader = await reload()
      reader.toggleTodo(task.id)
      assert.equal(reader.all()[0]?.content, '前文\n' + text)
      assert.equal(reader.all()[0]?.editorMode, mode)
      const changed = '- [ ] 写文档\n' + text
      reader.edit(memo.id, changed)
      reader.toggleTodo(task.id, true)
      assert.equal(reader.all()[0]?.content, changed, 'ambiguous source never overwritten')
    })
  }
})
