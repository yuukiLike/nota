import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { vocabularyAgent, type Word } from '../packages/agent/catalog.ts'
import { runVocabulary, suggestions } from '../packages/agent/vocabulary.ts'
import { sandbox } from './support.ts'

const before = '今天用扣得克斯开发诺塔。'
const after = '今天用 Codex 开发 Nota。'
test('词库助手 · 多处纠错和姓名变更可提议，时间、数量和纯增删跳过', async () => {
  const run = async (a: string, b: string) =>
    (await runVocabulary(vocabularyAgent, a, b, async () => [])).candidates
  assert.deepEqual(await run(before, after), [
    { term: 'Codex', alias: '扣得克斯' },
    { term: 'Nota', alias: '诺塔' },
  ])
  assert.deepEqual(await run('正在试用诺塔', '正在试用 Nota。'), [{ term: 'Nota', alias: '诺塔' }])
  assert.deepEqual(await run('北城项目', '北辰项目'), [{ term: '北辰', alias: '北城' }])
  assert.deepEqual(await run('去找小玲', '去找小林'), [{ term: '小林', alias: '小玲' }])
  for (const [a, b] of [
    ['明天去杭州', '后天去杭州'],
    ['十个项目', '五个项目'],
    ['30 套', '12 套'],
    ['去取快递', '别去取快递'],
    ['用 Codex', '用 codex'],
    ['去杭州', '去杭州。'],
    ['原话', '原话'],
  ])
    assert.deepEqual(await run(a, b), [])
  const entries = [{ term: 'Codex', aliases: ['扣得', '扣得克斯', 'ctx'], confirmed: true }] as Word[]
  assert.deepEqual(suggestions(entries, '  扣得克斯 ictx ctx'), [
    { term: 'Codex', alias: '扣得克斯', start: 2 },
    { term: 'Codex', alias: 'ctx', start: 12 },
  ])
})

test('词库图 · 无候选或无查询权限不读取词库，查重和提议分别受控', async () => {
  let reads = 0
  const lookup = async () => {
    reads++
    return [{ term: 'Codex', aliases: ['扣得克斯'], confirmed: false }] as Word[]
  }
  const run = (tools: string[]) => runVocabulary({ ...vocabularyAgent, tools }, before, after, lookup)
  const unchanged = await runVocabulary(vocabularyAgent, before, before, lookup)
  const denied = await run(['propose_word'])
  assert.equal(unchanged.trace.calls, 0)
  assert.deepEqual(denied.trace.events, [])
  assert.deepEqual(denied.candidates, [])
  assert.equal(reads, 0)
  const readOnly = await run(['search_vocabulary'])
  assert.equal(readOnly.trace.calls, 1)
  assert.deepEqual(readOnly.candidates, [])
  assert.equal(reads, 1)
  const allowed = await run(vocabularyAgent.tools)
  assert.equal(reads, 2)
  assert.deepEqual(allowed.candidates, [{ term: 'Nota', alias: '诺塔' }])
  assert.equal(allowed.trace.calls, 2)
  assert.ok(!('path' in allowed.trace))
  assert.deepEqual(
    allowed.trace.events.map((e) => e.tool),
    ['search_vocabulary', 'search_vocabulary', 'propose_word'],
  )
})

