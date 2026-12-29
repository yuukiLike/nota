import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { ApiError, type Connection, type NotaClient } from '@nota/client'
import { Outbox } from '../apps/bridge/outbox.ts'

const connection = { url: 'http://127.0.0.1:3000', owner: 'alice', token: 'a'.repeat(64) }
const board = 'b'.repeat(32)
const mode = 'local-only'
const input = { text: '明天去东街送西红柿', wav: 'c2FtcGxlLWF1ZGlv', recordingId: randomUUID() }
const saved = { id: randomUUID(), state: 'queued' as const, replay: false }

function storage(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'nota-outbox-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  const root = pathToFileURL(path + '/')
  const directory = new URL('outbox/', root)
  const files = () => readdirSync(directory).map((name) => new URL(name, directory))
  const open = (
    submit: NotaClient['submit'],
    account: Connection = connection,
    id = board,
    processing = mode,
  ) => new Outbox(root, account, id, processing, { submit })
  return { root, directory, files, open }
}

const offline = async () => {
  throw new ApiError('断网')
}

test('桥接补传 · 仅原身份能恢复密文，回执丢失和并发重试都沿用原编号', async (t) => {
  const { directory, files, open } = storage(t)
  const key = randomUUID()
  assert.equal(await open(offline).submit(input, key), null)
  assert.equal(files().length, 1)
  const [file] = files()
  assert.equal(statSync(directory).mode & 0o777, 0o700)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  for (const value of [...Object.values(connection), board, mode, key, input.text, input.wav]) {
    assert.equal(file.pathname.includes(value), false)
    assert.equal(readFileSync(file).includes(value), false)
  }

  const submit = async () => assert.fail('身份不同不得补传')
  for (const foreign of [
    open(submit, { ...connection, owner: 'bob' }),
    open(submit, { ...connection, url: 'http://127.0.0.1:3001' }),
    open(submit, { ...connection, token: 'c'.repeat(64) }),
    open(submit, connection, 'd'.repeat(32)),
    open(submit, connection, board, 'external'),
  ]) {
    assert.deepEqual(await foreign.flush(), { sent: 0, pending: 0, expired: 0 })
  }
  let calls = 0
  const resend: NotaClient['submit'] = async (payload, original) => {
    calls++
    assert.deepEqual(payload, input)
    assert.equal(original, key)
    await setImmediate()
    return { ...saved, replay: true }
  }
  await Promise.all([open(resend).flush(), open(resend).flush()])
  assert.equal(calls, 1)
  assert.deepEqual(files(), [])
})

test('桥接补传 · 进程发出请求后中断，重启仍能拿原编号查回执', async (t) => {
  const { root, open } = storage(t)
  const key = randomUUID()
  const module = new URL('../apps/bridge/outbox.ts', import.meta.url)
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
    import { Outbox } from '${module.href}'
    const [root, connection, board, mode, input, key] = JSON.parse(process.argv[1])
    const box = new Outbox(new URL(root), connection, board, mode, { submit() { process.exit(0) } })
    await box.submit(input, key)
    process.exit(1)
  `,
      JSON.stringify([root, connection, board, mode, input, key]),
    ],
    { encoding: 'utf8' },
  )
  assert.equal(child.status, 0, child.stderr)
  const box = open(async (payload, original) => {
    assert.equal(original, key)
    assert.deepEqual(payload, input)
    return saved
  })
  assert.deepEqual(await box.flush(), { sent: 1, pending: 0, expired: 0 })
})

test('桥接补传 · 只重试网络错误和 5xx，业务拒绝与其他异常均停止重放', async (t) => {
  const { open, files } = storage(t)
  let failure: Error = new ApiError('服务不可用', 503)
  const box = open(async () => {
    throw failure
  })
  assert.equal(await box.submit(input, randomUUID()), null)
  assert.deepEqual(await box.flush(), { sent: 0, pending: 1, expired: 0 })
  failure = new ApiError('凭据失效', 401)
  await assert.rejects(box.flush(), failure)
  for (failure of [new ApiError('模式已切换', 409), new ApiError('额度不足', 429), Error('本地异常')])
    await assert.rejects(box.submit(input, randomUUID()), failure)
  assert.deepEqual(files(), [])
  assert.deepEqual(await open(async () => saved).submit(input, randomUUID()), saved)
  assert.deepEqual(files(), [])
})

test('桥接补传 · 最多十条，补传期间上海跨日后余下内容全部过期', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T23:59:59+08:00') })
  const { open, files } = storage(t)
  const box = open(offline)
  for (let i = 0; i < 10; i++) await box.submit(input, randomUUID())
  await assert.rejects(box.submit(input, randomUUID()), /已满/)
  assert.equal(files().length, 10)
  const online = open(async () => {
    t.mock.timers.tick(1000)
    return saved
  })
  assert.deepEqual(await online.flush(), { sent: 1, pending: 0, expired: 9 })
  assert.deepEqual(files(), [])
})

test('桥接补传 · 本机密文损坏时明确报错，拒绝发送', async (t) => {
  const { open, files } = storage(t)
  await open(offline).submit(input, randomUUID())
  const [file] = files()
  const bytes = readFileSync(file)
  bytes[bytes.length - 1] ^= 1
  writeFileSync(file, bytes)
  await assert.rejects(open(async () => assert.fail('不得发送')).flush(), /校验失败/)
})
