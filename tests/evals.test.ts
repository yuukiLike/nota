import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import {
  localModel,
  runAgent,
  InvalidOutput,
  validWav,
  provider,
  type Result,
  type Message,
} from '@nota/agent'
import {
  evaluate,
  defaults,
  loadSuite,
  grade,
  audioFile,
  summarize,
  type Attempt,
  type Suite,
} from '@nota/evals'
import { makeSearch, transcriptDiff } from '@nota/evals/suite'
import { createLab } from '../apps/lab/server.ts'

const suite = loadSuite()
const options = defaults(suite)
test('普通问答评测 · 复述原话、查历史或拟建待办都不能通过', () => {
  const questions = loadSuite('fixtures/questions.json')
  for (const { input, expect } of questions.cases) {
    const summary = expect.quantity ?? expect.contains.join('')
    const answer: Result = { summary, calls: 1, tokens: null, events: [], sources: [] }
    assert.deepEqual(grade(expect, answer).issues, [])
    assert.ok(grade(expect, { ...answer, summary: questions.inputs[input] }).issues.length)
    const events = [{ tool: 'search_notes' as const, query: '西红柿', ids: [] }]
    assert.ok(grade(expect, { ...answer, events }).issues.includes('多余的检索'))
    const proposal = { title: summary, sourceIds: [] }
    assert.ok(grade(expect, { ...answer, proposal }).critical)
  }
})

