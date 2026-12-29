import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sandbox } from './support.ts'
import { step } from '../apps/api/worker.ts'
import { chatModel, InvalidOutput, localModel, runAgent, type Call } from '../packages/agent/index.ts'
import { noteTools, type Workflows, type Workspace } from '../packages/agent/catalog.ts'

test('同一份工具权限约束模型请求和执行，越权请求不会进入查询', async (t) => {
  const capture: Record<string, any>[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    capture.push(JSON.parse(String(init.body)))
    return Response.json({ choices: [{ message: { content: '已收到' } }] })
  })
  const model = chatModel({ base: 'http://localhost:1234', model: 'mock', key: 'test' })
  await model([])
  await model([], ['search_notes'])
  await model([], [])
  for (const [i, spec] of noteTools.entries()) {
    const sent = capture[0].tools[i].function
    assert.equal(sent.name, spec.id)
    assert.equal(sent.description, spec.description)
    assert.deepEqual(sent.parameters.required, Object.keys(spec.properties))
    assert.equal(sent.parameters.additionalProperties, false)
    for (const [key, field] of Object.entries(spec.properties))
      assert.equal(sent.parameters.properties[key].description, field.description)
  }
  assert.deepEqual(
    capture[1].tools.map((t: any) => t.function.name),
    ['search_notes'],
  )
  assert.equal(capture[2].tools, undefined)
  let called = false
  await assert.rejects(
    runAgent(
      '查北辰',
      '',
      localModel(),
      async () => {
        called = true
        return []
      },
      { tools: [], rounds: 2 },
    ),
    /未授权/,
  )
  assert.equal(called, false)
})

test('便签图 · 并发任务只引用各自检索结果，提议后立即结束', async () => {
  const input = '按北辰试单最后定的数量，帮我建一条联系仓库备货的待办。'
  const run = (id: string, amount: number) =>
    runAgent(input, 'system', localModel(), async () => [{ id, text: '北辰 ' + amount + ' 套' }])
  const [a, b] = await Promise.all([run('first', 12), run('second', 17)])
  for (const [result, id, amount] of [
    [a, 'first', 12],
    [b, 'second', 17],
  ] as const) {
    assert.equal(result.calls, 2)
    assert.ok(!('path' in result))
    assert.deepEqual(
      result.sources.map((s) => s.id),
      [id],
    )
    assert.deepEqual(result.proposal?.sourceIds, [id])
    assert.ok(result.proposal?.title.includes(amount + ' 套'))
    assert.deepEqual(
      result.events.map((e) => e.tool),
      ['search_notes', 'create_todo'],
    )
  }
})

test('便签图 · 拒绝并行工具、伪造参数和嵌套工具调用，均不得访问原话', async () => {
  const search = (args: object): Call => ({
    id: 'c',
    type: 'function',
    function: { name: 'search_notes', arguments: JSON.stringify(args) },
  })
  const one = search({ query: '北辰' })
  let reads = 0
  for (const actions of [
    [one, one],
    [search({ query: '北辰', owner: 'other' })],
    [search({ type: 'tool_call', name: 'search_notes', args: { query: '北辰' } })],
  ]) {
    await assert.rejects(
      runAgent(
        '查北辰',
        '',
        async () => ({ message: { tool_calls: actions } }),
        async () => {
          reads++
          return []
        },
      ),
      InvalidOutput,
    )
  }
  assert.equal(reads, 0)
})

test('工作台 · 配置按账号隔离，试运行无副作用，队列冻结提交时的权限', async (t) => {
  const {
    urls: [url],
    pools: [pool],
    engine,
    close,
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
  const alice = await login('alice')
  const bob = await login('bob')
  const send = async (path: string, body?: object, cookie = alice, method = body ? 'POST' : 'GET') => {
    const r = await fetch(url + '/api/' + path, {
      method,
      headers: { cookie, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify(body),
    })
    return { status: r.status, data: await r.json() }
  }
  const { workspace: initial, workflows }: { workspace: Workspace; workflows: Workflows } = (
    await send('studio')
  ).data
  assert.deepEqual(
    new Set(workflows.notes.nodes),
    new Set(['__start__', 'model', 'search_notes', 'create_todo', '__end__']),
  )
  assert.deepEqual(
    new Set(workflows.vocabulary.nodes),
    new Set(['__start__', 'extract', 'search_vocabulary', 'propose_word', '__end__']),
  )
  for (const flow of [workflows.notes, workflows.vocabulary]) {
    assert.deepEqual(Object.keys(flow).sort(), ['edges', 'nodes'])
    for (const edge of flow.edges) {
      assert.deepEqual(Object.keys(edge).sort(), ['conditional', 'source', 'target'])
      assert.ok(flow.nodes.includes(edge.source) && flow.nodes.includes(edge.target))
    }
  }
  const fromModel = workflows.notes.edges.filter((e) => e.source === 'model')
  assert.equal(fromModel.length, 3)
  assert.ok(fromModel.every((e) => e.conditional))
  assert.deepEqual(
    workflows.notes.edges.find((e) => e.source === 'search_notes'),
    {
      source: 'search_notes',
      target: 'model',
      conditional: false,
    },
  )
  const agent = { ...initial.agents[0], name: '只查助手', id: randomUUID(), tools: ['search_notes'] }
  const save = (draft: Workspace) => send('studio', draft, alice, 'PUT')
  const config = { ...initial, active: agent.id, agents: [...initial.agents, agent] }
  assert.equal(
    (await save({ ...config, agents: [initial.agents[0], { ...agent, tools: ['evil'] }] })).status,
    400,
  )
  assert.equal((await save({ ...config, agents: [agent] })).status, 400)
  assert.equal((await save(config)).status, 200)
  assert.equal((await save(config)).status, 409)
  assert.deepEqual((await send('studio', undefined, bob)).data.workspace, initial)
  const text = '按北辰试单最后定的数量，帮我建一条联系仓库备货的待办。'
  const sample = { input: text, history: '北辰 12 套', agent: initial.agents[0] }
  const trial = await send('studio/test', sample)
  assert.match(trial.data.proposal.title, /12 套/)
  assert.deepEqual(trial.data.path, ['model', 'search_notes', 'model', 'create_todo'])
  const simple = await send('studio/test', {
    ...sample,
    input: '明天要去取快递，先别建待办，只记一下。',
  })
  assert.deepEqual(simple.data.path, ['model'])
  assert.equal(
    (await send('studio/test', { ...sample, agent: { ...sample.agent, rounds: 1 } })).status,
    422,
  )
  assert.equal((await send('studio/test', { ...sample, agent })).status, 422)
  assert.equal((await send('state')).data.used, 0)
  assert.equal((await send('nota/runs', { text: '帮我建一条买电池的待办。' })).status, 202)
  assert.equal((await save({ ...initial, revision: 1 })).status, 200)
  await step(pool, engine)
  const { data } = await send('state')
  assert.equal(data.runs[0].agent_name, agent.name)
  assert.match(data.runs[0].failure, /未授权/)
  assert.equal(data.todos.length, 0)
  assert.equal(data.used, 0)
})
