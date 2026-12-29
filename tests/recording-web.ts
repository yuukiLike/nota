import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, type Request } from 'playwright'
import { sandbox } from './support.ts'

const { urls, close } = await sandbox(true)
const browser = await chromium
  .launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  .catch(async (error) => {
    await close()
    throw error
  })
try {
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const submit = urls[0] + '/api/nota/runs'
  const state = async () => (await page.request.get(urls[0] + '/api/state')).json()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const draft = page.getByLabel('便签内容')
  const remove = button('移除录音')
  const cached = () => page.evaluate(() => sessionStorage.getItem('nota-retry-林舟'))
  const requests: Request[] = []
  page.on('request', (request) => {
    if (request.url() === submit) requests.push(request)
  })
  const last = () => {
    const req = requests.at(-1)!
    assert.equal(req.headers()['x-nota-account'], encodeURIComponent('林舟'))
    assert.equal(req.headers()['x-nota-mode'], 'offline/manual')
    return { key: req.headers()['idempotency-key'], ...req.postDataJSON() }
  }
  const importFile = async () => {
    await page.locator('input[type=file]').setInputFiles('fixtures/audio/direct.wav')
    await remove.waitFor()
    await draft.fill('买电池')
  }
  async function send(replay = false) {
    const pending = page.waitForResponse(submit)
    await button('提交').click()
    const res = await pending
    assert.ok(res.ok())
    assert.equal((await res.json()).replay, replay)
    await remove.waitFor({ state: 'detached' })
    await page.waitForFunction(() => sessionStorage.getItem('nota-retry-林舟') === null)
    return last()
  }
  async function loseReceipt() {
    // Commit to the real local API, then drop just the reply to the browser.
    let status = 0
    await page.route(
      submit,
      async (route) => {
        status = (await route.fetch()).status()
        await route.abort()
      },
      { times: 1 },
    )
    await button('提交').click()
    await page.getByText(/连接中断/).waitFor()
    assert.equal(status, 202)
    const first = last()
    assert.match(first.recordingId, /^[a-f0-9-]{36}$/)
    assert.notEqual(first.key, first.recordingId)
    assert.equal((await state()).runs[0].recordingId, first.recordingId)
    return first
  }

  await page.goto(urls[0])
  await importFile()
  const first = await loseReceipt()
  await button('账户设置').click()
  await button('切换到小北').click()
  await page.getByText('小北', { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), '')
  assert.equal(await remove.count(), 0)
  await button('账户设置').click()
  await button('切换到林舟').click()
  await remove.waitFor()
  assert.equal(await draft.inputValue(), '买电池')
  await page.route(
    '**/api/config',
    async (route) => {
      const config = await (await route.fetch()).json()
      await route.fulfill({ json: { ...config, processing: 'live/service', asr: true } })
    },
    { times: 1 },
  )
  await page.reload()
  await page.getByText(/处理模式已变更/).waitFor()
  assert.ok(await button('提交').isDisabled())
  await draft.press('Control+Enter')
  await page.reload()
  await page.getByText(/未收到回执/).waitFor()
  assert.equal(requests.length, 1)
  const replay = await send(true)
  assert.equal(replay.key, first.key)
  assert.equal(replay.recordingId, first.recordingId)
  assert.equal((await state()).used, 1)

  await importFile()
  const second = await send()
  assert.ok(second.wav === first.wav)
  assert.notEqual(second.recordingId, first.recordingId)
  assert.notEqual(second.key, first.key)
  const sampleIds = new Set<string>()
  for (let n = 0; n < 2; n++) {
    await button('录音样本').click()
    await page.getByRole('button', { name: /直接拟建/ }).click()
    await remove.waitFor()
    const sample = await send()
    assert.ok(sample.recordingId)
    sampleIds.add(sample.recordingId)
  }
  assert.equal(sampleIds.size, 2)
  await button('录音').click()
  await page.getByRole('button', { name: /停止 [1-9]s/ }).click()
  await remove.waitFor()
  await draft.fill('浏览器模拟录制')
  assert.ok((await send()).recordingId)
  await draft.fill('只发文字')
  const textOnly = await send()
  assert.ok(!('recordingId' in textOnly) && !('wav' in textOnly))

  const key = randomUUID()
  const body = JSON.stringify({ text: '旧版提交', wav: first.wav })
  const old = await page.request.post(submit, {
    headers: { 'Idempotency-Key': key, 'Content-Type': 'application/json' },
    data: body,
  })
  assert.equal(old.status(), 202)
  await page.evaluate((saved) => sessionStorage.setItem('nota-retry-林舟', JSON.stringify(saved)), {
    key,
    body,
  })
  await page.reload()
  await remove.waitFor()
  const legacy = await send(true)
  assert.equal(legacy.key, key)
  assert.ok(!('recordingId' in legacy))
  assert.equal((await state()).used, 7)

  await importFile()
  await loseReceipt()
  await remove.click()
  assert.equal(await cached(), null)
  await page.reload()
  await draft.waitFor()
  assert.equal(await remove.count(), 0)
  await importFile()
  const ninth = await loseReceipt()
  await draft.fill('修改了已提交的原话')
  const conflict = page.waitForResponse(submit)
  await button('提交').click()
  assert.equal((await conflict).status(), 409)
  await page.getByText(/内容不一致/).waitFor()
  assert.equal(last().recordingId, ninth.recordingId)
  await page.reload()
  await remove.waitFor()
  assert.equal((await send(true)).key, ninth.key)

  await importFile()
  const tenth = await loseReceipt()
  await page.reload()
  await page.getByText(/今日剩余 0/).waitFor()
  await remove.waitFor()
  assert.equal((await send(true)).key, tenth.key)
  assert.equal((await state()).used, 10)
  assert.deepEqual(errors, [])
  console.log('✓ 网页录音 · 回执丢失、刷新、录音编号、旧缓存、账号和模式切换、丢弃、满额重试')
} finally {
  await browser.close()
  await close()
}
