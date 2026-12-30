import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, readFileSync, writeFileSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { ApiError, type Todo } from '@nota/client'
import { AppleNotWritten, AppleWriter, type AppleDriver } from '@nota/client/apple'
import type { Pool } from '@nota/database'
import { HttpError, writeApple } from '../api/ledger.ts'

const dir = new URL('../../.nota/mac/', import.meta.url)
const helper = fileURLToPath(new URL('NotaApple', dir))

function identity() {
  accessSync(helper, constants.X_OK)
  const file = new URL('installation', dir)
  try {
    writeFileSync(file, randomUUID(), { mode: 0o600, flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const id = readFileSync(file, 'utf8')
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw Error('Mac 设备编号无效')
  return id
}

// Keep item titles and local EventKit IDs out of process arguments and logs.
async function invoke(input: string) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      helper,
      [],
      { maxBuffer: 8192, env: { HOME: process.env.HOME } },
      (error, stdout) => {
        if (error && 'code' in error && (error.code === 'ENOENT' || error.code === 'EACCES'))
          reject(new AppleNotWritten('请重新运行 pnpm mac 构建本机组件。'))
        else if (error) reject(error)
        else resolve(stdout)
      },
    )
    child.stdin?.on('error', reject).end(input + '\n')
  })
}

export function macDriver(send = invoke, directCalendar = false): AppleDriver {
  async function execute({ title, remind_at, calendar }: Todo, id?: string) {
    const json = await send(
      JSON.stringify({
        action: id ? 'verify' : calendar && directCalendar ? 'addCalendar' : 'write',
        title,
        remindAt: remind_at,
        calendar,
        id,
      }),
    )
    const reply = JSON.parse(json)
    if (!id && reply.status === 'failed' && typeof reply.message === 'string')
      throw new AppleNotWritten(reply.message)
    if (reply.status !== 'saved' || typeof reply.id !== 'string' || !reply.id)
      throw new ApiError('请在 Apple 中核对导出结果。')
    return reply.id as string
  }
  return {
    create: (todo) => execute(todo),
    verify: async (todo, id) => (await execute(todo, id)) === id,
  }
}

export function macExport(pool: Pool, owner: string, directCalendar = false) {
  if (process.platform !== 'darwin') throw Error('本机 Apple 写入需要 macOS 14 或更高版本')
  const id = identity()
  const writer = new AppleWriter(macDriver(invoke, directCalendar), {
    get: (key) => readFile(new URL(key, dir), 'utf8').catch(() => null),
    set: (key, value) => writeFile(new URL(key, dir), value, { mode: 0o600, flag: 'wx' }),
    remove: (key) => unlink(new URL(key, dir)),
  })
  return { ...macSession(pool, owner, id, writer), directCalendar }
}

export function macSession(pool: Pool, owner: string, id: string, writer: AppleWriter) {
  const user = { kind: 'mac' as const, owner, id }
  let active = false
  return {
    id,
    owner,
    async save(todo: Todo) {
      if (active) throw new HttpError(409, '请先在 Mac 上处理上一个确认窗口。')
      active = true
      try {
        await writer.save(
          {
            reserveApple: (item) => writeApple(pool, user, item, { action: 'reserve' }),
            async completeApple(item, attempt) {
              await writeApple(pool, user, item, { action: 'complete', attempt })
            },
            async releaseApple(item, attempt) {
              await writeApple(pool, user, item, { action: 'release', attempt })
            },
          },
          todo,
        )
      } catch (error) {
        if (error instanceof ApiError) throw new HttpError(error.status || 409, error.message)
        throw error
      } finally {
        active = false
      }
    },
  }
}