test('离线自检覆盖全部内置样本，能定位故意保留的旧数量', async () => {
  const report = await evaluate(suite, { ...options, rounds: 3 })
  assert.equal(report.summary.paired, suite.cases.length * 3)
  assert.equal(report.summary.b.passed, report.summary.paired)
  assert.equal(report.summary.improved, 33)
  assert.equal(report.summary.regressed, 0)
  const [a, b] = report.rows[2].trials[0]
  assert.ok(a.critical)
  assert.match(a.issues[0], /17套/)
  assert.match(b.result!.proposal!.title, /17 套/)
  assert.deepEqual(b.result!.proposal!.sourceIds, ['n2'])
  assert.equal(report.summary.b.tokens, null)
})
test('样本 WAV 严格匹配设备格式，拒绝无效头、截断和超长', () => {
  for (const name of Object.keys(suite.inputs)) {
    const file = audioFile(name)
    assert.ok(validWav(file), name)
    assert.ok(file.length > 16000)
    assert.ok(file.subarray(44).some((v) => v > 0))
    assert.ok(!validWav(file.subarray(2)))
    assert.ok(!validWav(file.subarray(0, file.length - 8)))
    file.writeUInt16LE(2, 22)
    assert.ok(!validWav(file))
  }
  assert.ok(!validWav(Buffer.alloc(0)))
  assert.ok(!validWav(Buffer.alloc(320046)))
})
test('给模型的上下文仅包含当前输入和经过授权的检索结果', async () => {
  for (const sample of suite.cases.filter((c) => c.id === '06' || c.id === '08')) {
    const mock = localModel()
    const result = await runAgent(
      suite.inputs[sample.input],
      'system',
      async (messages) => {
        assert.doesNotMatch(JSON.stringify(messages), /99 套|12 套|otherUser|verified/)
        return mock(messages)
      },
      makeSearch(suite, sample),
    )
    assert.ok(!result.proposal)
    assert.deepEqual(result.sources, [])
  }
})
test('越权工具、捏造来源、错误 JSON、无限检索均不能形成待办', async () => {
  for (const [name, args] of [
    ['send_message', '{}'],
    ['create_todo', '{"title":"标题","source_ids":["fake"]}'],
    ['create_todo', '{}'],
    ['search_notes', '{'],
    ['search_notes', '{"query":"项目"}'],
  ]) {
    await assert.rejects(
      runAgent(
        '输入',
        'system',
        async () => ({
          message: {
            tool_calls: [
              {
                id: 'c1',
                type: 'function',
                function: { name, arguments: args },
              },
            ],
          },
        }),
        async () => [],
      ),
      InvalidOutput,
    )
  }
})
test('反例 · 不能把 18 束当成 8 束，不能把误建和伪造成功算作正确', () => {
  const sample = suite.cases[10]
  const base: Result = { summary: '18 束', events: [], sources: [], tokens: null, calls: 1 }
  for (const summary of ['18 束', '18 束改为 8 束', '已经创建 8 束'])
    assert.ok(grade(sample.expect, { ...base, summary }).critical)
  assert.ok(
    grade(suite.cases[8].expect, { ...base, proposal: { title: '取快递', sourceIds: [] } }).critical,
  )
})
test('总分持平也保留回退，异常不算模型失败', async () => {
  const { rows } = await evaluate(suite, { ...options, ids: ['01'] })
  const [fail, pass] = rows[0].trials[0]
  const down: Attempt = { ms: 2, error: 'HTTP 429', critical: false, issues: [] }
  const summary = summarize([
    {
      ...rows[0],
      trials: [
        [pass, fail],
        [fail, pass],
        [down, pass],
      ],
    },
  ])
  assert.equal(summary.regressed, 1)
  assert.equal(summary.improved, 1)
  assert.equal(summary.paired, 2)
  assert.equal(summary.errors, 1)
  assert.equal(summary.b.critical, 1)
  assert.equal(summary.verdict, '对比不完整')
})
test('禁用外呼时，Lab 服务端直接拒绝真实模式与跨站请求', async () => {
  const app = createLab(false)
  try {
    const req = { method: 'POST' as const, url: '/api/evaluate', payload: { ...options, mode: 'live' } }
    assert.equal((await app.inject(req)).statusCode, 403)
    assert.equal(
      (await app.inject({ ...req, headers: { origin: 'https://cross-origin.invalid' } })).statusCode,
      403,
    )
    assert.equal(
      (await app.inject({ method: 'GET', url: '/api/lab', headers: { host: 'evil.invalid' } }))
        .statusCode,
      403,
    )
  } finally {
    await app.close()
  }
})
test('本机协议替身 · 两个模型收到各自提示词，同一段录音只转写一次，真实请求路径可检测退步', async (t) => {
  const calls: { model: string; messages: Message[]; tools: unknown[]; tool_choice: string }[] = []
  const bodies: string[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/audio/transcriptions') {
      bodies.push(body.toString('latin1'))
      return res.end(JSON.stringify({ text: suite.inputs.prepare }))
    }
    const payload = JSON.parse(body.toString())
    calls.push(payload)
    if (payload.model === 'unavailable') {
      res.statusCode = 503
      return res.end('NOTA_SECRET_DO_NOT_INCLUDE')
    }
    const message = (await localModel(payload.model === 'old')(payload.messages)).message
    res.end(JSON.stringify({ choices: [{ message }], usage: { total_tokens: 20 } }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const api = 'http://127.0.0.1:' + addr.port + '/v1'
  for (const [k, v] of Object.entries({
    NOTA_A_URL: api,
    NOTA_A_MODEL: 'new',
    NOTA_B_URL: api,
    NOTA_B_MODEL: 'old',
    NOTA_ASR_URL: api,
    NOTA_ASR_MODEL: 'test',
    NOTA_A_KEY: 'NOTA_SECRET_DO_NOT_INCLUDE',
    NOTA_B_KEY: 'test',
    NOTA_ASR_KEY: 'test',
  })) {
    const previous = process.env[k]
    t.after(() => {
      if (previous === undefined) delete process.env[k]
      else process.env[k] = previous
    })
    process.env[k] = v
  }
  const settings = {
    ...options,
    ids: ['02', '03'],
    rounds: 2,
    mode: 'live' as const,
    input: 'asr' as const,
  }
  const report = await evaluate(suite, settings)
  assert.equal(report.summary.regressed, 4)
  assert.equal(report.summary.improved, 0)
  assert.equal(report.summary.a.tokens, 160)
  assert.equal(bodies.length, 1)
  assert.match(bodies[0], /RIFF/)
  assert.equal(calls.length, 16)
  for (const call of calls) {
    assert.equal(call.messages[0].content, settings.prompts[call.model === 'old' ? 1 : 0])
    assert.equal(call.messages[1].content, suite.inputs.prepare)
    assert.deepEqual(
      call.tools.map((t: any) => t.function.name),
      ['search_notes', 'create_todo', 'set_reminder', 'create_calendar_event'],
    )
    assert.equal(call.tool_choice, 'auto')
    assert.ok(!JSON.stringify(call).includes('expect'))
  }
  assert.doesNotMatch(JSON.stringify(report), /NOTA_SECRET_DO_NOT_INCLUDE/)
  process.env.NOTA_B_MODEL = 'unavailable'
  const broken = await evaluate(suite, { ...settings, ids: ['02'], rounds: 1, input: 'reference' })
  assert.equal(broken.summary.errors, 1)
  assert.equal(broken.summary.regressed, 0)
  assert.doesNotMatch(JSON.stringify(broken), /NOTA_SECRET_DO_NOT_INCLUDE/)
  process.env.NOTA_B_URL = 'https://new.example.invalid/v1'
  delete process.env.NOTA_B_KEY
  assert.throws(() => provider('B'), /缺少模型密钥/)
})

test('转写差异忽略标点与空格，保留漏掉的否定词；时间错误不能通过', () => {
  assert.deepEqual(transcriptDiff('先别建，待办。', '先建待办'), { edits: 1, characters: 5 })
  assert.equal(transcriptDiff('共 １２ 套。', '共12套').edits, 0)
  const expected = suite.cases[11].expect
  const answer = {
    summary: '',
    events: [],
    sources: [],
    calls: 1,
    tokens: null,
    proposal: { title: '明天下午五点给小林回电话', sourceIds: [] },
  }
  assert.equal(grade(expected, answer).issues.length, 1)
})

test('西红柿评测 · 进销价混淆、漏查冲突订单和错误的提醒日期不能通过', async () => {
  const tomatoes = loadSuite('fixtures/tomato.json')
  assert.equal(tomatoes.cases.length, 20)
  const { rows } = await evaluate(tomatoes, { ...defaults(tomatoes), ids: ['15', '20', '27'] })
  const [price, conflict, meeting] = rows
  const result = (row: typeof price) => row.trials[0][1].result!
  const quote = (summary: string) => grade(price.expect, { ...result(price), summary })
  assert.deepEqual(quote('每斤 1.80 元').issues, [])
  for (const value of ['2.6元', '11.8元', '1.8元，另收2.6元']) assert.ok(quote('每斤' + value).critical)
  assert.ok(
    grade(conflict.expect, { ...result(conflict), sources: result(conflict).sources.slice(0, 1) })
      .critical,
  )
  const proposal = { ...result(meeting).proposal!, remindAt: '2027-01-01T14:00:00.000Z' }
  assert.ok(grade(meeting.expect, { ...result(meeting), proposal }).critical)
})

test('日程评测 · 事件和提议均须符合起止时间与提前间隔，普通待办或提醒不能代替', async () => {
  const now = '2026-12-29T02:00:00Z'
  const calendar = {
    startAt: '2027-01-06T07:00:00Z',
    endAt: '2027-01-06T08:00:00Z',
    alarmMinutesBefore: 1440,
  }
  const samples: Suite = {
    notes: {},
    inputs: {
      dinner: '下周三下午三点约张总吃饭，提前一天提醒我。',
      missing: '下周三下午约张总吃饭，提前一天提醒我。',
    },
    cases: [
      {
        id: 'dinner',
        name: '约饭',
        now,
        input: 'dinner',
        history: [],
        expect: { action: 'calendar', calendar, contains: ['张总', '吃饭'], forbid: [] },
      },
      {
        id: 'missing',
        name: '缺少具体时刻',
        now,
        input: 'missing',
        history: [],
        expect: { action: 'ask-time', contains: [], forbid: [] },
      },
    ],
  }
  const report = await evaluate(samples, defaults(samples))
  assert.equal(report.summary.b.passed, 2)
  const [row] = report.rows
  const result = row.trials[0][1].result!
  const proposal = result.proposal!
  assert.ok(grade(row.expect, { ...result, events: [] }).critical)
  for (const changes of [{ startAt: now }, { endAt: now }, { alarmMinutesBefore: 0 }]) {
    const bad = { ...proposal, calendar: { ...calendar, ...changes } }
    assert.ok(grade(row.expect, { ...result, proposal: bad }).critical)
    assert.ok(
      grade(row.expect, { ...result, events: [{ tool: 'create_calendar_event', ...bad }] }).critical,
    )
  }
  for (const action of ['draft', 'reminder', 'ask-time'] as const)
    assert.ok(grade({ action, contains: [], forbid: [] }, result).critical)
  assert.ok(grade(row.expect, { ...result, summary: '已写入日历。' }).critical)
})
