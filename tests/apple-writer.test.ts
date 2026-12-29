import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, type AppleReservation, type Todo } from '@nota/client'
import { AppleNotWritten, AppleWriter, type AppleDriver, type AppleStore } from '@nota/client/apple'
import { eventKit } from '../apps/mobile/eventKit.ts'
import { macDriver } from '../apps/mac/adapter.ts'

const todo: Todo = { id: 'item', run: 'run', created: '', title: '买机票', done: false, apple: 'off' }
const startAt = '2099-01-06T07:00:00.000Z'
const event = {
  ...todo,
  title: '约张总吃饭',
  calendar: { startAt, endAt: '2099-01-06T08:00:00.000Z', alarmMinutesBefore: 1440 },
}

function harness(driver: AppleDriver) {
  const calls: string[] = []
  const receipts = new Map<string, string>()
  const local: AppleStore = {
    async get(k) {
      return receipts.get(k) ?? null
    },
    async set(k, v) {
      receipts.set(k, v)
    },
    async remove(k) {
      receipts.delete(k)
    },
  }
  let status: AppleReservation['status'] = 'reserved'
  const api = {
    async reserveApple(): Promise<AppleReservation> {
      calls.push('reserve')
      if (status === 'saved') return { status }
      const response = { status, attempt: 'attempt' }
      status = 'recover'
      return response
    },
    async completeApple(id: string, attempt: string) {
      assert.deepEqual([id, attempt], ['item', 'attempt'])
      calls.push('complete')
      status = 'saved'
    },
    async releaseApple() {
      calls.push('release')
      status = 'reserved'
    },
  }
  return { calls, local, receipts, api, writer: new AppleWriter(driver, local) }
}

function ios(granted = true, writable = true) {
  const writes: unknown[][] = []
  const permissions: string[] = []
  const driver = eventKit({
    async requestCalendarPermissionsAsync() {
      permissions.push('calendar')
      return { granted }
    },
    async requestRemindersPermissionsAsync() {
      permissions.push('reminders')
      return { granted }
    },
    async getDefaultCalendarAsync() {
      return { id: 'default', allowsModifications: writable }
    },
    async createReminderAsync(...args: unknown[]) {
      writes.push(args)
      return 'reminder'
    },
    async createEventAsync(...args: unknown[]) {
      writes.push(args)
      return 'event'
    },
    async getReminderAsync(id: string) {
      return { id }
    },
    async getEventAsync(id: string) {
      return { id }
    },
  })
  return { writes, permissions, driver, ...harness(driver) }
}

test('iOS · 普通待办写入默认清单，只申请提醒事项权限', async () => {
  const x = ios()
  await x.writer.save(x.api, todo)
  assert.deepEqual(x.permissions, ['reminders'])
  assert.deepEqual(x.writes, [[null, { title: todo.title }]])
  assert.deepEqual(x.calls, ['reserve', 'complete'])
  assert.equal(x.receipts.size, 0)
})

test('iOS · 定时提醒有开始、到期与绝对闹铃，先撤销本机提示再确认', async () => {
  const x = ios()
  const timed = { ...todo, remind_at: startAt, notification: 'here' as const }
  await x.writer.save(x.api, timed, async () => {
    x.calls.push('cleanup')
  })
  assert.deepEqual(x.writes, [
    [
      null,
      {
        title: todo.title,
        startDate: new Date(startAt),
        dueDate: new Date(startAt),
        alarms: [{ absoluteDate: startAt }],
      },
    ],
  ])
  assert.deepEqual(x.calls, ['reserve', 'cleanup', 'complete'])
})

test('iOS · 个人日程写入默认日历，提前一天且不发邀请', async () => {
  const x = ios()
  await x.writer.save(x.api, event)
  assert.deepEqual(x.permissions, ['calendar'])
  assert.deepEqual(x.writes, [
    [
      'default',
      {
        title: event.title,
        timeZone: 'Asia/Shanghai',
        allDay: false,
        startDate: new Date(startAt),
        endDate: new Date(event.calendar.endAt),
        alarms: [{ relativeOffset: -1440 }],
      },
    ],
  ])
})

test('iOS · 拒绝权限、默认日历只读、日期无效均不创建', async () => {
  const denied = ios(false)
  await assert.rejects(denied.writer.save(denied.api, todo), { status: 403 })
  assert.deepEqual(denied.calls, [])
  const readonly = ios(true, false)
  await assert.rejects(readonly.writer.save(readonly.api, event), AppleNotWritten)
  assert.deepEqual(readonly.calls, ['reserve', 'release'])
  for (const row of [
    { ...event, remind_at: startAt },
    { ...todo, done: true },
    { ...todo, remind_at: 'bad' },
    { ...todo, apple: 'other' as const },
  ]) {
    await assert.rejects(readonly.writer.save(readonly.api, row), { status: 409 })
  }
  assert.deepEqual(readonly.writes, [])
})

test('同一设备并发点击与旧快照都不会二次写入', async () => {
  const x = ios()
  const first = x.writer.save(x.api, todo)
  await assert.rejects(x.writer.save(x.api, todo), { status: 409 })
  await first
  await x.writer.save(x.api, todo)
  assert.equal(x.writes.length, 1)
})

test('断网重启后按本机 ID 核对并补发回执，原生 id 不上传', async () => {
  const x = ios()
  const broken = {
    ...x.api,
    async completeApple() {
      throw new ApiError('network')
    },
  }
  await assert.rejects(x.writer.save(broken, event), /回执尚未同步/)
  assert.deepEqual([...x.receipts.values()], ['event'])
  const retry = new AppleWriter(x.driver, x.local)
  await retry.save(x.api, { ...event, apple: 'here', done: true })
  assert.equal(x.writes.length, 1)
  assert.equal(x.receipts.size, 0)
})

test('Mac · 取消系统确认可重试，仅传事项字段，不传账号和原始录音', async () => {
  const requests: unknown[] = []
  const x = harness(
    macDriver(async (json) => {
      requests.push(JSON.parse(json))
      return JSON.stringify(
        requests.length === 1
          ? { status: 'failed', message: '已取消' }
          : { status: 'saved', id: 'local' },
      )
    }),
  )
  await assert.rejects(x.writer.save(x.api, event), /已取消/)
  await x.writer.save(x.api, event)
  assert.deepEqual(x.calls, ['reserve', 'release', 'reserve', 'complete'])
  assert.deepEqual(requests[0], { action: 'write', title: event.title, calendar: event.calendar })
})

test('Mac · 原生返回不明或本地凭证丢失时禁止自动再次创建', async () => {
  let attempts = 0
  const x = harness(
    macDriver(async () => {
      attempts++
      return '{'
    }),
  )
  await assert.rejects(x.writer.save(x.api, todo), /暂不重复/)
  await assert.rejects(x.writer.save(x.api, { ...todo, apple: 'here' }), /暂不重复/)
  assert.equal(attempts, 1)
  assert.deepEqual(x.calls, ['reserve', 'reserve'])
})
