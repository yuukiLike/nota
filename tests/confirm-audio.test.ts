import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { State } from '@nota/client'
import { step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

test('录音提议 · 仅显式确认时同时核对原话，跨实例重试只创建一次', async (t) => {
  const { urls, pools, engine, close } = await sandbox()
  t.after(close)
  const db = pools[0]
  const wav = readFileSync('fixtures/audio/direct.wav', 'base64')
  const calendar = '创建日程，明天下午三点和合伙人开会，提前一小时提醒我。'
  const post = (path: string, body: object, cookie = '', instance = 0) =>
    fetch(urls[instance] + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie, 'Idempotency-Key': randomUUID() },
      body: JSON.stringify(body),
    })
  async function login(id: string) {
    const res = await post('session', { id, password: 'demo-only-' + id })
    assert.equal(res.status, 200)
    return res.headers.get('set-cookie')!.split(';')[0]
  }
  const alice = await login('alice')
  const bob = await login('bob')
  const state = async (): Promise<State> =>
    (await fetch(urls[0] + '/api/state', { headers: { cookie: alice } })).json()
  async function submit(text: string) {
    const res = await post('nota/runs', { text, wav, recordingId: randomUUID() }, alice)
    assert.equal(res.status, 202)
    assert.ok(await step(db, engine))
    const { id } = await res.json()
    return 'nota/runs/' + id
  }
  const run = await submit(calendar)
  const confirm = run + '/confirm'
  const review = { verify: true }
  assert.equal((await post(confirm, {}, alice)).status, 409)
  assert.equal((await post(confirm, review, bob)).status, 404)
  assert.equal((await post(confirm, { verify: 'true' }, alice)).status, 400)
  const before = await state()
  assert.equal(before.runs[0].verified, false)
  assert.equal(before.runs[0].proposal, 'pending')
  assert.equal(before.todos.length, 0)

  const replies = await Promise.all(
    Array.from({ length: 8 }, (_, i) => post(confirm, review, alice, i % 2)),
  )
  const saved = await state()
  assert.equal(saved.used, 1)
  assert.equal(saved.runs[0].verified, true)
  assert.equal(saved.runs[0].proposal, 'confirmed')
  assert.equal(saved.todos.length, 1)
  assert.equal(saved.todos[0].calendar?.alarmMinutesBefore, 60)
  for (const reply of replies) {
    assert.equal(reply.status, 200)
    assert.equal((await reply.json()).id, saved.todos[0].id)
  }

  const note = await submit('西红柿收了 63 斤，只记一下。')
  const cancelled = await submit(calendar)
  assert.equal((await post(cancelled + '/cancel', {}, alice)).status, 200)
  const expired = await submit(calendar)
  await db.query("UPDATE nota_runs SET expires=now() WHERE proposal='pending'")
  for (const path of [note, cancelled, expired])
    assert.equal((await post(path + '/confirm', review, alice)).status, 409)
  const after = await state()
  assert.deepEqual(
    after.runs.map((r) => r.proposal),
    ['expired', 'cancelled', null, 'confirmed'],
  )
  assert.deepEqual(
    after.runs.map((r) => r.verified),
    [false, false, false, true],
  )
  assert.deepEqual(after.todos, saved.todos)
})
