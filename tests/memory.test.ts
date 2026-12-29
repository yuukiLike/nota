import assert from 'node:assert/strict'
import test from 'node:test'
import { InvalidOutput, prompt, runAgent, type Model } from '@nota/agent'
import { searchBefore, searchSamples } from '@nota/memory'
import { sandbox } from './support.ts'

test('原话检索只返回提交前本人已核对的原始记录，按新到旧最多五条', async (t) => {
  const {
    pools: [db],
    close,
  } = await sandbox()
  t.after(close)
  await db.query("INSERT INTO nota_accounts(id) VALUES ('alice'), ('bob')")
  let day = 0
  async function insert(
    text: string,
    { owner = 'alice', verified = true, state = 'ready', derived = false, kind = '' } = {},
  ) {
    const result = { events: derived ? [{ tool: 'search_notes' }] : [], ...(kind && { kind }) }
    const { rows } = await db.query<{ id: string; serial: string }>(
      `INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,verified,state,result)
       VALUES($1,gen_random_uuid(),'test',CURRENT_DATE + $2::int,1,$3,$4,$5,$6)
       RETURNING id,serial`,
      [owner, day++, text, verified, state, result],
    )
    return rows[0]
  }

  const originals = []
  for (let i = 1; i <= 6; i++) {
    const text = `Nota_50% 第 ${i} 批`
    const { id } = await insert(text)
    originals.unshift({ id, text })
  }
  await insert('Nota_50% 其他账号', { owner: 'bob' })
  await insert('Nota_50% 未核对', { verified: false })
  await insert('Nota_50% 未完成', { state: 'running' })
  await insert('Nota_50% 工具结果', { derived: true })
  await insert('NotaX50%')
  await insert('Nota_500')
  await insert('Nota_50% 假如有 180 斤，应该怎么保存？', { kind: 'answer' })
  const current = await insert('Nota_50% 本次请求')
  await insert('Nota_50% 后续提交')

  const search = searchBefore(db, 'alice', current.serial)
  assert.deepEqual(await search('nota_50%'), originals.slice(0, 5))
  assert.deepEqual(await search('第 1 批'), [originals[5]])
  assert.deepEqual(
    (await search('')).map((row) => row.text),
    ['Nota_500', 'NotaX50%', ...originals.slice(0, 3).map((row) => row.text)],
  )
  assert.deepEqual(await searchSamples(originals)('NOTA_50%'), originals.slice(0, 5))
  assert.deepEqual(await searchSamples([])('Nota'), [])
})

test('直接回答与历史回顾分开，普通问题不允许空关键词读取所有主题', async () => {
  const system = prompt('candidate')
  const input = '假如一箱西红柿 12 斤，15 箱共几斤？'
  const answer = await runAgent(
    input,
    system,
    async () => ({ message: { content: '答：180 斤。' } }),
    async () => assert.fail('不应查历史'),
  )
  assert.equal(answer.kind, 'answer')
  assert.equal(answer.summary, '180 斤。')
  assert.equal(answer.proposal, undefined)
  const recap: Model = async (messages) => {
    if (messages.at(-1)?.role === 'tool') return { message: { content: '上次收了 60 斤西红柿。' } }
    return {
      message: {
        tool_calls: [
          { type: 'function', id: 'q', function: { name: 'search_notes', arguments: '{"query":""}' } },
        ],
      },
    }
  }
  for (const question of [input, '最近西红柿怎么保存？', '上次我收了多少斤西红柿？']) {
    await assert.rejects(
      runAgent(question, system, recap, async () => assert.fail('不应读取')),
      InvalidOutput,
    )
  }
  const saved = [{ id: 'original', text: '收了 60 斤西红柿。' }]
  const result = await runAgent('我之前存了什么记录？', system, recap, searchSamples(saved))
  assert.deepEqual(result.sources, saved)
  assert.deepEqual(result.events, [{ tool: 'search_notes', query: '', ids: ['original'] }])
  assert.equal(result.proposal, undefined)
})
