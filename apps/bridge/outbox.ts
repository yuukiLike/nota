import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ApiError, type Connection, type NotaClient } from '@nota/client'

type Input = { text: string; wav: string }
type Entry = { input: Input; key: string }

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })
const limit = 10
const active = new Map<string, Promise<unknown>>()

function expired(created: number) {
  const now = Date.now()
  return created > now || now - created >= 86_400_000 || day.format(created) !== day.format(now)
}

// Only a process that still owns an in-flight request may finish it. After a
// crash, a new bridge can recover the file using the original request key.
function running(pid: number) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

export class Outbox {
  private readonly directory: string
  private readonly secret: Buffer
  private readonly scope: string

  constructor(
    root: URL,
    connection: Connection,
    board: string,
    processing: string,
    private client: Pick<NotaClient, 'submit'>,
  ) {
    if (!/^[0-9a-f]{64}$/.test(connection.token)) throw Error('设备凭据无效')
    this.directory = join(fileURLToPath(root), 'outbox')
    mkdirSync(this.directory, { mode: 0o700, recursive: true })
    const info = lstatSync(this.directory)
    if (!info.isDirectory() || info.mode & 0o077) throw Error('补传目录必须仅当前用户可读写')
    const identity = JSON.stringify([connection.url, connection.owner, board, processing])
    this.secret = Buffer.from(
      hkdfSync('sha256', Buffer.from(connection.token, 'hex'), 'nota-outbox-v1', identity, 32),
    )
    this.scope = createHash('sha256').update(this.secret).digest('hex')
  }

  private seal(name: string, entry: Entry) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.secret, iv)
    cipher.setAAD(Buffer.from(name))
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(entry)), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
  }

  private read(name: string, path: string): Entry {
    const info = lstatSync(path)
    if (!info.isFile() || info.mode & 0o077) throw Error('补传文件权限无效')
    const data = readFileSync(path)
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.secret, data.subarray(0, 12))
      decipher.setAAD(Buffer.from(name))
      decipher.setAuthTag(data.subarray(12, 28))
      return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString())
    } catch {
      throw Error('补传文件校验失败，未上传')
    }
  }

  private scan() {
    const files = []
    let removed = 0
    let sending = 0
    for (const file of readdirSync(this.directory).sort()) {
      const match = /^(([0-9a-f]{64})\.(\d{1,13})\.[0-9a-f]{24})\.(\d+)$/.exec(file)
      if (!match) continue
      const [, name, scope, stamp, pid] = match
      const path = join(this.directory, file)
      const created = Number(stamp)
      if (running(Number(pid))) {
        if (scope === this.scope) sending++
        continue
      }
      if (expired(created)) {
        unlinkSync(path)
        if (scope === this.scope) removed++
      } else if (scope === this.scope) files.push({ name, path, created })
    }
    return { files, removed, sending }
  }

  private async deliver(name: string, path: string, entry: Entry) {
    let result
    try {
      result = await this.client.submit(entry.input, entry.key)
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 0 || (error.status >= 500 && error.status < 600))
      ) {
        renameSync(path, join(this.directory, name + '.0'))
        return null
      }
      unlinkSync(path)
      throw error
    }
    unlinkSync(path)
    return result
  }

  private async serialize<T>(work: () => Promise<T>) {
    const previous = active.get(this.scope) ?? Promise.resolve()
    const task = previous.then(work, work)
    active.set(this.scope, task)
    try {
      return await task
    } finally {
      if (active.get(this.scope) === task) active.delete(this.scope)
    }
  }

  submit(input: Input, key: string) {
    const created = Date.now()
    return this.serialize(async () => {
      if (expired(created)) throw Error('录音已跨日，未提交，请重新确认时间')
      const { files, sending } = this.scan()
      if (files.length + sending >= limit) throw Error('补传队列已满（10 条），请联网补传后重试')
      const name = [this.scope, created, randomBytes(12).toString('hex')].join('.')
      const path = join(this.directory, name + '.' + process.pid)
      const entry = { input, key }
      // Persist before sending: the server may commit even if the response is lost.
      writeFileSync(path, this.seal(name, entry), { flag: 'wx', mode: 0o600, flush: true })
      return this.deliver(name, path, entry)
    })
  }

  flush() {
    return this.serialize(async () => {
      const { files, removed, sending } = this.scan()
      const result = { sent: 0, pending: files.length + sending, expired: removed }
      for (const file of files) {
        if (expired(file.created)) {
          unlinkSync(file.path)
          result.expired++
        } else {
          const entry = this.read(file.name, file.path)
          const path = join(this.directory, file.name + '.' + process.pid)
          renameSync(file.path, path)
          if (!(await this.deliver(file.name, path, entry))) break
          result.sent++
        }
        result.pending--
      }
      return result
    })
  }
}
