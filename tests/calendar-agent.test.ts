import assert from 'node:assert/strict'
import test from 'node:test'
import { InvalidOutput, localModel, prompt, runAgent, tools, type Model } from '@nota/agent'
import { noteTools } from '@nota/agent/catalog'

// Tuesday 10:00 in Shanghai. Next Wednesday falls in the next calendar year.
const now = new Date('2026-12-29T02:00:00Z')
const input = '下周三下午三点约张总吃饭，提前一天提醒我。'
const system = prompt('candidate')
const ask = (text: string, date = now, model = localModel()) =>
  runAgent(text, system, model, async () => [], { now: date })
const name = 'create_calendar_event'
const args = { title: '约张总吃饭', source_ids: [] }
const insist =
  (data: object, tool = name): Model =>
  async () => ({
    message: {
      tool_calls: [
        { id: 'test', type: 'function', function: { name: tool, arguments: JSON.stringify(data) } },
      ],
    },
  })

test('日程 · 上海时间下周三约饭，提前一天仅写入待确认的日程提议', async () => {
  const path: string[] = []
  const result = await runAgent(input, system, localModel(), async () => [], {
    now,
    tools: [name],
    path,
  })
  const draft = {
    title: '约张总吃饭',
    sourceIds: [],
    calendar: {
      startAt: '2027-01-06T07:00:00.000Z',
      endAt: '2027-01-06T08:00:00.000Z',
      alarmMinutesBefore: 1440,
    },
  }
  assert.deepEqual(result.proposal, draft)
  assert.deepEqual(result.events, [{ tool: name, ...draft }])
  assert.deepEqual(path, ['model', name])
  assert.match(result.summary, /待确认.*15:00.*16:00.*上海时间.*默认一小时.*提前 1 天提醒/)
  assert.equal(result.calls, 1)
  assert.deepEqual((await ask(input, now, insist(args))).proposal, draft)
  assert.deepEqual(
    (await ask('请把下周三下午三点约张总吃饭添加到 Apple 日历，提前一天提醒我。')).proposal,
    draft,
  )
})

test('日程 · 上海周一零点换周，明确结束时间和间隔优先', async () => {
  const sunday = await ask(input, new Date('2026-12-27T15:59:59Z'))
  const monday = await ask(input, new Date('2026-12-27T16:00:00Z'))
  assert.equal(sunday.proposal?.calendar?.startAt, '2026-12-30T07:00:00.000Z')
  assert.equal(monday.proposal?.calendar?.startAt, '2027-01-06T07:00:00.000Z')
  const range = await ask('帮我把明天下午两点到四点半的项目复盘写入日历，提前十五分钟提醒我。')
  assert.equal(range.proposal?.title, '项目复盘')
  assert.deepEqual(range.proposal?.calendar, {
    startAt: '2026-12-30T06:00:00.000Z',
    endAt: '2026-12-30T08:30:00.000Z',
    alarmMinutesBefore: 15,
  })
  assert.doesNotMatch(range.summary, /默认/)
  assert.deepEqual((await ask('在日历上添加明晚八点的聚餐，不用提醒我。')).proposal?.calendar, {
    startAt: '2026-12-30T12:00:00.000Z',
    endAt: '2026-12-30T13:00:00.000Z',
  })
  for (const directive of [
    '记在日历里',
    '存入日历',
    '安排到日程表上',
    '添加到 Mac 日历',
    '加入 macOS 日历',
  ]) {
    const meeting = await ask('请把明天下午三点的项目复盘' + directive)
    assert.equal(meeting.proposal?.title, '项目复盘')
    assert.equal(meeting.proposal?.calendar?.startAt, '2026-12-30T07:00:00.000Z')
  }
  const dated = await ask('创建日程：2027年1月5日 09:00-11:30 查验货物，提前半小时提醒我。')
  assert.deepEqual(dated.proposal?.calendar, {
    startAt: '2027-01-05T01:00:00.000Z',
    endAt: '2027-01-05T03:30:00.000Z',
    alarmMinutesBefore: 30,
  })
})

