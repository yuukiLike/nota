import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { ApiError, type Todo } from '@nota/client'
import { canSaveApple, ReminderScheduler, type NotificationDriver } from '../apps/mobile/reminders.ts'

const order: Todo = {
  id: 'todo-1',
  run: 'run-1',
  title: '给东街菜店送 18 箱西红柿',
  created: new Date().toISOString(),
  remind_at: new Date(Date.now() + 3_600_000).toISOString(),
  done: false,
}

function phone() {
  const pending = new Set<string>()
  const delivered = new Set<string>()
  const scheduled: { title: string; time: string }[] = []
  const permissions: boolean[] = []
  const driver: NotificationDriver = {
    async permission(request) {
      permissions.push(request)
      return 'allowed'
    },
    async pending() {
      return [...pending]
    },
    async schedule(id, title, at) {
      scheduled.push({ title, time: at.toISOString() })
      pending.add(id)
    },
    async cancel(id) {
      pending.delete(id)
    },
    async dismissDelivered(prefix) {
      for (const id of delivered) if (id.startsWith(prefix)) delivered.delete(id)
    },
  }
  return { driver, scheduled, permissions, pending, delivered, scheduler: new ReminderScheduler(driver) }
}

const here: Todo = { ...order, notification: 'here' }
const other: Todo = { ...order, notification: 'other' }
const off: Todo = { ...order, notification: 'off' }

test('Apple 导出 · 普通待办和定时提醒可主动导出，不接管其他手机，已导出不重复写', () => {
  assert.ok(canSaveApple({ ...off, apple: 'off', remind_at: null }))
  assert.ok(canSaveApple({ ...here, apple: 'off' }))
  assert.equal(canSaveApple({ ...other, apple: 'off' }), false)
  assert.equal(canSaveApple({ ...off, apple: 'off', done: true }), false)
  assert.equal(canSaveApple({ ...off, apple: 'off', remind_at: new Date(0).toISOString() }), false)
  assert.equal(canSaveApple({ ...off, apple: 'other' }), false)
  assert.equal(canSaveApple({ ...off, apple: 'saved' }), false)
  assert.equal(canSaveApple(order), false)
})

test('Apple 日历 · 提前提醒已到期时不新建，原设备仍可补回执', () => {
  const calendar = {
    startAt: new Date(Date.now() + 300_000).toISOString(),
    endAt: new Date(Date.now() + 3_600_000).toISOString(),
  }
  const event: Todo = { ...off, apple: 'off', calendar, remind_at: null }
  assert.ok(canSaveApple(event))
  const late = { ...event, calendar: { ...calendar, alarmMinutesBefore: 10 } }
  assert.equal(canSaveApple(late), false)
  assert.ok(canSaveApple({ ...late, apple: 'here', done: true }))
})

test('Apple 导出 · 写入前保留已有通知，取消后即使回执丢失也不重复安排', async () => {
  const { scheduler, driver, pending, permissions, scheduled } = phone()
  const exporting: Todo = { ...here, apple: 'here' }
  await scheduler.sync([{ ...here, apple: 'off' }])
  await scheduler.sync([exporting])
  assert.equal(pending.size, 1)
  await scheduler.sync([{ ...here, apple: 'off' }]) // permission denied or write rejected
  assert.equal(pending.size, 1)
  await scheduler.cancel(order.run, 'apple') // EventKit has confirmed the local write
  const restarted = new ReminderScheduler(driver)
  await restarted.sync([exporting])
  await restarted.sync([{ ...off, apple: 'saved' }])
  assert.equal(pending.size, 0)
  assert.equal(scheduled.length, 1)
  assert.deepEqual(permissions, [false, false])
})

test('Apple 导出 · 本机写入成功但取消旧通知失败时，即使回执丢失仍重试取消', async () => {
  const { scheduler, driver, pending } = phone()
  await scheduler.sync([here])
  const cancel = driver.cancel
  driver.cancel = async () => {
    throw Error('取消失败')
  }
  await assert.rejects(scheduler.cancel(order.run, 'apple'), /取消失败/)
  assert.equal(pending.size, 1)
  driver.cancel = cancel
  await scheduler.sync([{ ...here, apple: 'here' }])
  assert.equal(pending.size, 0)
})

test('Apple 导出 · 其他手机或已写入的记录不能开启或接管 Nota 提醒，旧通知一并清理', async () => {
  const { scheduler, pending, permissions } = phone()
  const client = {
    async claimReminder() {
      assert.fail('不应认领')
    },
  }
  for (const apple of ['here', 'other', 'saved'] as const) {
    pending.add('nota-reminder-' + order.run)
    pending.add('nota-reminder-owned-' + order.run)
    const todo = { ...other, apple }
    await scheduler.enable([todo], order.run, client, true)
    await scheduler.sync([todo], order.run, client)
    assert.equal(pending.size, 0)
  }
  assert.deepEqual(permissions, [])
})

