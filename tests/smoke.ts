import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ApiError, NotaClient, pair, pairBoard } from '../packages/client/index.ts'
import { pcmWav } from '../packages/agent/audio.ts'
import { step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

const {
  urls: [url],
  engine,
  pools: [pool],
  close,
} = await sandbox()
try {
  const response = await fetch(url + '/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'alice', password: 'demo-only-alice' }),
  })
  assert.equal(response.status, 200)
  const cookie = response.headers.get('set-cookie')!.split(';')[0]
  const code = async (kind: string) => {
    const request = await fetch(url + '/api/devices/code', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    })
    assert.equal(request.status, 200)
    return (await request.json()).code as string
  }
  const phone = new NotaClient(await pair(url, await code('mobile'), '测试手机'))
  const board = new NotaClient(
    await pairBoard(url, await code('atom'), { board: 'atoms3r', version: '1.0.0', id: 'a'.repeat(32) }),
  )
  assert.equal((await board.device()).kind, 'atom')
  console.log('✓ 一次性配对 · 虚拟 AtomS3R 和手机已连接')
  const example = await phone.example('direct')
  const wav = pcmWav(Buffer.from(example.wav, 'base64').subarray(44))
  assert.equal(wav.toString('base64'), example.wav)
  const key = randomUUID()
  const receipt = await board.submit(example, key)
  assert.equal((await board.submit(example, key)).replay, true)
  await step(pool, engine)
  const note = (await phone.state()).runs[0]
  assert.equal(note.id, receipt.id)
  assert.equal(note.verified, false)
  const source = phone.audio(note.id)
  const audio = await fetch(source.uri, { headers: { ...source.headers, Range: 'bytes=0-43' } })
  assert.equal(audio.status, 206)
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), wav.subarray(0, 44))
  await assert.rejects(phone.decide(note.id, 'confirm'), (e: ApiError) => e.status === 409)
  const removeAudio = (headers: Record<string, string>) =>
    fetch(source.uri, { method: 'DELETE', headers })
  assert.equal((await removeAudio({ cookie })).status, 409)
  await phone.decide(note.id, 'verify')
  await phone.decide(note.id, 'confirm')
  const { todos, used } = await phone.state()
  assert.equal(used, 1)
  assert.equal(todos.length, 1)
  await phone.toggle(todos[0].id, true)
  assert.equal((await phone.state()).todos[0].done, true)
  console.log('✓ 样本录音 → 重试不重复扣次 → 回听接口 → 原话核对 → 确认并完成待办')
  assert.equal((await removeAudio(source.headers)).status, 403)
  assert.equal((await removeAudio({ cookie })).status, 200)
  assert.equal((await fetch(source.uri, { headers: source.headers })).status, 404)
  assert.equal((await phone.state()).runs[0].input, note.input)
  console.log('✓ 电脑删除已核对的录音，保留文字和待办')
  await board.disconnect()
  await phone.disconnect()
  await assert.rejects(board.submit(example, key), (e: ApiError) => e.status === 401)
  await assert.rejects(phone.state(), (e: ApiError) => e.status === 401)
  console.log('✓ 已解绑，旧凭据失效。全程仅使用临时数据库和离线规则')
} finally {
  await close()
}