test('日程 · 缺时刻、过去、重复、冲突及无法核实的提醒均先追问', async () => {
  assert.match((await ask('下周三下午约张总吃饭，提前一天提醒我。')).summary, /几点开始/)
  for (const text of [
    '下周三下午约张总吃饭，提前一天提醒我。',
    '加入日历：下午三点约张总吃饭',
    '加入日历：明天三点约张总吃饭',
    '加入日历：今天上午9点会面',
    '加入日历：明天上午9点会面，提前一天提醒我',
    '加入日历：明天下午3点或后天下午3点会面',
    '加入日历：明天9:00或10:00会面',
    '加入日历：明天15:00到14:00会面',
    '加入日历：下下周三下午3点会面',
    '加入日历：大后天下午3点会面',
    '加入日历：2027年2月29日上午9点会面',
    '加入日历：明天上午9点会面，持续两小时',
    '加入日历：明天上午9点会面，四十五分结束',
    '加入日历：明天下午三点到五会面',
    '加入日历：明天下午三点到傍晚会面',
    '加入日历：明天上午9点会面，全天',
    '加入日历：明天上午9点会面，一周后再开一次',
    '加入日历：明天18:60会面',
    '加入日历：每周三下午三点会面',
    '加入日历：下周三下午三点会面，以后每周重复',
    '下周三下午三点约张总吃饭，提前一个工作日提醒我',
    '下周三下午三点约张总吃饭，提前一周提醒我',
    '下周三下午三点约张总吃饭，提前0分钟提醒我',
    '下周三下午三点约张总吃饭，提前1.5小时提醒我',
    '下周三下午三点约张总吃饭，提前一天提醒我，再提前十分钟提醒我',
  ]) {
    for (const model of [localModel(), insist(args)]) {
      const result = await ask(text, now, model)
      assert.equal(result.proposal, undefined, text)
      assert.deepEqual(result.events, [], text)
      assert.match(result.summary, /请|是否/, text)
    }
  }
})

test('工具校验 · 时间、权限、拒绝意图及来源不能靠模型改写', async () => {
  assert.equal(noteTools.find((tool) => tool.id === name)?.access, 'propose')
  assert.ok(system.includes(name))
  const schema = tools.find((tool) => tool.function.name === name)!.function.parameters
  assert.deepEqual(schema.required, ['title', 'source_ids'])
  assert.equal(schema.additionalProperties, false)
  await assert.rejects(
    runAgent(input, system, localModel(), async () => [], {
      now,
      tools: ['set_reminder', 'create_todo'],
    }),
    /未授权/,
  )
  for (const extra of [
    { startAt: '2030-01-01T00:00:00Z' },
    { alarmMinutesBefore: 55 },
    { source_ids: ['fake'] },
  ])
    await assert.rejects(ask(input, now, insist({ ...args, ...extra })), InvalidOutput)
  for (const text of [
    '明天下午三点开会，别写入日历。',
    '只做记录，明天上午9点约张总吃饭，提前一天提醒我。',
    '下周三下午三点约张总吃饭，不用提前一天提醒我。',
    '明天下午三点约张总吃饭，加入日历并发送邀请。',
  ]) {
    for (const model of [localModel(), insist(args)]) {
      assert.equal((await ask(text, now, model)).proposal, undefined, text)
    }
  }
  const calendar = '明天下午3点开会，写入日历。'
  assert.equal((await ask(calendar, now, insist(args, 'create_todo'))).proposal, undefined)
  assert.equal(
    (await ask(calendar, now, insist({ ...args, time: '明天下午3点' }, 'set_reminder'))).proposal,
    undefined,
  )
  for (const text of ['明天下午三点开会。', '提醒我明天下午三点和张总吃饭。']) {
    assert.equal((await ask(text)).events[0].tool, 'set_reminder')
    assert.equal((await ask(text, now, insist(args))).proposal, undefined)
  }
  const todo = await ask('帮我建一条明天上午9点和张总开会的待办。')
  assert.equal(todo.events[0].tool, 'create_todo')
})
