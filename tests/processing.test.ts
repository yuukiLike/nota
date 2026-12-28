import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createAPI } from '../apps/api/http.ts'
import { step } from '../apps/api/worker.ts'
import { serverUrl } from '../packages/client/index.ts'
import { sandbox } from './support.ts'

test('手机只向本机或指定 HTTPS 源发送凭据', () => {
  assert.equal(serverUrl(' http://127.0.0.1:3000/ '), 'http://127.0.0.1:3000')
  assert.equal(serverUrl('https://example.org/'), 'https://example.org')
  for (const input of [
    'http://192.168.1.9',
    'http://localhost.example.org',
    'https://a@b.com',
    'https://example.org/sub',
    'https://example.org?token=1',
    'http://127.0.0.1\\@a',
  ])
    assert.throws(() => serverUrl(input))
})

test('录音转写遵循提交时的模式，切换到云端不会重新发送本机任务', async (t) => {
  const {
    pools: [pool],
    engine,
    close,
  } = await sandbox()
  let calls = 0
  const local = {
    ...engine,
    localAsr: true,
    asr: async () => {
      calls++
      return '帮我建一条买电池的待办'
    },
  }
  const api = createAPI(pool, local, { alice: 'test-only-alice' }, false)
  t.after(async () => {
    await api.close()
    await close()
  })
  const login = await api.inject({
    method: 'POST',
    url: '/api/session',
    payload: { id: 'alice', password: 'test-only-alice' },
  })
  const cookie = String(login.headers['set-cookie']).split(';')[0]
  const wav = readFileSync('fixtures/audio/direct.wav').toString('base64')
  const submit = (mode = 'offline/local', text = '') =>
    api.inject({
      method: 'POST',
      url: '/api/nota/runs',
      headers: { cookie, 'x-nota-mode': mode, 'idempotency-key': randomUUID() },
      payload: { wav, text },
    })
  const state = async () => (await api.inject({ url: '/api/state', headers: { cookie } })).json()
  const preview = await api.inject({
    method: 'POST',
    url: '/api/nota/preview',
    headers: { cookie },
    payload: { wav },
  })
  assert.match(preview.json().text, /电池/)
  assert.equal((await state()).used, 0)
  assert.equal(calls, 1)
  calls = 0
  assert.equal((await submit('live/service')).statusCode, 409)
  assert.equal((await submit()).statusCode, 202)
  await step(pool, local)
  const run = (await state()).runs[0]
  assert.match(run.input, /电池/)
  assert.equal(run.verified, false)
  assert.equal(run.proposal, 'pending')
  await submit('offline/local', '这句是手填的')
  await step(pool, local)
  assert.equal(calls, 1)
  await submit()
  await step(pool, { ...local, live: true, localAsr: false })
  const final = await state()
  assert.equal(calls, 1)
  assert.equal(final.used, 2)
  assert.equal(final.runs[0].state, 'failed')
  assert.match(final.runs[0].failure, /处理模式/)
})
