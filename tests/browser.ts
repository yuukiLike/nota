import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { worker } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'
import { createLab } from '../apps/lab/server.ts'

const { urls, engine, pools, close } = await sandbox(true)
const stop = worker(pools[0], engine)
const browser = await chromium.launch({ headless: true })
const lab = createLab(false)
const dir = '.nota/screens'
mkdirSync(dir, { recursive: true })
try {
  const errors: string[] = []
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  })
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
  const button = (name: string | RegExp) => page.getByRole('button', { name })
  const screen = async (name: string) => {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width > 600 ? 960 : 844 })
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: dir + '/' + name + width + '.png', fullPage: true })
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      assert.ok(overflow <= 1, name + ' overflow ' + width + 'px by ' + overflow)
    }
    await page.setViewportSize({ width: 1440, height: 960 })
  }
  await page.goto(urls[0])
  await button(/记个想法/).waitFor()
  await screen('web')
  await button(/记个想法/).click()
  await button('提交').click()
  await page.getByText('北辰试单最终为 12 套。').waitFor()
  await page.locator('#draft').fill('按北辰试单最后定的数量，帮我建一条联系仓库备货的待办。')
  await button('提交').click()
  await button('确认创建').waitFor()
  await screen('draft')
  await button('确认创建').click()
  await page.getByText('已创建').waitFor()
  await button(/^待办/).click()
  await page.getByRole('checkbox').click()
  await page.getByRole('checkbox', { checked: true }).waitFor()
  await page.reload()
  await button(/^待办/).click()
  await page.getByRole('checkbox', { checked: true }).waitFor()
  await button(/^便签/).click()
  await page.locator('input[type=file]').setInputFiles('fixtures/audio/direct.wav')
  await button('移除录音').waitFor()
  await page.locator('#draft').fill('帮我建一条买电池的待办。')
  await button('提交').click()
  await button('原话无误').waitFor()
  assert.equal(await button('确认创建').isDisabled(), true)
  await button('原话无误').click()
  await button('放弃').click()
  await page.getByText('已放弃').waitFor()
  await button('账户设置').click()
  await button('切换到小北').click()
  await button(/记个想法/).waitFor()
  await button('录音样本').click()
  await button(/先记一笔/).click()
  await button('提交').click()
  await button('原话无误').click()
  await button('原话无误').waitFor({ state: 'hidden' })
  await button('录音样本').click()
  await button(/查后拟建/).click()
  await button('提交').click()
  await button('原话无误').click()
  await button('确认创建').click()
  await page.getByText('已创建').waitFor()
  await page.getByText('北辰 · 联系仓库备货 12 套').waitFor()
  console.log('✓ 无需开口 · 选择预录样本、核对、查后拟建、确认')
  console.log('✓ Web · 记录、引用、拟建、确认、勾选、刷新、导入音频、核对、放弃、切换账号')
  if (!process.env.ONLY_WEB) {
    const labUrl = await lab.listen({ host: '127.0.0.1', port: 0 })
    await page.goto(labUrl)
    await button('运行评测').click()
    await page.getByText('本批通过率提高').waitFor()
    await screen('lab')
    await button(/同一句请求/)
      .first()
      .click()
    await page.getByText('应只保留最终数量 17套').first().waitFor()
    await screen('detail')
    await button('评测设置').click()
    await screen('settings')
    await button('关闭').click()
    await button('添加样本').click()
    await page.getByLabel('样本录音').setInputFiles('fixtures/audio/direct.wav')
    await page.getByPlaceholder('样本名称').fill('测试用自定义录音')
    await page.getByPlaceholder('标注原话').fill('帮我建一条买电池的待办。')
    await page.getByRole('dialog').getByRole('combobox').selectOption('draft')
    await button('保存并加入评测').click()
    await button(/测试用自定义录音/).waitFor()
    await button('运行评测').click()
    await page.getByText(/13 条 × 1 轮/).waitFor()
    await button('添加样本').click()
    await button('移除').click()
    await button('确认删除').click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.equal(await button(/测试用自定义录音/).count(), 0)
    console.log('✓ 创建、批量评测和移除自定义录音样本')
    console.log('✓ Lab · 运行、结果、单例差异、评测设置')
  }
  assert.deepEqual(errors, [])
  console.log('✓ 1440 / 390 / 320 px 无横向溢出')
} finally {
  await lab.close()
  await browser.close()
  await stop()
  await close()
}
