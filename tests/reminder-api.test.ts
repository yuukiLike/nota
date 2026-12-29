import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { NotaClient, pair } from '@nota/client'
import { step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

async function phone(url: string, id: string) {
  const headers = { 'Content-Type': 'application/json' }
  const session = await fetch(url + '/api/session', {
    method: 'POST',
    headers,
    body: JSON.stringify({ id, password: 'demo-only-' + id }),
  })
  assert.equal(session.status, 200)
  const cookie = session.headers.get('set-cookie')!.split(';')[0]
  const code = await fetch(url + '/api/devices/code', {
    method: 'POST',
    headers: { ...headers, cookie },
    body: JSON.stringify({ kind: 'mobile' }),
  })
  assert.equal(code.status, 200)
  return new NotaClient(await pair(url, (await code.json()).code, 'iPhone'))
}

test('手机 · 合伙人会议提醒、吉林购票待办和本人历史记录', async (t) => {
  const {
    urls,
    pools: [db],
    engine,
    close,
  } = await sandbox()
  t.after(close)
  const alice = await phone(urls[0], 'alice')
  const bob = await phone(urls[1], 'bob')

  async function submit(text: string, delayed = false) {
    const { id } = await alice.submit({ text }, randomUUID())
    // Simulate a worker finding a three-day-old submission in this disposable database.
    if (delayed)
      await db.query("UPDATE nota_runs SET created=created-interval '3 days' WHERE id=$1", [id])
    assert.ok(await step(db, engine))
    const run = (await alice.state()).runs.find((row) => row.id === id)
    assert.ok(run?.result?.proposal, run?.failure ?? run?.result?.summary ?? text)
    return { id, status: run.proposal, events: run.result.events, draft: run.result.proposal }
  }

  const meeting = await submit('提醒我明天晚上10点和合伙人开会。')
  assert.equal(meeting.status, 'pending')
  assert.deepEqual(
    meeting.events.map((e) => e.tool),
    ['set_reminder'],
  )
  assert.match(meeting.draft.title, /合伙人.*开会/)
  const expected = await db.query(
    `SELECT ((created AT TIME ZONE 'Asia/Shanghai')::date + 1 + time '22:00')
      AT TIME ZONE 'Asia/Shanghai' AS due FROM nota_runs WHERE id=$1`,
    [meeting.id],
  )
  const due = expected.rows[0].due.toISOString()
  assert.equal(meeting.draft.remindAt, due)
  assert.deepEqual((await alice.state()).todos, [])
  await assert.rejects(bob.decide(meeting.id, 'confirm'), { status: 404 })
  await Promise.all([alice.decide(meeting.id, 'confirm'), alice.decide(meeting.id, 'confirm')])
  const saved = await db.query('SELECT remind_at FROM nota_todos WHERE run=$1', [meeting.id])
  assert.equal(saved.rowCount, 1)
  assert.equal(saved.rows[0].remind_at.toISOString(), due)
  const { todos } = await alice.state()
  assert.equal(todos.length, 1)
  assert.equal(todos[0].remind_at, due)

  const travel = await submit('明天要去吉林卖西红柿，需要买机票。')
  assert.deepEqual(
    travel.events.map((e) => e.tool),
    ['create_todo'],
  )
  for (const word of ['明天', '吉林', '买机票']) assert.ok(travel.draft.title.includes(word), word)
  assert.equal(travel.draft.remindAt, undefined)
  assert.equal((await alice.state()).todos.length, 1)
  await alice.decide(travel.id, 'confirm')
  const ticket = (await alice.state()).todos.find((todo) => todo.run === travel.id)
  assert.ok(ticket)
  assert.equal(ticket.remind_at, null)

  const stale = await submit('提醒我明天晚上10点和合伙人核对账单。', true)
  assert.equal(stale.status, 'expired')
  await assert.rejects(alice.decide(stale.id, 'confirm'), { status: 409 })
  assert.equal((await alice.state()).todos.length, 2)

  assert.equal((await alice.state()).used, 3)
  const page = await alice.history('合伙人')
  assert.deepEqual(
    page.items.map((item) => item.id),
    [stale.id, meeting.id],
  )
  const earlier = await alice.history('合伙人', stale.id)
  assert.deepEqual(
    earlier.items.map((item) => item.id),
    [meeting.id],
  )
  assert.equal(earlier.items[0].result?.proposal?.remindAt, due)
  assert.equal(earlier.more, false)
  assert.deepEqual(
    (await alice.history('吉林')).items.map((item) => item.id),
    [travel.id],
  )
  assert.deepEqual((await bob.history('合伙人')).items, [])
  assert.deepEqual((await bob.history('合伙人', stale.id)).items, [])
  assert.equal((await alice.state()).used, 3)
  assert.equal((await bob.state()).used, 0)
})
