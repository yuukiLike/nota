import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { NotaClient, pair, pairBoard, type Board } from '@nota/client'
import { createAPI } from '../apps/api/http.ts'
import { step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

// Keep the firmware check entirely offline, even in a configured development shell.
delete process.env.NOTA_FIRMWARE_URL
const { urls, pools, engine, close } = await sandbox(true)
const browser = await chromium.launch({ headless: true }).catch(async (error) => {
  await close()
  throw error
})

async function checkSharedSession() {
  const users = { 甲店: 'demo-only-alice', 乙店: 'demo-only-bob' }
  const api = createAPI(pools[0], engine, users)
  const context = await browser.newContext()
  context.setDefaultTimeout(6000)
  try {
    const url = await api.listen({ host: '127.0.0.1', port: 0 })
    const first = await context.newPage()
    const second = await context.newPage()
    const login = async (id: keyof typeof users) => {
      await first.getByPlaceholder('账号').fill(id)
      await first.getByPlaceholder('密码').fill(users[id])
      await first.getByRole('button', { name: '登录', exact: true }).click()
      await first.getByText(id, { exact: true }).waitFor()
    }
    await first.goto(url)
    await login('甲店')
    // The other tab must forget the old workspace even without SSE or a successful state read.
    await second.route('**/api/nota/events', (route) => route.fulfill({ status: 204 }))
    await second.goto(url)
    const draft = second.getByLabel('便签内容')
    await draft.fill('甲店的草稿')
    await second.getByRole('button', { name: '账户设置' }).click()
    await second.getByRole('dialog').waitFor()
    await second.route('**/api/state', (route) => route.abort(), { times: 1 })
    await first.getByRole('button', { name: '账户设置' }).click()
    const logout = first.waitForRequest('**/api/session')
    await first.getByRole('button', { name: '退出登录' }).click()
    assert.equal((await logout).headers()['x-nota-account'], encodeURIComponent('甲店'))
    await second.getByText(/连接中断/).waitFor()
    assert.equal(await second.getByRole('dialog').count(), 0)
    assert.equal(await draft.count(), 0)
    await login('乙店')
    await second.getByText('乙店', { exact: true }).waitFor()
    assert.equal(await draft.inputValue(), '')
  } finally {
    await context.close()
    await api.close()
  }
}

try {
  await checkSharedSession()
  const page = await browser.newPage({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai' })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const modal = page.getByRole('dialog')
  const history = page.getByRole('region', { name: '对话记录' })
  async function checkLayout() {
    for (const width of [1440, 810, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      const overflow = await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('dialog[open]')].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      )
      assert.ok(
        overflow.every((n) => n <= 1),
        width + 'px overflow ' + overflow,
      )
    }
  }
  async function code(kind: 'atom' | 'mobile') {
    const issued = await page.request.post(urls[0] + '/api/devices/code', { data: { kind } })
    assert.equal(issued.status(), 200)
    return (await issued.json()).code
  }

  const stream = page.waitForResponse('**/api/nota/events')
  await page.goto(urls[0])
  assert.equal((await stream).status(), 200)
  const draft = page.getByLabel('便签内容')
  await draft.fill('暂不提交')
  await button('连接设备').click()
  const board: Board = { board: 'atoms3r', id: 'a'.repeat(32), version: '1.2.0' }
  const atom = new NotaClient(await pairBoard(urls[1], await code('atom'), board))
  const row = modal.getByRole('article', { name: /aaaaaa/ })
  await row.getByText(/AtomS3R · 固件 1.2.0/).waitFor()
  await row.getByText(/最近连接/).waitFor()
  await button('检查固件更新').click()
  await row.getByText(/尚未配置/).waitFor()
  await page.route('**/api/devices/*/firmware', (route) =>
    route.fulfill({ json: { status: 'available', version: '1.3.0', from: board.version } }),
  )
  await button('检查固件更新').click()
  await row.getByText(/可更新至 1.3.0/).waitFor()
  await row.getByText('重命名').click()
  const name = modal.getByLabel('设备名称')
  await name.fill('  ')
  assert.equal(await button('保存').isDisabled(), true)
  await name.fill('  书桌  ')
  await atom.reportBoard({ ...board, version: '1.3.0' })
  await row.getByText(/固件 1.3.0/).waitFor()
  assert.equal(await name.inputValue(), '  书桌  ')
  assert.equal(await row.getByText(/可更新至/).count(), 0)
  await button('保存').click()
  await modal.getByRole('article', { name: '书桌' }).waitFor()

  const phone = new NotaClient(await pair(urls[1], await code('mobile'), '手机'))
  const second = new NotaClient(await pair(urls[1], await code('mobile'), '手机'))
  const { sources } = await phone.state()
  const phones = sources.filter((s) => s.kind === 'mobile')
  assert.equal(new Set(phones.map((p) => p.label)).size, 2)
  for (const p of phones) await modal.getByRole('article', { name: p.label }).waitFor()
  await checkLayout()
  await button('关闭').click()
  const run = await atom.submit(await phone.example('direct'), randomUUID())
  await step(pools[1], engine)
  await page
    .locator('.note')
    .getByText(/来自 书桌/)
    .waitFor()
  await page.getByText(/今日剩余 9/).waitFor()
  assert.equal(await draft.inputValue(), '暂不提交')
  await phone.decide(run.id, 'verify')
  await phone.decide(run.id, 'confirm')
  await page.locator('.note').getByText('已创建').waitFor()
  await page.getByRole('button', { name: /^待办/ }).click()
  await page.getByRole('checkbox', { name: /来自 书桌/ }).waitFor()
  // Delay a focus read until a newer mobile change has reached this tab.
  const old = await second.state()
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(
    '**/api/state',
    async (route) => {
      await gate
      await route.fulfill({ json: old })
    },
    { times: 1 },
  )
  const inFlight = page.waitForRequest('**/api/state')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const stale = await inFlight
  const aborted = page.waitForEvent('requestfailed', (request) => request === stale)
  await second.toggle(old.todos[0].id, true)
  await page.getByRole('checkbox', { checked: true }).waitFor()
  release()
  await aborted
  assert.equal(await page.getByRole('checkbox').isChecked(), true)

  // A page of older, starred conversations from the same board.
  const id = sources.find((s) => s.kind === 'atom')!.id!
  await pools[1].query(
    `INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,verified,state,source_kind,device_id,starred)
     SELECT '林舟',gen_random_uuid(),'test',current_date-n,1,'旧记录 '||n,true,'ready','atom',$1,true
     FROM generate_series(1,23) n`,
    [id],
  )
  await button('对话记录').click()
  const select = history.getByLabel('来源设备')
  const search = history.getByRole('searchbox')
  await select.selectOption(id)
  await button('星标').click()
  await search.fill('旧记录')
  await button('下一页').click()
  await history.getByText('第 2 页').waitFor()
  const first = history.locator('.note-main').first()
  await first.click()
  const newLabel = 'A'.repeat(40)
  const rename = await page.request.patch(urls[0] + '/api/devices/' + id, { data: { label: newLabel } })
  assert.equal(rename.status(), 200)
  await first.getByText(new RegExp(newLabel)).waitFor()
  assert.equal(await select.inputValue(), id)
  assert.equal(await search.inputValue(), '旧记录')
  assert.equal(await button('星标').getAttribute('aria-pressed'), 'true')
  assert.equal(await first.getAttribute('aria-expanded'), 'true')
  assert.equal(await history.locator('article').count(), 3)
  await page.route('**/api/history/search', (route) => route.abort(), { times: 1 })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await history.getByRole('alert').waitFor()
  await button('重试').click()
  await history.getByRole('alert').waitFor({ state: 'detached' })
  assert.equal(await first.getAttribute('aria-expanded'), 'true')
  assert.equal(await history.locator('article').count(), 3)
  await checkLayout()

  await button('账户设置').click()
  await button('设备与声纹').click()
  const renamed = modal.getByRole('article', { name: newLabel })
  await renamed.waitFor()
  await checkLayout()
  await pools[1].query("UPDATE nota_devices SET expires=now()-interval '1 day' WHERE id=$1", [id])
  await renamed.getByText(/需重新配对/).waitFor()
  page.once('dialog', (d) => d.accept())
  await renamed.getByText('解除连接').click()
  await renamed.waitFor({ state: 'detached' })
  assert.equal(await modal.getByRole('article').count(), 2)
  await button('关闭').click()
  await history.getByText('第 2 页').waitFor()
  assert.equal(await select.inputValue(), id)
  assert.equal((await phone.state()).todos[0].source?.label, newLabel)
  await button('账户设置').click()
  await button('切换到小北').click()
  await page.getByText('试试这样说').waitFor()
  assert.equal(await draft.inputValue(), '')

  // A server without streaming support still updates through polling, including
  // after a transient network error. Advance only the browser's timers.
  await page.clock.install()
  await page.route('**/api/nota/events', (route) => route.fulfill({ status: 204 }))
  await page.reload()
  await draft.fill('断线时继续编辑')
  const submitted = await page.request.post(urls[0] + '/api/nota/runs', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { text: '今天上午收到样品。' },
  })
  assert.equal(submitted.status(), 202)
  await step(pools[0], engine)
  await page.route('**/api/state', (route) => route.abort(), { times: 1 })
  await page.clock.fastForward(31000)
  await page.getByRole('alert').filter({ hasText: '连接中断' }).waitFor()
  await page.clock.fastForward(6000)
  await page
    .locator('.note')
    .getByText(/来自 网页/)
    .waitFor()
  assert.equal(await draft.inputValue(), '断线时继续编辑')
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    '✓ 网页多设备同步 · 设备列表、固件、草稿、共享额度、待办、来源、筛选、分页、解绑与账号切换',
  )
} finally {
  await browser.close()
  await close()
}
