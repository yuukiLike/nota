import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sandbox } from './support.ts'
import { step } from '../apps/api/worker.ts'
import { chatModel, localModel, runAgent } from '../packages/agent/index.ts'
import type { Workspace } from '../packages/agent/catalog.ts'

test('同一份工具权限约束模型请求和执行，越权请求不会进入查询', async (t) => {
  const capture: Record<string, any>[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    capture.push(JSON.parse(String(init.body)))
    return Response.json({ choices: [{ message: { content: '已收到' } }] })
  })
  const model = chatModel({ base: 'http://localhost:1234', model: 'mock', key: 'test' })
  await model([], ['search_notes'])
  await model([], [])
  assert.deepEqual(
    capture[0].tools.map((t: any) => t.function.name),
    ['search_notes'],
  )
  assert.equal(capture[1].tools, undefined)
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
  const initial: Workspace = (await send('studio')).data.workspace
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
  assert.match((await send('studio/test', sample)).data.proposal.title, /12 套/)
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
