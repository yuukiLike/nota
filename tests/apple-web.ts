import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { AppleWriter } from '@nota/client/apple'
import { createAPI, demoUsers } from '../apps/api/http.ts'
import { worker } from '../apps/api/worker.ts'
import { macDriver, macSession } from '../apps/mac/adapter.ts'
import { sandbox } from './support.ts'

const {
  pools: [pool],
  engine,
  close,
} = await sandbox()
const writes: string[] = []
// Only the OS boundary is substituted. Never prompt for or modify a real user's calendar.
const driver = macDriver(async (json) => {
  writes.push(json)
  return JSON.stringify(
    writes.length === 1
      ? { status: 'failed', message: '已取消，未写入 Apple。' }
      : { status: 'saved', id: 'native-test-id' },
  )
})
const mac = macSession(
  pool,
  '林舟',
  randomUUID(),
  new AppleWriter(driver, {
    async get() {
      return null
    },
    async set() {},
    async remove() {},
  }),
)
const api = createAPI(pool, engine, demoUsers, true, { mac })
const stop = worker(pool, engine)
const browser = await chromium.launch({ headless: true })
try {
  const url = await api.listen({ host: '127.0.0.1', port: 0 })
  const page = await browser.newPage({ locale: 'zh-CN', timezoneId: 'America/Los_Angeles' })
  page.setDefaultTimeout(8000)
  const button = (name: string | RegExp) => page.getByRole('button', { name })
  await page.goto(url)
  await page.locator('input[type=file]').setInputFiles('fixtures/audio/direct.wav')
  await button('移除录音').waitFor()
  await page.locator('#draft').fill('下周三下午三点约张总吃饭，提前一天提醒我。')
  await button('提交').click()
  const save = button('添加到 Apple 日历')
  await save.waitFor()
  assert.equal(await button('原话无误').count(), 0)
  assert.match(await page.locator('.note .reminder-time').first().innerText(), /15:00.*16:00.*提前 1 天/)
  assert.equal(writes.length, 0)
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 840 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
  }
  await save.click()
  await page.getByText(/已取消，未写入 Apple/).waitFor()
  await save.click()
  await page.getByText('已添加到 Apple 日历', { exact: true }).waitFor()
  await button(/^待办/).click()
  await page.getByText(/已导出到 Apple 日历/).waitFor()
  await page.reload()
  await page.getByText(/已导出到 Apple 日历/).waitFor()
  assert.equal(await save.count(), 0)
  assert.equal(writes.length, 2)
  assert.equal(writes[0], writes[1])
  const request = JSON.parse(writes[1])
  assert.equal(request.title, '约张总吃饭')
  assert.equal(request.calendar.alarmMinutesBefore, 1440)
  assert.equal((await (await page.request.get(url + '/api/state')).json()).used, 1)
  console.log('✓ Mac 网页 · 日程核对、取消后重试、保存回执、防重复及单次计费')
} finally {
  await browser.close()
  await stop()
  await api.close()
  await close()
}
