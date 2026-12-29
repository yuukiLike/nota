import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { ApiError, type Run, type State } from '@nota/client'
import { watchForeground } from '../apps/mobile/sync.ts'
import { historyWindow } from '../apps/mobile/useHistory.ts'

function rows(...ids: number[]): Run[] {
  return ids.map((id) => ({
    id: String(id),
    input: '会议',
    created: new Date(id).toISOString(),
    state: 'ready',
    verified: true,
    audio: false,
  }))
}

test('手机历史 · 同步保留关键词、来源和分页位置，前插新记录后能继续翻页', async () => {
  const data = rows(7, 6, 5, 4, 3, 2, 1)
  const cursors: (string | undefined)[] = []
  const client = {
    async history(query: string, before?: string, source?: string) {
      assert.equal(query, '会议')
      assert.equal(source, 'web')
      cursors.push(before)
      const start = data.findIndex((row) => row.id === before) + 1
      return { items: data.slice(start, start + 2), more: start + 2 < data.length }
    },
  }
  const load = (previous: Run[], append = false) =>
    historyWindow(client, ' 会议 ', 'web', previous, append, () => false)
  const previous = rows(6, 5, 4, 3)
  previous[3].verified = false
  const refreshed = await load(previous)
  assert.deepEqual(refreshed, { items: data.slice(0, 5), more: true })
  assert.deepEqual(await load(refreshed!.items, true), { items: data, more: false })
  assert.deepEqual(cursors, [undefined, '6', '4', '3'])
})

test('手机历史 · 切换来源、离开历史后旧请求停止翻页，不覆盖新结果', async () => {
  let stopped = false
  const client = {
    async history() {
      stopped = true
      return { items: rows(5, 4), more: true }
    },
  }
  const page = await historyWindow(client, '', 'unknown', rows(4, 3, 2, 1), false, () => stopped)
  assert.equal(page, undefined)
})

function phone() {
  let changed = () => {}
  let revoked = (_error: ApiError) => {}
  const seen: number[] = []
  const errors: unknown[] = []
  const counters = { reads: 0, device: 0, history: 0, stopped: 0 }
  const client = {
    watch(notify: () => void, unauthorized: (error: ApiError) => void) {
      changed = notify
      revoked = unauthorized
      return () => counters.stopped++
    },
    async state(): Promise<State> {
      const used = ++counters.reads
      await setImmediate()
      return { owner: 'alice', used, runs: [], todos: [], sources: [] }
    },
    async device() {
      counters.device++
      return {
        owner: 'alice',
        kind: 'mobile' as const,
        asr: false,
        localAsr: false,
        processing: '',
        model: '',
      }
    },
    async claimReminder() {
      assert.fail('未启用通知的手机不应认领')
    },
  }
  const options = {
    client,
    writing: () => false,
    reloadHistory: () => counters.history++,
    apply: (data: State) => seen.push(data.used),
    fail: (error: unknown) => errors.push(error),
  }
  return {
    options,
    counters,
    seen,
    errors,
    change: () => changed(),
    revoke: () => revoked(new ApiError('已解绑', 401)),
  }
}

test('手机前台 · 刷新途中收到多次变更只补读一次，过时响应不触发通知排期', async (t) => {
  const { options, counters, seen, change } = phone()
  let schedules = 0
  const sync = watchForeground({
    ...options,
    reminders: {
      async sync() {
        schedules++
        return { byRun: {}, warning: '' }
      },
    },
  })
  t.after(sync.stop)
  change()
  change()
  await sync.refresh()
  assert.equal(counters.reads, 2)
  assert.deepEqual(seen, [2])
  assert.equal(schedules, 1)
})

test('手机前台 · 写入拦住旧响应，后台停止接收，回到前台立即补齐', async (t) => {
  const { options, counters, seen, errors, change, revoke } = phone()
  let writing = false
  options.writing = () => writing
  const first = watchForeground(options)
  t.after(first.stop)
  first.invalidate()
  writing = true
  change()
  change()
  await setImmediate()
  assert.deepEqual(seen, [])
  assert.equal(counters.reads, 1)
  writing = false
  await first.refresh()
  assert.deepEqual(seen, [2])
  assert.equal(counters.reads, 2)
  assert.equal(counters.history, 2)
  assert.equal(counters.device, 2)
  change()
  first.stop()
  change()
  revoke()
  await setImmediate()
  assert.deepEqual(seen, [2])
  assert.deepEqual(errors, [])
  assert.equal(counters.stopped, 1)

  const second = watchForeground(options)
  t.after(second.stop)
  await setImmediate()
  assert.deepEqual(seen, [2, 4])
  revoke()
  assert.equal((errors[0] as ApiError).status, 401)
})

test('手机前台 · 断网后保留定时重试，恢复时再读设备信息，停止后不再轮询', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { options, counters, seen, errors } = phone()
  const read = options.client.state
  options.client.state = async () => {
    options.client.state = read
    throw new ApiError('断网')
  }
  const sync = watchForeground(options)
  t.after(sync.stop)
  await setImmediate()
  assert.equal(errors.length, 1)
  t.mock.timers.tick(30_000)
  await setImmediate()
  assert.deepEqual(seen, [1])
  assert.equal(counters.device, 2)
  sync.stop()
  t.mock.timers.tick(30_000)
  assert.equal(counters.reads, 1)
})
