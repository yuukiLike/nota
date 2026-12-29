import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { startLesson } from '../examples/agent-loop/start.ts'

const app = await startLesson(0)
try {
  const url = app.resolvedUrls!.local[0]
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors: string[] = []
    page.setDefaultTimeout(4000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (!req.url().startsWith(url)) errors.push(req.url())
    })
    page.on('response', (res) => {
      if (!res.ok()) errors.push(res.url() + ' ' + res.status())
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const steps = page.locator('.node')
    const map = page.getByRole('region', { name: '工具调用循环图' })
    const decision = map.getByRole('button', { name: /模型决策/ })
    const activeEdge = (edge: string) => map.locator(`[data-edge="${edge}"].tip-active`)
    const body = page.locator('.payload')
    const scenario = page.getByLabel('运行场景')
    const firstStep = page.locator('.node:first-child[aria-current]')
    await page.goto(url + '#L1')
    await page.locator('dialog .hot').first().waitFor()
    assert.equal(await page.locator('dialog .hot .number').first().textContent(), '1')
    await button('关闭').click()
    await steps.first().waitFor()
    const source = readFileSync(new URL('../fixtures/agent-119/index.ts', import.meta.url), 'utf8')
    const lines = await page.locator('.code-line code').allTextContents()
    assert.equal(lines.length, 119)
    assert.equal(lines.join('\n') + '\n', source)
    // All examples and edits should work without even a localhost connection.
    await page.context().setOffline(true)
    await button('源码导读').click()
    await page.locator('.outline button').last().click()
    assert.equal(await page.locator('dialog .hot .number').last().textContent(), '119')
    await page.keyboard.press('Escape')
    assert.equal(await steps.count(), 8)
    await decision.click()
    assert.equal(await map.locator('.meter b').innerText(), '1')
    assert.equal(await page.locator('.hot .number').first().textContent(), '68')
    assert.equal(await activeEdge('feedback').count(), 0)
    await decision.click()
    assert.equal(await map.locator('.meter b').innerText(), '2')
    assert.equal(await activeEdge('feedback').count(), 1)
    assert.equal(await steps.nth(5).getAttribute('aria-current'), 'step')
    await map.getByRole('button', { name: /上下文/ }).click()
    await button('下一步').click()
    assert.match(await body.innerText(), /search_notes/)
    await page.keyboard.press('ArrowLeft')
    assert.equal(await page.locator('.hot .number').first().textContent(), '61')
    await button('自动播放').click()
    await page.locator('.node:nth-child(2)[aria-current]').waitFor({ timeout: 7000 })
    await button('暂停播放').click()
    await page.getByRole('button', { name: /消息列表/ }).click()
    await steps.nth(3).click()
    assert.equal(await body.locator('.fact').count(), 2)
    assert.doesNotMatch((await body.textContent()) ?? '', /12 套/)
    await steps.nth(4).click()
    assert.equal(await body.locator('.fact').count(), 4)
    assert.match(await body.innerText(), /12 套/)
    await button('JSON').click()
    const [request, reply] = JSON.parse(await body.innerText())
    assert.equal(request.tool_calls[0].id, reply.tool_call_id)
    await steps.last().click()
    const result = JSON.parse(await body.innerText())
    assert.equal(await activeEdge('proposal').count(), 1)
    assert.equal(result.calls, 2)
    assert.match(result.proposal.title, /12 套/)
    assert.deepEqual(result.proposal.sourceIds, ['n1'])

    await button('编辑输入').click()
    await page.getByLabel(/历史原话/).fill('北辰试单先做 30 套，改成 17 套。')
    await button('运行示例').click()
    await firstStep.waitFor()
    await steps.last().click()
    assert.match(await body.innerText(), /联系仓库备货 17 套/)
    await button('编辑输入').click()
    await page.getByRole('checkbox', { name: '检索原话' }).uncheck()
    await button('运行示例').click()
    await firstStep.waitFor()
    await steps.last().click()
    assert.match(await body.innerText(), /未授权/)
    assert.equal(await steps.count(), 3)
    assert.equal(await map.locator('.act').isDisabled(), true)
    assert.equal(await map.locator('[data-edge="direct"].tip-error').count(), 1)
    assert.equal(await activeEdge('request').count(), 0)
    for (const [i, expected] of [
      /订花.*8 束/,
      /北辰最终为 12 套/,
      /买电池/,
      /多个数量/,
      /没有找到/,
      /未授权/,
      /超过工具调用上限/,
    ].entries()) {
      await scenario.selectOption(String(i + 1))
      await firstStep.waitFor()
      await steps.last().click()
      assert.match(await body.innerText(), expected)
      if (i === 0) assert.equal(await activeEdge('direct').count(), 1)
    }
    assert.equal(await map.locator('[data-edge="limit"].tip-error').count(), 1)
    assert.equal(await activeEdge('feedback').count(), 1)
    assert.equal(await page.locator('.hot .number').first().textContent(), '114')
    await scenario.selectOption('0')
    await firstStep.waitFor()
    await steps.last().click()
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await page.waitForFunction(() => {
        const rect = document.querySelector('.node[aria-current]')!.getBoundingClientRect()
        return rect.right <= innerWidth && rect.left >= 0
      })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      assert.ok(
        await map
          .locator('.phase')
          .evaluateAll((buttons) =>
            buttons.every((b) => b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight),
          ),
      )
      await button('源码导读').click()
      await page.getByLabel('选择代码章节').selectOption('0')
      assert.equal(await page.locator('dialog .hot .number').first().textContent(), '1')
      await button('关闭').click()
    }
    assert.deepEqual(errors, [])
    console.log('119 行源码一致，8 个场景、循环图跳转与退出分支、修改原话、消息回放和窄屏导读通过。')
  } finally {
    await browser.close()
  }
} finally {
  await app.close()
}