test('手机提醒 · 仅指定手机自动补排，接管要先确认授权，原手机同步后撤销', async () => {
  const first = phone()
  const second = phone()
  const claims: [string, boolean][] = []
  const client = {
    async claimReminder(id: string, takeover = false) {
      claims.push([id, takeover])
    },
  }
  await first.scheduler.sync([off], order.run, client)
  assert.equal(first.pending.size, 0)
  assert.deepEqual(first.permissions, [false])
  assert.equal(await first.scheduler.enable([off], order.run, client), 'scheduled')
  assert.deepEqual(claims, [[order.id, false]])
  assert.equal(first.pending.size, 1)
  assert.equal((await first.scheduler.sync([here])).byRun[order.run], 'scheduled')
  await first.scheduler.sync([here])
  assert.equal(first.scheduled.length, 1)
  assert.deepEqual(first.permissions, [false, true, false, false])

  assert.equal((await second.scheduler.sync([other])).byRun[order.run], 'other')
  await second.scheduler.enable([other], order.run, client)
  assert.deepEqual(second.permissions, [])
  assert.equal(claims.length, 1)
  assert.equal(await second.scheduler.enable([other], order.run, client, true), 'scheduled')
  assert.deepEqual(claims.at(-1), [order.id, true])
  // B may be offline or in the background before its next state request.
  await first.scheduler.sync([other])
  assert.equal(first.pending.size, 0)
  assert.equal(second.pending.size, 1)
  await second.scheduler.sync([here])
  assert.equal(second.scheduled.length, 1)
  await second.scheduler.sync([off], undefined, client)
  assert.equal(second.pending.size, 0)
  assert.equal(claims.length, 2)
})

test('手机提醒 · 确认系统已收录后才接管，排期失败或无法核对时原手机仍负责提醒', async () => {
  const original = phone()
  await original.scheduler.sync([here])
  const { scheduler, driver, pending } = phone()
  const events: string[] = []
  const client = {
    async claimReminder() {
      events.push('接管')
      await original.scheduler.sync([other])
    },
  }
  const enable = () => scheduler.enable([other], order.run, client, true)
  const { schedule, pending: read } = driver
  driver.schedule = async () => {}
  await assert.rejects(enable(), /未能核实/)
  driver.schedule = schedule
  driver.pending = async () => {
    if (pending.size) throw Error('无法读取系统队列')
    return read()
  }
  await assert.rejects(enable(), /未能核实/)
  assert.equal(events.length, 0)
  assert.equal(original.pending.size, 1)
  assert.equal(pending.size, 0)

  driver.pending = async () => {
    if (pending.size) events.push('查到本机排期')
    return read()
  }
  assert.equal(await enable(), 'scheduled')
  assert.deepEqual(events, ['查到本机排期', '接管'])
  assert.equal(original.pending.size, 0)
  assert.equal(pending.size, 1)
})

test('手机提醒 · 接管回执不明先保留本机通知，重启后按服务端归属核对', async () => {
  for (const todo of [here, other, off]) {
    const { scheduler, driver, pending, scheduled } = phone()
    let attempts = 0
    const client = {
      async claimReminder() {
        attempts++
        throw new ApiError('未收到回执', todo === off ? 503 : 0)
      },
    }
    assert.equal(await scheduler.enable([other], order.run, client, true), 'unconfirmed')
    assert.equal(pending.size, 1)
    const restarted = new ReminderScheduler(driver)
    const state = await restarted.sync([todo], undefined, client)
    assert.equal(state.byRun[order.run], todo === here ? 'scheduled' : todo.notification)
    assert.equal(pending.size, todo === here ? 1 : 0)
    assert.equal(scheduled.length, 1)
    assert.equal(attempts, 1)
  }
})

test('手机提醒 · 无权限、已完成或过期时不认领，并发确认冲突后撤销临时排期', async () => {
  const { scheduler, driver, pending, permissions, scheduled } = phone()
  let attempts = 0
  const client = {
    async claimReminder(_id: string, takeover = false) {
      attempts++
      assert.equal(takeover, false)
      throw new ApiError('已指定其他手机', 409)
    },
  }
  await scheduler.enable([{ ...off, done: true }], order.run, client)
  await scheduler.enable([{ ...off, remind_at: new Date(0).toISOString() }], order.run, client)
  await scheduler.enable([{ ...off, remind_at: null }], order.run, client)
  assert.deepEqual(permissions, [])
  const permission = driver.permission
  driver.permission = async () => 'denied'
  await assert.rejects(scheduler.enable([other], order.run, client, true), /允许通知/)
  assert.equal(attempts, 0)
  assert.equal((await scheduler.sync([here])).byRun[order.run], 'denied')
  driver.permission = permission
  await assert.rejects(scheduler.enable([off], order.run, client), { status: 409 })
  assert.equal(attempts, 1)
  assert.equal(scheduled.length, 1)
  assert.equal(pending.size, 0)
})

