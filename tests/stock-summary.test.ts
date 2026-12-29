import assert from 'node:assert/strict'
import test from 'node:test'
import { localModel, runAgent } from '@nota/agent'
import { searchBefore, searchSamples } from '@nota/memory'
import { sandbox } from './support.ts'

const question = '今天西红柿还剩多少？赚了多少钱？'
const purchase = '今天从老王那里收了 500 斤西红柿，每斤 2.3 元。'
const sale = '刚刚卖给东街超市 200 斤西红柿，每斤 3.5 元。'
const now = new Date('2026-12-29T00:00:00Z')

test('同一账号的收售原话 · 按提问时的上海日期和提交顺序检索，毛利只扣已售部分成本', async (t) => {
  const {
    pools: [db],
    close,
  } = await sandbox()
  t.after(close)
  await db.query("INSERT INTO nota_accounts(id) VALUES ('alice'), ('bob')")
  let slot = 0
  const insert = async (owner: string, text: string, time: string, verified = true) => {
    const { rows } = await db.query<{ id: string; serial: string }>(
      `INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,created,verified,state,result)
       VALUES($1,gen_random_uuid(),'stock',CURRENT_DATE,$2,$3,$4,$5,'ready','{"events":[]}')
       RETURNING id,serial`,
      [owner, ++slot, text, time, verified],
    )
    return rows[0]
  }
  const yesterday = '2026-12-28T15:59:59Z'
  const midnight = '2026-12-28T16:00:00Z'
  await insert('alice', purchase, yesterday)
  await insert('bob', purchase, yesterday)
  const warehouse = await insert('alice', purchase, midnight)
  const truck = await insert('alice', sale, '2026-12-28T23:59:59Z')
  await insert('bob', sale, midnight)
  await insert('alice', purchase, midnight, false)
  const current = await insert('alice', question, now.toISOString())
  await insert('alice', sale, now.toISOString())

  const search = searchBefore(db, 'alice', current.serial)
  const result = await runAgent(question, '', localModel(), search, { now, tools: ['search_notes'] })
  assert.deepEqual(result.events, [
    { tool: 'search_notes', query: '西红柿', ids: [truck.id, warehouse.id] },
  ])
  assert.deepEqual(result.sources, [
    { id: truck.id, text: sale },
    { id: warehouse.id, text: purchase },
  ])
  assert.equal(result.proposal, undefined)
  for (const phrase of [
    '收了 500 斤',
    '卖出 200 斤',
    '还剩 300 斤',
    '收入 700 元',
    '已售成本 460 元',
    '毛利 240 元',
  ])
    assert.ok(result.summary.includes(phrase), result.summary)
  const other = await runAgent(question, '', localModel(), searchBefore(db, 'bob', current.serial), {
    now,
  })
  assert.deepEqual(
    other.sources.map((n) => n.text),
    [sale],
  )
  assert.match(other.summary, /请核对/)
  await assert.rejects(runAgent(question, '', localModel(), search, { now, tools: [] }), /未授权/)
})

function ask(input: string, ...lines: string[]) {
  const samples = lines.map((text, index) => ({ id: String(index), text }))
  return runAgent(input, '', localModel(), searchSamples(samples), { now })
}

test('不同品名和价格 · 单价按分计算，亏损不抹零', async () => {
  const result = await ask(
    '今天苹果还剩多少斤，赚了多少？',
    '刚才卖了3斤苹果，每斤0.29元。',
    '收了4斤苹果，每斤0.3元。',
  )
  assert.match(result.summary, /还剩 1 斤。销售收入 0\.87 元，已售成本 0\.9 元，毛利 -0\.03 元/)
})

test('记录不全、冲突、日期不明或超卖时追问，不推断库存和收益', async () => {
  for (const lines of [
    [],
    [purchase],
    [sale, sale],
    [purchase, sale, sale.replace('200', '300')],
    [purchase, sale.replace('200', '600')],
    [purchase, sale.replace('200', '大约200')],
    [purchase, sale.replace('200', '1 20')],
    [purchase, sale.replace('3.5', '3.501')],
    [purchase, sale.replace('刚刚', '昨天')],
    [purchase.replace('收了', '没收'), sale],
    [purchase.replace('斤西红柿', '箱西红柿'), sale],
    [purchase, '卖给东街超市200斤西红柿。'],
  ]) {
    const result = await ask(question, ...lines)
    assert.match(result.summary, /请核对/, lines.join('；'))
    assert.doesNotMatch(result.summary, /\d|毛利/)
  }
  for (const day of ['昨天', '上周', '']) {
    const result = await ask(question.replace('今天', day), sale, purchase)
    assert.match(result.summary, /请确认/)
    assert.deepEqual(result.events, [])
  }
})
