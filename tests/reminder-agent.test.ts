import assert from 'node:assert/strict'
import test from 'node:test'
import { findTime, localModel, reminderProposal, reminderTime, runAgent } from '@nota/agent'

// 12 月 31 日上海时间 16:30，跨年、过期判断不依赖测试机器的时区和时钟。
const now = new Date('2026-12-31T08:30:00.000Z')
const draft = { title: '和合伙人开会', sourceIds: [] }

test('合伙人晚上 10 点开会 · 按上海时间待确认，过时不自动改到明天', () => {
  const input = '合伙人晚上 10 点开会。'
  const remindAt = '2026-12-31T14:00:00.000Z'
  assert.equal(findTime(input), '晚上 10 点')
  assert.equal(findTime('小明 晚上十点开会'), '晚上十点')
  assert.equal(reminderTime('今晚22:00开会', now), remindAt)
  assert.equal(reminderTime('明天提醒我晚上十点开会', now), '2027-01-01T14:00:00.000Z')
  assert.deepEqual(reminderProposal('明 天 晚上十点开会', '明天晚上十点', now, draft), {
    ...draft,
    remindAt: '2027-01-01T14:00:00.000Z',
  })
  assert.deepEqual(reminderProposal(input, '晚上10点', now, draft), { ...draft, remindAt })
  for (const time of [remindAt, '2026-12-31T14:01:00.000Z']) {
    const result = reminderProposal(input, '晚上10点', new Date(time), draft)
    assert.ok('question' in result && !('remindAt' in result))
  }
})

test('明天去吉林卖西红柿 · 跨年、中文时刻、半点和 24 小时制', () => {
  const cases = [
    ['今晚十点', '2026-12-31T14:00:00.000Z'],
    ['明天上午九点半', '2027-01-01T01:30:00.000Z'],
    ['明早六点零五分', '2026-12-31T22:05:00.000Z'],
    ['明天凌晨零点', '2026-12-31T16:00:00.000Z'],
    ['明天 08:30', '2027-01-01T00:30:00.000Z'],
    ['明天下午两点十五分', '2027-01-01T06:15:00.000Z'],
    ['明 天 晚上十点', '2027-01-01T14:00:00.000Z'],
    ['后　天 ２２：００', '2027-01-02T14:00:00.000Z'],
    ['后天 ２３：５９', '2027-01-02T15:59:00.000Z'],
    ['后天中午十二点', '2027-01-02T04:00:00.000Z'],
  ]
  for (const [clock, utc] of cases) {
    const input = '提醒我' + clock + '买去吉林的机票。'
    assert.equal(findTime(input), clock)
    assert.equal(reminderTime(input, now), utc)
  }
  assert.equal(reminderTime('明天要去吉林卖西红柿，需要买机票。', now), undefined)
})

test('缺少具体时刻、多个时间、非法或未支持的日期不擅自设提醒', () => {
  for (const input of [
    '周五提醒我收钱',
    '周五晚上十点开会',
    '十点和合伙人开会',
    '今晚九点或十点开会',
    '明天 08:00 改成后天 09:00',
    '明 天或后 天晚上十点开会',
    '会议时间不是晚上十点',
    '并非明天 22:00 开会',
    '别在晚上十点提醒我',
    '不要在明天上午九点通知我',
    '明天 24:00',
    '明天上午9点60分',
    '明天18:60',
    '后天下午10点',
    '每晚十点',
    '过两天晚上10点提醒我收货',
    '三天后晚上十点开会',
    '一周后晚上十点开会',
    '下个月晚上十点开会',
    '再过 5 天晚上 10 点收尾款',
    '1月5日晚上十点',
    '2027-01-05 22:00',
    '晚上十点开会，提前十分钟提醒我',
  ]) {
    assert.equal(findTime(input), undefined, input)
    assert.equal(reminderTime(input, now), undefined, input)
  }
})