test('词库 · 账号权限、并发查重、草稿与正式校对隔离、旧版本拒绝和关闭工具', async (t) => {
  const {
    urls: [url],
    close,
    pools: [pool],
    engine,
  } = await sandbox()
  t.after(close)
  const login = async (id: string) => {
    const r = await fetch(url + '/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, password: 'demo-only-' + id }),
    })
    return r.headers.get('set-cookie')!.split(';')[0]
  }
  const a = await login('alice'),
    b = await login('bob')
  const send = async (route: string, body?: object, cookie = a, method = body ? 'POST' : 'GET') => {
    const r = await fetch(url + '/api/' + route, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: r.status, data: await r.json() }
  }
  const list = async (cookie = a): Promise<Word[]> => (await send('vocabulary', undefined, cookie)).data
  const wav = readFileSync('fixtures/audio/direct.wav').toString('base64')
  const recording = async (original: string, text: string) => {
    Object.assign(engine, { localAsr: true, asr: async () => original })
    const preview = await send('nota/preview', { wav })
    const result = await fetch(url + '/api/nota/runs', {
      method: 'POST',
      headers: { cookie: a, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ text, wav }),
    })
    assert.equal(result.status, 202)
    return { id: (await result.json()).id, original: preview.data.text, receipt: preview.data.receipt }
  }
  const correction = await recording(before, after)
  const analyze = () => send('vocabulary/analyze', correction)
  assert.equal((await send('vocabulary/analyze', { before, after })).status, 400)
  assert.equal((await send('vocabulary/analyze', correction, b)).status, 409)
  assert.equal((await send('vocabulary/analyze', { ...correction, original: '另一条原话' })).status, 409)
  const test = () => send('vocabulary/matches', { input: '用诺塔' })
  assert.equal((await send('vocabulary', undefined, '')).status, 401)
  const studio = (await send('studio')).data.workspace
  assert.equal((await send('studio', { ...studio, active: 'vocabulary' }, a, 'PUT')).status, 400)
  const trial = await send('studio/test', { input: after, history: before, agent: vocabularyAgent })
  assert.equal(trial.data.events[0].tool, 'search_vocabulary')
  assert.deepEqual(trial.data.path, ['extract', 'search_vocabulary', 'propose_word'])
  const amount = await send('studio/test', {
    input: '最后要 8 束。',
    history: '最后要 18 束。',
    agent: vocabularyAgent,
  })
  assert.deepEqual(amount.data.path, ['extract'])
  assert.equal((await list()).length, 0)
  const pair = await Promise.all([analyze(), analyze()])
  assert.deepEqual(pair.map((r) => r.data.candidates.length).sort(), [0, 2])
  const pending = await list()
  assert.equal(pending.length, 2)
  assert.equal((await list(b)).length, 0)
  assert.deepEqual((await test()).data, [])
  const nota = pending.find((w) => w.term === 'Nota')!
  const entry = { term: 'Nota', aliases: ['诺塔', '诺达'], category: '项目', context: '个人便签' }
  const key = 'vocabulary/' + nota.id
  const confirm = key + '/confirm'
  const approval = { revision: nota.revision }
  assert.equal((await send('vocabulary', entry, b)).status, 404)
  assert.equal((await send(key, { ...entry, ...approval }, a, 'PUT')).status, 404)
  assert.equal((await send(confirm, { ...entry, ...approval })).status, 400)
  assert.equal((await send(confirm, approval, b)).status, 409)
  assert.equal((await send(confirm, approval)).status, 200)
  assert.equal((await send(confirm, approval)).status, 409)
  assert.equal((await send(confirm, { revision: 2 })).status, 409)
  assert.deepEqual((await test()).data, [{ term: 'Nota', alias: '诺塔', start: 1 }])
  const block = async (tools: string[]) => {
    const workspace = (await send('studio')).data.workspace
    workspace.agents[1].tools = tools
    assert.equal((await send('studio', workspace, a, 'PUT')).status, 200)
  }
  await block(['search_vocabulary'])
  assert.equal(
    (await send('vocabulary/analyze', await recording('雷凯斯特', 'Raycast'))).data.candidates.length,
    0,
  )
  await block(['propose_word'])
  assert.equal((await test()).status, 403)
  assert.equal((await send(key, { revision: 2 }, b, 'DELETE')).status, 409)
  assert.equal((await send(key, { revision: 2 }, a, 'DELETE')).status, 200)
  assert.equal((await list()).length, 1)
  assert.equal((await list(b)).length, 0)
  assert.equal((await send('state')).data.used, 2) // Only the two recordings used quota.
  const saved = (await pool.query('SELECT * FROM nota_vocabulary')).rows
  assert.ok(!JSON.stringify(saved).includes('今天用'))
})
