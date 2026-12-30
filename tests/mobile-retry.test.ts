import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { ApiError, type NotaClient, type Run } from '@nota/client'
import { RecordingRetry, type Recording, type RecordingStorage } from '../apps/mobile/retry.ts'

const account = { url: 'https://nota.example.com', owner: 'alice', token: 'a'.repeat(64) }
const mode = 'offline/local'
const accepted = { id: randomUUID(), state: 'ready' as const, replay: true }

function recording(): Recording {
  return {
    key: randomUUID(),
    created: Date.now(),
    processing: mode,
    input: { text: '明天见合伙人', wav: 'c2FtcGxlLWF1ZGlv', recordingId: randomUUID() },
  }
}

// Node stand-in for the native AES-GCM implementation and app-local storage, shared by
// successive instances as if the process had been killed and started again.
function phone() {
  let bytes: Buffer | undefined
  const key = randomBytes(32)
  const storage: RecordingStorage = {
    async write(plain, scope) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(scope)
      const data = Buffer.concat([cipher.update(plain), cipher.final()])
      bytes = Buffer.concat([iv, cipher.getAuthTag(), data])
    },
    async read(scope) {
      if (!bytes) return null
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
      decipher.setAAD(scope)
      decipher.setAuthTag(bytes.subarray(12, 28))
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()])
    },
    async clear() {
      bytes = undefined
    },
  }
  return { storage, open: () => new RecordingRetry(storage) }
}

test('手机录音 · 杀进程后只恢复副本，手动重试复用录音编号、请求编号和原内容', async () => {
  const { open } = phone()
  const original = recording()
  const first = open()
  const calls: Parameters<NotaClient['submit']>[] = []
  const client = {
    async submit(...args: Parameters<NotaClient['submit']>) {
      calls.push(args)
      if (calls.length === 1) throw new ApiError('回执丢失')
      return accepted
    },
  }
  await first.save(account, original)
  assert.equal((await first.send(client, original, mode, [])).pending, true)
  const restarted = open()
  const restored = await restarted.restore(account, mode)
  assert.deepEqual(restored, original)
  assert.equal(calls.length, 1)
  assert.equal((await restarted.send(client, restored, mode, [])).pending, false)
  assert.deepEqual(calls, [
    [original.input, original.key],
    [original.input, original.key],
  ])
  assert.equal(await open().restore(account, mode), null)
})

test('手机录音 · 已写入但还未收到回执时中断，地址、账号、凭据或处理模式变化均无法恢复', async () => {
  const { open } = phone()
  const original = recording()
  await open().save(account, original)
  for (const identity of [
    { ...account, url: 'https://other.example.com' },
    { ...account, owner: 'bob' },
    { ...account, token: 'b'.repeat(64) },
  ])
    await assert.rejects(open().restore(identity, mode))
  await assert.rejects(open().restore(account, 'live/service'))
  assert.deepEqual(await open().restore(account, mode), original)
})

test('手机录音 · 已同步的任务、模式变化或上海跨日均不会再发送', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T23:59:59+08:00') })
  const { open } = phone()
  const original = recording()
  const run: Run = {
    ...accepted,
    recordingId: original.input.recordingId,
    input: original.input.text,
    created: new Date().toISOString(),
    audio: true,
    verified: false,
  }
  const client = {
    async submit() {
      return assert.fail('不应重新上传')
    },
  }
  const first = open()
  await first.save(account, original)
  assert.match((await first.send(client, original, mode, [run])).notice!, /已在对话/)
  assert.equal(await open().restore(account, mode), null)
  await first.save(account, original)
  assert.match((await first.send(client, original, 'live/service', [])).notice!, /处理模式/)
  await first.save(account, original)
  t.mock.timers.tick(1000)
  assert.match((await first.send(client, original, mode, [])).notice!, /跨日/)
  assert.equal(await open().restore(account, mode), null)
})

test('手机录音 · 5xx 保留重试机会，明确拒绝后清除副本', async () => {
  const { open } = phone()
  const first = open()
  const original = recording()
  await first.save(account, original)
  const failed = (status: number) => ({
    async submit() {
      throw new ApiError('失败', status)
    },
  })
  assert.equal((await first.send(failed(503), original, mode, [])).pending, true)
  assert.deepEqual(await open().restore(account, mode), original)
  const result = await first.send(failed(409), original, mode, [])
  assert.equal(result.pending, false)
  assert.deepEqual(result.error, new ApiError('失败', 409))
  assert.equal(await open().restore(account, mode), null)
})

test('手机录音 · 退出等待正在写入的副本清除，迟到的回执不能误删新账号录音', async () => {
  const { open, storage } = phone()
  const write = storage.write
  storage.write = async (...args) => {
    await setImmediate()
    await write(...args)
  }
  const app = open()
  const original = recording()
  await Promise.all([app.save(account, original), app.clear()])
  assert.equal(await open().restore(account, mode), null)

  const next = recording()
  const other = { ...account, owner: 'bob', token: 'c'.repeat(64) }
  await app.save(account, original)
  let finish!: () => void
  const delayed = new Promise<void>((resolve) => {
    finish = resolve
  })
  const request = app.send(
    {
      async submit() {
        await delayed
        return accepted
      },
    },
    original,
    mode,
    [],
  )
  await app.clear()
  await app.save(other, next)
  finish()
  await request
  assert.deepEqual(await open().restore(other, mode), next)
})