test('阻止模型凭空补时间、改日期或把只记录和普通待办变成提醒', () => {
  for (const [input, quote] of [
    ['提醒我和合伙人开会', '晚上十点'],
    ['明天和合伙人开会', ''],
    ['明天晚上十点开会', '今天晚上十点'],
    ['明 天 晚上十点开会', '晚上十点'],
    ['会议时间不是晚上十点', '晚上十点'],
    ['晚上十点开会', '晚上九点'],
    ['晚上十点开会，别提醒我', '晚上十点'],
    ['不需要提醒，晚上十点开会', '晚上十点'],
    ['只做记录，晚上十点开会', '晚上十点'],
    ['晚上十点开会，只查历史，不设提醒', '晚上十点'],
    ['晚上十点开会，只记一下', '晚上十点'],
    ['帮我创建一条晚上十点开会的待办', '晚上十点'],
    ['晚上十点开会，只要待办', '晚上十点'],
  ]) {
    const result = reminderProposal(input, quote, now, draft)
    assert.ok('question' in result && !('remindAt' in result), input)
  }
})

test('否定提醒与待办时只记录，限制对外联系仍能拟定个人任务', async () => {
  const submit = (text: string) => runAgent(text, '测试', localModel(), async () => [], { now })
  for (const text of [
    '不需要提醒，晚上10点开会。',
    '只做记录，今晚十点和合伙人开会。',
    '明天晚上十点开会，我不想收到提醒。',
    '明天22:00开会，只想写个笔记。',
    '晚上十点开会，不要待办，也不要提醒。',
    '晚上十点开会，不要一个待办，也不要提醒。',
    '晚上十点开会，不需要普通待办，别提醒我。',
    '只要待办，不要提醒。',
    '晚上十点开会，只做记录，不要提醒。',
    '明天去吉林卖西红柿，不需要买机票。',
  ]) {
    const result = await submit(text)
    assert.equal(result.proposal, undefined, text)
    assert.deepEqual(result.events, [], text)
  }
  for (const text of ['别联系合伙人，提醒我晚上十点开会。', '提醒我不要忘记晚上十点开会。']) {
    assert.equal((await submit(text)).proposal?.remindAt, '2026-12-31T14:00:00.000Z', text)
  }
  const todo = await submit('帮我建一条联系司机的待办，先别发消息。')
  assert.match(todo.proposal!.title, /联系司机/)
  assert.equal(todo.proposal?.remindAt, undefined)
  const constraint = await submit('帮我建一条不要通知经理的待办。')
  assert.equal(constraint.proposal?.title, '不要通知经理')
})

test('明确只要待办时保留原话里的日期和时刻，不允许改做提醒', async () => {
  for (const text of [
    '明天22:00开会，要待办不要提醒',
    '明天22:00开会，只要待办，不要提醒。',
    '明天22:00开会，帮我建一条待办，别提醒我。',
    '不要提醒，帮我创建一条明天22:00开会的待办。',
  ]) {
    const result = await runAgent(text, '测试', localModel(), async () => [], { now })
    assert.deepEqual(result.proposal, { title: '明天22:00开会', sourceIds: [] }, text)
    assert.deepEqual(
      result.events.map((event) => event.tool),
      ['create_todo'],
    )
    assert.ok('question' in reminderProposal(text, '明天22:00', now, draft))
  }
  await assert.rejects(
    runAgent('明天22:00开会，只要待办，不要提醒。', '测试', localModel(), async () => [], {
      now,
      tools: ['set_reminder'],
    }),
    /未授权/,
  )
})

test('工具执行前复核原话，即使模型坚持调用也不能忽略拒绝', async () => {
  for (const name of ['create_todo', 'set_reminder']) {
    const args = {
      title: '收尾款',
      source_ids: [],
      ...(name === 'set_reminder' && { time: '晚上十点' }),
    }
    const call = {
      id: 'wrong',
      type: 'function' as const,
      function: { name, arguments: JSON.stringify(args) },
    }
    for (const text of [
      '只做记录，晚上十点收尾款。',
      '晚上十点收尾款，只想写个笔记。',
      '晚上十点收尾款，不想收到提醒。',
      '只要待办，不要提醒。',
    ]) {
      const result = await runAgent(
        text,
        '测试',
        async () => ({ message: { tool_calls: [call] } }),
        async () => [],
        { now },
      )
      assert.equal(result.proposal, undefined, text)
      assert.deepEqual(result.events, [], text)
    }
  }
})
