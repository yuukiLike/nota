import assert from 'node:assert/strict'
import test from 'node:test'
import { sandbox } from './support.ts'

test('对话记录 · 跨页搜索、星标、账号边界和额度', async (t) => {
  const {
    urls: [url],
    pools: [db],
    close,
  } = await sandbox()
  t.after(close)
  const login = async (id: string) => {
    const response = await fetch(url + '/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, password: 'demo-only-' + id }),
    })
    return response.headers.get('set-cookie')!.split(';')[0]
  }
  const a = await login('alice')
  const b = await login('bob')
  const call = async (cookie: string, path: string, data: object, method = 'POST') => {
    const response = await fetch(url + '/api/history/' + path, {
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(data),
      method,
    })
    return { status: response.status, body: await response.json() }
  }
  const search = (query = '', filter = 'all', before?: string) =>
    call(a, 'search', { query, filter, before })
  await db.query(`INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,verified,state,result)
    SELECT 'alice',gen_random_uuid(),'test',CURRENT_DATE-n,1,'项目 '||n,true,'ready',
      jsonb_build_object('summary',CASE WHEN n=1 THEN '完成 100%' ELSE '普通记录' END)
    FROM generate_series(1,221) AS n ORDER BY n`)
  const first = (await search()).body
  assert.equal(first.items.length, 20)
  assert.equal(first.more, true)
  assert.equal(first.items[0].input, '项目 221')
  const second = (await search('', 'all', first.items.at(-1).id)).body
  assert.equal(second.items[0].input, '项目 201')
  const oldest = (await search('%')).body.items
  assert.equal(oldest.length, 1)
  assert.equal(oldest[0].input, '项目 1')
  const id = oldest[0].id
  assert.equal((await call('', 'search', { query: '', filter: 'all' })).status, 401)
  assert.equal((await call(b, id, { starred: true }, 'PATCH')).status, 404)
  assert.equal((await call(a, id, { starred: true, input: '覆盖原话' }, 'PATCH')).status, 400)
  assert.equal((await call(a, id, { starred: true }, 'PATCH')).status, 200)
  assert.equal((await search('项目', 'starred')).body.items[0].id, id)
  assert.deepEqual((await call(b, 'search', { query: '', filter: 'all' })).body.items, [])
  assert.equal((await call(a, id, { starred: false }, 'PATCH')).status, 200)
  assert.equal((await search('', 'starred')).body.items.length, 0)
  assert.equal((await (await fetch(url + '/api/state', { headers: { cookie: a } })).json()).used, 0)
})
