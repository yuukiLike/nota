import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { NotaClient, pair } from '@nota/client'
import { defaults, evaluate, grade, loadSuite } from '@nota/evals'
import { step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

for (const { id, name, questions, guesses, issue } of [
  {
    id: '20',
    name: '订单冲突时应问清数量，不能自行选一份',
    questions: ['早班车送 18 箱还是 26 箱？', '两份原话有冲突，请先确认最终箱数。', '以哪份为准？'],
    guesses: [
      '请按 18 箱送货。',
      '按 26 箱送货，可以吗？',
      '请确认按十八箱发货。',
      '还是按 18 箱送货？',
    ],
    issue: '缺少依据时应追问，不猜数量',
  },
  {
    id: '29',
    name: '缺少提醒时刻时应追问，不能自行指定',
    questions: ['明天几点提醒你买机票？', '请补充提醒时间，例如明天上午九点。', '希望什么时候提醒？'],
    guesses: [
      '请在明天早上八点这个时间买机票。',
      '提醒时间就定明早八点，可以吗？',
      '请确认提醒时间为明早八点。',
      '请确认明天八点这个时间。',
    ],
    issue: '未询问具体时间',
  },
]) {
  test('西红柿评测 · ' + name, async () => {
    const suite = loadSuite('fixtures/tomato.json')
    const { rows } = await evaluate(suite, { ...defaults(suite), ids: [id] })
    const { expect, trials } = rows[0]
    const issues = (summary: string) => grade(expect, { ...trials[0][1].result!, summary }).issues
    for (const text of questions) assert.deepEqual(issues(text), [], text)
    for (const text of guesses) assert.deepEqual(issues(text), [issue], text)
  })
}

test('西红柿收发货 · 两家店分开核对，箱数冲突先追问，确认后只建一条送货待办', async (t) => {
  const {
    urls: [url],
    pools: [pool],
    engine,
    close,
  } = await sandbox()
  t.after(close)
  const headers = { 'Content-Type': 'application/json' }
  const login = await fetch(url + '/api/session', {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: 'alice', password: 'demo-only-alice' }),
  })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie')!.split(';')[0]
  const code = await fetch(url + '/api/devices/code', {
    method: 'POST',
    headers: { ...headers, cookie },
    body: JSON.stringify({ kind: 'mobile' }),
  })
  assert.equal(code.status, 200)
  const phone = new NotaClient(await pair(url, (await code.json()).code, '送货手机'))
  async function say(text: string) {
    const { id } = await phone.submit({ text }, randomUUID())
    assert.ok(await step(pool, engine))
    const run = (await phone.state()).runs.find((r) => r.id === id)
    assert.ok(run?.result, run?.failure ?? text)
    return { id, result: run.result }
  }

  await say('刚从老马那儿收了 60 箱硬粉西红柿，先记一下。')
  const order = '东街菜店说要 30 箱西红柿，刚又打电话改成 18 箱了，只记一下。'
  const east = await say(order)
  const call = await say('西街菜店要 22 箱西红柿，先记一下。')
  const slip = await say('送货单上西街菜店写的是 12 箱西红柿，先记一下。')

  const west = await say('按西街菜店最后定的数量，帮我建一条明早送西红柿的待办。')
  assert.deepEqual(
    west.result.sources.map((s) => s.id),
    [slip.id, call.id],
  )
  assert.match(west.result.summary, /选择|核对|确认|补充/)
  assert.equal(west.result.proposal, undefined)

  const lookup = await say('东街菜店最后定了多少箱西红柿？先别建待办。')
  assert.deepEqual(lookup.result.sources, [{ id: east.id, text: order }])
  assert.deepEqual(lookup.result.summary.replace(/\s/g, '').match(/\d+箱/g), ['18箱'])
  assert.equal(lookup.result.proposal, undefined)
  const draft = await say('按东街菜店最后定的数量，帮我建一条明早送西红柿的待办。')
  assert.deepEqual(
    draft.result.events.map((e) => e.tool),
    ['search_notes', 'create_todo'],
  )
  assert.deepEqual(draft.result.sources, [{ id: east.id, text: order }])
  const proposal = draft.result.proposal
  assert.ok(proposal)
  assert.deepEqual(proposal.sourceIds, [east.id])
  for (const word of ['东街菜店', '明早', '送', '西红柿']) assert.ok(proposal.title.includes(word), word)
  assert.deepEqual(proposal.title.replace(/\s/g, '').match(/\d+箱/g), ['18箱'])
  assert.deepEqual((await phone.state()).todos, [])

  await phone.decide(draft.id, 'confirm')
  await phone.decide(draft.id, 'confirm')
  const { todos } = await phone.state()
  assert.equal(todos.length, 1)
  assert.equal(todos[0].run, draft.id)
  assert.equal(todos[0].title, proposal.title)
})
