import assert from 'node:assert/strict'
import test from 'node:test'
import { searchBefore, searchSamples } from '@nota/memory'
import { sandbox } from './support.ts'

test('原话检索只返回提交前本人已核对的原始记录，按新到旧最多五条', async (t) => {
  const {
    pools: [db],
    close,
  } = await sandbox()
  t.after(close)
  await db.query("INSERT INTO nota_accounts(id) VALUES ('alice'), ('bob')")
  let day = 0
  async function insert(
    text: string,
    { owner = 'alice', verified = true, state = 'ready', derived = false } = {},
  ) {
    const result = { events: derived ? [{ tool: 'search_notes' }] : [] }
    const { rows } = await db.query<{ id: string; serial: string }>(
      `INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,verified,state,result)
       VALUES($1,gen_random_uuid(),'test',CURRENT_DATE + $2::int,1,$3,$4,$5,$6)
       RETURNING id,serial`,
      [owner, day++, text, verified, state, result],
    )
    return rows[0]
  }

  const originals = []
  for (let i = 1; i <= 6; i++) {
    const text = `Nota_50% 第 ${i} 批`
    const { id } = await insert(text)
    originals.unshift({ id, text })
  }
  await insert('Nota_50% 其他账号', { owner: 'bob' })
  await insert('Nota_50% 未核对', { verified: false })
  await insert('Nota_50% 未完成', { state: 'running' })
  await insert('Nota_50% 工具结果', { derived: true })
  await insert('NotaX50%')
  await insert('Nota_500')
  const current = await insert('Nota_50% 本次请求')
  await insert('Nota_50% 后续提交')

  const search = searchBefore(db, 'alice', current.serial)
  assert.deepEqual(await search('nota_50%'), originals.slice(0, 5))
  assert.deepEqual(await search('第 1 批'), [originals[5]])
  assert.deepEqual(await searchSamples(originals)('NOTA_50%'), originals.slice(0, 5))
  assert.deepEqual(await searchSamples([])('Nota'), [])
})
