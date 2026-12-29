import assert from 'node:assert/strict'
import test from 'node:test'
import type { Todo } from '@nota/client'
import { ReminderScheduler, type NotificationDriver } from '../apps/mobile/reminders.ts'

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