test('手机提醒 · 只迁移旧版本地排期，断网保留，冲突清理，解绑交回登录页', async () => {
  const { scheduler, pending, permissions } = phone()
  pending.add('nota-reminder-' + order.run)
  let status = 0
  const client = {
    async claimReminder(id: string, takeover = false) {
      assert.equal(id, order.id)
      assert.equal(takeover, false)
      throw new ApiError('认领失败', status)
    },
  }
  const migrate = () => scheduler.sync([off], undefined, client)
  assert.match((await migrate()).warning, /尚未同步/)
  assert.equal(pending.size, 1)
  status = 401
  await assert.rejects(migrate(), { status: 401 })
  status = 409
  assert.equal((await migrate()).byRun[order.run], 'off')
  assert.equal(pending.size, 0)
  assert.deepEqual(permissions, [false, false, false])
})

test('手机提醒 · 电脑保存不主动开通知，确认、重试和重启只排一次，完成后取消', async () => {
  const { scheduler, driver, pending, scheduled, permissions } = phone()
  assert.equal((await scheduler.sync([order])).byRun[order.run], 'off')
  assert.deepEqual(permissions, [false])
  assert.equal(pending.size, 0)
  const copies = await Promise.all([
    scheduler.sync([order], order.run),
    scheduler.sync([order], order.run),
  ])
  for (const state of copies) assert.equal(state.byRun[order.run], 'scheduled')
  assert.equal(permissions[1], true)
  const restarted = new ReminderScheduler(driver)
  assert.equal((await restarted.sync([order])).byRun[order.run], 'scheduled')
  assert.deepEqual(scheduled, [{ title: order.title, time: order.remind_at }])
  await restarted.sync([{ ...order, done: true }])
  assert.equal(pending.size, 0)
  await restarted.sync([order], order.run)
  await restarted.cancel(order.run)
  assert.equal(pending.size, 0)
})

test('手机提醒 · 权限被拒、系统排程失败或队列未收录时不误报成功，允许重试', async () => {
  const { scheduler, driver, pending } = phone()
  const { permission, schedule } = driver
  const enable = async () => (await scheduler.sync([order], order.run)).byRun[order.run]
  driver.permission = async () => 'denied'
  assert.equal(await enable(), 'denied')
  assert.equal(pending.size, 0)
  driver.permission = permission
  driver.schedule = async () => {
    throw Error('模拟本机拒绝排程')
  }
  assert.equal(await enable(), 'failed')
  driver.schedule = async () => {}
  assert.equal(await enable(), 'failed')
  driver.schedule = schedule
  assert.equal(await enable(), 'scheduled')
  assert.equal(pending.size, 1)
})

test('手机提醒 · 普通待办和过期时间不申请权限，解绑清理排队中的提醒并保留其他通知', async () => {
  const { scheduler, permissions, pending, delivered } = phone()
  await scheduler.sync([{ ...order, remind_at: null }], order.run)
  const past = await scheduler.sync([{ ...order, remind_at: new Date(0).toISOString() }], order.run)
  assert.equal(past.byRun[order.run], 'elapsed')
  assert.deepEqual(permissions, [])
  pending.add('unrelated')
  delivered.add('nota-reminder-previous')
  delivered.add('unrelated')
  await Promise.all([scheduler.sync([order], order.run), scheduler.clear()])
  assert.deepEqual([...pending], ['unrelated'])
  assert.deepEqual([...delivered], ['unrelated'])
})

test('手机提醒 · 清除已展示通知失败后，解绑不能误删随后开启的新提醒', async () => {
  const { scheduler, driver, pending } = phone()
  const read = driver.pending
  driver.pending = async () => {
    driver.pending = read
    await setImmediate()
    return read()
  }
  driver.dismissDelivered = async () => {
    throw Error('无法移除已展示通知')
  }

  const clearing = assert.rejects(scheduler.clear(), /无法移除已展示通知/)
  const next = scheduler.sync([order], order.run)
  await clearing
  assert.equal((await next).byRun[order.run], 'scheduled')
  await setImmediate()
  assert.deepEqual([...pending], ['nota-reminder-' + order.run])
})

test('手机提醒 · 读取待发提醒失败时，解绑仍等待已展示通知清理完毕', async () => {
  const { scheduler, driver, delivered } = phone()
  delivered.add('nota-reminder-old')
  driver.pending = async () => {
    throw Error('无法读取待发提醒')
  }
  const dismiss = driver.dismissDelivered
  driver.dismissDelivered = async (prefix) => {
    await setImmediate()
    await dismiss(prefix)
  }
  await assert.rejects(scheduler.clear(), /无法读取待发提醒/)
  assert.equal(delivered.size, 0)
})
